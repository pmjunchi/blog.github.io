#!/usr/bin/env node
// 把 Obsidian 公众号目录里 publish: true 的文章、以及资讯导出 JSON 同步进网站仓库。
// 默认 dry-run：只打印计划，不写任何文件。--apply 才写入并在本地 git commit。push 需要另一个显式开关。
// 对 Obsidian 库永远只读。
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { loadScanner } from "./lib/sensitive-scan.mjs";

// ---------- 分段计时（写进日志，方便看慢在哪一步）----------
const T0 = performance.now();
let tPrev = T0;
const timings = [];
function mark(label) {
  const now = performance.now();
  timings.push([label, now - tPrev]);
  tPrev = now;
}
/** 读取 Obsidian 目录这一步超过这个秒数，多半是 macOS 在等「文稿」文件夹访问授权弹窗。 */
const SLOW_SOURCE_SECONDS = 30;
function printTimings() {
  const fmt = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`);
  console.log(`\n耗时：${timings.map(([l, ms]) => `${l} ${fmt(ms)}`).join("；")}；合计 ${fmt(performance.now() - T0)}`);
  const srcMs = timings.filter(([l]) => l === "访问 Obsidian 目录" || l === "读取文章来源").reduce((n, [, ms]) => n + ms, 0);
  if (srcMs > SLOW_SOURCE_SECONDS * 1000) {
    console.log(
      `  ! 读取 Obsidian 目录用了 ${fmt(srcMs)}：通常是 macOS 弹出了「node 想访问文稿文件夹」的授权窗口，脚本一直等到有人点「允许」。` +
        `可在 系统设置 → 隐私与安全性 → 文件和文件夹 里给 node 打开「文稿」权限（升级 node 后可能需要重新授权）。`,
    );
  }
}

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SCRIPTS_DIR, "..");
const DEFAULT_VAULT = path.join(os.homedir(), "Documents/打造最好的产品");
const ARTICLE_DIR_REL = "01-输出-作品/01-自媒体-微信公众号";
const NEWS_DIR_REL = "01-输出-作品/01-自媒体-readwise资讯/site-export";
/** 路径里出现这些目录名一律拒绝读取（私人日志等）。 */
const DENY_SEGMENTS = ["每日进展", "00-个人实践", "03-输入-自动化"];

const WRITING_OUT = "src/content/writing";
const NEWS_OUT = "src/content/news";
const IMAGES_OUT = "public/images/writing";
const MANAGED_PATHS = [WRITING_OUT, NEWS_OUT, IMAGES_OUT];
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif"]);

// ---------- 参数 ----------
function parseArgs(argv) {
  const args = { apply: false, push: false, scanAll: false, preview: false, writing: true, news: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`${a} 需要一个参数`);
      return argv[++i];
    };
    if (a === "--apply") args.apply = true;
    else if (a === "--push") args.push = true;
    else if (a === "--scan-all") args.scanAll = true;
    else if (a === "--preview") args.preview = true;
    else if (a === "--only") args.only = next();
    else if (a === "--slug") args.slug = next();
    else if (a === "--no-news") args.news = false;
    else if (a === "--no-writing") args.writing = false;
    else if (a === "--vault") args.vault = next();
    else if (a === "--source") args.source = next();
    else if (a === "--news-source") args.newsSource = next();
    else if (a === "-h" || a === "--help") {
      console.log(fs.readFileSync(path.join(SCRIPTS_DIR, "README.md"), "utf8"));
      process.exit(0);
    } else fail(`未知参数：${a}`);
  }
  args.vault = path.resolve(args.vault ?? process.env.WJC_VAULT ?? DEFAULT_VAULT);
  args.source = path.resolve(args.source ?? path.join(args.vault, ARTICLE_DIR_REL));
  args.newsSource = path.resolve(args.newsSource ?? process.env.WJC_NEWS_EXPORT ?? path.join(args.vault, NEWS_DIR_REL));
  if (args.push && !args.apply) fail("--push 只能和 --apply 一起用。");
  if (args.scanAll && args.apply) fail("--scan-all 只做审计，不能和 --apply 一起用。");
  if (args.preview && (args.apply || args.push)) fail("--preview 只写工作区、不提交，不能和 --apply/--push 一起用。");
  if (args.only && !args.preview) fail("--only 只用于本地预览，必须和 --preview 一起用。");
  if (args.slug && !args.only) fail("--slug 只能和 --only 一起用。");
  for (const p of [args.source, args.newsSource]) {
    const bad = DENY_SEGMENTS.find((seg) => p.split(path.sep).includes(seg));
    if (bad) fail(`拒绝读取：路径包含被排除的目录「${bad}」：${p}`);
  }
  return args;
}

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

// ---------- 工具 ----------
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const rel = (p) => path.relative(REPO, p);
const isInside = (child, parent) => {
  const r = path.relative(parent, child);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
};

function walk(dir, filter) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, filter));
    else if (entry.isFile() && filter(full)) out.push(full);
  }
  return out;
}

function splitFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { yamlText: null, body: raw, bodyStartLine: 1 };
  const bodyStartLine = m[0].split(/\r?\n/).length - (m[0].endsWith("\n") ? 1 : 0) + 1;
  return { yamlText: m[1], body: raw.slice(m[0].length), bodyStartLine };
}

function toIsoDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === "string") {
    const m = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  }
  return null;
}

function dateFromFilename(name) {
  let m = name.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = name.match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

const WIKILINK_RE = /@@WIKILINK:([^:@]*):([^:@]*)@@/g;

/** 目标文章也会发布 → 站内链接；否则只保留文字。 */
function resolveWikilinks(text, publishedByName) {
  return text.replace(WIKILINK_RE, (_m, name, label) => {
    const slug = publishedByName.get(decodeURIComponent(name));
    const t = decodeURIComponent(label);
    return slug ? `[${t}](/writing/${slug}/)` : t;
  });
}

function plainText(md) {
  return md
    .replace(WIKILINK_RE, (_m, _n, label) => decodeURIComponent(label))
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function readingTime(md) {
  const text = plainText(md);
  const cjk = (text.match(/[\u3400-\u9fff]/g) ?? []).length;
  const words = (text.replace(/[\u3400-\u9fff]/g, " ").match(/[A-Za-z0-9]+/g) ?? []).length;
  return `约 ${Math.max(1, Math.round((cjk + words * 1.5) / 400))} 分钟`;
}

function safeImageName(name, used) {
  const ext = path.extname(name).toLowerCase();
  let base = path.basename(name, path.extname(name)).replace(/[\s#?%&<>"'`|\\/:*]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "image";
  let candidate = `${base}${ext}`;
  for (let i = 2; used.has(candidate); i++) candidate = `${base}-${i}${ext}`;
  used.add(candidate);
  return candidate;
}

