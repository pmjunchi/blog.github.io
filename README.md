# 吴俊驰的个人博客

这是 [www.wujunchi.com](https://www.wujunchi.com) 的源码，使用 Astro 构建（Vercel 自动部署）。

```bash
npm install
npm run dev
npm run build   # astro check + astro build
```

## 内容

- 文章：`src/content/writing/<slug>.md`，网址 `/writing/<slug>/`。字段见 `src/content.config.ts`。
  文章列表、首页卡片、`rss.xml`、`sitemap.xml` 都从内容集合自动生成，不需要手动补入口。
- 资讯：`src/content/news/YYYY-MM-DD.json`，网址 `/news/` 和 `/news/YYYY-MM-DD/`。只存标题、摘要、原文链接、洞察。
- 同步：`node scripts/sync-obsidian.mjs`（默认 dry-run），说明见 [`scripts/README.md`](scripts/README.md)。

本地改过内容集合后如果构建结果没更新，删掉缓存再构建：`rm -rf .astro node_modules/.astro dist`。

## 官网每日同步

本机的定时任务每天 08:30 运行 `scripts/site-sync.sh`。它先快进到最新的 main，再调用 `scripts/sync-website.sh`，最后只推送内容同步产生的提交。

- 默认来源为知识库的 `03-领域/03-创业/04-自媒体`。先处理 `05-readwise资讯/site-export`，再单独处理 `01-微信公众号` 中标明 `publish: true` 的文章。目录缺失或为空时保留线上文章，记录异常。
- 每日核对昨天和今天。某天既没有日文件，官网也没有当期内容，就用资讯目录现有的 Python 环境和 Readwise 采集函数生成官网候选，周末照常执行。只写临时 JSON，不走云之家推送，不写发送历史。既有 07:58 的工作日任务独立运行。
- 沿用原有敏感信息检查。摘要服务异常时，仅对近期已收录来源中标题明确与 AI 有关的资讯保留原摘要，不补写洞察。没有合适内容就跳过，不创建空刊。
- `bash scripts/sync-website.sh --no-writing` 仅预演资讯。删掉 `--no-writing` 可同时检查公众号。缺少当天内容时预演也会请求采集与摘要服务。`--apply` 只做本地内容提交。底层旧命令的默认路径仅适用于旧目录布局。
- 验证命令为 `python3 -B -m unittest discover -s scripts/tests` 和 `npm run build && npm run check:theme`。
