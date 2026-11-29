// 构建后图片优化：把 dist 里 HTML 引用的本地 PNG/JPG 转成限宽 WebP（内容哈希文件名，可长缓存），
// 并给 <img> 补 width/height、loading="lazy"、decoding="async"。
// 只改构建产物 dist/，不动 public/ 原图，所以每天同步进来的新图也会在 Vercel 构建时自动优化。
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const MAX_WIDTH = 1600; // 正文栏宽约 700px，1600 覆盖 2x 屏
const QUALITY = 78;
const OUT_DIR = "_img";
const CACHE_DIR = "node_modules/.cache/wjc-img";
const RASTER = /\.(png|jpe?g)$/i;

async function walk(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (e.name.endsWith(".html")) out.push(p);
  }
  return out;
}

const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`, "i"))?.[1];

export default function optimizeImages() {
  return {
    name: "wjc-optimize-images",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const dist = fileURLToPath(dir);
        const cacheDir = path.resolve(CACHE_DIR);
        await fs.mkdir(path.join(dist, OUT_DIR), { recursive: true });
        await fs.mkdir(cacheDir, { recursive: true });
        const done = new Map(); // src -> { src, width, height } | null
        let before = 0, after = 0, converted = 0, failed = 0;

        async function optimize(src) {
          if (done.has(src)) return done.get(src);
          let result = null;
          try {
            const file = path.join(dist, decodeURI(src.split(/[?#]/)[0]));
            const input = await fs.readFile(file);
            const hash = createHash("sha1").update(input).update(`${MAX_WIDTH}:${QUALITY}`).digest("hex").slice(0, 12);
            const base = path.basename(file).replace(RASTER, "").replace(/[^\w.-]+/g, "-").slice(0, 60);
            const name = `${base}.${hash}.webp`;
            const cached = path.join(cacheDir, name);
            let webp;
            try { webp = await fs.readFile(cached); } catch {
              webp = await sharp(input).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true }).webp({ quality: QUALITY, effort: 4 }).toBuffer();
              await fs.writeFile(cached, webp);
            }
            const meta = await sharp(webp).metadata();
            before += input.length;
            if (webp.length < input.length) {
              await fs.writeFile(path.join(dist, OUT_DIR, name), webp);
              after += webp.length; converted++;
              result = { src: `/${OUT_DIR}/${name}`, width: meta.width, height: meta.height };
            } else {
              const m = await sharp(input).metadata();
              after += input.length;
              result = { src, width: m.width, height: m.height };
            }
          } catch (err) {
            failed++;
            logger.warn(`跳过 ${src}: ${err.message}`);
          }
          done.set(src, result);
          return result;
        }

        for (const html of await walk(dist)) {
          const text = await fs.readFile(html, "utf8");
          const tags = [...new Set(text.match(/<img\b[^>]*>/gi) ?? [])];
          if (!tags.length) continue;
          let next = text;
          for (const tag of tags) {
            const src = attr(tag, "src");
            if (!src || !src.startsWith("/") || src.startsWith("//") || !RASTER.test(src.split(/[?#]/)[0])) continue;
            const r = await optimize(src);
            if (!r) continue;
            let t = tag.replace(/\ssrc="[^"]*"/i, ` src="${r.src}"`);
            const extra = [];
            if (!attr(tag, "width") && !attr(tag, "height")) extra.push(`width="${r.width}"`, `height="${r.height}"`);
            if (!attr(tag, "loading")) extra.push(`loading="lazy"`);
            if (!attr(tag, "decoding")) extra.push(`decoding="async"`);
            if (extra.length) t = t.replace(/\s*\/?>$/, (end) => ` ${extra.join(" ")}${end.includes("/") ? " />" : ">"}`);
            next = next.split(tag).join(t);
          }
          if (next !== text) await fs.writeFile(html, next);
        }
        const mb = (n) => (n / 1048576).toFixed(1) + "MB";
        logger.info(`图片优化：${done.size} 张，转 WebP ${converted} 张，${mb(before)} → ${mb(after)}${failed ? `，失败 ${failed}` : ""}`);
      },
    },
  };
}
