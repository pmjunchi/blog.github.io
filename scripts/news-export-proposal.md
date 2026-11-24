# 资讯脚本改造草案：每天多写一份给网站用的 JSON

> 状态：**草案，未改动原脚本**。原脚本 `01-自媒体-readwise资讯/资讯推送20260408.py` 和
> LaunchAgent `local.aijc.readwise-news` 都保持原样，等俊驰确认后再动。

## 目标

资讯脚本在云之家推送成功后，把当天这 5 条的标题、摘要、链接、洞察写到
`01-自媒体-readwise资讯/site-export/YYYY-MM-DD.json`，网站同步脚本再从这里读取。
云之家推送的内容、时机、失败重试逻辑都不变。

## 设计取舍

- **推送成功后才导出**：网站和云之家群看到的是同一批内容；推送失败时网站也不出当天资讯。
- **导出失败不影响推送**：整个导出包在 try/except 里，只打印警告。
- **不导出评分**：页面不展示评分，干脆不写进文件（同步脚本即使看到 score 也会丢弃，双保险）。
- **原子写入**：先写 `.tmp` 再 `os.replace`，避免同步脚本读到半个文件。
- **只新增一个函数 + 一行调用**，不改动现有任何函数。

## diff 草案（基于 `run()` 第 12、13 步）

```diff
--- a/资讯推送20260408.py
+++ b/资讯推送20260408.py
@@ 路径与历史配置
 HISTORY_FILE = os.path.join(BASE_DIR, "sent_history.json")
 RETRY_STATE_FILE = os.path.join(BASE_DIR, "retry_state.json")
+SITE_EXPORT_DIR = os.path.join(BASE_DIR, "site-export")
@@ 在 def post(text): 之前新增
+def export_for_site(results, insight_map):
+    """推送成功后，给网站导出当天资讯（不含评分）。失败只告警，不影响推送。"""
+    try:
+        os.makedirs(SITE_EXPORT_DIR, exist_ok=True)
+        date_str = today().isoformat()
+        payload = {
+            "schema": 1,
+            "date": date_str,
+            "generated_at": now().isoformat(timespec="seconds"),
+            "items": [
+                {
+                    "title": r["title"],
+                    "summary": r["summary"],
+                    "url": r["link"],
+                    "insight": insight_map.get(str(i), ""),
+                }
+                for i, r in enumerate(results)
+            ],
+        }
+        path = os.path.join(SITE_EXPORT_DIR, f"{date_str}.json")
+        tmp = path + ".tmp"
+        with open(tmp, "w", encoding="utf-8") as f:
+            json.dump(payload, f, ensure_ascii=False, indent=2)
+        os.replace(tmp, path)
+        print("🌐 已导出网站资讯:", path)
+    except Exception as exc:  # 导出失败不影响云之家推送
+        print(f"⚠️ 网站资讯导出失败（不影响推送）：{type(exc).__name__}: {exc}")
+
@@ run() 第 13 步
     success = post(final_text)
     if success:
         append_history(history, results)
+        export_for_site(results, insight_map)
         return "success"
     return "post_error"
```

说明：

- `insight_map` 的键是从 0 开始的字符串序号，与 `results` 顺序一致（现有第 12 步就是这么取的）。
- `tz` 目前是 `Asia/Taipei`（与北京时间同为 UTC+8），日期不受影响。
- 建议同时在 `tests/` 里加一个用例：给定 2 条 results 和 insight_map，断言文件内容只含四个字段。
- 上线顺序：先改脚本（只加导出）→ 观察一两天 `site-export/` 产物 → 网站同步脚本 dry-run 确认 → 再 `--apply`。
