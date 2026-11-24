import { displayDate, escapeXml, getWriting, SITE_URL, writingUrl } from "../lib/content";

export async function GET() {
  const entries = await getWriting();
  const items = entries
    .map((entry) => {
      const link = `${SITE_URL}${writingUrl(entry)}`;
      return `  <item>
    <title>${escapeXml(entry.data.title)}</title>
    <link>${link}</link>
    <guid>${link}</guid>
    <pubDate>${displayDate(entry).toUTCString()}</pubDate>
    <description>${escapeXml(entry.data.description)}</description>
  </item>`;
    })
    .join("\n");

  const body = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0"><channel>
  <title>吴俊驰的博客</title>
  <link>${SITE_URL}/</link>
  <description>关于产品、AI 与个体成长的长期思考。</description>
  <language>zh-CN</language>
${items}
</channel></rss>`;

  return new Response(body, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}
