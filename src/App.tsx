import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bookmark,
  Clock,
  ExternalLink,
  Search,
  Trash2,
} from "lucide-react";
import { AdvancedSearchPanel } from "./components/AdvancedSearchPanel.tsx";
import { ArticleModal } from "./components/ArticleModal.tsx";
import { Header } from "./components/Header.tsx";
import { HighlightText } from "./components/HighlightText.tsx";
import { LiveDispatchBar } from "./components/LiveDispatchBar.tsx";
import { NewsImage } from "./components/NewsImage.tsx";
import type {
  LiveWebSearchResult,
  NewsArticle,
  NewsCategory,
  NewsInitPayload,
  NewsUpdatePayload,
  SearchFilters,
} from "./types.ts";
import { formatClockTime, formatRelativeTime } from "./utils/formatters.ts";

const DEFAULT_FILTERS: SearchFilters = {
  q: "",
  category: "All",
  sources: [],
  timeRange: "all",
  dateFrom: "",
  dateTo: "",
  onlyWithImage: false,
  sort: "recent",
};

const ALL_CATEGORIES: NewsCategory[] = [
  "All",
  "U.S. News",
  "Politics",
  "Business",
  "Technology",
  "Sports",
  "Culture",
];

const SAVED_STORAGE_KEY = "praisefm_saved_articles_v1";
const RECENT_QUERIES_KEY = "praisefm_recent_queries_v1";

function loadSavedArticles(): NewsArticle[] {
  try {
    const raw = localStorage.getItem(SAVED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NewsArticle[]) : [];
  } catch {
    return [];
  }
}

