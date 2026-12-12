// 在 npm run build 之后运行 node scripts/check-site-theme.mjs。
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, posix, relative, sep } from "node:path";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const origin = "https://www.wujunchi.com";
const files = new Set(readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((item) => item.isFile())
  .map((item) => relative(dist, join(item.parentPath, item.name)).split(sep).join("/")));
const read = (file) => readFileSync(join(dist, file), "utf8");
const pages = new Map();
const errors = new Set();
const routes = ["/", "/writing/", "/news/", "/about/", "/404.html", "/post/my-first-post/"];
const elements = {
  "页头": /<header\b[^>]*class="[^"]*\bsite-header\b/,
  "页尾": /<footer\b[^>]*class="[^"]*\bsite-footer\b/,
  "主题按钮": /<button\b[^>]*class="[^"]*\btheme-switch\b/,
  "搜索按钮": /<button\b[^>]*class="[^"]*\bsearch-trigger\b/,
  "搜索面板": /<dialog\b[^>]*id="site-search"/,
  "主视觉": /\sdata-page-hero(?=[\s=>])/,
  "主标题": /<h1\b/,
};

// 仅解析 Astro 输出的标签，排除内联脚本、样式和注释中的示例文本。
for (const file of files) {
  if (!file.endsWith(".html")) continue;
  const html = read(file).replace(/<!--[\s\S]*?-->|(<(?:script|style)\b[^>]*>)[\s\S]*?<\/(?:script|style)>/gi, "$1");
  const tags = html.match(/<[a-z][^>]*>/gi) ?? [];
  const route = ("/" + file).replace(/\/index\.html$/, "/");
  if (tags.some((t) => /^<iframe\b[^>]*\ssrc="chrome-extension:/i.test(t))) {
    errors.add(`${route} 含浏览器扩展空白框`);
  }
  const ids = new Set([...tags.join(" ").matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  pages.set(file, { route, tags, ids });
  // Markdown 正文可能含有一级小节标题，只统计页面布局中的主标题。
  const layout = html.replace(/<div\b[^>]*class="prose"[^>]*>[\s\S]*?<\/article>/, "");
  for (const [label, pattern] of Object.entries(elements)) {
    const count = layout.match(new RegExp(pattern, "g"))?.length ?? 0;
    if (count !== 1) errors.add(`${route} ${label}出现 ${count} 次，应为 1 次`);
  }
}

function checkLink(route, target) {
  try {
    const url = new URL(target.replaceAll("&amp;", "&"), origin + route);
    if (url.origin !== origin) return;
    const path = decodeURIComponent(url.pathname.slice(1));
    const file = files.has(path) ? path : posix.join(path, "index.html");
    if (!files.has(file)) errors.add(`${route} 找不到 ${target}`);
    const id = decodeURIComponent(url.hash.slice(1));
    if (id && pages.has(file) && !pages.get(file).ids.has(id)) errors.add(`${route} 找不到锚点 ${target}`);
  } catch {
    errors.add(`${route} 地址格式有误 ${target}`);
  }
}

for (const route of routes) checkLink("/", route);
for (const { route, tags } of pages.values()) {
  for (const tag of tags) {
    if (/<link\b[^>]*rel="canonical"/.test(tag)) continue;
    for (const [, target] of tag.matchAll(/\s(?:href|src)="([^"]+)"/g)) checkLink(route, target);
    const srcset = tag.match(/\ssrcset="([^"]+)"/)?.[1];
    if (srcset) {
      for (const variant of srcset.split(",")) checkLink(route, variant.trim().split(/\s+/)[0]);
    }
  }
}

const content = new Set([...pages.values()].map(({ route }) => route).filter((r) => /^\/(writing|news)\/[^/]+\/$/.test(r)));
const index = JSON.parse(read("search-index.json"));
for (const { url } of index) {
  if (!content.delete(url)) errors.add(`搜索索引中重复或无对应内容的地址 ${url}`);
}
for (const route of content) errors.add(`搜索索引缺失 ${route}`);

if (errors.size) {
  for (const error of errors) console.error(error);
  process.exitCode = 1;
} else {
  console.log(`通过：${pages.size} 个 HTML 页面全部使用共用主题，${index.length} 条搜索记录，站内链接、资源和锚点完整。`);
}
