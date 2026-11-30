import { useState } from "react";
import {
  Calendar,
  ExternalLink,
  Filter,
  Globe,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type {
  LiveWebSearchResult,
  NewsCategory,
  SearchFilters,
  SortOption,
  TimeRangeFilter,
} from "../types.ts";

interface AdvancedSearchPanelProps {
  filters: SearchFilters;
  availableSources: string[];
  categoryCounts: Record<string, number>;
  recentQueries: string[];
  totalResults: number;
  isSearching: boolean;
  liveWebResult: LiveWebSearchResult | null;
  liveWebLoading: boolean;
  liveWebError: string | null;
  onUpdateFilters: (patch: Partial<SearchFilters>) => void;
  onResetFilters: () => void;
  onSelectRecentQuery: (q: string) => void;
  onClearRecentQueries: () => void;
  onRunLiveWebSearch: () => void;
  onClose: () => void;
}

const CATEGORIES: NewsCategory[] = [
  "All",
  "U.S. News",
  "Politics",
  "World",
  "Business",
  "Sports",
  "Technology",
  "Science",
  "Health",
  "Culture",
  "Christian News",
];

const TIME_RANGES: Array<{ value: TimeRangeFilter; label: string }> = [
  { value: "all", label: "Any time" },
  { value: "1h", label: "Past hour" },
  { value: "24h", label: "Past 24 hours" },
  { value: "7d", label: "Past 7 days" },
  { value: "custom", label: "Custom range" },
];

const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: "recent", label: "Most recent" },
  { value: "relevance", label: "Highest relevance" },
  { value: "oldest", label: "Oldest first" },
];

