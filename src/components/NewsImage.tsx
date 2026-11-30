import { useState } from "react";

interface NewsImageProps {
  src: string | null;
  alt: string;
  category: string;
  source: string;
  className?: string;
  priority?: boolean;
  containerClassName?: string;
  onClick?: () => void;
  onUnavailable?: (url: string) => void;
}

// Keep the browser on HTTPS and use the same validity rule in App.tsx.
export function getNewsImageUrl(src: string | null | undefined): string | null {
  if (typeof src !== "string") return null;
  try {
    const url = new URL(src.trim());
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function NewsImage({
  src,
  alt,
  className = "",
  priority = false,
  containerClassName,
  onClick,
  onUnavailable,
}: NewsImageProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const imageUrl = getNewsImageUrl(src);

  // Remove the entire image slot, including its wrapper, when unavailable.
  if (!imageUrl || failedUrl === imageUrl) return null;

  const image = (
    <img
      key={imageUrl}
      src={imageUrl}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        setFailedUrl(imageUrl);
        onUnavailable?.(imageUrl);
      }}
      className={`bg-slate-100 object-contain object-center ${className}`}
    />
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={`Read story: ${alt}`} className={containerClassName}>
        {image}
      </button>
    );
  }
  return containerClassName ? <div className={containerClassName}>{image}</div> : image;
}
