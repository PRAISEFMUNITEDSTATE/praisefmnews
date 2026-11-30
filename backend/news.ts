import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import Parser from "rss-parser";
import type {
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

// Private, non-commercial evaluation of the official Fox News RSS feeds.
const FEED_SOURCES: FeedSource[] = [
  { url: "https://moxie.foxnews.com/google-publisher/us.xml", defaultCategory: "U.S. News", sourceFallback: "Fox News" },
  { url: "https://moxie.foxnews.com/google-publisher/politics.xml", defaultCategory: "Politics", sourceFallback: "Fox News" },
  { url: "https://moxie.foxnews.com/google-publisher/sports.xml", defaultCategory: "Sports", sourceFallback: "Fox News" },
  { url: "https://moxie.foxnews.com/google-publisher/tech.xml", defaultCategory: "Technology", sourceFallback: "Fox News" },
  { url: "https://moxie.foxnews.com/google-publisher/science.xml", defaultCategory: "Science", sourceFallback: "Fox News" },
  { url: "https://moxie.foxnews.com/google-publisher/world.xml", defaultCategory: "World", sourceFallback: "Fox News" },
  { url: "https://moxie.foxnews.com/google-publisher/health.xml", defaultCategory: "Health", sourceFallback: "Fox News" },
  { url: "https://moxie.foxnews.com/google-publisher/latest.xml", defaultCategory: "U.S. News", sourceFallback: "Fox News" },
];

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
let serpapiReport = { fetchedAt: "", available: 0, added: 0, enriched: 0, mode: "disabled", stale: false };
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

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function foxCategory(path: string, fallback: ArticleCategory): ArticleCategory {
  if (/^\/(?:politics)(?:\/|$)/i.test(path)) return "Politics";
  if (/^\/sports(?:\/|$)/i.test(path)) return "Sports";
  if (/^\/science(?:\/|$)/i.test(path)) return "Science";
  if (/^\/tech(?:\/|$)/i.test(path)) return "Technology";
  if (/^\/world(?:\/|$)/i.test(path)) return "World";
  if (/^\/health(?:\/|$)/i.test(path)) return "Health";
  if (/^\/business(?:\/|$)/i.test(path)) return "Business";
  if (/^\/entertainment(?:\/|$)/i.test(path)) return "Culture";
  if (/^\/(?:faith|religion)(?:\/|$)/i.test(path)) return "Christian News";
  if (/^\/us(?:\/|$)/i.test(path)) return "U.S. News";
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
  return summary.trim().length > 0;
}

function mergeArticlePreview(existing: NewsArticle, incoming: NewsArticle): NewsArticle {
  const updated = { ...existing, title: incoming.title, summary: incoming.summary, link: incoming.link, publishedAt: incoming.publishedAt, category: incoming.category };
  if (!existing.imageUrl && incoming.imageUrl) updated.imageUrl = incoming.imageUrl;
  return updated;
}

function parseRssItem(item: CustomRssItem, feed: FeedSource): NewsArticle | null {
  const title = cleanHtml(item.title);
  const link = item.link?.trim();
  if (!title || !link) return null;
  let url: URL;
  try { url = new URL(link); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !["www.foxnews.com", "foxnews.com"].includes(url.hostname)) return null;
  // Exclude obvious opinion, videos and non-news entries from the latest feed.
  if (/^\/(?:opinion|video|videos|games|deals)(?:\/|$)/i.test(url.pathname)) return null;
  if (feed.url.endsWith("/latest.xml") && !/^\/(?:us|politics|sports|tech|science|world|health|business|entertainment|faith|religion)(?:\/|$)/i.test(url.pathname)) return null;
  const source = "Fox News";
  const summary = cleanHtml(item.description || item.summary || item.contentSnippet);

  const rawDate = item.isoDate || item.pubDate;
  if (!rawDate) return null;
  const parsedDate = new Date(rawDate);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.getTime() > Date.now() + 300_000) return null;
  const publishedAt = parsedDate.toISOString();

  const category = foxCategory(url.pathname, feed.defaultCategory);
  const imageUrl = extractImageUrl(item);
  const id = hashId(`foxnews.com${url.pathname.replace(/\/$/, "")}`);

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
    Science: 0,
    World: 0,
    Health: 0,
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
    const results = await Promise.allSettled(
      FEED_SOURCES.map(async (feed) => {
        const parsed = await parser.parseURL(feed.url);
        const items = (parsed.items || []).slice(0, 25);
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
    if (successful === results.length) {
      const currentIds = new Set(results.flatMap(r => r.status === "fulfilled" ? r.value.map(a => a.id) : []));
      for (const id of articleMap.keys()) if (!currentIds.has(id)) articleMap.delete(id);
    }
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

export function createNewsApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use("/api/news", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (
      process.env.FOX_PUBLIC_ENABLED !== "true" &&
      (process.env.VERCEL ||
        process.env.NODE_ENV === "production" ||
        process.env.FOX_PRIVATE_TEST !== "true")
    ) {
      res.status(403).json({ error: "Fox RSS is enabled only for explicit private development evaluation." });
      return;
    }
    next();
  });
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
    res.setHeader("Cache-Control", "no-store");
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
      articlesWith35PlusWords: sortedArticles.filter(a => a.summary.trim().split(/\s+/).length >= 35).length,
      articlesWithPreview: sortedArticles.filter(a => hasArticlePreview(a.summary)).length,
      articlesWithoutPreview: sortedArticles.filter(a => !hasArticlePreview(a.summary)).length,
      previewCoveragePercent: sortedArticles.length ? Math.round(1000 * sortedArticles.filter(a => hasArticlePreview(a.summary)).length / sortedArticles.length) / 10 : 0,
      sourceMode: "fox-private-test", geminiEnabled: false,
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
    res.setHeader("Cache-Control", "no-store");
    res.json({ station: "Praise FM USA", language: "en-US", lastUpdated: lastUpdatedIso, stale: feedStatus.successful === 0, articles: articles.map(({title, summary, source, link, publishedAt, category}) => ({title, summary, source, link, publishedAt, category})) });
  });

  app.post(["/api/news/live-search", "/api/news/context"], (_req, res) => {
    res.status(503).json({ error: "AI is disabled during the private Fox RSS evaluation." });
  });

  app.use("/api", (_req, res) => { res.status(404).json({error: "Unknown API endpoint"}); });
  app.use((error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    console.error("News API error", error);
    res.status(500).json({error: "News service temporarily unavailable."});
  });
  return app;
}