export function AdvancedSearchPanel({
  filters,
  availableSources,
  categoryCounts,
  recentQueries,
  totalResults,
  isSearching,
  liveWebResult,
  liveWebLoading,
  liveWebError,
  onUpdateFilters,
  onResetFilters,
  onSelectRecentQuery,
  onClearRecentQueries,
  onRunLiveWebSearch,
  onClose,
}: AdvancedSearchPanelProps) {
  const [showSourcesDrawer, setShowSourcesDrawer] = useState(false);

  const toggleSource = (source: string) => {
    const exists = filters.sources.includes(source);
    const nextSources = exists
      ? filters.sources.filter((s) => s !== source)
      : [...filters.sources, source];
    onUpdateFilters({ sources: nextSources });
  };

  const hasActiveFilters =
    filters.q.trim() !== "" ||
    filters.category !== "All" ||
    filters.sources.length > 0 ||
    filters.timeRange !== "all" ||
    filters.onlyWithImage ||
    filters.sort !== "recent";

  return (
    <section
      aria-label="Advanced search system"
      className="border-b border-slate-200 bg-white"
    >
      <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8">
        {/* Top Row: Heading + Result Count + Reset */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal
              className="h-4 w-4 text-[#C8102E]"
              aria-hidden="true"
            />
            <h2 className="font-display text-lg font-bold text-[#1B2038]">
              Advanced U.S. News Search
            </h2>
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-600">
            <span className="font-mono-tabular font-medium text-[#1B2038]">
              {isSearching
                ? "Filtering..."
                : `${totalResults} ${totalResults === 1 ? "article found" : "articles found"}`}
            </span>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-[#C8102E] hover:underline"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear filters</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close search panel"
              className="cursor-pointer rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-[#1B2038]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main Search Input + Live Web Grounding Trigger */}
        <div className="mt-5 flex flex-col gap-3 md:flex-row">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={filters.q}
              onChange={(e) => onUpdateFilters({ q: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && filters.q.trim()) {
                  onSelectRecentQuery(filters.q.trim());
                }
              }}
              placeholder='Search headlines, topics, sources... Use "exact phrase" or -exclude'
              aria-label="Advanced search query"
              className="h-11 w-full rounded-md border border-slate-300 bg-white pr-10 pl-10 text-sm text-[#111827] placeholder:text-slate-400 focus:border-[#1B2038] focus:outline-none"
            />
            {filters.q && (
              <button
                type="button"
                aria-label="Clear search text"
                onClick={() => onUpdateFilters({ q: "" })}
                className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onRunLiveWebSearch}
            disabled={true}
            className="inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md bg-[#1B2038] px-5 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#272F52] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              AI search disabled
            </span>
          </button>
        </div>

        {/* Search Syntax Guide & Recent Queries */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <p>
            Syntax tip: use{" "}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono-tabular text-[#1B2038]">
              "federal reserve"
            </code>{" "}
            for exact phrases and{" "}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono-tabular text-[#1B2038]">
              -sports
            </code>{" "}
            to exclude terms.
          </p>

          {recentQueries.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-400">Recent searches:</span>
              {recentQueries.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => onSelectRecentQuery(item)}
                  className="cursor-pointer font-medium text-[#1B2038] underline decoration-slate-300 underline-offset-2 hover:text-[#C8102E] hover:decoration-[#C8102E]"
                >
                  {item}
                </button>
              ))}
              <button
                type="button"
                onClick={onClearRecentQueries}
                className="cursor-pointer text-slate-400 hover:text-slate-700"
                title="Clear recent searches"
              >
                ×
              </button>
            </div>
          )}
        </div>

        {/* Multi-Faceted Filter Controls */}
        <div className="mt-5 grid grid-cols-1 gap-4 border-t border-slate-100 pt-5 md:grid-cols-2 lg:grid-cols-4">
          {/* Category Filter */}
          <div>
            <label
              htmlFor="search-category"
              className="mb-1.5 block text-xs font-semibold text-slate-700"
            >
              Section
            </label>
            <select
              id="search-category"
              value={filters.category}
              onChange={(e) =>
                onUpdateFilters({ category: e.target.value as NewsCategory })
              }
              className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-[#111827] focus:border-[#1B2038] focus:outline-none"
            >
              {CATEGORIES.filter((cat) => cat === "All" || cat === filters.category || (categoryCounts[cat] ?? 0) > 0).map((cat) => (
                <option key={cat} value={cat}>
                  {cat} ({categoryCounts[cat] ?? 0})
                </option>
              ))}
            </select>
          </div>

          {/* Time Range Filter */}
          <div>
            <label
              htmlFor="search-timerange"
              className="mb-1.5 block text-xs font-semibold text-slate-700"
            >
              Time range
            </label>
            <select
              id="search-timerange"
              value={filters.timeRange}
              onChange={(e) =>
                onUpdateFilters({
                  timeRange: e.target.value as TimeRangeFilter,
                })
              }
              className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-[#111827] focus:border-[#1B2038] focus:outline-none"
            >
              {TIME_RANGES.map((tr) => (
                <option key={tr.value} value={tr.value}>
                  {tr.label}
                </option>
              ))}
            </select>
          </div>

          {/* Sort Order */}
          <div>
            <label
              htmlFor="search-sort"
              className="mb-1.5 block text-xs font-semibold text-slate-700"
            >
              Sort by
            </label>
            <select
              id="search-sort"
              value={filters.sort}
              onChange={(e) =>
                onUpdateFilters({ sort: e.target.value as SortOption })
              }
              className="h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-[#111827] focus:border-[#1B2038] focus:outline-none"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Sources Multi-Select Trigger + Image Filter */}
          <div className="flex flex-col justify-between">
            <span className="mb-1.5 block text-xs font-semibold text-slate-700">
              Sources & media
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSourcesDrawer((prev) => !prev)}
                aria-expanded={showSourcesDrawer}
                className="inline-flex h-10 flex-1 cursor-pointer items-center justify-between rounded-md border border-slate-300 bg-white px-3 text-sm text-[#111827] hover:border-slate-400"
              >
                <span className="truncate">
                  {filters.sources.length === 0
                    ? "All sources"
                    : `${filters.sources.length} ${filters.sources.length === 1 ? "source" : "sources"}`}
                </span>
                <Filter className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              </button>

              <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-slate-300 px-3 text-xs font-medium text-slate-700 select-none hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={filters.onlyWithImage}
                  onChange={(e) =>
                    onUpdateFilters({ onlyWithImage: e.target.checked })
                  }
                  className="h-3.5 w-3.5 accent-[#C8102E]"
                />
                <span className="whitespace-nowrap">With photo</span>
              </label>
            </div>
          </div>
        </div>

        {/* Custom Date Range Inputs */}
        {filters.timeRange === "custom" && (
          <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <Calendar className="h-4 w-4 text-slate-400" aria-hidden="true" />
              <span>Custom date range:</span>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="date-from" className="text-xs text-slate-600">
                From
              </label>
              <input
                id="date-from"
                type="date"
                value={filters.dateFrom}
                onChange={(e) => onUpdateFilters({ dateFrom: e.target.value })}
                className="h-9 rounded border border-slate-300 px-2.5 text-xs text-[#111827]"
              />
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="date-to" className="text-xs text-slate-600">
                To
              </label>
              <input
                id="date-to"
                type="date"
                value={filters.dateTo}
                onChange={(e) => onUpdateFilters({ dateTo: e.target.value })}
                className="h-9 rounded border border-slate-300 px-2.5 text-xs text-[#111827]"
              />
            </div>
          </div>
        )}

        {/* Multi-Source Checklist Drawer */}
        {showSourcesDrawer && (
          <div className="mt-4 border-t border-slate-100 pt-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                Filter by U.S. news outlets ({availableSources.length})
              </span>
              {filters.sources.length > 0 && (
                <button
                  type="button"
                  onClick={() => onUpdateFilters({ sources: [] })}
                  className="cursor-pointer text-xs font-semibold text-[#C8102E] hover:underline"
                >
                  Select all
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {availableSources.map((src) => {
                const checked = filters.sources.includes(src);
                return (
                  <label
                    key={src}
                    className={`flex cursor-pointer items-center gap-2 rounded border px-2.5 py-2 text-xs transition-colors ${
                      checked
                        ? "border-[#1B2038] bg-[#1B2038]/5 font-semibold text-[#1B2038]"
                        : "border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSource(src)}
                      className="h-3.5 w-3.5 accent-[#C8102E]"
                    />
                    <span className="truncate">{src}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Live Web Search Synthesis Result (Google Search Grounding) */}
        {(liveWebLoading || liveWebError || liveWebResult) && (
          <div className="mt-6 border-t border-slate-200 pt-5">
            {liveWebLoading && (
              <div className="py-4 text-sm text-slate-600">
                Searching verified U.S. news sources in real time for{" "}
                <strong className="text-[#1B2038]">"{filters.q}"</strong>...
              </div>
            )}

            {liveWebError && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {liveWebError}
              </div>
            )}

            {liveWebResult && !liveWebLoading && (
              <div className="rounded-md border border-slate-200 bg-[#FAF9F7] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <p className="text-xs font-semibold tracking-wider text-[#C8102E] uppercase">
                      Live Web Dispatch
                    </p>
                    <h3 className="mt-0.5 font-display text-lg font-bold text-[#1B2038]">
                      Briefing on "{liveWebResult.query}"
                    </h3>
                  </div>
                  <span className="font-mono-tabular text-xs text-slate-500">
                    Generated at{" "}
                    {new Date(liveWebResult.generatedAt).toLocaleTimeString(
                      "en-US",
                      { hour: "2-digit", minute: "2-digit" }
                    )}
                  </span>
                </div>

                <div className="mt-4 max-w-3xl space-y-3 text-sm leading-relaxed text-slate-800 whitespace-pre-line">
                  {liveWebResult.summary}
                </div>

                {liveWebResult.sources.length > 0 && (
                  <div className="mt-5 border-t border-slate-200 pt-3">
                    <p className="mb-2 text-xs font-semibold text-slate-600">
                      Verified sources cited:
                    </p>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                      {liveWebResult.sources.map((src) => (
                        <a
                          key={src.uri}
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#1B2038] underline decoration-slate-300 underline-offset-2 hover:text-[#C8102E] hover:decoration-[#C8102E]"
                        >
                          <span className="max-w-[220px] truncate">
                            {src.title}
                          </span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
