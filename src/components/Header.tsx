import { Search, X, Radio } from "lucide-react";
import type { NewsCategory } from "../types.ts";

interface HeaderProps {
  activeCategory: NewsCategory;
  onSelectCategory: (category: NewsCategory) => void;
  isSearchOpen: boolean;
  onToggleSearch: () => void;
}

const HEADER_CATEGORIES: Array<{ label: string; value: NewsCategory }> = [
  { label: "Latest", value: "All" },
  { label: "U.S. News", value: "U.S. News" },
  { label: "Politics", value: "Politics" },
  { label: "World", value: "World" },
  { label: "Sports", value: "Sports" },
  { label: "Technology", value: "Technology" },
  { label: "Science", value: "Science" },
  { label: "Health", value: "Health" },
];

export function Header({
  activeCategory,
  onSelectCategory,
  isSearchOpen,
  onToggleSearch,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-2 px-3 sm:px-6 lg:px-8">
        {/* Zone 1: Custom Brand Logo + Single-line Wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectCategory("All");
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
          className="flex shrink-0 items-center gap-3 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C8102E]"
        >
          <img
            src="/assets/aistudio/praise-fm-news500_4b38836c.png"
            alt="Praise FM News Logo"
            className="h-9 w-9 shrink-0 rounded-sm object-cover shadow-xs"
          />
          <span className="font-display text-base sm:text-xl font-bold tracking-tight text-[#1B2038] whitespace-nowrap">
            Praise FM News
          </span>
        </a>

        {/* Zone 2: Primary sections; secondary strip remains available on mobile */}
        <nav
          aria-label="Primary sections"
          className="hidden h-full min-w-0 items-center gap-3 overflow-x-auto xl:flex"
        >
          {HEADER_CATEGORIES.map((cat) => {
            const isActive = activeCategory === cat.value;
            return (
              <button
                key={cat.value}
                type="button"
                onClick={() => onSelectCategory(cat.value)}
                className={`relative flex h-full cursor-pointer items-center px-0.5 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C8102E] ${
                  isActive
                    ? "text-[#C8102E]"
                    : "text-slate-600 hover:text-[#1B2038]"
                }`}
              >
                {cat.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-[#C8102E]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action */}
        <div className="flex shrink-0 items-center gap-2">
          <a href="https://praisefmradio.vercel.app" target="_blank" rel="noopener noreferrer" aria-label="Listen live to Praise FM USA" className="inline-flex items-center gap-1 rounded-md border border-[#C8102E] px-2 py-2 text-xs font-bold text-[#C8102E] hover:bg-red-50"><Radio className="h-4 w-4"/><span className="hidden sm:inline">Listen Live</span></a>
          <button
            type="button"
            onClick={onToggleSearch}
            aria-expanded={isSearchOpen}
            aria-label={isSearchOpen ? "Close Search" : "Advanced Search"}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-md px-2 sm:px-4 py-2 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C8102E] ${
              isSearchOpen
                ? "bg-[#1B2038] text-white hover:bg-[#262D4D]"
                : "bg-[#C8102E] text-white hover:bg-[#A60D26]"
            }`}
          >
            {isSearchOpen ? (
              <>
                <X className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Close Search</span>
              </>
            ) : (
              <>
                <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Advanced Search</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
