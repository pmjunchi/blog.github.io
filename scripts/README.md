# Obsidian / 资讯 → 网站同步脚本

```bash
node scripts/sync-obsidian.mjs            # 默认 dry-run：只打印计划，不写任何文件
node scripts/sync-obsidian.mjs --apply    # 写入仓库并在本地 git commit（不 push）
node scripts/sync-obsidian.mjs --scan-all # 只读审计：扫描整个公众号目录的敏感信息，不发布
```

脚本对 Obsidian 库**只读**，从不修改、移动或删除库里的文件。

## 文章怎么进站

- **只扫描一个目录**：`~/Documents/打造最好的产品/01-输出-作品/01-自媒体-微信公众号/`（含月份子目录）。
  路径里出现 `每日进展`、`00-个人实践`、`03-输入-自动化` 的一律拒绝读取，即使用 `--source` 指过去也不行。
- **只发 frontmatter 写了 `publish: true` 的 `.md`**（必须是布尔值 true；`"true"`、`yes` 都不算）。
  历史稿不回溯，想发哪篇就自己在那篇开头加上。
- 建议同时写这些字段：

  ```yaml
  ---
  title: 文章标题            # 缺省用第一个 # 标题，再缺省用文件名
  description: 一两句话摘要   # 缺省取正文第一段前 110 字
  date: 2026-11-24           # 缺省从文件名「2026年11月24日」解析，解析不到就阻止发布
  slug: ai-workflow-notes    # 网址 /writing/<slug>/，只能用小写字母、数字、连字符；缺省用 日期-哈希
  publish: true
  tags: [AI, 产品]           # 可选
  question: 这篇文章回答什么问题？  # 可选，文章侧栏显示
  ---
  ```

- 转换规则：
  - `![[Pasted image xxx.png]]`、`![[图片/xxx.png|300]]`、`![说明](配图/x.png)` → 复制图片到
    `public/images/writing/<slug>/`，改写成普通 Markdown 图片 `/images/writing/<slug>/<文件名>`。
    **只复制文章实际引用的图片**；图片必须位于公众号目录内，引用了目录外的图片会阻止发布。
  - 外链图片保持原样；微信图床（mmbiz.qpic.cn）有防盗链，会给出提醒。
  - `[[笔记|别名]]` → 如果目标笔记本次也会发布，转成站内链接；否则只保留文字。
  - 非图片嵌入 `![[某笔记]]` → 只保留名字并提醒。`%%注释%%` 删除。
  - 正文开头与标题相同的 `# 标题` 会去掉（页面已经显示标题）。
- 生成的文件带 `syncedFrom: obsidian` 和 `sourceId`（源文件相对路径的哈希，不暴露路径）。
  脚本只会更新/删除带这两个标记的文件；手写文章（如《打造最好的产品》）永远不碰，slug 冲突时阻止发布。
- 某篇文章把 `publish: true` 去掉或删除源文件 → 下次同步会删除站内对应文章和它的图片目录。
  某篇已发布文章这次被阻止（比如新加了密钥）→ 站内保留旧版本，不删除也不更新。

## 敏感信息扫描（命中即阻止发布）

每篇待发布文章都会扫描：**原文全文（含 frontmatter）**、**引用图片的路径与文件名**、**图片说明文字**。
资讯 JSON 的每个字段也会扫描。命中任何一条规则，这篇文章/这一天的资讯**整体不发布**，并在输出里列出
文件、行号、命中类型和**脱敏后的片段**（例如 `sk-t********mn`）。脚本**不会**自动删改敏感内容后发布——
请回 Obsidian 自己处理，或在白名单里放行误报。

内置规则（`scripts/lib/sensitive-scan.mjs`）：

| 类型 | 例子（示意） |
| --- | --- |
| 私钥块 | `-----BEGIN … PRIVATE KEY-----` |
| API key | `sk-…`、`ghp_…`/`github_pat_…`、`AKIA…`/`ASIA…`、`AIza…`、`xox?-…`、`sk_live_…`、`hf_…` |
| 令牌 | `Bearer …`、JWT（`eyJ….….…`） |
| 赋值 | `password=`、`密码：`、`api_key: `、`token=`、`secret: `、`账号：`、`用户名：` |
| URL | 查询参数里的 `*token=`/`*key=`/`*secret=`/`sig=`，`https://user:pass@`，飞书/钉钉/企业微信/云之家/Slack/Discord 机器人 Webhook |
| 个人信息 | 手机号、邮箱、身份证号、`微信号：xxx` |

