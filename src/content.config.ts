import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

/**
 * 文章：手写文章与 Obsidian 同步文章共用同一个 schema。
 * 同步脚本生成的文件会带 syncedFrom: obsidian 和 sourceId（源文件相对路径的哈希，不含路径本身）。
 */
const writing = defineCollection({
  loader: glob({ pattern: "**/*.md", base: "./src/content/writing" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    date: z.coerce.date(),
    updated: z.coerce.date().optional(),
    readingTime: z.string().optional(),
    tags: z.array(z.string()).default([]),
    /** 列表页的一句话摘要；缺省时用 description。 */
    excerpt: z.string().optional(),
    /** 侧栏「这篇文章在回答」的问题；缺省时侧栏显示摘要。 */
    question: z.string().optional(),
    draft: z.boolean().default(false),
    syncedFrom: z.literal("obsidian").optional(),
    sourceId: z.string().optional(),
  }),
});

/**
 * 资讯：一天一个 JSON 文件（src/content/news/YYYY-MM-DD.json）。
 * 只存公开字段：标题、摘要、原文链接、洞察。评分不入库——同步脚本会丢弃 score/score_detail，
 * 这样评分既不会出现在页面上，也不会出现在公开仓库里。
 */
const newsItem = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  url: z.url({ protocol: /^https?$/ }),
  /** 没有洞察时不写该字段（不补编）。 */
  insight: z.string().min(1).optional(),
});

const news = defineCollection({
  loader: glob({ pattern: "**/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].json", base: "./src/content/news" }),
  schema: z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    title: z.string().optional(),
    /** 当天一句话提炼（约 20–40 字），列表页和首页只显示这句话。 */
    headline: z.string().min(1).max(80).optional(),
    items: z.array(newsItem).min(1),
  }),
});

export const collections = { writing, news };
