import { useEffect, useState } from "react";
import {
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  Globe,
  X,
} from "lucide-react";
import type { LiveWebSearchResult, NewsArticle } from "../types.ts";
import { formatFullDateTime } from "../utils/formatters.ts";
import { NewsImage } from "./NewsImage.tsx";

interface ArticleModalProps {
  article: NewsArticle | null;
  isSaved: boolean;
  onToggleSave: (article: NewsArticle) => void;
  onClose: () => void;
  onImageUnavailable?: (url: string) => void;
}

export function ArticleModal({
  article,
  isSaved,
  onToggleSave,
  onImageUnavailable,
  onClose,
}: ArticleModalProps) {
  const [copied, setCopied] = useState(false);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);
  const [contextResult, setContextResult] =
    useState<LiveWebSearchResult | null>(null);

  useEffect(() => {
    setCopied(false);
    setContextLoading(false);
    setContextError(null);
    setContextResult(null);
  }, [article?.id]);

  useEffect(() => {
    if (!article) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [article, onClose]);

  if (!article) return null;
  const hasPreview = article.summary.trim().length >= 15 &&
    !/^Read the original report from .+ for full details\.?$/i.test(article.summary.trim());

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(article.link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleFetchContext = async () => {
    setContextLoading(true);
    setContextError(null);
    try {
      const res = await fetch("/api/news/context", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: article.title,
          source: article.source,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setContextError(
          data.error || "Unable to load live background for this story."
        );
      } else {
        setContextResult(data as LiveWebSearchResult);
      }
    } catch {
      setContextError("Network error while retrieving live story context.");
    } finally {
      setContextLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1B2038]/60 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="article-modal-title"
    >
      <article
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl"
      >
        {/* Top Action Strip */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white/95 px-6 py-3.5 backdrop-blur-xs">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span className="font-semibold text-[#C8102E]">
              {article.category}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-[#1B2038]">
              {article.source}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleSave(article)}
              aria-label={isSaved ? "Remove from saved" : "Save story"}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                isSaved
                  ? "bg-[#1B2038] text-white"
                  : "text-slate-600 hover:bg-slate-100 hover:text-[#1B2038]"
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSaved ? "Saved" : "Save"}</span>
            </button>

            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy article link"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-[#1B2038]"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-700" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy link</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close reader"
              className="cursor-pointer rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#1B2038]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="px-6 py-6 sm:px-8">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <time dateTime={article.publishedAt}>
              {formatFullDateTime(article.publishedAt)}
            </time>
            <span aria-hidden="true">·</span>
            <span>Article preview</span>
          </div>

          <h2
            id="article-modal-title"
            className="font-display text-2xl font-bold leading-tight text-[#1B2038] sm:text-3xl"
            style={{ textWrap: "balance" }}
          >
            {article.title}
          </h2>

          <NewsImage
            src={article.imageUrl}
            alt={article.title}
            category={article.category}
            source={article.source}
            className="h-full w-full"
            containerClassName="mt-5 aspect-[16/9] w-full overflow-hidden rounded-md border border-slate-200"
            onUnavailable={onImageUnavailable}
            priority
          />

          <section aria-label="Article preview" className="mt-6">
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#C8102E]">
              {hasPreview ? "Article preview" : "Original report"}
            </p>
            <p className="max-w-prose whitespace-pre-line text-base leading-relaxed text-slate-800">
              {hasPreview ? article.summary : "A preview is not available for this story. Read the full report at the original source."}
            </p>
            <p className="mt-3 text-xs text-slate-500">
              Source: {article.source}. Full article available from the original publisher.
            </p>
          </section>

          {/* Actions Row */}
          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-5">
            <a
              href={article.link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-md bg-[#C8102E] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#A60D26]"
            >
              <span>Continue reading at source</span>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>

            <button
              type="button"
              onClick={handleFetchContext}
              disabled={contextLoading}
              className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-[#1B2038] transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Globe className="h-4 w-4 text-[#C8102E]" aria-hidden="true" />
              <span>
                {contextLoading ? "Loading context..." : "Get live context"}
              </span>
            </button>
          </div>

          {/* Grounded Context Section */}
          {(contextError || contextResult) && (
            <div className="mt-6 rounded-md border border-slate-200 bg-[#FAF9F7] p-5">
              {contextError && (
                <p className="text-sm text-red-700">{contextError}</p>
              )}

              {contextResult && (
                <div>
                  <p className="text-xs font-semibold tracking-wider text-[#C8102E] uppercase">
                    Verified Editorial Context
                  </p>
                  <div className="mt-2.5 space-y-3 text-sm leading-relaxed text-slate-800 whitespace-pre-line">
                    {contextResult.summary}
                  </div>

                  {contextResult.sources.length > 0 && (
                    <div className="mt-4 border-t border-slate-200 pt-3">
                      <p className="mb-1.5 text-xs font-semibold text-slate-600">
                        Reference sources:
                      </p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                        {contextResult.sources.map((src) => (
                          <a
                            key={src.uri}
                            href={src.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#1B2038] underline decoration-slate-300 underline-offset-2 hover:text-[#C8102E]"
                          >
                            <span className="max-w-[200px] truncate">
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
      </article>
    </div>
  );
}
