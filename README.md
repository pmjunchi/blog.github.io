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
