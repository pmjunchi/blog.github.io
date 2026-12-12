import { displayDate, getNews, getWriting, isoDate, newsHeadline, newsUrl, writingUrl } from "../lib/content";

export interface SearchEntry {
  type: "文章" | "资讯";
  date: string;
  title: string;
  url: string;
  keywords: string;
}

export async function GET() {
  const [writing, news] = await Promise.all([getWriting(), getNews()]);
  // 只收录公开元数据，不包含文章全文和同步标识。
  const index: SearchEntry[] = [
    ...writing.map((entry): SearchEntry => ({
      type: "文章",
      date: isoDate(displayDate(entry)),
      title: entry.data.title,
      url: writingUrl(entry),
      keywords: [...entry.data.tags, entry.data.excerpt, entry.data.description].join(" "),
    })),
    ...news.map((day): SearchEntry => ({
      type: "资讯",
      date: day.data.date,
      title: newsHeadline(day),
      url: newsUrl(day),
      keywords: [day.data.title, ...day.data.items.map((item) => item.title)].join(" "),
    })),
  ];
  return Response.json(index.sort((a, b) => b.date.localeCompare(a.date)));
}
