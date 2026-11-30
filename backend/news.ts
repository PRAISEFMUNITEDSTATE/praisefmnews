import "dotenv/config";
import { serpapiSnapshot } from "./serpapi-snapshot.ts";
import { loadSerpapiSnapshot } from "./serpapi-remote.ts";
import express from "express";
import type { Request, Response } from "express";
import Parser from "rss-parser";
import { GoogleGenAI } from "@google/genai";
import type {
  GroundingSource,
  NewsArticle,
  NewsCategory,
  NewsInitPayload,
  SortOption,
  TimeRangeFilter,
} from "../src/types.ts";

const REFRESH_INTERVAL_MS = 300_000;

type ArticleCategory = Exclude<NewsCategory, "All">;

interface FeedSource {
  url: string;
  defaultCategory: ArticleCategory;
  sourceFallback: string;
  isGoogleNews?: boolean;
}

const FEED_SOURCES: FeedSource[] = [
  { url: "https://news.google.com/rss/search?q=Christian+church+faith+United+States&hl=en-US&gl=US&ceid=US:en", defaultCategory: "Christian News", sourceFallback: "Christian News", isGoogleNews: true },
  {
    url: "https://news.google.com/rss/headlines/section/geo/United%20States?hl=en-US&gl=US&ceid=US:en",
    defaultCategory: "U.S. News",
    sourceFallback: "U.S. Headlines",
    isGoogleNews: true,
  },
  {
    url: "https://news.google.com/rss/headlines/section/topic/NATION?hl=en-US&gl=US&ceid=US:en",
    defaultCategory: "U.S. News",
    sourceFallback: "U.S. Nation",
    isGoogleNews: true,
  },
  {
    url: "https://feeds.npr.org/1003/rss.xml",
    defaultCategory: "U.S. News",
    sourceFallback: "NPR",
  },
  {
    url: "https://feeds.npr.org/1014/rss.xml",
    defaultCategory: "Politics",
    sourceFallback: "NPR Politics",
  },
  {
    url: "https://rss.nytimes.com/services/xml/rss/nyt/US.xml",
    defaultCategory: "U.S. News",
    sourceFallback: "The New York Times",
  },
  {
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Politics.xml",
    defaultCategory: "Politics",
    sourceFallback: "NYT Politics",
  },
  {
    url: "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en",
    defaultCategory: "Business",
    sourceFallback: "U.S. Business",
    isGoogleNews: true,
  },
  {
    url: "https://feeds.npr.org/1006/rss.xml",
    defaultCategory: "Business",
    sourceFallback: "NPR Business",
  },
  {
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml",
    defaultCategory: "Business",
    sourceFallback: "NYT Business",
  },
  {
    url: "https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-US&gl=US&ceid=US:en",
    defaultCategory: "Technology",
    sourceFallback: "U.S. Tech",
    isGoogleNews: true,
  },
  {
    url: "https://news.google.com/rss/headlines/section/topic/SPORTS?hl=en-US&gl=US&ceid=US:en",
    defaultCategory: "Sports",
    sourceFallback: "U.S. Sports",
    isGoogleNews: true,
  },
  {
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Sports.xml",
    defaultCategory: "Sports",
    sourceFallback: "NYT Sports",
  },
  {
    url: "https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=en-US&gl=US&ceid=US:en",
    defaultCategory: "Culture",
    sourceFallback: "U.S. Culture",
    isGoogleNews: true,
  },
];

// Optional official science/technology source. Enable only after reviewing media rights.
if (process.env.ENABLE_NASA_FEED === "true") {
  FEED_SOURCES.push({ url: "https://www.nasa.gov/news-release/feed/", defaultCategory: "Technology", sourceFallback: "NASA" });
}

interface CustomRssItem {
  guid?: string;
  id?: string;
  title?: string;
  link?: string;
  pubDate?: string;
  isoDate?: string;
  content?: string;
  contentSnippet?: string;
  summary?: string;
  description?: string;
  enclosure?: { url?: string; type?: string };
  mediaContent?: unknown;
  mediaThumbnail?: unknown;
  mediaGroup?: unknown;
  encodedContent?: string;
  source?: string | { _?: string };
}

const parser = new Parser<Record<string, unknown>, CustomRssItem>({
  timeout: 7000,
  headers: {
    "User-Agent": "PraiseFMNews/1.0 (+https://praisefmnews.com)",
    Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
  },
  customFields: {
    item: [
      ["media:content", "mediaContent", { keepArray: true }],
      ["media:thumbnail", "mediaThumbnail", { keepArray: true }],
      ["media:group", "mediaGroup", { keepArray: true }],
      ["content:encoded", "encodedContent"],
      ["description", "description"],
      ["source", "source"],
    ],
  },
});

