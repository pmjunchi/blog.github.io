"""在网站例行同步时补齐缺失的 Readwise 日报。只输出待审核的 JSON。"""
import argparse
import contextlib
import datetime as dt
import importlib.util
import json
import os
import re
from pathlib import Path
import sys
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

SITE_TZ = ZoneInfo("Asia/Shanghai")
ARCHIVE = Path(__file__).resolve().parents[1] / "src/content/news"


def load_reader(folder):
    # 只使用本机现有的采集、筛选和洞察函数。不进入推送任务，不读写发送历史。
    sys.path.insert(0, str(folder))
    spec = importlib.util.spec_from_file_location("readwise_news", folder / "资讯推送20260408.py")
    reader = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(reader)
    # 上游部分函数会吞掉模型错误并原样返回未筛选的内容。失败时终止模型流程。
    call = reader.call_model

    def checked_call(*args, **kwargs):
        try:
            return call(*args, **kwargs)
        except Exception as exc:
            reader.website_model_error = type(exc).__name__
            raise

    reader.website_model_error = None
    reader.call_model = checked_call
    return reader


def site_history(reader, day, folders):
    days = {}
    for folder in folders:
        for path in sorted(folder.glob("????-??-??.json")):
            stamp = dt.date.fromisoformat(path.stem)
            if stamp != day and abs((day - stamp).days) <= reader.WEEK_DAYS:
                days[stamp] = path
    history = []
    for stamp, path in sorted(days.items()):
        for item in json.loads(path.read_text(encoding="utf-8"))["items"]:
            history.append(dict(date=stamp.isoformat(), title=item["title"], summary=item["summary"],
                                url_key=reader.canonicalize_url(item["url"]),
                                text_key=reader.make_text_key(item["title"], item["summary"])))
    return history


def generate(reader, day, cutoff, folders):
    # Readwise 原采集器以“前一个工作日”作为起点。官网每天取前一天零点至本次运行时刻。
    reader.now = lambda: cutoff
    reader.previous_workday = lambda current: current - dt.timedelta(days=1)
    docs = reader.dedup(reader.normalize_docs(reader.fetch_docs()))
    history = site_history(reader, day, folders)
    seen = {h["url_key"] for h in history}
    candidates = []
    for doc in docs:
        url = urlsplit(doc["url"])
        if (url.scheme not in ("http", "https") or not url.hostname or url.username or url.password
                or url.hostname in {"readwise.io", "read.readwise.io"}
                or not doc["title"] or not doc["summary"] or reader.canonicalize_url(doc["url"]) in seen):
            continue
        candidates.append(doc)
    if not candidates:
        return None
    result = model_digest(reader, day, candidates, history)
    error = getattr(reader, "website_model_error", None)
    if error:
        print(f"摘要服务不可用（{error}），仅保留已发布来源的 AI 相关原始摘要。", file=sys.stderr)
        return source_digest(reader, day, candidates, history)
    return result


def source_digest(reader, day, candidates, history):
    """模型失败时只用已在官网出现过的公开来源，不生成洞察、不回填旧条目。"""
    known = {urlsplit(item["url_key"]).hostname for item in history}
    keywords = re.compile(r"(?i)\b(?:AI|LLMs?|GPT|ChatGPT|OpenAI|Anthropic|DeepMind|AI agents?)\b|人工智能|大模型|智能体|机器学习|深度学习|生成式AI|多模态")
    items = []
    for doc in candidates:
        if urlsplit(doc["url"]).hostname not in known or not keywords.search(doc["title"]):
            continue
        summary = doc["summary"].strip()
        if len(summary) < 12 or summary == doc["title"]:
            continue
        items.append(dict(title=doc["title"], url=doc["url"], summary=summary[:300]))
        if len(items) == reader.TARGET_RESULT_COUNT:
            break
    return dict(date=day.isoformat(), items=items) if items else None


def model_digest(reader, day, candidates, history):
    docs = reader.batch_ai_filter(candidates)
    if getattr(reader, "website_model_error", None):
        return None
    docs = reader.batch_translate(docs)
    if getattr(reader, "website_model_error", None):
        return None
    docs = reader.dedup_semantic(docs)
    docs, _ = reader.dedup_against_history(docs, history)
    docs, _ = reader.dedup_against_history_semantic(docs, history)
    if not docs or getattr(reader, "website_model_error", None):
        return None
    scores = reader.batch_score(docs)
    if getattr(reader, "website_model_error", None):
        return None
    ranked = sorted(enumerate(docs), key=lambda pair: reader.calc_score(scores.get(str(pair[0]), {})), reverse=True)
    items = [dict(title=d["title"], summary=d.get("summary_zh") or d["summary"], url=d["url"])
             for _, d in ranked[:reader.TARGET_RESULT_COUNT]]
    try:
        insights = reader.batch_insight(items)
    except reader.InsightGenerationError:
        reader.website_model_error = "InsightGenerationError"
        return None
    headline = reader.generate_headline(items, insights)
    for index, item in enumerate(items):
        item["insight"] = insights[str(index)]
    return dict(date=day.isoformat(), headline=headline, items=items)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reader", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--date", type=dt.date.fromisoformat)
    args = parser.parse_args()
    current = dt.datetime.now(SITE_TZ)
    day = args.date or current.date()
    if day > current.date():
        parser.error("不能生成未来的资讯")
    folders = (ARCHIVE, args.reader / "site-export", args.output)
    name = day.isoformat() + ".json"
    if any((folder / name).is_file() for folder in folders):
        print(f"{day} 已有资讯，跳过生成。")
        return
    cutoff = current if day == current.date() else dt.datetime.combine(day, dt.time(8, 30), tzinfo=SITE_TZ)
    # 不把上游输出的原始候选、模型请求或异常详情写入同步日志。
    with open(os.devnull, "w") as quiet, contextlib.redirect_stdout(quiet):
        result = generate(load_reader(args.reader.resolve()), day, cutoff, folders)
    if not result:
        print(f"{day} 无符合筛选条件的新资讯。")
        return
    args.output.mkdir(parents=True, exist_ok=True)
    with (args.output / name).open("x", encoding="utf-8") as out:
        json.dump(result, out, ensure_ascii=False, indent=2)
        out.write("\n")
    print(f"{day} 已生成官网候选 {len(result['items'])} 条，待敏感信息扫描。")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"网站补采失败：{type(exc).__name__}", file=sys.stderr)
        sys.exit(1)
