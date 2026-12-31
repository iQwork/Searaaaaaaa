import { useState } from 'react';
import { Layers } from 'lucide-react';
import { sanitizeImageUrl } from '../../utils/ceramic';

interface SafeImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}

function resolveBaseAssetUrl(url: string): string {
  if (url.startsWith('/src/assets/images/')) {
    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
    return `${base}${url}`;
  }
  return url;
}

export function SafeImage({ src, alt, className = '', fallbackLabel }: SafeImageProps) {
  const [failed, setFailed] = useState(false);
  const sanitized = sanitizeImageUrl(src);
  const validSrc = sanitized ? resolveBaseAssetUrl(sanitized) : '';

  if (!validSrc || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#ECEAE4] text-[#6B6760] ${className}`}
        role="img"
        aria-label={alt}
      >
        <Layers className="h-7 w-7 opacity-40" strokeWidth={1.25} />
        <span className="mt-2 px-3 text-center text-xs font-medium tracking-wide opacity-70">
          {fallbackLabel || alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={validSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
      loading="lazy"
      decoding="async"
    />
  );
}