const articleMap = new Map<string, NewsArticle>();
let sortedArticles: NewsArticle[] = [];
let lastUpdatedIso = "";
let lastAttempt = 0;
let feedStatus = { total: FEED_SOURCES.length, successful: 0, failed: 0 };
let refreshPromise: Promise<NewsArticle[]> | null = null;
let serpapiReport = { fetchedAt: "", available: 0, added: 0, enriched: 0, mode: "bundled", stale: true };
let photoFeedReport: Array<{ feed: string; url: string; successful: boolean; articles: number; withImage: number }> = [];

function photoCoverage(articles: NewsArticle[]) {
  const groups = new Map<string, { source: string; articles: number; withImage: number }>();
  for (const article of articles) {
    const row = groups.get(article.source) || { source: article.source, articles: 0, withImage: 0 };
    row.articles++;
    if (article.imageUrl) row.withImage++;
    groups.set(article.source, row);
  }
  return Array.from(groups.values()).map(row => ({ ...row, withoutImage: row.articles - row.withImage,
    coveragePercent: Math.round(1000 * row.withImage / row.articles) / 10 }))
    .sort((a, b) => b.withoutImage - a.withoutImage || a.source.localeCompare(b.source));
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_match, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    });
}

function cleanHtml(raw: string | undefined): string {
  if (!raw) return "";
  const withoutScripts = raw.replace(/<script[\s\S]*?<\/script>/gi, " ");
  const withoutTags = withoutScripts.replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, " ").trim();
}

