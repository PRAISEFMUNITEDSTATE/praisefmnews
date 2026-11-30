import { useState, useEffect } from "react";
import { ImageOff, Radio } from "lucide-react";

interface NewsImageProps {
  src: string | null;
  alt: string;
  category: string;
  source: string;
  className?: string;
  priority?: boolean;
}

export function NewsImage({
  src,
  alt,
  category,
  source,
  className = "",
  priority = false,
}: NewsImageProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  const imageUrl = src?.trim();

  const validImage =
    imageUrl && /^https:\/\//i.test(imageUrl);

  // Editorial placeholder
  if (!validImage || hasError) {
    return (
      <div
        className={`relative flex flex-col justify-between
          overflow-hidden bg-gradient-to-br
          from-[#1B2038] via-[#232A48] to-[#131729]
          p-5 text-white ${className}`}
        role="img"
        aria-label={`Photo unavailable: ${alt}`}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-widest text-white/80">
            {category}
          </span>

          <Radio
            className="h-4 w-4 text-[#C8102E]"
            aria-hidden="true"
          />
        </div>

        <div className="flex flex-1 flex-col items-center justify-center py-4">
          <ImageOff
            className="mb-3 h-8 w-8 text-white/30"
            aria-hidden="true"
          />

          <span className="text-xs text-white/50">
            Photo unavailable
          </span>
        </div>

        <div>
          <p className="text-xs font-medium text-white/60">
            {source}
          </p>

          <p className="mt-1 text-[10px] uppercase tracking-widest text-white/40">
            Praise FM News
          </p>
        </div>
      </div>
    );
  }

  // Original article photograph
  return (
    <img
      src={imageUrl}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={`bg-slate-100 object-contain
        object-center ${className}`}
    />
  );
}