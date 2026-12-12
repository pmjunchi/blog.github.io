// 与 sync-obsidian.mjs 使用相同的文件读取方式。后台 shell 的通配符可能在
// 无法列目录时返回零个匹配，导致同步器误以为没有资讯。
import { copyFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

function stageNews(source, stage) {
  let count = 0;
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (!entry.isFile() || !/^\d{4}-\d{2}-\d{2}\.json$/.test(entry.name)) continue;
    copyFileSync(join(source, entry.name), join(stage, entry.name));
    count++;
  }
  console.log(`site-sync: 已读取 ${count} 份资讯导出。`);
}

// 与文章同步器一样忽略隐藏文件和符号链接，防止空目录触发文章清理。
function hasArticle(source) {
  return readdirSync(source, { withFileTypes: true }).some((entry) => {
    if (entry.name.startsWith(".")) return false;
    if (entry.isDirectory()) return hasArticle(join(source, entry.name));
    return entry.isFile() && /\.md$/i.test(entry.name);
  });
}

const [kind, source, stage] = process.argv.slice(2);
try {
  if (kind === "news") {
    stageNews(source, stage);
  } else if (kind === "writing") {
    if (!hasArticle(source)) throw new Error("未找到文章");
  } else {
    throw new Error("未知来源");
  }
} catch (error) {
  const label = kind === "news" ? "资讯导出" : "公众号";
  console.error(`site-sync: ${label}目录读取失败（${error.code || error.message}）。`);
  process.exitCode = 1;
}