// ---------- 文章 ----------
function buildImageIndex(sourceDir) {
  const index = new Map();
  for (const file of walk(sourceDir, (f) => IMAGE_EXT.has(path.extname(f).toLowerCase()))) {
    const key = path.basename(file);
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(file);
  }
  return index;
}

/** 只在可同步目录内解析图片；目录外的图片一律视为找不到。 */
function resolveImage(target, noteDir, ctx) {
  const clean = decodeURIComponent(target.split("#")[0].split("?")[0]).trim();
  const tries = [];
  if (clean.includes("/")) tries.push(path.join(ctx.vault, clean));
  tries.push(path.resolve(noteDir, clean));
  for (const t of tries) {
    if (fs.existsSync(t) && fs.statSync(t).isFile()) {
      const real = fs.realpathSync(t);
      if (isInside(real, ctx.sourceReal)) return { file: real };
      return { error: "图片在可同步目录之外，拒绝复制" };
    }
  }
  const matches = ctx.imageIndex.get(path.basename(clean)) ?? [];
  if (matches.length === 0) return { error: "找不到图片" };
  const preferred = matches.find((m) => isInside(m, noteDir)) ?? matches[0];
  return { file: fs.realpathSync(preferred), ambiguous: matches.length > 1 };
}

function convertBody(body, art, ctx) {
  const lines = body.split(/\r?\n/);
  let inFence = false;
  const out = [];
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    let l = line.replace(/%%.*?%%/g, "");
    // Obsidian 嵌入 ![[target|size]]
    l = l.replace(/!\[\[([^\]]+)\]\]/g, (_m, inner) => {
      const [target, alias] = inner.split("|");
      const ext = path.extname(target.split("#")[0]).toLowerCase();
      if (!IMAGE_EXT.has(ext)) {
        art.warnings.push(`非图片嵌入 ![[${target}]] 已转为纯文本`);
        return (alias && !/^\d+(x\d+)?$/.test(alias) ? alias : path.basename(target, ext)).trim();
      }
      return imageMarkdown(target, path.basename(target, ext), art, ctx);
    });
    // 普通 Markdown 图片
    l = l.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (m, alt, src) => {
      if (/^https?:\/\//i.test(src)) {
        if (/mmbiz\.qpic\.cn|mmbiz\.qlogo\.cn/i.test(src)) art.warnings.push("引用了微信图床图片（有防盗链，站外可能无法显示）");
        return m;
      }
      if (src.startsWith("/")) return m;
      return imageMarkdown(src, alt, art, ctx);
    });
    // wikilink [[target|alias]]
    l = l.replace(/\[\[([^\]]+)\]\]/g, (_m, inner) => {
      const [targetRaw, alias] = inner.split("|");
      const target = targetRaw.split("#")[0];
      const text = (alias ?? path.basename(target).replace(/\.md$/, "")).trim();
      // 先放占位符：要等所有文章的阻止结果出来，才知道目标是否真的会发布
      return `@@WIKILINK:${encodeURIComponent(path.basename(target).replace(/\.md$/, ""))}:${encodeURIComponent(text)}@@`;
    });
    out.push(l);
  }
  return out.join("\n");
}

