import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "path";
import { fileURLToPath } from "url";
import Parser from "rss-parser";
import { GoogleGenAI } from "@google/genai";
import type {
  GroundingSource,
  NewsArticle,
  NewsCategory,
  NewsInitPayload,
  NewsUpdatePayload,
  SortOption,
  TimeRangeFilter,
} from "./src/types.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const REFRESH_INTERVAL_MS = 60_000;

type ArticleCategory = Exclude<NewsCategory, "All">;

interface FeedSource {
  url: string;
  defaultCategory: ArticleCategory;
  sourceFallback: string;
  isGoogleNews?: boolean;
}

const FEED_SOURCES: FeedSource[] = [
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
  mediaContent?: Array<{ $?: { url?: string } }> | { $?: { url?: string } };
  mediaThumbnail?: Array<{ $?: { url?: string } }> | { $?: { url?: string } };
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
      ["media:content", "mediaContent"],
      ["media:thumbnail", "mediaThumbnail"],
      ["description", "description"],
      ["source", "source"],
    ],
  },
});

const articleMap = new Map<string, NewsArticle>();
let sortedArticles: NewsArticle[] = [];
let lastUpdatedIso = new Date().toISOString();
let isRefreshing = false;
const sseClients = new Set<Response>();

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

function extractImageUrl(item: CustomRssItem): string | null {
  const candidates: Array<string | undefined> = [];

  if (item.enclosure?.url) {
    candidates.push(item.enclosure.url);
  }
  if (Array.isArray(item.mediaContent)) {
    candidates.push(item.mediaContent[0]?.$?.url);
  } else if (item.mediaContent?.$?.url) {
    candidates.push(item.mediaContent.$?.url);
  }
  if (Array.isArray(item.mediaThumbnail)) {
    candidates.push(item.mediaThumbnail[0]?.$?.url);
  } else if (item.mediaThumbnail?.$?.url) {
    candidates.push(item.mediaThumbnail.$?.url);
  }

  const htmlSources = [item.content, item.description, item.summary];
  for (const html of htmlSources) {
    if (!html) continue;
    const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (match?.[1]) {
      candidates.push(match[1]);
    }
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    const trimmed = candidate.trim();
    if (
      (trimmed.startsWith("https://") || trimmed.startsWith("http://")) &&
      !trimmed.includes("1x1") &&
      !trimmed.includes("pixel")
    ) {
      return trimmed;
    }
  }
  return null;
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

function parseRssItem(item: CustomRssItem, feed: FeedSource): NewsArticle | null {
  const rawTitle = cleanHtml(item.title);
  const link = item.link?.trim();
  if (!rawTitle || !link) return null;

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

  let summary = cleanHtml(
    item.contentSnippet || item.summary || item.description
  );
  if (summary === rawTitle || summary.startsWith(title)) {
    summary = summary.slice(title.length).replace(/^[\s\-–·]+/, "").trim();
  }
  if (!summary || summary.length < 15) {
    summary = `Live U.S. news coverage reported via ${source}. Open the full report from the original publication.`;
  }
  if (summary.length > 260) {
    summary = `${summary.slice(0, 257).trim()}...`;
  }

  const rawDate = item.isoDate || item.pubDate;
  const parsedDate = rawDate ? new Date(rawDate) : new Date();
  const publishedAt = Number.isNaN(parsedDate.getTime())
    ? new Date().toISOString()
    : parsedDate.toISOString();

  const category = classifyArticle(title, summary, feed.defaultCategory);
  const imageUrl = extractImageUrl(item);
  const id = hashId(`${title.toLowerCase().slice(0, 80)}::${source}`);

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

function broadcastSse(event: string, data: unknown) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

async function refreshAllFeeds(broadcastUpdates = true): Promise<NewsArticle[]> {
  if (isRefreshing) return [];
  isRefreshing = true;

  try {
    const results = await Promise.allSettled(
      FEED_SOURCES.map(async (feed) => {
        const parsed = await parser.parseURL(feed.url);
        const items = (parsed.items || []).slice(0, 20);
        return items
          .map((item) => parseRssItem(item, feed))
          .filter((article): article is NewsArticle => article !== null);
      })
    );

    const newlyAdded: NewsArticle[] = [];
    for (const res of results) {
      if (res.status !== "fulfilled") continue;
      for (const article of res.value) {
        const existing = articleMap.get(article.id);
        if (!existing) {
          articleMap.set(article.id, article);
          newlyAdded.push(article);
        } else if (!existing.imageUrl && article.imageUrl) {
          articleMap.set(article.id, {
            ...existing,
            imageUrl: article.imageUrl,
          });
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

    lastUpdatedIso = new Date().toISOString();

    if (broadcastUpdates && newlyAdded.length > 0 && sseClients.size > 0) {
      const { sources, categoryCounts } = getMetadataSummary();
      const sortedNew = newlyAdded.sort(
        (a, b) =>
          new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
      );
      const updatePayload: NewsUpdatePayload = {
        newArticles: sortedNew,
        totalCount: sortedArticles.length,
        sources,
        categoryCounts,
        lastUpdated: lastUpdatedIso,
      };
      broadcastSse("news:update", updatePayload);
    }

    return newlyAdded;
  } finally {
    isRefreshing = false;
  }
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

async function startServer() {
  const app = express();
  app.use(express.json());

  await refreshAllFeeds(false);

  setInterval(() => {
    void refreshAllFeeds(true);
  }, REFRESH_INTERVAL_MS);

  setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(": ping\n\n");
      } catch {
        sseClients.delete(client);
      }
    }
  }, 25_000);

  app.get("/api/news", (_req: Request, res: Response) => {
    const { sources, categoryCounts } = getMetadataSummary();
    const payload: NewsInitPayload = {
      articles: sortedArticles,
      sources,
      categoryCounts,
      lastUpdated: lastUpdatedIso,
    };
    res.json(payload);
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
    const newlyAdded = await refreshAllFeeds(true);
    const { sources, categoryCounts } = getMetadataSummary();
    res.json({
      addedCount: newlyAdded.length,
      articles: sortedArticles,
      sources,
      categoryCounts,
      lastUpdated: lastUpdatedIso,
    });
  });

  app.get("/api/news/stream", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    sseClients.add(res);

    const { sources, categoryCounts } = getMetadataSummary();
    const initPayload: NewsInitPayload = {
      articles: sortedArticles,
      sources,
      categoryCounts,
      lastUpdated: lastUpdatedIso,
    };
    res.write(`event: news:init\ndata: ${JSON.stringify(initPayload)}\n\n`);

    req.on("close", () => {
      sseClients.delete(res);
    });
  });

  app.post("/api/news/live-search", async (req: Request, res: Response) => {
    const query =
      typeof req.body?.query === "string" ? req.body.query.trim() : "";
    if (!query) {
      res
        .status(400)
        .json({ error: "Enter a search query to run live web search." });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          "GEMINI_API_KEY is not configured in the Secrets panel for live web search.",
      });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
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
    if (!title) {
      res.status(400).json({ error: "Article title is missing." });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          "GEMINI_API_KEY is not configured in the Secrets panel for live context lookup.",
      });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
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

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Praise FM News (U.S. Edition) running on port ${PORT}`);
  });
}

void startServer();