规则偏严格，宁可误报。自定义：

- `scripts/sensitive-rules.json`（入库）：通用的自定义规则与白名单。
- `scripts/sensitive-rules.local.json`（**不入库**，已在 .gitignore）：放你自己的真实手机号、内部域名这类
  「规则本身就敏感」的条目。格式见 `scripts/sensitive-rules.local.example.json`：

```json
{
  "rules": [{ "id": "my-rule", "label": "说明", "pattern": "JavaScript 正则", "flags": "i" }],
  "disable": ["account-assignment"],
  "allow": { "literals": ["完整命中的原文"], "patterns": ["^.*@example\\.com$"] }
}
```

限制：**不识别图片内容**（截图里的密钥、手机号扫不出来），发布带截图的文章前请自己看一眼。

## 资讯怎么进站

- 读取目录：`~/Documents/打造最好的产品/01-输出-作品/01-自媒体-readwise资讯/site-export/`
  （可用 `--news-source` 或环境变量 `WJC_NEWS_EXPORT` 改）。目录不存在就跳过。
- 每天一个 `YYYY-MM-DD.json`：

  ```json
  {
    "schema": 1,
    "date": "2026-11-24",
    "generated_at": "2026-11-24T08:00:12+08:00",
    "headline": "当天一句话提炼，约 20–40 字（可选）",
    "items": [
      { "title": "…", "summary": "…", "url": "https://…", "insight": "…", "score": 8.6 }
    ]
  }
  ```

- 顶层可选 `headline`：当天一句话提炼，列表页和首页只显示它；缺省时页面用「第一条标题（截断）等 N 条」兜底。
- 条目只保留 `title / summary / url / insight`（`insight` 可选，没有就不写），**`score`、`score_detail` 等其他字段一律丢弃**，
  所以评分既不会上页面，也不会进公开仓库。写入 `src/content/news/YYYY-MM-DD.json`。
- 校验：日期与文件名一致、字段非空、url 为 http(s)；`example.com` 或带「【示例】」的条目视为示例数据，拒绝发布。
- 资讯只新增/更新，不自动删除。
- 资讯脚本在筛选和洞察完成后（不依赖云之家是否发送成功）会写出该文件；headline 优先用现有模型提炼一句，失败则用第一条标题（截到 40 字）。改造前备份见资讯目录 `backups/资讯推送20260408.py.2026-11-29-before-site-export`。更早的方案草案仍在 `scripts/news-export-proposal.md`（其中「推送成功后才导出」已被后来的授权覆盖）。

## --apply 与 push

- `--apply`：先检查 `src/content/writing`、`src/content/news`、`public/images/writing` 没有未提交的改动，
  然后写入、`git add` 这三个目录、本地 commit。只提交这三个目录，不会带上仓库里别的改动。
- push **默认永不执行**。只有同时满足 `--apply --push` 且环境变量 `WJC_SYNC_ALLOW_PUSH=1` 才会
  `git push origin HEAD:main`（推上去后 Vercel 会自动部署）。
- 退出码：0 正常；3 有被阻止的条目；1 参数或环境错误。

## 其他参数（测试用）

`--vault <dir>`、`--source <dir>`、`--news-source <dir>`、`--no-news`、`--no-writing`。

## 定时运行

已安装 `local.wujunchi.site-sync`：每天 08:30（资讯任务 07:58 之后）运行 `scripts/site-sync.sh`，
先 `git pull --ff-only`，再执行本目录的 `sync-obsidian.mjs --apply --push`（需 `WJC_SYNC_ALLOW_PUSH=1`，脚本已设置）。
敏感扫描命中则整篇/整天拦下、不推送该内容。无变化或当天没有资讯文件时正常退出。
日志：`~/Library/Logs/wujunchi-site-sync.log` 与 `wujunchi-site-sync.error.log`。

```bash
# 停用
launchctl unload ~/Library/LaunchAgents/local.wujunchi.site-sync.plist

# 重新启用
launchctl load ~/Library/LaunchAgents/local.wujunchi.site-sync.plist

# 查看
launchctl list | grep wujunchi.site-sync
```

仓库里的安装副本是 `scripts/local.wujunchi.site-sync.plist`。更早的 `scripts/com.wujunchi.blog-sync.plist.draft` 仍是未采用的草案（当时是工作日 08:20、默认 dry-run），不要加载它。