function imageMarkdown(target, alt, art, ctx) {
  const noteDir = path.dirname(art.sourceFile);
  const res = resolveImage(target, noteDir, ctx);
  if (res.error) {
    art.errors.push(`${res.error}：${path.basename(target)}`);
    return "";
  }
  if (res.ambiguous) art.warnings.push(`同名图片有多个，已选择 ${path.relative(ctx.source, res.file)}`);
  let entry = art.images.find((img) => img.src === res.file);
  if (!entry) {
    entry = { src: res.file, name: safeImageName(path.basename(res.file), art.usedNames), alt, ref: target };
    art.images.push(entry);
  }
  return `![${alt}](${encodeURI(`/images/writing/${art.slug}/${entry.name}`)})`;
}

function loadArticles(ctx) {
  const mdFiles = ctx.onlyFile ? [ctx.onlyFile] : walk(ctx.source, (f) => f.toLowerCase().endsWith(".md"));
  const candidates = [];
  const parseErrors = [];
  for (const file of mdFiles) {
    const raw = fs.readFileSync(file, "utf8");
    const { yamlText, body, bodyStartLine } = splitFrontmatter(raw);
    let fm = {};
    if (yamlText !== null) {
      try {
        fm = YAML.parse(yamlText, { schema: "core" }) ?? {};
      } catch (e) {
        if (/^publish:\s*true\s*$/m.test(yamlText)) parseErrors.push({ file, error: `frontmatter 解析失败：${e.message.split("\n")[0]}` });
        continue;
      }
    }
    // --only：本地预览指定文件，不要求 publish: true（源文件不改）
    if (fm.publish !== true && !ctx.onlyFile) continue;
    if (ctx.onlyFile && ctx.slug) fm = { ...fm, slug: ctx.slug };
    candidates.push({ file, raw, fm, body, bodyStartLine });
  }
  return { total: mdFiles.length, candidates, parseErrors };
}