// Only HTTPS image addresses; no image proxy or fabricated photographs.
function safeImageUrl(raw: unknown, base?: string): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const value = decodeHtmlEntities(raw.trim());
    if (!/^https:\/\//i.test(value) && !(base && !base.includes("news.google.com/") && /^(?:\/|\.\.?\/)/.test(value))) return null;
    const url = new URL(value, base);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    if (/\.(svg|mp4|mp3|m4a|mov|webm|pdf|ico|xml)(?:$|[?#])/i.test(url.pathname)) return null;
    if (/(?:1x1|tracking[-_]?pixel|\/pixel[./]|\/favicon[./]|\/logo[./]|\/placeholder[./])/i.test(url.pathname)) return null;
    return url.href;
  } catch { return null; }
}

function mediaImages(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(mediaImages);
  if (!value || typeof value !== "object") return [];
  const node = value as Record<string, unknown>;
  const attrs = (node.$ || node) as Record<string, unknown>;
  const medium = String(attrs.medium || "").toLowerCase();
  const type = String(attrs.type || "").toLowerCase();
  const width = Number(attrs.width || 0);
  const height = Number(attrs.height || 0);
  const result: string[] = [];
  if ((!medium || medium === "image") && (!type || type.startsWith("image/")) &&
      (!width || width >= 100) && (!height || height >= 75) && typeof attrs.url === "string") {
    result.push(attrs.url);
  }
  for (const key of ["media:content", "media:thumbnail", "media:group"]) {
    result.push(...mediaImages(node[key]));
  }
  return result;
}

function htmlAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  for (const match of tag.matchAll(pattern)) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return attrs;
}

function srcsetCandidates(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(",").map(entry => {
    const [url, size] = entry.trim().split(/\s+/);
    return { url, weight: parseFloat(size || "0") || 0 };
  }).filter(entry => entry.url).sort((a, b) => b.weight - a.weight).map(entry => entry.url);
}

function extractImageUrl(item: CustomRssItem): string | null {
  const candidates: unknown[] = [
    ...mediaImages(item.mediaContent),
    ...mediaImages(item.mediaGroup),
    ...(item.enclosure?.type?.startsWith("image/") || (!item.enclosure?.type && /\.(?:jpe?g|png|webp|avif|gif)(?:[?#]|$)/i.test(item.enclosure?.url || "")) ? [item.enclosure?.url] : []),
    ...mediaImages(item.mediaThumbnail),
  ];
  for (const html of [item.encodedContent, item.content, item.description, item.summary]) {
    if (typeof html !== "string") continue;
    for (const tag of html.match(/<img\b[^>]*>/gi) || []) {
      const attrs = htmlAttributes(tag);
      if ((attrs.width && Number(attrs.width) < 100) || (attrs.height && Number(attrs.height) < 75)) continue;
      candidates.push(attrs["data-src"], attrs["data-original"],
        ...srcsetCandidates(attrs["data-srcset"]), ...srcsetCandidates(attrs.srcset), attrs.src);
    }
  }
  for (const candidate of candidates) {
    const url = safeImageUrl(candidate, item.link);
    if (url) return url;
  }
  return null;
}

// Optional metadata lookup, only for explicitly authorized publisher hosts.
// No Google News redirect decoding, no following redirects, no open proxy.
const KNOWN_PHOTO_HOSTS = new Set(["www.nytimes.com", "nytimes.com", "www.npr.org", "npr.org"]);
const photoCache = new Map<string, { url: string | null; expires: number }>();
function permittedPhotoPage(link: string): boolean {
  try {
    const u = new URL(link);
    const authorized = (process.env.PHOTO_METADATA_HOSTS || "").toLowerCase().split(",").map(h => h.trim());
    return u.protocol === "https:" && !u.port && !u.username && !u.password &&
      KNOWN_PHOTO_HOSTS.has(u.hostname) && authorized.includes(u.hostname);
  } catch { return false; }
}

function imageFromMetadata(html: string, page: string): string | null {
  const images = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const attrs = htmlAttributes(tag);
    const key = (attrs.property || attrs.name || "").toLowerCase();
    if (attrs.content && !images.has(key)) images.set(key, attrs.content);
  }
  for (const key of ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"]) {
    const url = safeImageUrl(images.get(key), page);
    if (url) return url;
  }
  return null;
}

async function fetchArticleImage(link: string): Promise<string | null> {
  if (!permittedPhotoPage(link)) return null;
  const cached = photoCache.get(link);
  if (cached && cached.expires > Date.now()) return cached.url;
  let image: string | null = null;
  try {
    const response = await fetch(link, {
      redirect: "error", signal: AbortSignal.timeout(2200),
      headers: { Accept: "text/html", "User-Agent": "PraiseFMNews/2.1 (+https://praisefmnews.vercel.app)" },
    });
    if (response.ok && response.headers.get("content-type")?.includes("text/html") && response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let html = ""; let bytes = 0;
      try {
        while (bytes < 262144) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = value.subarray(0, 262144 - bytes);
          bytes += chunk.byteLength;
          html += decoder.decode(chunk, { stream: true });
          if (/<\/head\s*>/i.test(html)) break;
        }
        image = imageFromMetadata(html, link);
      } finally { await reader.cancel().catch(() => {}); }
    } else { await response.body?.cancel(); }
  } catch { /* Metadata is optional: never block delivery of RSS news. */ }
  if (photoCache.size >= 500) photoCache.delete(photoCache.keys().next().value!);
  photoCache.set(link, { url: image, expires: Date.now() + (image ? 43200000 : 1800000) });
  return image;
}

function photoMatchKey(article: NewsArticle): string {
  const source = normalizeText(article.source).replace(/[^a-z0-9 ]/g, "").trim();
  const canonical = /^(the new york times|nyt (politics|business|sports))$/.test(source) ? "nyt" :
    /^npr( politics| business)?$/.test(source) ? "npr" : source;
  return canonical + "::" + normalizeText(article.title).replace(/[^a-z0-9]+/g, " ").trim();
}

async function enrichArticleImages(articles: NewsArticle[]): Promise<void> {
  const directImages = new Map<string, string>();
  const direct = articles.filter(a => {
    try { return KNOWN_PHOTO_HOSTS.has(new URL(a.link).hostname); } catch { return false; }
  });
  // At most six metadata requests in parallel, and only when opted in.
  const eligible = direct.filter(a => !a.imageUrl && permittedPhotoPage(a.link))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const unique = Array.from(new Map(eligible.map(a => [a.link, a])).values());
  const pending = unique.filter(a => !photoCache.has(a.link) || photoCache.get(a.link)!.expires <= Date.now()).slice(0, 6);
  await Promise.all(pending.map(async a => { a.imageUrl = await fetchArticleImage(a.link); }));
  for (const a of direct) {
    const cached = photoCache.get(a.link);
    if (!a.imageUrl && cached && cached.expires > Date.now()) a.imageUrl = cached.url;
    if (a.imageUrl) directImages.set(photoMatchKey(a), a.imageUrl);
  }
  // Share a photo only for the exact same normalized headline AND publisher.
  for (const a of articles) {
    if (!a.imageUrl) a.imageUrl = directImages.get(photoMatchKey(a)) || null;
  }
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function classifyArticle(
  title: string,
  summary: string,
  fallback: ArticleCategory
): ArticleCategory {
  if (fallback !== "U.S. News") return fallback;
  const text = normalizeText(`${title} ${summary}`);
  if (
    /\b(white house|congress|senate|house of representatives|supreme court|washington|pentagon|trump|biden|gop|democrat|republican|election|capitol|governor|federal)\b/.test(
      text
    )
  ) {
    return "Politics";
  }
  if (
    /\b(wall street|dow|nasdaq|s&p|federal reserve|fed|inflation|stock|market|economy|gdp|treasury|tariff|earnings|jobs report|retail)\b/.test(
      text
    )
  ) {
    return "Business";
  }
  if (
    /\b(artificial intelligence|ai|apple|google|microsoft|meta|nvidia|tesla|silicon valley|cybersecurity|nasa|spacex|software|iphone)\b/.test(
      text
    )
  ) {
    return "Technology";
  }
  if (
    /\b(nfl|nba|mlb|nhl|ncaa|super bowl|world series|quarterback|touchdown|playoffs|olympics|espn|championship)\b/.test(
      text
    )
  ) {
    return "Sports";
  }
  if (
    /\b(hollywood|movie|film|broadway|grammy|oscar|album|concert|museum|streaming|netflix|book|festival)\b/.test(
      text
    )
  ) {
    return "Culture";
  }
  return fallback;
}

function hashId(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `pfm_${(hash >>> 0).toString(36)}`;
}

function estimateReadTime(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.min(8, Math.ceil(words / 45) + 1));
}

function hasArticlePreview(summary: string): boolean {
  return summary.trim().length >= 15 && !/^Read the original report from .+ for full details\.?$/i.test(summary.trim());
}

function mergeArticlePreview(existing: NewsArticle, incoming: NewsArticle): NewsArticle {
  const updated = { ...existing };
  if (!existing.imageUrl && incoming.imageUrl) updated.imageUrl = incoming.imageUrl;
  if (!hasArticlePreview(existing.summary) && hasArticlePreview(incoming.summary)) {
    updated.summary = incoming.summary;
  }
  return updated;
}

// Also filter RSS and older snapshots so social posts cannot return via fallback.
function editorialArticleAllowed(title: string, source: string, link: string): boolean {
  if (title.length > 180 || title.trim().split(/\s+/).length > 30 || title.trim().length < 8) return false;
  if (/^(linkedin|facebook|instagram|tiktok|reddit|twitter|youtube|x)(?:\.com)?$/i.test(source.trim())) return false;
  try {
    const host = new URL(link).hostname.toLowerCase();
    if (/(^|\.)(linkedin\.com|facebook\.com|instagram\.com|tiktok\.com|reddit\.com|twitter\.com|x\.com|youtube\.com|youtu\.be|threads\.net)$/.test(host)) return false;
  } catch { return false; }
  return true;
}

function parseRssItem(item: CustomRssItem, feed: FeedSource): NewsArticle | null {
  const rawTitle = cleanHtml(item.title);
  const link = item.link?.trim();
  if (!rawTitle || !link || !/^https?:\/\//i.test(link)) return null;

  let title = rawTitle;
  let source = feed.sourceFallback;

  if (feed.isGoogleNews) {
    const sourceText =
      typeof item.source === "string" ? item.source : item.source?._;
    if (sourceText) {
      source = cleanHtml(sourceText);
    }
    const separatorIdx = rawTitle.lastIndexOf(" - ");
    if (separatorIdx > 15) {
      const possibleSource = rawTitle.slice(separatorIdx + 3).trim();
      if (possibleSource.length > 1 && possibleSource.length < 40) {
        if (!sourceText) source = possibleSource;
        title = rawTitle.slice(0, separatorIdx).trim();
      }
    }
  }

  if (!editorialArticleAllowed(title, source, link)) return null;

  // Google News RSS descriptions list related headlines, not article summaries.
  let summary = feed.isGoogleNews ? "" : cleanHtml(
    item.contentSnippet || item.summary || item.description
  );
  if (summary === rawTitle || summary.startsWith(title)) {
    summary = summary.slice(title.length).replace(/^[\s\-–·]+/, "").trim();
  }
  if (!summary || summary.length < 15) {
    summary = `Read the original report from ${source} for full details.`;
  }
  if (summary.length > 260) {
    const cut = summary.slice(0, 257);
    summary = `${cut.replace(/\s+\S*$/, "").trim() || cut.trim()}...`;
  }

  const rawDate = item.isoDate || item.pubDate;
  if (!rawDate) return null;
  const parsedDate = new Date(rawDate);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.getTime() > Date.now() + 300_000) return null;
  const publishedAt = parsedDate.toISOString();

  const category = classifyArticle(title, summary, feed.defaultCategory);
  const imageUrl = extractImageUrl(item);
  const id = hashId(`${normalizeText(title).replace(/[^a-z0-9]+/g, " ").trim()}::${normalizeText(source).trim()}`);

  return {
    id,
    title,
    summary,
    link,
    source,
    category,
    publishedAt,
    imageUrl,
    readTimeMin: estimateReadTime(`${title} ${summary}`),
  };
}

function getMetadataSummary() {
  const sourceSet = new Set<string>();
  const categoryCounts: Record<string, number> = {
    All: sortedArticles.length,
    "U.S. News": 0,
    Politics: 0,
    Business: 0,
    Technology: 0,
    Sports: 0,
    Culture: 0,
    "Christian News": 0,
  };

  for (const article of sortedArticles) {
    sourceSet.add(article.source);
    categoryCounts[article.category] =
      (categoryCounts[article.category] || 0) + 1;
  }

  return {
    sources: Array.from(sourceSet).sort((a, b) => a.localeCompare(b, "en-US")),
    categoryCounts,
  };
}

async function performRefresh(): Promise<NewsArticle[]> {
  lastAttempt = Date.now();
  {
    const snapshotTask = loadSerpapiSnapshot(serpapiSnapshot);
    const results = await Promise.allSettled(
      FEED_SOURCES.map(async (feed) => {
        const parsed = await parser.parseURL(feed.url);
        const items = (parsed.items || []).slice(0, 20);
        return items
          .map((item) => parseRssItem(item, feed))
          .filter((article): article is NewsArticle => article !== null);
      })
    );

    const successful = results.filter((r) => r.status === "fulfilled").length;
    feedStatus = { total: results.length, successful, failed: results.length - successful };
    results.forEach((r, i) => { if (r.status === "rejected") console.warn("RSS failed:", FEED_SOURCES[i].sourceFallback); });
    photoFeedReport = results.map((result, index) => {
      const articles = result.status === "fulfilled" ? result.value : [];
      return { feed: FEED_SOURCES[index].sourceFallback, url: FEED_SOURCES[index].url,
        successful: result.status === "fulfilled", articles: articles.length,
        withImage: articles.filter(a => !!a.imageUrl).length };
    });
    const incoming = results.flatMap(result => result.status === "fulfilled" ? result.value : []);
    await enrichArticleImages(incoming);
    const newlyAdded: NewsArticle[] = [];
    for (const res of results) {
      if (res.status !== "fulfilled") continue;
      for (const article of res.value) {
        const existing = articleMap.get(article.id);
        if (!existing) {
          articleMap.set(article.id, article);
          newlyAdded.push(article);
        } else {
          articleMap.set(article.id, mergeArticlePreview(existing, article));
        }
      }
    }

    // The optional snapshot is generated outside Vercel. No paid API calls per visitor.
    const now = Date.now();
    const { snapshot, mode, stale } = await snapshotTask;
    const snapshotArticles = snapshot.articles.filter(a => {
      const published = Date.parse(a.publishedAt);
      return editorialArticleAllowed(a.title, a.source, a.link) && !!safeImageUrl(a.imageUrl) && Number.isFinite(published) && published <= now + 300_000 && now - published <= 7 * 86_400_000;
    });
    let added = 0;
    let enriched = 0;
    const byPublisherAndTitle = new Map(Array.from(articleMap.values()).map(a => [photoMatchKey(a), a]));
    for (const article of snapshotArticles) {
      const match = byPublisherAndTitle.get(photoMatchKey(article));
      if (match) {
        const updated = mergeArticlePreview(match, article);
        if (updated.imageUrl !== match.imageUrl) enriched++;
        articleMap.set(match.id, updated);
        byPublisherAndTitle.set(photoMatchKey(updated), updated);
      } else {
        articleMap.set(article.id, article);
        byPublisherAndTitle.set(photoMatchKey(article), article);
        newlyAdded.push(article);
        added++;
      }
    }
    serpapiReport = { fetchedAt: snapshot.fetchedAt, available: snapshotArticles.length, added, enriched, mode, stale };

    // Reuse a real preview only for an exact normalized publisher/title match.
    const knownPreviews = new Map<string, NewsArticle>();
    for (const a of articleMap.values()) {
      if (hasArticlePreview(a.summary)) knownPreviews.set(photoMatchKey(a), a);
    }
    for (const a of articleMap.values()) {
      const match = knownPreviews.get(photoMatchKey(a));
      if (match && !hasArticlePreview(a.summary)) {
        articleMap.set(a.id, { ...a, summary: match.summary });
      }
    }

    // Keep up to 300 most recent U.S. articles in memory
    sortedArticles = Array.from(articleMap.values())
      .sort(
        (a, b) =>
          new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
      )
      .slice(0, 300);

    if (articleMap.size > 300) {
      const keepIds = new Set(sortedArticles.map((a) => a.id));
      for (const key of articleMap.keys()) {
        if (!keepIds.has(key)) articleMap.delete(key);
      }
    }

    if (successful > 0 && sortedArticles.length > 0) lastUpdatedIso = new Date().toISOString();
    return newlyAdded;
  }
}

async function refreshAllFeeds(force = false): Promise<NewsArticle[]> {
  if (refreshPromise) return refreshPromise;
  const ttl = force || feedStatus.successful === 0 ? 60_000 : REFRESH_INTERVAL_MS;
  if (lastAttempt && Date.now() - lastAttempt < ttl) return [];
  refreshPromise = performRefresh().finally(() => { refreshPromise = null; });
  return refreshPromise;
}

interface ParsedSearchQuery {
  phrases: string[];
  requiredTerms: string[];
  excludedTerms: string[];
}

function parseSearchQuery(rawQuery: string): ParsedSearchQuery {
  const phrases: string[] = [];
  let remaining = rawQuery;

  const phraseRegex = /"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = phraseRegex.exec(rawQuery)) !== null) {
    const phrase = normalizeText(match[1].trim());
    if (phrase) phrases.push(phrase);
    remaining = remaining.replace(match[0], " ");
  }

  const requiredTerms: string[] = [];
  const excludedTerms: string[] = [];

  for (const token of remaining.split(/\s+/)) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("-") && trimmed.length > 1) {
      excludedTerms.push(normalizeText(trimmed.slice(1)));
    } else {
      requiredTerms.push(normalizeText(trimmed));
    }
  }

  return { phrases, requiredTerms, excludedTerms };
}

