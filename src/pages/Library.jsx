import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useParams } from 'react-router-dom';
import Poster from '../components/Poster.jsx';
import SteamBar from '../components/SteamBar.jsx';
import { getLibrary } from '../api.js';
import { STATUSES, TYPES, statusLabel } from '../labels.js';

const SORTS = {
  recent: { label: 'Recently added', fn: () => 0 }, // keeps the server's order
  rating: { label: 'My rating', fn: (a, b) => (b.rating ?? -1) - (a.rating ?? -1) },
  title: { label: 'Title', fn: (a, b) => a.title.localeCompare(b.title) },
  year: { label: 'Year', fn: (a, b) => (b.year ?? '').localeCompare(a.year ?? '') },
};

export default function Library() {
  const { type = 'movie' } = useParams();
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('recent');

  const reload = () =>
    getLibrary()
      .then(setItems)
      .catch((err) => setError(err.message));
  useEffect(() => {
    reload();
  }, []);
  useEffect(() => setStatus('all'), [type]);

  const ofType = useMemo(() => (items || []).filter((i) => i.type === type), [items, type]);
  const shown = useMemo(
    () => ofType.filter((i) => status === 'all' || i.status === status).sort(SORTS[sort].fn),
    [ofType, status, sort]
  );
  const count = (s) => ofType.filter((i) => i.status === s).length;

  if (!TYPES.some((t) => t.key === type)) return <p className="notice">Page not found.</p>;
  if (error) return <p className="notice notice-error">Couldn’t load your library: {error}</p>;

  return (
    <div className="library">
      <h1>My Library</h1>

      <div className="tabs">
        {TYPES.map((t) => (
          <NavLink key={t.key} to={`/library/${t.key}`} className={`tab ${t.key === type ? 'tab-active' : ''}`}>
            {t.label}
            <span className="tab-count">{(items || []).filter((i) => i.type === t.key).length}</span>
          </NavLink>
        ))}
      </div>

      {type === 'game' && <SteamBar onLibraryChange={reload} />}

      <div className="filters">
        <div className="filter-chips">
          <button type="button" className={`filter ${status === 'all' ? 'selected' : ''}`} onClick={() => setStatus('all')}>
            All <span>{ofType.length}</span>
          </button>
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              className={`filter ${status === s ? 'selected' : ''}`}
              onClick={() => setStatus(s)}
            >
              {statusLabel(s, type)} <span>{count(s)}</span>
            </button>
          ))}
        </div>
        <label className="sort">
          Sort by
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            {Object.entries(SORTS).map(([key, s]) => (
              <option key={key} value={key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {items === null ? (
        <p className="notice notice-loading">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="notice notice-empty">
          {ofType.length === 0 ? 'Nothing here yet. Search for a title to add it.' : 'Nothing with this status.'}
        </p>
      ) : (
        <div className="grid">
          {shown.map((item) => (
            <Link key={item.id} to={`/media/${item.type}/${item.id}`} className="card">
              <div className="card-poster">
                <Poster src={item.poster} fallback={item.posterFallback} title={item.title} />
                {item.rating && <span className="card-rating">★ {item.rating}</span>}
              </div>
              <span className="card-title">{item.title}</span>
              <span className="card-meta">{[item.year, item.creator].filter(Boolean).join(' · ')}</span>
              <span className={`badge badge-${item.status}`}>{statusLabel(item.status, item.type)}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