function prepareArticle(c, ctx) {
  const sourceRel = path.relative(ctx.source, c.file);
  const art = {
    sourceFile: c.file,
    sourceRel,
    sourceId: sha(sourceRel).slice(0, 12),
    errors: [],
    warnings: [],
    findings: [],
    images: [],
    usedNames: new Set(),
  };
  const fm = c.fm;
  const h1 = c.body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const fromName = path
    .basename(c.file, ".md")
    .replace(/^\d{4}年\d{1,2}月\d{1,2}日\s*[｜|\-—:：]?\s*/, "")
    .replace(/[（(]候选[）)]\s*$/, "")
    .trim();
  art.title = (typeof fm.title === "string" && fm.title.trim()) || h1 || fromName || path.basename(c.file, ".md");
  art.date = toIsoDate(fm.date) ?? dateFromFilename(path.basename(c.file));
  if (!art.date) art.errors.push("缺少日期：frontmatter 加 date: YYYY-MM-DD");
  art.updated = toIsoDate(fm.updated);
  if (typeof fm.slug === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fm.slug)) art.slug = fm.slug;
  else {
    if (fm.slug !== undefined) art.errors.push("slug 只能用小写字母、数字和连字符");
    art.slug = `${art.date ?? "undated"}-${art.sourceId.slice(0, 6)}`;
    if (fm.slug === undefined) art.warnings.push(`未写 slug，网址将用 /writing/${art.slug}/（建议在 frontmatter 加 slug: 英文短名）`);
  }
  art.tags = Array.isArray(fm.tags) ? fm.tags.map(String) : typeof fm.tags === "string" ? [fm.tags] : [];
  art.question = typeof fm.question === "string" ? fm.question : undefined;
  art.excerpt = typeof fm.excerpt === "string" ? fm.excerpt : undefined;

  // 正文：去掉与标题相同的首个 H1
  let body = c.body.replace(/^\s*#\s+(.+)\r?\n/, (m, t) => (t.trim() === art.title ? "" : m));
  art.converted = convertBody(body, art, ctx).replace(/\n{3,}/g, "\n\n").trim() + "\n";
  const firstPara = art.converted.split(/\n\s*\n/).map(plainText).find((p) => p.length > 0) ?? "";
  art.description =
    (typeof fm.description === "string" && fm.description.trim()) ||
    (typeof fm.summary === "string" && fm.summary.trim()) ||
    (firstPara.length > 110 ? `${[...firstPara].slice(0, 108).join("")}…` : firstPara);
  if (!art.description) art.errors.push("缺少描述：frontmatter 加 description");

  // 敏感信息扫描：原文（含 frontmatter，行号对应源文件）+ 引用图片的路径/文件名/alt
  art.findings.push(...ctx.scanner.scanText(c.raw, "正文/frontmatter"));
  for (const img of art.images) {
    art.findings.push(...ctx.scanner.scanText(path.relative(ctx.source, img.src), "图片文件名").map((f) => ({ ...f, line: null })));
    if (img.alt) art.findings.push(...ctx.scanner.scanText(img.alt, "图片说明").map((f) => ({ ...f, line: null })));
  }

  const out = {
    title: art.title,
    description: art.description,
    date: art.date,
    ...(art.updated ? { updated: art.updated } : {}),
    readingTime: readingTime(art.converted),
    tags: art.tags,
    ...(art.excerpt ? { excerpt: art.excerpt } : {}),
    ...(art.question ? { question: art.question } : {}),
    syncedFrom: "obsidian",
    sourceId: art.sourceId,
  };
  art.output = `---\n${YAML.stringify(out, { lineWidth: 0 })}---\n\n${art.converted}`;
  return art;
}

