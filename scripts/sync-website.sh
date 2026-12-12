#!/bin/bash
# 默认预演，无提交、无推送。--apply 在本地提交，推送由 site-sync.sh 统一处理。
set -euo pipefail
cd "$(dirname "$0")/.."
export TZ=Asia/Shanghai
VAULT="${WJC_VAULT:-$HOME/Documents/打造最好的产品}"
MEDIA="$VAULT/03-领域/03-创业/04-自媒体"
WRITING="$MEDIA/01-微信公众号"
READER="$MEDIA/05-readwise资讯"
EXPORT="${WJC_NEWS_EXPORT:-$READER/site-export}"
apply=0
writing=1
for arg in "$@"; do
  case "$arg" in
    --apply) apply=1 ;;
    --no-writing) writing=0 ;;
    *) echo "未知参数 $arg" >&2; exit 1 ;;
  esac
done
stage=$(mktemp -d "${TMPDIR:-/tmp}/wjc-site.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
status=0
# 仅复制公开导出，不读取私有发送记录。当天无导出时单独跑官网采集，周末照常。
if [[ -d "$EXPORT" ]]; then
  for file in "$EXPORT"/????-??-??.json; do
    [[ -f "$file" && ! -L "$file" ]] || continue
    cp "$file" "$stage/"
  done
else
  echo 'site-sync: 资讯导出目录不存在，请核对来源路径' >&2
  status=1
fi
# 前一天断网或升级时错过一轮，可于下一次运行补齐。已有日文件绝不重生成。
for day in $(node -e 'for (const n of [1, 0]) console.log(new Date(Date.now()-n*86400000).toLocaleDateString("sv-SE",{timeZone:"Asia/Shanghai"}))'); do
  [[ ! -f "$stage/$day.json" && ! -f "src/content/news/$day.json" ]] || continue
  if [[ -x "$READER/.venv/bin/python" && -f "$READER/资讯推送20260408.py" ]]; then
    "$READER/.venv/bin/python" -B scripts/website-digest.py --reader "$READER" --output "$stage" --date "$day" || status=1
  else
    echo 'site-sync: 缺少资讯导出且未找到 Readwise 运行环境' >&2
    status=1
  fi
done
# 兼容本机的旧版同步器。它即使在 --no-writing 下也会检查并遍历 --source。
# 资讯阶段只传入临时 JSON 目录，公众号搬迁、缺失均不影响资讯发布。
sync_content() {
  local rc=0
  if [[ "$apply" -eq 1 ]]; then set -- "$@" --apply; fi
  node scripts/sync-obsidian.mjs "$@" || rc=$?
  if [[ "$rc" -eq 3 ]]; then
    echo 'site-sync: 已拦截含敏感信息或无效的内容，请看上方报告' >&2
    if [[ "$status" -eq 0 ]]; then status=3; fi
  elif [[ "$rc" -ne 0 ]]; then
    status=1
  fi
}
sync_content --no-writing --source "$stage" --news-source "$stage"
if [[ "$writing" -eq 1 ]]; then
  if [[ -d "$WRITING" && -n "$(find "$WRITING" -type f -name '*.md' -print -quit)" ]]; then
    sync_content --no-news --source "$WRITING"
  else
    echo 'site-sync: 公众号目录缺失或为空，保留已发布文章，资讯阶段独立执行' >&2
    status=1
  fi
fi
exit "$status"
