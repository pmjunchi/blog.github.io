import { getNews, getWriting, newsUrl, SITE_URL, writingUrl } from "../lib/content";

export async function GET() {
  const [writing, news] = await Promise.all([getWriting(), getNews()]);
  const paths = [
    "/",
    "/writing/",
    ...writing.map(writingUrl),
    "/news/",
    ...news.map(newsUrl),
    "/about/",
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((path) => `  <url><loc>${SITE_URL}${path}</loc></url>`).join("\n")}
</urlset>
`;
  return new Response(body, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