function readSyncedWriting() {
  const dir = path.join(REPO, WRITING_OUT);
  const map = new Map(); // slug -> { sourceId|null }
  for (const file of walk(dir, (f) => f.endsWith(".md"))) {
    const { yamlText } = splitFrontmatter(fs.readFileSync(file, "utf8"));
    let fm = {};
    try {
      fm = yamlText ? YAML.parse(yamlText) ?? {} : {};
    } catch {
      /* 手写文件解析失败也当作手写，不碰 */
    }
    const slug = path.basename(file, ".md");
    map.set(slug, { file, synced: fm.syncedFrom === "obsidian", sourceId: fm.sourceId ?? null });
  }
  return map;
}

function planWriting(ctx, plan) {
  const { total, candidates, parseErrors } = loadArticles(ctx);
  plan.writingScanned = total;
  plan.writingCandidates = candidates.length;
  for (const p of parseErrors) plan.blocked.push({ kind: "文章", source: path.relative(ctx.source, p.file), reasons: [p.error], findings: [] });

  const articles = candidates.map((c) => prepareArticle(c, ctx));

  const existing = readSyncedWriting();
  const slugCount = new Map();
  for (const a of articles) slugCount.set(a.slug, (slugCount.get(a.slug) ?? 0) + 1);
  for (const a of articles) {
    if (slugCount.get(a.slug) > 1) a.errors.push(`slug「${a.slug}」与另一篇待发布文章重复`);
    const ex = existing.get(a.slug);
    if (ex && !ex.synced) a.errors.push(`slug「${a.slug}」与站内手写文章冲突`);
    if (ex && ex.synced && ex.sourceId !== a.sourceId) a.errors.push(`slug「${a.slug}」已被另一篇同步文章占用`);
  }

  const keepIds = new Set(articles.map((a) => a.sourceId)); // 被阻止的文章保留线上旧版本，不删除
  // 只有本次真正发布的文章才能被 [[wikilink]] 链接到
  const publishedByName = new Map(
    articles.filter((a) => !a.errors.length && !a.findings.length).map((a) => [path.basename(a.sourceFile, ".md"), a.slug]),
  );
  for (const a of articles) a.output = resolveWikilinks(a.output, publishedByName);
  for (const a of articles) {
    if (a.errors.length || a.findings.length) {
      plan.blocked.push({ kind: "文章", source: a.sourceRel, slug: a.slug, reasons: a.errors, findings: a.findings, warnings: a.warnings });
      continue;
    }
    const target = path.join(REPO, WRITING_OUT, `${a.slug}.md`);
    const changesBefore = plan.adds.length + plan.updates.length + plan.deletes.length;
    addWrite(plan, target, Buffer.from(a.output, "utf8"), `文章《${a.title}》 ← ${a.sourceRel}`);
    const imgDir = path.join(REPO, IMAGES_OUT, a.slug);
    const wanted = new Set();
    for (const img of a.images) {
      const dest = path.join(imgDir, img.name);
      wanted.add(dest);
      addWrite(plan, dest, fs.readFileSync(img.src), `图片 ← ${path.relative(ctx.source, img.src)}`);
    }
    for (const f of walk(imgDir, () => true)) if (!wanted.has(f)) plan.deletes.push({ path: f, note: "文章不再引用的图片" });
    const changed = plan.adds.length + plan.updates.length + plan.deletes.length > changesBefore;
    if (a.warnings.length) plan.warnings.push({ source: a.sourceRel, warnings: a.warnings, changed });
    plan.published.push({ title: a.title, slug: a.slug, source: a.sourceRel, images: a.images.length });
  }
  for (const [slug, ex] of existing) {
    if (ctx.onlyFile) break; // 只看单篇时不推断删除
    if (!ex.synced || keepIds.has(ex.sourceId)) continue;
    plan.deletes.push({ path: ex.file, note: "源文章已删除或不再 publish: true" });
    for (const f of walk(path.join(REPO, IMAGES_OUT, slug), () => true)) plan.deletes.push({ path: f, note: "随文章删除" });
  }
}

