import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { searchSource } from '../api.js';

const SOURCES = ['screen', 'book', 'game'];
const SOURCE_NAMES = { screen: 'movies/TV', book: 'books', game: 'games' };
const GROUPS = [
  { type: 'movie', label: 'Movies' },
  { type: 'tv', label: 'TV' },
  { type: 'book', label: 'Books' },
  { type: 'game', label: 'Games' },
];

export default function SearchBar({ compact = false, autoFocus = false }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState({}); // { screen: [...], book: [...], game: [...] }
  const [pending, setPending] = useState(0);
  const [failed, setFailed] = useState([]);
  const [resultsFor, setResultsFor] = useState(''); // the query the shown results belong to
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const boxRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();

  // Close and clear when the page changes.
  useEffect(() => {
    setOpen(false);
    setQuery('');
  }, [location.pathname]);

  // Debounced search; each source fills in as soon as it answers.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults({});
      setPending(0);
      setFailed([]);
      setResultsFor('');
      return;
    }
    // Mark the search as in progress straight away, so "Nothing found" can't flash during the debounce.
    setPending(SOURCES.length);
    setFailed([]);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setResults({}); // drop the previous query's results before the new ones arrive
      setResultsFor(q);
      SOURCES.forEach((source) => {
        searchSource(source, q, controller.signal)
          .then((items) => setResults((r) => ({ ...r, [source]: items })))
          .catch((err) => {
            if (err.name === 'AbortError') return;
            setResults((r) => ({ ...r, [source]: [] }));
            setFailed((f) => [...f, source]);
          })
          .finally(() => {
            if (!controller.signal.aborted) setPending((p) => p - 1);
          });
      });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  // Close when tapping outside.
  useEffect(() => {
    const onDown = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  const groups = useMemo(() => {
    const all = [...(results.screen || []), ...(results.book || []), ...(results.game || [])];
    return GROUPS.map((g) => ({ ...g, items: all.filter((i) => i.type === g.type).slice(0, 5) })).filter(
      (g) => g.items.length
    );
  }, [results]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  useEffect(() => setActive(-1), [query]);

  const go = (item) => {
    setOpen(false);
    navigate(`/media/${item.type}/${item.id}`);
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }
    // Ignore the keys while the list still shows results for an older query.
    if (!flat.length || resultsFor !== query.trim()) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (a + 1) % flat.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a <= 0 ? flat.length - 1 : a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(flat[active >= 0 ? active : 0]);
    }
  };

  const typed = query.trim().length >= 2;
  const showPanel = open && typed;
  let index = -1;

  return (
    <div className={`search ${compact ? 'search-compact' : ''}`} ref={boxRef}>
      <div className="search-field">
        <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M16.5 16.5 21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          value={query}
          autoFocus={autoFocus}
          placeholder={compact ? 'Search…' : 'Search movies, TV, books, games…'}
          aria-label="Search for a movie, TV show, book or game"
          autoComplete="off"
          enterKeyHint="search"
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {pending > 0 && <span className="spinner" aria-label="Searching" />}
      </div>

      {showPanel && (
        <div className="suggestions" role="listbox">
          {groups.map((g) => (
            <div key={g.type} className="suggest-group">
              <div className="suggest-heading">{g.label}</div>
              {g.items.map((item) => {
                index += 1;
                const i = index;
                return (
                  <button
                    key={`${item.type}-${item.id}`}
                    type="button"
                    role="option"
                    aria-selected={i === active}
                    className={`suggest-item ${i === active ? 'active' : ''}`}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => go(item)}
                  >
                    {item.thumb ? (
                      <img className={`suggest-thumb thumb-${item.type}`} src={item.thumb} alt="" loading="lazy" />
                    ) : (
                      <span className={`suggest-thumb thumb-${item.type} thumb-empty`} />
                    )}
                    <span className="suggest-text">
                      <span className="suggest-title">{item.title}</span>
                      <span className="suggest-meta">{[item.year, item.subtitle].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
          {!groups.length && !(pending === 0 && resultsFor === query.trim()) && (
            <div className="suggest-note">Searching…</div>
          )}
          {!groups.length && pending === 0 && resultsFor === query.trim() && failed.length < SOURCES.length && (
            <div className="suggest-note">Nothing found for “{query.trim()}”.</div>
          )}
          {pending === 0 && failed.length > 0 && (
            <div className="suggest-note suggest-error">
              Couldn’t reach {failed.map((f) => SOURCE_NAMES[f]).join(', ')} search.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
