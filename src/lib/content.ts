import { getCollection, type CollectionEntry } from "astro:content";

export type WritingEntry = CollectionEntry<"writing">;
export type NewsEntry = CollectionEntry<"news">;

export const SITE_URL = "https://www.wujunchi.com";

/** 列表展示与 RSS 用的日期：有更新日期用更新日期。 */
export const displayDate = (entry: WritingEntry) => entry.data.updated ?? entry.data.date;

export const writingUrl = (entry: WritingEntry) => `/writing/${entry.id}/`;
export const newsUrl = (entry: NewsEntry) => `/news/${entry.data.date}/`;

export async function getWriting(): Promise<WritingEntry[]> {
  const entries = await getCollection("writing", ({ data }) => !data.draft);
  return entries.sort((a, b) => displayDate(b).getTime() - displayDate(a).getTime());
}

export async function getNews(): Promise<NewsEntry[]> {
  const entries = await getCollection("news");
  return entries.sort((a, b) => b.data.date.localeCompare(a.data.date));
}

/** 2023.08.24 */
export function dotDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}.${m}.${d}`;
}

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export const tagLine = (tags: string[]) => tags.join(" · ");

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