// ---------- 资讯 ----------
const NEWS_FIELDS = ["title", "summary", "url", "insight"];

function planNews(ctx, plan) {
  if (!fs.existsSync(ctx.newsSource)) {
    plan.newsNote = `未找到资讯导出目录（资讯脚本尚未产出，跳过）：${ctx.newsSource}`;
    return;
  }
  const files = walk(ctx.newsSource, (f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(path.basename(f)));
  plan.newsNote = `资讯导出目录：${ctx.newsSource}，共 ${files.length} 个日文件`;
  for (const file of files) {
    const date = path.basename(file, ".json");
    const reasons = [];
    const findings = [];
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e) {
      plan.blocked.push({ kind: "资讯", source: path.basename(file), reasons: [`JSON 解析失败：${e.message}`], findings: [] });
      continue;
    }
    if (data.date !== date) reasons.push(`date 字段（${data.date}）与文件名不一致`);
    const items = Array.isArray(data.items) ? data.items : [];
    if (items.length === 0) reasons.push("items 为空");
    const clean = items.map((item, i) => {
      const out = {};
      for (const k of NEWS_FIELDS) {
        const v = typeof item?.[k] === "string" ? item[k].trim() : "";
        if (!v && k !== "insight") reasons.push(`第 ${i + 1} 条缺少 ${k}`);
        if (!v) continue; // 没有洞察就不写这个字段，绝不补编
        out[k] = v;
        findings.push(...ctx.scanner.scanText(v, `第 ${i + 1} 条.${k}`).map((f) => ({ ...f, line: null })));
      }
      if (out.url && !/^https?:\/\//i.test(out.url)) reasons.push(`第 ${i + 1} 条 url 不是 http(s)`);
      if (/example\.(com|org|net)/i.test(out.url ?? "") || /【示例】/.test(`${out.title}${out.summary}${out.insight ?? ""}`))
        reasons.push(`第 ${i + 1} 条是示例数据，禁止发布`);
      return out; // 只保留公开字段：score / score_detail 等全部丢弃
    });
    // 可选的一句话提炼：校验长度并同样做敏感扫描；没有就不写，页面会用第一条标题兜底
    const headline = typeof data.headline === "string" ? data.headline.trim() : "";
    if (headline) {
      if ([...headline].length > 80) reasons.push("headline 超过 80 字");
      findings.push(...ctx.scanner.scanText(headline, "headline").map((f) => ({ ...f, line: null })));
    }
    if (reasons.length || findings.length) {
      plan.blocked.push({ kind: "资讯", source: path.basename(file), reasons, findings });
      continue;
    }
    const output = `${JSON.stringify({ date, ...(typeof data.title === "string" ? { title: data.title } : {}), ...(headline ? { headline } : {}), items: clean }, null, 2)}\n`;
    addWrite(plan, path.join(REPO, NEWS_OUT, `${date}.json`), Buffer.from(output, "utf8"), `资讯 ${date}（${clean.length} 条，已丢弃评分字段）`);
  }
}

// ---------- 计划 / 应用 ----------
function addWrite(plan, target, content, note) {
  if (!fs.existsSync(target)) plan.adds.push({ path: target, content, note });
  else if (sha(fs.readFileSync(target)) !== sha(content)) plan.updates.push({ path: target, content, note });
  else plan.unchanged.push({ path: target, note });
}

function printFindings(findings) {
  for (const f of findings) console.log(`      - [${f.label}] ${f.where}${f.line ? ` 第 ${f.line} 行` : ""}：${f.snippet}`);
}

function report(plan, ctx) {
  console.log(`\n== Obsidian → 网站同步（${ctx.apply ? "APPLY" : ctx.preview ? "PREVIEW，只写工作区、不提交" : "DRY-RUN，不写入任何文件"}）==`);
  console.log(`仓库：${REPO}`);
  console.log(`文章来源（只读）：${ctx.source}`);
  console.log(`敏感规则：内置 ${ctx.scanner.rules.filter((r) => !r.custom).length} 条 + 自定义 ${ctx.scanner.rules.filter((r) => r.custom).length} 条；配置文件：${ctx.scanner.configFiles.map(rel).join("、") || "无"}`);
  if (ctx.writing) console.log(`扫描 .md：${plan.writingScanned} 个；publish: true：${plan.writingCandidates} 个`);
  if (ctx.news) console.log(plan.newsNote);
  const list = (title, items, mark) => {
    console.log(`\n${title}（${items.length}）`);
    for (const it of items) console.log(`  ${mark} ${rel(it.path)}${it.note ? `   # ${it.note}` : ""}`);
  };
  list("将新增", plan.adds, "+");
  list("将更新", plan.updates, "~");
  list("将删除", plan.deletes, "-");
  console.log(`\n无变化（${plan.unchanged.length}）`);
  console.log(`\n被阻止发布（${plan.blocked.length}）`);
  for (const b of plan.blocked) {
    console.log(`  ✖ [${b.kind}] ${b.source}${b.slug ? ` → /writing/${b.slug}/` : ""}`);
    for (const r of b.reasons) console.log(`      - ${r}`);
    if (b.findings.length) {
      console.log(`      敏感信息命中 ${b.findings.length} 处（已脱敏显示）：`);
      printFindings(b.findings);
    }
  }
  if (plan.warnings.length) {
    // 日常 --apply 只展开本次有改动文章的提醒；未改动文章的既有提醒（如微信图床）每天重复，只给计数。dry-run 仍全部列出。
    const shown = ctx.apply ? plan.warnings.filter((w) => w.changed !== false) : plan.warnings;
    const hidden = plan.warnings.length - shown.length;
    console.log(`\n提醒`);
    for (const w of shown) for (const msg of w.warnings) console.log(`  ! ${w.source}：${msg}`);
    if (hidden) console.log(`  （另有 ${hidden} 篇未改动文章的既有提醒，如微信图床防盗链，未展开；不带 --apply 运行可查看全部）`);
  }
}

function git(args, opts = {}) {
  return execFileSync("git", args, { cwd: REPO, encoding: "utf8", ...opts });
}

function apply(plan, ctx) {
  const dirty = git(["status", "--porcelain", "--", ...MANAGED_PATHS]).trim();
  if (dirty) fail(`同步管理的目录里有未提交的改动，先处理再 --apply：\n${dirty}`);
  for (const w of [...plan.adds, ...plan.updates]) {
    fs.mkdirSync(path.dirname(w.path), { recursive: true });
    fs.writeFileSync(w.path, w.content);
  }
  for (const d of plan.deletes) fs.rmSync(d.path, { force: true });
  mark("写入文件");
  git(["add", "-A", "--", ...MANAGED_PATHS]);
  const staged = git(["diff", "--cached", "--name-only", "--", ...MANAGED_PATHS]).trim();
  if (!staged) {
    console.log("\n没有需要提交的变化。");
    mark("git 检查");
    return;
  }
  const stamp = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
  const msg = `sync: 新增 ${plan.adds.length} / 更新 ${plan.updates.length} / 删除 ${plan.deletes.length}（${stamp} UTC+8）`;
  git(["commit", "-m", msg, "--", ...MANAGED_PATHS], { stdio: ["ignore", "pipe", "pipe"] });
  console.log(`\n✔ 已在本地提交：${git(["log", "-1", "--format=%h %s"]).trim()}`);
  mark("git 提交");
  if (ctx.push) {
    if (process.env.WJC_SYNC_ALLOW_PUSH !== "1") fail("拒绝 push：需要同时设置环境变量 WJC_SYNC_ALLOW_PUSH=1。本地提交已保留。");
    git(["push", "origin", "HEAD:main"], { stdio: "inherit" });
    console.log("✔ 已 push 到 origin/main");
    mark("git push");
  } else {
    console.log("未 push（push 需要 --push 且 WJC_SYNC_ALLOW_PUSH=1）。");
  }
}

// ---------- 审计模式：扫描整个来源目录的敏感信息，不涉及发布 ----------
function scanAll(ctx) {
  const files = walk(ctx.source, (f) => f.toLowerCase().endsWith(".md") || IMAGE_EXT.has(path.extname(f).toLowerCase()));
  const byRule = new Map();
  let hitFiles = 0;
  console.log(`\n== 敏感信息审计（只读，不发布）==\n来源：${ctx.source}\n文件：${files.length} 个（.md 正文 + 图片文件名）`);
  for (const file of files) {
    const r = path.relative(ctx.source, file);
    const findings = file.toLowerCase().endsWith(".md")
      ? [...ctx.scanner.scanText(fs.readFileSync(file, "utf8"), "正文/frontmatter"), ...ctx.scanner.scanText(r, "文件名").map((f) => ({ ...f, line: null }))]
      : ctx.scanner.scanText(r, "图片文件名").map((f) => ({ ...f, line: null }));
    if (!findings.length) continue;
    hitFiles++;
    console.log(`  ✖ ${r}（${findings.length} 处）`);
    printFindings(findings);
    for (const f of findings) byRule.set(f.label, (byRule.get(f.label) ?? 0) + 1);
  }
  console.log(`\n命中文件 ${hitFiles} 个；按类型：${[...byRule].map(([k, v]) => `${k} ${v}`).join("，") || "无"}`);
}

// ---------- main ----------
const args = parseArgs(process.argv.slice(2));
mark("启动与参数");
if (!fs.existsSync(args.source)) fail(`文章来源目录不存在：${args.source}`);
if (args.only) {
  const real = fs.existsSync(args.only) ? fs.realpathSync(args.only) : null;
  if (!real || !real.toLowerCase().endsWith(".md")) fail(`--only 文件不存在或不是 .md：${args.only}`);
  if (!isInside(real, fs.realpathSync(args.source))) fail(`--only 文件不在可同步目录内：${args.only}`);
  args.onlyFile = real;
}
// 统一用真实路径（macOS 上 /tmp → /private/tmp 等符号链接），保证「是否在可同步目录内」判断准确
args.source = fs.realpathSync(args.source);
if (fs.existsSync(args.vault)) args.vault = fs.realpathSync(args.vault);
mark("访问 Obsidian 目录");
const ctx = {
  ...args,
  sourceReal: args.source,
  scanner: loadScanner(SCRIPTS_DIR),
};
mark("加载敏感规则");
if (args.scanAll) {
  scanAll(ctx);
  process.exit(0);
}
ctx.imageIndex = buildImageIndex(args.source);
mark("读取文章来源");
const plan = { adds: [], updates: [], deletes: [], unchanged: [], blocked: [], warnings: [], published: [] };
if (args.writing) planWriting(ctx, plan);
mark("文章转换与敏感扫描");
if (args.news) planNews(ctx, plan);
mark("资讯");
report(plan, ctx);
if (args.preview) {
  for (const w of [...plan.adds, ...plan.updates]) {
    fs.mkdirSync(path.dirname(w.path), { recursive: true });
    fs.writeFileSync(w.path, w.content);
  }
  mark("写入预览");
  printTimings();
  console.log(`\n✔ 预览：已写入工作区 ${plan.adds.length + plan.updates.length} 个文件（未删除、未提交、未 push）。撤回：git checkout / git clean 这些文件。`);
  process.exit(plan.blocked.length ? 3 : 0);
}
if (args.apply) apply(plan, ctx);
else console.log("\n（dry-run：未写入任何文件。确认无误后加 --apply 写入并本地提交。）");
printTimings();
process.exit(plan.blocked.length ? 3 : 0);
