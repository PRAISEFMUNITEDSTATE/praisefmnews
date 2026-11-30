export type NewsCategory =
  | "All"
  | "U.S. News"
  | "Politics"
  | "Business"
  | "Technology"
  | "Science"
  | "World"
  | "Health"
  | "Sports"
  | "Culture"
  | "Christian News";

export type TimeRangeFilter = "all" | "1h" | "24h" | "7d" | "custom";

export type SortOption = "recent" | "oldest" | "relevance";

export interface NewsArticle {
  id: string;
  title: string;
  summary: string;
  link: string;
  source: string;
  category: Exclude<NewsCategory, "All">;
  publishedAt: string;
  imageUrl: string | null;
  readTimeMin: number;
  relevanceScore?: number;
}

export interface SearchFilters {
  q: string;
  category: NewsCategory;
  sources: string[];
  timeRange: TimeRangeFilter;
  dateFrom: string;
  dateTo: string;
  onlyWithImage: boolean;
  sort: SortOption;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface LiveWebSearchResult {
  query: string;
  summary: string;
  sources: GroundingSource[];
  generatedAt: string;
}

export interface NewsInitPayload {
  articles: NewsArticle[];
  sources: string[];
  categoryCounts: Record<string, number>;
  lastUpdated: string;
  feedStatus?: {total: number; successful: number; failed: number};
  stale?: boolean;
}

export interface NewsUpdatePayload {
  newArticles: NewsArticle[];
  totalCount: number;
  sources: string[];
  categoryCounts: Record<string, number>;
  lastUpdated: string;
}
