const body = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0"><channel>
  <title>吴俊驰的博客</title>
  <link>https://www.wujunchi.com/</link>
  <description>关于产品、AI 与个体成长的长期思考。</description>
  <language>zh-CN</language>
  <item>
    <title>打造最好的产品</title>
    <link>https://www.wujunchi.com/writing/build-the-best-product/</link>
    <guid>https://www.wujunchi.com/writing/build-the-best-product/</guid>
    <pubDate>Thu, 24 Aug 2023 00:00:00 GMT</pubDate>
    <description>从 2019 年的一句话开始，经过十四次认知迭代，重新回答什么是好产品。</description>
  </item>
</channel></rss>`;

export function GET() {
  return new Response(body, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}
