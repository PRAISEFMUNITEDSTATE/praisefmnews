import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import type { NewsArticle } from "../types.ts";
import { formatClockTime, formatEditionHeaderDate } from "../utils/formatters.ts";

interface LiveDispatchBarProps {
  connectionStatus: "connected" | "connecting" | "reconnecting";
  lastUpdated: string;
  isRefreshing: boolean;
  autoApplyUpdates: boolean;
  onToggleAutoApply: () => void;
  onManualRefresh: () => void;
  breakingArticles: NewsArticle[];
  onOpenArticle: (article: NewsArticle) => void;
}

export function LiveDispatchBar({
  connectionStatus,
  lastUpdated,
  isRefreshing,
  autoApplyUpdates,
  onToggleAutoApply,
  onManualRefresh,
  breakingArticles,
  onOpenArticle,
}: LiveDispatchBarProps) {
  const [tickerIndex, setTickerIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

  const safeList = breakingArticles.slice(0, 6);

  useEffect(() => {
    if (safeList.length <= 1 || isPaused) return;
    const timer = window.setInterval(() => {
      setTickerIndex((prev) => (prev + 1) % safeList.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [safeList.length, isPaused]);

  const activeItem = safeList[tickerIndex % Math.max(1, safeList.length)];

  return (
    <div className="border-b border-[#2B3254] bg-[#1B2038] text-white">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-2 px-4 py-2.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:gap-6 lg:px-8">
        {/* Live Stream Connection & U.S. Edition Clock */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <div className="flex items-center gap-2 font-semibold whitespace-nowrap">
            <span
              className={`h-2 w-2 rounded-full ${
                connectionStatus === "connected"
                  ? "bg-[#E11D48] animate-pulse"
                  : "bg-amber-400"
              }`}
              aria-hidden="true"
            />
            <span>
              {connectionStatus === "connected"
                ? "Live"
                : connectionStatus === "connecting"
                  ? "Connecting"
                  : "Reconnecting"}
            </span>
          </div>

          <span aria-hidden="true" className="text-white/25">
            |
          </span>

          <span className="hidden text-white/75 sm:inline">
            {formatEditionHeaderDate()}
          </span>

          <span aria-hidden="true" className="hidden text-white/25 sm:inline">
            ·
          </span>

          <span className="font-mono-tabular text-white/75 whitespace-nowrap">
            Updated {formatClockTime(lastUpdated)}
          </span>
        </div>

        {/* Live Breaking Headline Rotator */}
        {activeItem && (
          <div
            className="flex min-w-0 flex-1 items-center gap-2"
            onMouseEnter={() => setIsPaused(true)}
            onMouseLeave={() => setIsPaused(false)}
          >
            <span className="shrink-0 bg-[#C8102E] px-2 py-0.5 text-[11px] font-bold tracking-wider uppercase">
              Breaking
            </span>
            <button
              type="button"
              onClick={() => onOpenArticle(activeItem)}
              className="min-w-0 flex-1 cursor-pointer truncate text-left text-xs font-medium text-white/95 hover:underline focus-visible:outline-1 focus-visible:outline-white"
              title={activeItem.title}
            >
              {activeItem.title}
            </button>
            {safeList.length > 1 && (
              <div className="hidden shrink-0 items-center gap-0.5 sm:flex">
                <button
                  type="button"
                  aria-label="Previous headline"
                  onClick={() =>
                    setTickerIndex(
                      (prev) => (prev - 1 + safeList.length) % safeList.length
                    )
                  }
                  className="cursor-pointer rounded p-1 text-white/65 hover:bg-white/10 hover:text-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Next headline"
                  onClick={() =>
                    setTickerIndex((prev) => (prev + 1) % safeList.length)
                  }
                  className="cursor-pointer rounded p-1 text-white/65 hover:bg-white/10 hover:text-white"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Real-time Controls */}
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={onToggleAutoApply}
            aria-pressed={autoApplyUpdates}
            className="cursor-pointer text-xs font-medium text-white/80 whitespace-nowrap hover:text-white focus-visible:outline-1 focus-visible:outline-white"
          >
            Auto-sync: {autoApplyUpdates ? "On" : "Manual"}
          </button>

          <button
            type="button"
            onClick={onManualRefresh}
            disabled={isRefreshing}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{isRefreshing ? "Syncing" : "Refresh"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