function loadRecentQueries(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_QUERIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [articles, setArticles] = useState<NewsArticle[]>([]);
  const [availableSources, setAvailableSources] = useState<string[]>([]);
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>(
    {}
  );
  const [lastUpdated, setLastUpdated] = useState<string>(
    new Date().toISOString()
  );
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Real-time SSE state
  const [connectionStatus, setConnectionStatus] = useState<
    "connected" | "connecting" | "reconnecting"
  >("connecting");
  const [autoApplyUpdates, setAutoApplyUpdates] = useState(true);
  const [pendingUpdates, setPendingUpdates] = useState<NewsArticle[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Search & Filter state
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [filters, setFilters] = useState<SearchFilters>(DEFAULT_FILTERS);
  const [searchResults, setSearchResults] = useState<NewsArticle[] | null>(
    null
  );
  const [isSearching, setIsSearching] = useState(false);
  const [recentQueries, setRecentQueries] = useState<string[]>(() =>
    loadRecentQueries()
  );

  // Live Web Grounding state (Gemini + Google Search)
  const [liveWebResult, setLiveWebResult] =
    useState<LiveWebSearchResult | null>(null);
  const [liveWebLoading, setLiveWebLoading] = useState(false);
  const [liveWebError, setLiveWebError] = useState<string | null>(null);

  // Reader & Bookmarks
  const [selectedArticle, setSelectedArticle] = useState<NewsArticle | null>(
    null
  );
  const [savedArticles, setSavedArticles] = useState<NewsArticle[]>(() =>
    loadSavedArticles()
  );
  const [sidebarTab, setSidebarTab] = useState<"wire" | "saved">("wire");
  const [visibleCount, setVisibleCount] = useState(18);

  const autoApplyRef = useRef(autoApplyUpdates);
  autoApplyRef.current = autoApplyUpdates;

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedArticles));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedArticles]);

  useEffect(() => {
    try {
      localStorage.setItem(RECENT_QUERIES_KEY, JSON.stringify(recentQueries));
    } catch {
      // Ignore storage quota errors
    }
  }, [recentQueries]);

  const savedIds = useMemo(
    () => new Set(savedArticles.map((a) => a.id)),
    [savedArticles]
  );

  const mergeIncomingArticles = useCallback((incoming: NewsArticle[]) => {
    if (incoming.length === 0) return;
    setArticles((prev) => {
      const map = new Map<string, NewsArticle>();
      for (const item of incoming) {
        map.set(item.id, item);
      }
      for (const item of prev) {
        if (!map.has(item.id)) {
          map.set(item.id, item);
        }
      }
      return Array.from(map.values())
        .sort(
          (a, b) =>
            new Date(b.publishedAt).getTime() -
            new Date(a.publishedAt).getTime()
        )
        .slice(0, 300);
    });
  }, []);

  // Connect to Real-Time SSE stream (/api/news/stream) + initial fallback
  useEffect(() => {
    let active = true;
    let eventSource: EventSource | null = null;

    const loadSnapshot = async () => {
      try {
        const res = await fetch("/api/news");
        if (!res.ok) throw new Error("Failed to load news");
        const data = (await res.json()) as NewsInitPayload;
        if (!active) return;
        setArticles(data.articles);
        setAvailableSources(data.sources);
        setCategoryCounts(data.categoryCounts);
        setLastUpdated(data.lastUpdated);
        setIsInitialLoading(false);
        setLoadError(null);
      } catch {
        if (!active) return;
        setLoadError(
          "Unable to connect to the live news server. Please try refreshing."
        );
        setIsInitialLoading(false);
      }
    };

    void loadSnapshot();

    if (typeof EventSource !== "undefined") {
      setConnectionStatus("connecting");
      eventSource = new EventSource("/api/news/stream");

      eventSource.addEventListener("open", () => {
        if (active) setConnectionStatus("connected");
      });

      eventSource.addEventListener("news:init", (event) => {
        if (!active) return;
        try {
          const data = JSON.parse(
            (event as MessageEvent).data
          ) as NewsInitPayload;
          setArticles(data.articles);
          setAvailableSources(data.sources);
          setCategoryCounts(data.categoryCounts);
          setLastUpdated(data.lastUpdated);
          setIsInitialLoading(false);
          setConnectionStatus("connected");
        } catch {
          // Ignore malformed SSE payload
        }
      });

      eventSource.addEventListener("news:update", (event) => {
        if (!active) return;
        try {
          const data = JSON.parse(
            (event as MessageEvent).data
          ) as NewsUpdatePayload;
          setAvailableSources(data.sources);
          setCategoryCounts(data.categoryCounts);
          setLastUpdated(data.lastUpdated);

          if (autoApplyRef.current) {
            mergeIncomingArticles(data.newArticles);
          } else {
            setPendingUpdates((prev) => {
              const existingIds = new Set(prev.map((p) => p.id));
              const fresh = data.newArticles.filter(
                (item) => !existingIds.has(item.id)
              );
              return [...fresh, ...prev];
            });
          }
        } catch {
          // Ignore malformed SSE update
        }
      });

      eventSource.addEventListener("error", () => {
        if (active) setConnectionStatus("reconnecting");
      });
    }

    return () => {
      active = false;
      eventSource?.close();
    };
  }, [mergeIncomingArticles]);

  const hasCustomSearchActive =
    filters.q.trim() !== "" ||
    filters.sources.length > 0 ||
    filters.timeRange !== "all" ||
    filters.onlyWithImage ||
    filters.sort !== "recent";

  // Server-backed Advanced Search when query/facets are active
  useEffect(() => {
    if (!hasCustomSearchActive && filters.category === "All") {
      setSearchResults(null);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    setIsSearching(true);

    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        if (filters.q.trim()) params.set("q", filters.q.trim());
        if (filters.category !== "All")
          params.set("category", filters.category);
        if (filters.sources.length > 0)
          params.set("sources", filters.sources.join(","));
        if (filters.timeRange !== "all")
          params.set("timeRange", filters.timeRange);
        if (filters.timeRange === "custom" && filters.dateFrom)
          params.set("dateFrom", filters.dateFrom);
        if (filters.timeRange === "custom" && filters.dateTo)
          params.set("dateTo", filters.dateTo);
        if (filters.onlyWithImage) params.set("onlyWithImage", "true");
        params.set("sort", filters.sort);

        const res = await fetch(`/api/news/search?${params.toString()}`);
        if (!res.ok) throw new Error("Search error");
        const data = (await res.json()) as { articles: NewsArticle[] };
        if (!cancelled) {
          setSearchResults(data.articles);
          setIsSearching(false);
        }
      } catch {
        if (!cancelled) {
          setIsSearching(false);
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filters, hasCustomSearchActive]);

  const displayedArticles = useMemo(() => {
    if (searchResults !== null) return searchResults;
    if (filters.category === "All") return articles;
    return articles.filter((a) => a.category === filters.category);
  }, [articles, filters.category, searchResults]);

  const handleUpdateFilters = useCallback((patch: Partial<SearchFilters>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setVisibleCount(18);
  }, []);

  const handleSelectCategory = useCallback((category: NewsCategory) => {
    setFilters((prev) => ({ ...prev, category }));
    setVisibleCount(18);
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    setLiveWebResult(null);
    setLiveWebError(null);
    setVisibleCount(18);
  }, []);

  const saveQueryToHistory = useCallback((queryText: string) => {
    const clean = queryText.trim();
    if (!clean) return;
    setRecentQueries((prev) =>
      [clean, ...prev.filter((q) => q.toLowerCase() !== clean.toLowerCase())].slice(
        0,
        5
      )
    );
  }, []);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch("/api/news/refresh", { method: "POST" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        articles: NewsArticle[];
        sources: string[];
        categoryCounts: Record<string, number>;
        lastUpdated: string;
      };
      setArticles(data.articles);
      setAvailableSources(data.sources);
      setCategoryCounts(data.categoryCounts);
      setLastUpdated(data.lastUpdated);
      setPendingUpdates([]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleApplyPending = () => {
    mergeIncomingArticles(pendingUpdates);
    setPendingUpdates([]);
  };

  const handleRunLiveWebSearch = async () => {
    const query = filters.q.trim();
    if (!query) return;
    saveQueryToHistory(query);
    setLiveWebLoading(true);
    setLiveWebError(null);

    try {
      const res = await fetch("/api/news/live-search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLiveWebError(
          data.error || "Unable to search live web sources right now."
        );
      } else {
        setLiveWebResult(data as LiveWebSearchResult);
      }
    } catch {
      setLiveWebError("Connection error while running live web search.");
    } finally {
      setLiveWebLoading(false);
    }
  };

  const handleToggleSave = useCallback((article: NewsArticle) => {
    setSavedArticles((prev) => {
      const exists = prev.some((item) => item.id === article.id);
      if (exists) return prev.filter((item) => item.id !== article.id);
      return [article, ...prev];
    });
  }, []);

  // Front-page 3-tier hierarchy when viewing all U.S. headlines without active search
  const showEditorialHero =
    !hasCustomSearchActive &&
    filters.category === "All" &&
    displayedArticles.length >= 4;

  const leadArticle = showEditorialHero
    ? displayedArticles.find((a) => a.imageUrl) || displayedArticles[0]
    : null;

  const secondaryArticles = useMemo(() => {
    if (!showEditorialHero || !leadArticle) return [];
    return displayedArticles
      .filter((a) => a.id !== leadArticle.id)
      .slice(0, 3);
  }, [displayedArticles, leadArticle, showEditorialHero]);

  const feedArticles = useMemo(() => {
    if (!showEditorialHero || !leadArticle) {
      return displayedArticles.slice(0, visibleCount);
    }
    const excluded = new Set([
      leadArticle.id,
      ...secondaryArticles.map((a) => a.id),
    ]);
    return displayedArticles
      .filter((a) => !excluded.has(a.id))
      .slice(0, visibleCount);
  }, [
    displayedArticles,
    leadArticle,
    secondaryArticles,
    showEditorialHero,
    visibleCount,
  ]);

  const totalRemaining = useMemo(() => {
    if (!showEditorialHero || !leadArticle) {
      return Math.max(0, displayedArticles.length - visibleCount);
    }
    const excludedCount = 1 + secondaryArticles.length;
    return Math.max(0, displayedArticles.length - excludedCount - visibleCount);
  }, [
    displayedArticles.length,
    leadArticle,
    secondaryArticles.length,
    showEditorialHero,
    visibleCount,
  ]);

  return (
    <div id="top" className="flex min-h-screen flex-col bg-[#FAF9F7] text-[#111827]">
      {/* Strict 3-Zone Header */}
      <Header
        activeCategory={filters.category}
        onSelectCategory={handleSelectCategory}
        isSearchOpen={isSearchOpen}
        onToggleSearch={() => setIsSearchOpen((prev) => !prev)}
      />

      {/* Live SSE Dispatch & Breaking Wire Bar */}
      <LiveDispatchBar
        connectionStatus={connectionStatus}
        lastUpdated={lastUpdated}
        isRefreshing={isRefreshing}
        autoApplyUpdates={autoApplyUpdates}
        onToggleAutoApply={() => setAutoApplyUpdates((prev) => !prev)}
        onManualRefresh={handleManualRefresh}
        breakingArticles={articles}
        onOpenArticle={setSelectedArticle}
      />

      {/* Expandable Advanced Search System */}
      {isSearchOpen && (
        <AdvancedSearchPanel
          filters={filters}
          availableSources={availableSources}
          categoryCounts={categoryCounts}
          recentQueries={recentQueries}
          totalResults={displayedArticles.length}
          isSearching={isSearching}
          liveWebResult={liveWebResult}
          liveWebLoading={liveWebLoading}
          liveWebError={liveWebError}
          onUpdateFilters={handleUpdateFilters}
          onResetFilters={handleResetFilters}
          onSelectRecentQuery={(q) => {
            handleUpdateFilters({ q });
            saveQueryToHistory(q);
          }}
          onClearRecentQueries={() => setRecentQueries([])}
          onRunLiveWebSearch={handleRunLiveWebSearch}
          onClose={() => setIsSearchOpen(false)}
        />
      )}

      {/* Pending Live Updates Banner (when manual sync mode is active) */}
      {pendingUpdates.length > 0 && (
        <div className="border-b border-[#C8102E]/20 bg-[#C8102E]/5">
          <div className="mx-auto flex max-w-[1280px] items-center justify-between px-4 py-2.5 sm:px-6 lg:px-8">
            <p className="text-xs font-semibold text-[#1B2038]">
              {pendingUpdates.length}{" "}
              {pendingUpdates.length === 1
                ? "new U.S. story received live"
                : "new U.S. stories received live"}
              .
            </p>
            <button
              type="button"
              onClick={handleApplyPending}
              className="cursor-pointer rounded bg-[#C8102E] px-3 py-1 text-xs font-semibold text-white hover:bg-[#A60D26]"
            >
              Load now
            </button>
          </div>
        </div>
      )}

      {/* Secondary U.S. Desk Strip & Quick Search */}
      <div className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-4 px-4 py-2.5 sm:px-6 lg:px-8">
          <div
            role="tablist"
            aria-label="Filter by U.S. news section"
            className="flex items-center gap-1 overflow-x-auto"
          >
            {ALL_CATEGORIES.map((cat) => {
              const active = filters.category === cat;
              const count = categoryCounts[cat] ?? 0;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectCategory(cat)}
                  className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? "bg-[#1B2038] text-white"
                      : "text-slate-600 hover:bg-slate-100 hover:text-[#1B2038]"
                  }`}
                >
                  {cat}
                  {count > 0 && (
                    <span
                      className={`ml-1.5 font-mono-tabular ${
                        active ? "text-white/75" : "text-slate-400"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {!isSearchOpen && (
            <div className="hidden items-center gap-2 lg:flex">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={filters.q}
                  onChange={(e) => handleUpdateFilters({ q: e.target.value })}
                  placeholder="Quick search..."
                  aria-label="Quick news search"
                  className="h-8 w-56 rounded-md border border-slate-300 bg-[#FAF9F7] pr-3 pl-8 text-xs text-[#111827] placeholder:text-slate-400 focus:border-[#1B2038] focus:bg-white focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Content Workspace */}
      <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-8 sm:px-6 lg:px-8">
        {isInitialLoading ? (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-8">
              <div className="h-80 animate-pulse rounded-md bg-slate-200/70" />
              <div className="h-8 w-3/4 animate-pulse rounded bg-slate-200/70" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-slate-200/70" />
            </div>
            <div className="space-y-4 lg:col-span-4">
              <div className="h-24 animate-pulse rounded-md bg-slate-200/70" />
              <div className="h-24 animate-pulse rounded-md bg-slate-200/70" />
              <div className="h-24 animate-pulse rounded-md bg-slate-200/70" />
            </div>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-md border border-red-200 bg-white p-8 text-center"
          >
            <h2 className="font-display text-xl font-bold text-[#1B2038]">
              Connection interrupted
            </h2>
            <p className="mt-2 text-sm text-slate-600">{loadError}</p>
            <button
              type="button"
              onClick={handleManualRefresh}
              className="mt-4 cursor-pointer rounded-md bg-[#C8102E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#A60D26]"
            >
              Try again
            </button>
          </div>
        ) : (
          <>
            {/* Tier 1: Front-Page Editorial Hero (Lead Story + 3 Secondary Features) */}
            {showEditorialHero && leadArticle && (
              <section
                aria-label="Top United States headlines"
                className="mb-10 border-b border-slate-200 pb-10"
              >
                <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
                  {/* Lead Story (8 cols) */}
                  <article className="flex flex-col justify-between lg:col-span-8 lg:border-r lg:border-slate-200 lg:pr-8">
                    <div>
                      <div className="aspect-[16/9] w-full overflow-hidden rounded-md border border-slate-200 bg-slate-100">
                        <button
                          type="button"
                          onClick={() => setSelectedArticle(leadArticle)}
                          className="block h-full w-full cursor-pointer text-left"
                        >
                          <NewsImage
                            src={leadArticle.imageUrl}
                            alt={leadArticle.title}
                            category={leadArticle.category}
                            source={leadArticle.source}
                            className="h-full w-full transition-transform duration-300 hover:scale-[1.01]"
                            priority
                          />
                        </button>
                      </div>

                      <div className="mt-5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-[#C8102E]">
                          {leadArticle.category}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-[#1B2038]">
                          {leadArticle.source}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRelativeTime(leadArticle.publishedAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{leadArticle.readTimeMin} min read</span>
                      </div>

                      <h1
                        className="mt-2.5 font-display text-3xl font-bold leading-[1.15] text-[#1B2038] sm:text-4xl"
                        style={{ textWrap: "balance" }}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedArticle(leadArticle)}
                          className="cursor-pointer text-left transition-colors hover:text-[#C8102E]"
                        >
                          {leadArticle.title}
                        </button>
                      </h1>

                      <p className="mt-3 max-w-2xl text-base leading-relaxed text-slate-600">
                        {leadArticle.summary}
                      </p>
                    </div>

                    <div className="mt-5 flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => setSelectedArticle(leadArticle)}
                        className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-[#C8102E] hover:underline"
                      >
                        <span>Read story</span>
                        <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleSave(leadArticle)}
                        aria-label={
                          savedIds.has(leadArticle.id)
                            ? "Remove from saved"
                            : "Save story"
                        }
                        className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#1B2038]"
                      >
                        <Bookmark
                          className={`h-3.5 w-3.5 ${
                            savedIds.has(leadArticle.id)
                              ? "fill-[#1B2038] text-[#1B2038]"
                              : ""
                          }`}
                        />
                        <span>
                          {savedIds.has(leadArticle.id) ? "Saved" : "Save"}
                        </span>
                      </button>
                    </div>
                  </article>

                  {/* Secondary Features Stack (4 cols) */}
                  <div className="flex flex-col justify-between divide-y divide-slate-200 lg:col-span-4">
                    {secondaryArticles.map((item) => (
                      <article
                        key={item.id}
                        className="py-5 first:pt-0 last:pb-0"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="shrink-0 font-semibold text-[#C8102E]">
                              {item.category}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate font-medium text-[#1B2038]">
                              {item.source}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="shrink-0 whitespace-nowrap">
                              {formatRelativeTime(item.publishedAt)}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleToggleSave(item)}
                            aria-label={
                              savedIds.has(item.id)
                                ? "Remove from saved"
                                : "Save story"
                            }
                            className="cursor-pointer p-1 text-slate-400 hover:text-[#1B2038]"
                          >
                            <Bookmark
                              className={`h-3.5 w-3.5 ${
                                savedIds.has(item.id)
                                  ? "fill-[#1B2038] text-[#1B2038]"
                                  : ""
                              }`}
                            />
                          </button>
                        </div>

                        <h2
                          className="mt-2 font-display text-xl font-bold leading-snug text-[#1B2038]"
                          style={{ textWrap: "balance" }}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedArticle(item)}
                            className="cursor-pointer text-left transition-colors hover:text-[#C8102E]"
                          >
                            {item.title}
                          </button>
                        </h2>

                        <p className="mt-2 text-sm leading-relaxed text-slate-600 line-clamp-2">
                          {item.summary}
                        </p>
                      </article>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* Tier 2 & 3: Main Grid (8 cols) + Live Wire & Saved Rail (4 cols) */}
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
              {/* Main News Grid / Search Results */}
              <section aria-label="News stories" className="lg:col-span-8">
                <div className="mb-6 flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-[#1B2038]">
                      {hasCustomSearchActive
                        ? "Search Results"
                        : filters.category === "All"
                          ? "Latest U.S. Coverage"
                          : filters.category}
                    </h2>
                    {hasCustomSearchActive && (
                      <p className="mt-1 text-xs text-slate-500">
                        {filters.q ? `Query: "${filters.q}" · ` : ""}
                        <span className="font-mono-tabular">
                          {displayedArticles.length}
                        </span>{" "}
                        {displayedArticles.length === 1
                          ? "matching article"
                          : "matching articles"}
                      </p>
                    )}
                  </div>

                  {hasCustomSearchActive && (
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="cursor-pointer text-xs font-semibold text-[#C8102E] hover:underline"
                    >
                      Clear search
                    </button>
                  )}
                </div>

                {displayedArticles.length === 0 ? (
                  <div className="rounded-md border border-slate-200 bg-white px-6 py-12 text-center">
                    <h3 className="font-display text-xl font-bold text-[#1B2038]">
                      No stories match your current filters
                    </h3>
                    <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
                      Try removing keywords, widening the time window, or using{" "}
                      <strong>Search Live Web</strong> in Advanced Search.
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="cursor-pointer rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#1B2038] hover:bg-slate-50"
                      >
                        Show all U.S. stories
                      </button>
                      {filters.q.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsSearchOpen(true);
                            void handleRunLiveWebSearch();
                          }}
                          className="cursor-pointer rounded-md bg-[#1B2038] px-4 py-2 text-sm font-semibold text-white hover:bg-[#272F52]"
                        >
                          Search "{filters.q.trim()}" on Live Web
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                      {feedArticles.map((article) => (
                        <article
                          key={article.id}
                          className="flex flex-col justify-between rounded-md border border-slate-200 bg-white transition-colors hover:border-slate-300"
                        >
                          <div>
                            <button
                              type="button"
                              onClick={() => setSelectedArticle(article)}
                              className="block aspect-[16/10] w-full cursor-pointer overflow-hidden rounded-t-md border-b border-slate-100 text-left"
                            >
                              <NewsImage
                                src={article.imageUrl}
                                alt={article.title}
                                category={article.category}
                                source={article.source}
                                className="h-full w-full transition-transform duration-300 hover:scale-[1.02]"
                              />
                            </button>

                            <div className="p-5">
                              {/* Zero-Pill Metadata */}
                              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <span className="shrink-0 font-semibold text-[#C8102E]">
                                    {article.category}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate font-medium text-[#1B2038]">
                                    <HighlightText
                                      text={article.source}
                                      query={filters.q}
                                    />
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="shrink-0">
                                    {formatRelativeTime(article.publishedAt)}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => handleToggleSave(article)}
                                  aria-label={
                                    savedIds.has(article.id)
                                      ? "Remove from saved"
                                      : "Save story"
                                  }
                                  className="cursor-pointer p-1 text-slate-400 hover:text-[#1B2038]"
                                >
                                  <Bookmark
                                    className={`h-3.5 w-3.5 ${
                                      savedIds.has(article.id)
                                        ? "fill-[#1B2038] text-[#1B2038]"
                                        : ""
                                    }`}
                                  />
                                </button>
                              </div>

                              <h3
                                className="mt-2.5 font-display text-lg font-bold leading-snug text-[#1B2038]"
                                style={{ textWrap: "balance" }}
                              >
                                <button
                                  type="button"
                                  onClick={() => setSelectedArticle(article)}
                                  className="cursor-pointer text-left transition-colors hover:text-[#C8102E]"
                                >
                                  <HighlightText
                                    text={article.title}
                                    query={filters.q}
                                  />
                                </button>
                              </h3>

                              <p className="mt-2 text-sm leading-relaxed text-slate-600 line-clamp-3">
                                <HighlightText
                                  text={article.summary}
                                  query={filters.q}
                                />
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-xs">
                            <button
                              type="button"
                              onClick={() => setSelectedArticle(article)}
                              className="cursor-pointer font-semibold text-[#1B2038] hover:text-[#C8102E]"
                            >
                              Read summary
                            </button>

                            <a
                              href={article.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-500 hover:text-[#C8102E]"
                            >
                              <span>Source</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        </article>
                      ))}
                    </div>

                    {totalRemaining > 0 && (
                      <div className="mt-8 text-center">
                        <button
                          type="button"
                          onClick={() => setVisibleCount((prev) => prev + 16)}
                          className="cursor-pointer rounded-md border border-slate-300 bg-white px-6 py-2.5 text-sm font-semibold text-[#1B2038] transition-colors hover:bg-slate-50"
                        >
                          Load more stories (
                          <span className="font-mono-tabular">
                            {totalRemaining}
                          </span>{" "}
                          remaining)
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>

              {/* Right Rail: Live Wire & Saved Stories */}
              <aside
                aria-label="Live wire and saved stories"
                className="lg:col-span-4"
              >
                <div className="sticky top-24 rounded-md border border-slate-200 bg-white">
                  {/* Segmented Rail Switcher */}
                  <div className="flex border-b border-slate-200">
                    <button
                      type="button"
                      onClick={() => setSidebarTab("wire")}
                      className={`flex-1 cursor-pointer py-3 text-xs font-bold tracking-wide uppercase transition-colors ${
                        sidebarTab === "wire"
                          ? "border-b-2 border-[#C8102E] text-[#1B2038]"
                          : "text-slate-500 hover:text-[#1B2038]"
                      }`}
                    >
                      Live Wire
                    </button>
                    <button
                      type="button"
                      onClick={() => setSidebarTab("saved")}
                      className={`flex-1 cursor-pointer py-3 text-xs font-bold tracking-wide uppercase transition-colors ${
                        sidebarTab === "saved"
                          ? "border-b-2 border-[#C8102E] text-[#1B2038]"
                          : "text-slate-500 hover:text-[#1B2038]"
                      }`}
                    >
                      Saved (
                      <span className="font-mono-tabular">
                        {savedArticles.length}
                      </span>
                      )
                    </button>
                  </div>

                  {sidebarTab === "wire" ? (
                    <div className="divide-y divide-slate-100 px-5 py-2">
                      {articles.slice(0, 12).map((item) => (
                        <div key={item.id} className="py-3.5">
                          <div className="flex items-center gap-2 text-xs text-slate-500">
                            <span className="inline-flex items-center gap-1 font-mono-tabular font-semibold text-[#C8102E]">
                              <Clock className="h-3 w-3" aria-hidden="true" />
                              {formatClockTime(item.publishedAt)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate font-medium text-slate-700">
                              {item.source}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedArticle(item)}
                            className="mt-1 cursor-pointer text-left text-sm font-semibold leading-snug text-[#1B2038] transition-colors hover:text-[#C8102E]"
                          >
                            {item.title}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : savedArticles.length === 0 ? (
                    <div className="px-5 py-10 text-center">
                      <Bookmark
                        className="mx-auto h-6 w-6 text-slate-300"
                        aria-hidden="true"
                      />
                      <p className="mt-2.5 text-sm font-medium text-[#1B2038]">
                        No saved stories yet
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Click the bookmark icon on any article to read it later.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 px-5 py-2">
                      {savedArticles.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-start justify-between gap-3 py-3.5"
                        >
                          <div className="min-w-0">
                            <p className="text-xs text-slate-500">
                              <span className="font-semibold text-[#C8102E]">
                                {item.category}
                              </span>{" "}
                              · {item.source}
                            </p>
                            <button
                              type="button"
                              onClick={() => setSelectedArticle(item)}
                              className="mt-1 cursor-pointer text-left text-sm font-semibold leading-snug text-[#1B2038] hover:text-[#C8102E]"
                            >
                              {item.title}
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleToggleSave(item)}
                            aria-label="Remove saved story"
                            className="shrink-0 cursor-pointer p-1 text-slate-400 hover:text-[#C8102E]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </>
        )}
      </main>

      {/* Clean Institutional Footer */}
      <footer className="mt-14 border-t border-slate-200 bg-[#1B2038] text-white">
        <div className="mx-auto max-w-[1280px] px-4 py-10 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-8 md:flex-row md:items-center">
            <div className="flex items-center gap-4">
              <img
                src="/assets/aistudio/praise-fm-news500_4b38836c.png"
                alt="Praise FM News Logo"
                className="h-12 w-12 rounded-sm object-cover"
              />
              <div>
                <p className="font-display text-lg font-bold text-white">
                  Praise FM News
                </p>
                <p className="mt-0.5 text-xs text-white/70">
                  Real-time United States news, continuous reporting, and
                  independent coverage.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-white/80">
              {ALL_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    handleSelectCategory(cat);
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="cursor-pointer hover:text-white hover:underline"
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-6 text-xs text-white/55">
            <p>
              © {new Date().getFullYear()} Praise FM News. All rights reserved.
            </p>
            <p className="font-mono-tabular">
              Indexed outlets:{" "}
              {availableSources.length > 0 ? availableSources.length : 0} active
              U.S. sources
            </p>
          </div>
        </div>
      </footer>

      {/* Article Reader Modal */}
      <ArticleModal
        article={selectedArticle}
        isSaved={selectedArticle ? savedIds.has(selectedArticle.id) : false}
        onToggleSave={handleToggleSave}
        onClose={() => setSelectedArticle(null)}
      />
    </div>
  );
}
