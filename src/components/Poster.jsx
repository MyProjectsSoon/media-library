import { useEffect, useRef, useState } from 'react';

// Shows a cover image; falls back to a second image, then to a lettered placeholder.
// While an image is still downloading, a soft shimmer placeholder is shown behind it.
export default function Poster({ src, fallback, title, className = '' }) {
  const sources = [src, fallback].filter(Boolean);
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef(null);
  useEffect(() => setIndex(0), [src, fallback]);

  // Reset the loading state for each new image; cached images may already be complete.
  useEffect(() => {
    const img = imgRef.current;
    setLoaded(Boolean(img && img.complete && img.naturalWidth > 0));
  }, [index, src, fallback]);

  if (index >= sources.length) {
    return (
      <div className={`poster poster-empty ${className}`} aria-label={title}>
        <span>{title?.[0]?.toUpperCase() || '?'}</span>
      </div>
    );
  }
  return (
    <span className={`poster-frame ${loaded ? '' : 'is-loading'}`}>
      <img
        ref={imgRef}
        className={`poster ${loaded ? '' : 'poster-loading'} ${className}`}
        src={sources[index]}
        alt={title}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={() => setIndex((i) => i + 1)}
      />
    </span>
  );
}
