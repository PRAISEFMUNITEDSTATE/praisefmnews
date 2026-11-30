import type { NewsArticle, NewsCategory } from "../src/types.ts";

type Snapshot = { fetchedAt: string; articles: NewsArticle[] };
export type SnapshotResult = { snapshot: Snapshot; mode: "github" | "cached" | "bundled"; stale: boolean };
const endpoint = "https://raw.githubusercontent.com/PRAISEFMUNITEDSTATE/praisefmnews/news-data/serpapi.json";
const categories = new Set<Exclude<NewsCategory, "All">>(["U.S. News", "Politics", "Business", "Technology", "Sports", "Culture", "Christian News"]);
let lastGood: Snapshot | null = null;
const maxBytes = 512_000;

function https(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 4000) return false;
  try { const u = new URL(value); return u.protocol === "https:" && !u.username && !u.password && !u.port; } catch { return false; }
}
export function validateSnapshot(value: unknown, now = Date.now()): Snapshot {
  if (!value || typeof value !== "object") throw new Error("Invalid snapshot");
  const v = value as Record<string, unknown>;
  if (typeof v.fetchedAt !== "string" || !Number.isFinite(Date.parse(v.fetchedAt)) || Date.parse(v.fetchedAt) > now + 300_000 || !Array.isArray(v.articles) || v.articles.length > 100) throw new Error("Invalid snapshot metadata");
  const articles: NewsArticle[] = [];
  for (const raw of v.articles) {
    if (!raw || typeof raw !== "object") continue;
    const a = raw as Record<string, unknown>;
    if (typeof a.id !== "string" || !/^pfm_[a-z0-9]+$/.test(a.id) || typeof a.title !== "string" || !a.title.trim() || a.title.length > 1000 || typeof a.source !== "string" || !a.source.trim() || a.source.length > 300 || typeof a.summary !== "string" || a.summary.length > 1000 || !https(a.link) || !https(a.imageUrl) || typeof a.publishedAt !== "string" || !Number.isFinite(Date.parse(a.publishedAt)) || Date.parse(a.publishedAt) > now + 300_000 || now - Date.parse(a.publishedAt) > 7 * 86400000 || typeof a.category !== "string" || !categories.has(a.category as Exclude<NewsCategory, "All">)) continue;
    articles.push({ id: a.id, title: a.title, source: a.source, summary: a.summary, link: a.link, imageUrl: a.imageUrl, category: a.category as Exclude<NewsCategory, "All">, publishedAt: a.publishedAt, readTimeMin: typeof a.readTimeMin === "number" && a.readTimeMin >= 1 && a.readTimeMin <= 8 ? a.readTimeMin : 1 });
  }
  if (!articles.length) throw new Error("No valid recent articles");
  return { fetchedAt: v.fetchedAt, articles };
}

export async function loadSerpapiSnapshot(bundled: Snapshot): Promise<SnapshotResult> {
  let mode: SnapshotResult["mode"] = "bundled";
  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(3500), redirect: "error", headers: { Accept: "application/json" } });
    if (!response.ok || !response.body) throw new Error("Snapshot unavailable");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let body = "", size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw new Error("Snapshot too large");
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
    } finally { await reader.cancel().catch(() => {}); }
    const next = validateSnapshot(JSON.parse(body));
    if (!lastGood || Date.parse(next.fetchedAt) >= Date.parse(lastGood.fetchedAt)) lastGood = next;
    mode = "github";
  } catch { if (lastGood) mode = "cached"; }
  const snapshot = lastGood && (Date.parse(lastGood.fetchedAt) >= (Date.parse(bundled.fetchedAt) || 0)) ? lastGood : bundled;
  if (snapshot === bundled) mode = "bundled";
  return { snapshot, mode, stale: !Number.isFinite(Date.parse(snapshot.fetchedAt)) || Date.now() - Date.parse(snapshot.fetchedAt) > 8 * 3600000 };
}
