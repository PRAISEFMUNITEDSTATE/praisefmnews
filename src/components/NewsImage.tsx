import { useState, useEffect, useId } from "react";
import { Radio } from "lucide-react";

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
  const gridId = useId();
  useEffect(() => setHasError(false), [src]);

  if (!src || hasError) {
    return (
      <div
        className={`relative flex flex-col justify-between overflow-hidden bg-gradient-to-br from-[#1B2038] via-[#232A48] to-[#131729] p-5 text-white ${className}`}
        role="img"
        aria-label={alt}
      >
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full opacity-15"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <defs>
            <pattern
              id={gridId}
              width="24"
              height="24"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 24 0 L 0 0 0 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="0.6"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${gridId})`} />
        </svg>

        <div className="relative z-10 flex items-center justify-between">
          <span className="text-xs font-semibold tracking-wider text-white/80 uppercase">
            {category}
          </span>
          <Radio className="h-4 w-4 text-[#C8102E]" aria-hidden="true" />
        </div>

        <div className="relative z-10 mt-6">
          <p className="text-xs font-medium text-white/65">{source}</p>
          <p className="mt-1 font-display text-base font-semibold leading-snug text-white/95 line-clamp-2">
            {alt}
          </p>
        </div>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading={priority ? "eager" : "lazy"}
      onError={() => setHasError(true)}
      className={`object-cover ${className}`}
    />
  );
}