function filterAndSortArticles(params: {
  q?: string;
  category?: string;
  sources?: string[];
  timeRange?: TimeRangeFilter;
  dateFrom?: string;
  dateTo?: string;
  onlyWithImage?: boolean;
  sort?: SortOption;
}): NewsArticle[] {
  const nowMs = Date.now();
  const parsedQuery = params.q?.trim() ? parseSearchQuery(params.q) : null;

  const filtered: NewsArticle[] = [];

  for (const article of sortedArticles) {
    if (params.category && params.category !== "All") {
      if (article.category !== params.category) continue;
    }

    if (params.sources && params.sources.length > 0) {
      if (!params.sources.includes(article.source)) continue;
    }

    if (params.onlyWithImage && !article.imageUrl) {
      continue;
    }

    const pubMs = new Date(article.publishedAt).getTime();
    if (params.timeRange === "1h" && nowMs - pubMs > 3600_000) continue;
    if (params.timeRange === "24h" && nowMs - pubMs > 86_400_000) continue;
    if (params.timeRange === "7d" && nowMs - pubMs > 7 * 86_400_000) continue;
    if (params.timeRange === "custom") {
      if (params.dateFrom) {
        const fromMs = new Date(`${params.dateFrom}T00:00:00`).getTime();
        if (!Number.isNaN(fromMs) && pubMs < fromMs) continue;
      }
      if (params.dateTo) {
        const toMs = new Date(`${params.dateTo}T23:59:59`).getTime();
        if (!Number.isNaN(toMs) && pubMs > toMs) continue;
      }
    }

    let score = 0;
    if (parsedQuery) {
      const normTitle = normalizeText(article.title);
      const normSummary = normalizeText(article.summary);
      const normSource = normalizeText(article.source);
      const normCategory = normalizeText(article.category);
      const combined = `${normTitle} ${normSummary} ${normSource} ${normCategory}`;

      if (parsedQuery.excludedTerms.some((term) => combined.includes(term))) {
        continue;
      }

      let matchesAll = true;
      for (const phrase of parsedQuery.phrases) {
        if (!combined.includes(phrase)) {
          matchesAll = false;
          break;
        }
        if (normTitle.includes(phrase)) score += 12;
        if (normSummary.includes(phrase)) score += 6;
      }
      if (!matchesAll) continue;

      for (const term of parsedQuery.requiredTerms) {
        if (!combined.includes(term)) {
          matchesAll = false;
          break;
        }
        if (normTitle.includes(term)) score += 6;
        if (normSummary.includes(term)) score += 3;
        if (normSource.includes(term) || normCategory.includes(term)) score += 2;
      }
      if (!matchesAll) continue;

      const hoursOld = Math.max(0, (nowMs - pubMs) / 3600_000);
      score += Math.max(0, 4 - hoursOld * 0.1);
    }

    filtered.push(
      parsedQuery
        ? { ...article, relevanceScore: Math.round(score * 10) / 10 }
        : article
    );
  }

  const sortMode = params.sort || "recent";
  filtered.sort((a, b) => {
    if (sortMode === "relevance" && parsedQuery) {
      const diff = (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0);
      if (diff !== 0) return diff;
    }
    if (sortMode === "oldest") {
      return (
        new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime()
      );
    }
    return (
      new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
  });

  return filtered;
}

function getGeminiClient(): GoogleGenAI | null {
  if (process.env.ENABLE_PUBLIC_AI !== "true") return null;
  if (!process.env.GEMINI_MODEL?.trim()) return null;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function extractGroundingSources(response: unknown): GroundingSource[] {
  const candidate = (
    response as {
      candidates?: Array<{
        groundingMetadata?: {
          groundingChunks?: Array<{
            web?: { uri?: string; title?: string };
          }>;
        };
      }>;
    }
  )?.candidates?.[0];

  const chunks = candidate?.groundingMetadata?.groundingChunks || [];
  const seen = new Set<string>();
  const sources: GroundingSource[] = [];

  for (const chunk of chunks) {
    const uri = chunk.web?.uri;
    const title = chunk.web?.title;
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      sources.push({
        uri,
        title: title || new URL(uri).hostname.replace(/^www\./, ""),
      });
    }
  }
  return sources;
}

export function createNewsApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "8kb" }));
  app.use("/api/news", async (req: Request, res: Response, next) => {
    try {
      if (req.method === "GET" || req.path === "/refresh") {
        res.locals.addedCount = (await refreshAllFeeds(req.path === "/refresh")).length;
        if (!sortedArticles.length && !lastUpdatedIso && req.path !== "/health") {
          res.status(503).json({ error: "No news available from RSS sources. Please retry.", feedStatus });
          return;
        }
      }
      next();
    } catch (error) { next(error); }
  });

  app.get("/api/news", (_req: Request, res: Response) => {
    const { sources, categoryCounts } = getMetadataSummary();
    const payload: NewsInitPayload = {
      articles: sortedArticles,
      sources,
      categoryCounts,
      lastUpdated: lastUpdatedIso,
    };
    res.setHeader("Cache-Control", feedStatus.successful ? "public, s-maxage=240, stale-while-revalidate=60" : "no-store");
    res.json({ ...payload, feedStatus, stale: feedStatus.successful === 0 });
  });

  app.get("/api/news/search", (req: Request, res: Response) => {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const category =
      typeof req.query.category === "string" ? req.query.category : "All";
    const sourcesParam =
      typeof req.query.sources === "string" && req.query.sources.trim()
        ? req.query.sources
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const timeRange = (
      typeof req.query.timeRange === "string" ? req.query.timeRange : "all"
    ) as TimeRangeFilter;
    const dateFrom =
      typeof req.query.dateFrom === "string" ? req.query.dateFrom : "";
    const dateTo =
      typeof req.query.dateTo === "string" ? req.query.dateTo : "";
    const onlyWithImage = req.query.onlyWithImage === "true";
    const sort = (
      typeof req.query.sort === "string" ? req.query.sort : "recent"
    ) as SortOption;

    const results = filterAndSortArticles({
      q,
      category,
      sources: sourcesParam,
      timeRange,
      dateFrom,
      dateTo,
      onlyWithImage,
      sort,
    });

    res.json({
      articles: results,
      total: results.length,
      lastUpdated: lastUpdatedIso,
    });
  });

  app.post("/api/news/refresh", async (_req: Request, res: Response) => {
    const { sources, categoryCounts } = getMetadataSummary();
    res.json({
      addedCount: res.locals.addedCount || 0,
      feedStatus,
      stale: feedStatus.successful === 0,
      articles: sortedArticles,
      sources,
      categoryCounts,
      lastUpdated: lastUpdatedIso,
    });
  });

  app.get("/api/news/health", (_req: Request, res: Response) => {
    res.status(sortedArticles.length && feedStatus.successful > 0 ? 200 : 503).json({ lastUpdated: lastUpdatedIso, articleCount: sortedArticles.length, articlesWithImage: sortedArticles.filter(a => a.imageUrl).length, articlesWithoutImage: sortedArticles.filter(a => !a.imageUrl).length,
      imageCoveragePercent: sortedArticles.length ? Math.round(1000 * sortedArticles.filter(a => a.imageUrl).length / sortedArticles.length) / 10 : 0,
      articlesWithPreview: sortedArticles.filter(a => hasArticlePreview(a.summary)).length,
      articlesWithoutPreview: sortedArticles.filter(a => !hasArticlePreview(a.summary)).length,
      previewCoveragePercent: sortedArticles.length ? Math.round(1000 * sortedArticles.filter(a => hasArticlePreview(a.summary)).length / sortedArticles.length) / 10 : 0,
      serpapi: serpapiReport,
      photosBySource: photoCoverage(sortedArticles),
      photosByFeed: photoFeedReport.map(row => ({ ...row, withoutImage: row.articles - row.withImage,
        coveragePercent: row.articles ? Math.round(1000 * row.withImage / row.articles) / 10 : 0 })),
      feedStatus, stale: feedStatus.successful === 0 });
  });

  app.get("/api/news/bulletins", (req: Request, res: Response) => {
    const category = typeof req.query.category === "string" ? req.query.category : "All";
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
    const articles = sortedArticles.filter(a => category === "All" || a.category === category).slice(0, limit);
    res.setHeader("Cache-Control", feedStatus.successful ? "public, s-maxage=240" : "no-store");
    res.json({ station: "Praise FM USA", language: "en-US", lastUpdated: lastUpdatedIso, stale: feedStatus.successful === 0, articles: articles.map(({title, summary, source, link, publishedAt, category}) => ({title, summary, source, link, publishedAt, category})) });
  });

  let aiWindowStart = 0;
  let aiCalls = 0;
  app.use(["/api/news/live-search", "/api/news/context"], (_req, res, next) => {
    if (Date.now() - aiWindowStart >= 60_000) { aiWindowStart = Date.now(); aiCalls = 0; }
    if (++aiCalls > 5) { res.status(429).json({error: "AI request limit reached. Try again later."}); return; }
    next();
  });

  app.post("/api/news/live-search", async (req: Request, res: Response) => {
    const query =
      typeof req.body?.query === "string" ? req.body.query.trim() : "";
    if (!query || query.length > 300) {
      res
        .status(400)
        .json({ error: "Enter a search query to run live web search." });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          "AI web search is disabled or not configured. RSS news remains available.",
      });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: process.env.GEMINI_MODEL!,
        contents: `Act as managing editor for Praise FM News (United States edition). Search for the latest verified U.S. news regarding: "${query}".
Write in clear, objective American English, structured into:
1. Current Overview (2 to 3 concise paragraphs covering the latest verified U.S. developments).
2. Key Takeaways (up to 4 factual bullet points with relevant dates or figures when available).
Do not invent facts or include technical markup.`,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const summary =
        response.text?.trim() || "Unable to generate a summary for this query.";
      const sources = extractGroundingSources(response);

      res.json({
        query,
        summary,
        sources,
        generatedAt: new Date().toISOString(),
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to run live web search.";
      res.status(500).json({
        error: `Live web search failed: ${message}`,
      });
    }
  });

  app.post("/api/news/context", async (req: Request, res: Response) => {
    const title =
      typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const source =
      typeof req.body?.source === "string" ? req.body.source.trim() : "";
    if (!title || title.length > 500 || source.length > 200) {
      res.status(400).json({ error: "Article title is missing." });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          "AI context is disabled or not configured. Open the original report for details.",
      });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: process.env.GEMINI_MODEL!,
        contents: `Act as a senior U.S. news analyst at Praise FM News. Provide up-to-date, verified journalistic background on this United States news story: "${title}" (originally published by ${source || "U.S. press"}).
Write in clear American English, up to 3 concise paragraphs explaining the background, key stakes, and what to watch next.`,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const summary =
        response.text?.trim() || "Context is currently unavailable.";
      const sources = extractGroundingSources(response);

      res.json({
        query: title,
        summary,
        sources,
        generatedAt: new Date().toISOString(),
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to load article context.";
      res.status(500).json({
        error: `Could not retrieve live context: ${message}`,
      });
    }
  });

  app.use("/api", (_req, res) => { res.status(404).json({error: "Unknown API endpoint"}); });
  app.use((error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    console.error("News API error", error);
    res.status(500).json({error: "News service temporarily unavailable."});
  });
  return app;
}
