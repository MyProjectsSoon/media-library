import { useState } from 'react';

// 1–10 rating. Tap a star to set it, tap the same star again to clear.
export default function Stars({ value, onChange }) {
  const [hover, setHover] = useState(null);
  const shown = hover ?? value ?? 0;

  return (
    <div className="stars-wrap">
      <div className="stars" role="radiogroup" aria-label="Your rating out of 10" onMouseLeave={() => setHover(null)}>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={`${n} out of 10`}
            className={`star ${n <= shown ? 'on' : ''}`}
            onMouseEnter={() => setHover(n)}
            onClick={() => {
              setHover(null);
              onChange(value === n ? null : n);
            }}
          >
            ★
          </button>
        ))}
      </div>
      <span className="stars-value">{shown ? `${shown}/10` : 'Not rated'}</span>
    </div>
  );
}
