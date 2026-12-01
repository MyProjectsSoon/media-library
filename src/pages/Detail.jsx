import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import Poster from '../components/Poster.jsx';
import Stars from '../components/Stars.jsx';
import { getMedia, removeEntry, saveEntry } from '../api.js';
import { STATUSES, statusLabel, typeLabel } from '../labels.js';

export default function Detail() {
  const { type, id } = useParams();
  const [media, setMedia] = useState(null);
  const [entry, setEntryState] = useState(null);
  // Mirror of `entry` that is current immediately, so two quick taps (status, then rating) don't overwrite each other.
  const entryRef = useRef(null);
  const queueRef = useRef(Promise.resolve());
  const setEntry = (value) => {
    entryRef.current = value;
    setEntryState(value);
  };
  const [error, setError] = useState(null);
  const [steam, setSteam] = useState(null);
  const [saveError, setSaveError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setMedia(null);
    setEntry(null);
    setSteam(null);
    setError(null);
    setSaveError(null);
    getMedia(type, id)
      .then((data) => {
        if (cancelled) return;
        setMedia(data.media);
        setEntry(data.entry);
        setSteam(data.steam || null);
        document.title = `${data.media.title} — Shelf`;
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
      document.title = 'Shelf — my media library';
    };
  }, [type, id]);

  if (error) return <p className="notice notice-error">Couldn’t load this title: {error}</p>;
  if (!media) return <p className="notice notice-loading">Loading…</p>;

  const facts = steam
    ? [
        ...media.facts,
        { label: 'Steam playtime', value: formatPlaytime(steam.playtimeMinutes) },
        { label: 'Last played', value: steam.lastPlayedAt ? new Date(steam.lastPlayedAt * 1000).toLocaleDateString() : 'Never' },
      ]
    : media.facts;

  // Saves run one after another, so they reach the server in the order they were made.
  const enqueue = (operation) => {
    const run = queueRef.current.then(operation);
    queueRef.current = run.catch(() => {});
    return run;
  };

  // After a failed save, show what the server actually has.
  const resync = () =>
    getMedia(type, id)
      .then((data) => setEntry(data.entry))
      .catch(() => {});

  const save = async (changes) => {
    setSaveError(null);
    const previous = entryRef.current;
    const next = {
      type,
      id,
      title: media.title,
      year: media.year,
      poster: media.poster,
      posterFallback: media.posterFallback,
      creator: media.creator,
      // Rating something that isn't on a list yet files it under Finished.
      status: previous?.status ?? 'finished',
      rating: previous?.rating ?? null,
      ...changes,
    };
    setEntry(next); // show the change right away
    try {
      await enqueue(() => saveEntry(type, id, next));
    } catch (err) {
      setSaveError(err.message);
      resync();
    }
  };

  const remove = async () => {
    setSaveError(null);
    setEntry(null);
    try {
      await enqueue(() => removeEntry(type, id));
    } catch (err) {
      setSaveError(err.message);
      resync();
    }
  };

  return (
    <article className="detail">
      <div className="detail-poster">
        <Poster src={media.poster} fallback={media.posterFallback} title={media.title} />
      </div>

      <div className="detail-body">
        <div className="detail-kicker">{typeLabel(type)}</div>
        <h1>
          {media.title} {media.year && <span className="detail-year">({media.year})</span>}
        </h1>
        {media.creator && (
          <p className="detail-creator">
            {media.creatorLabel} <strong>{media.creator}</strong>
          </p>
        )}
        {media.genres.length > 0 && (
          <div className="chips">
            {media.genres.map((g) => (
              <span key={g} className="chip">
                {g}
              </span>
            ))}
          </div>
        )}

        <section className="shelf-box">
          <h2>{entry ? 'On your shelf' : 'Add to your shelf'}</h2>
          <div className="status-row">
            {STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                className={`status-btn ${entry?.status === s ? 'selected' : ''}`}
                aria-pressed={entry?.status === s}
                onClick={() => save({ status: s })}
              >
                {statusLabel(s, type)}
              </button>
            ))}
          </div>
          <div className="rating-row">
            <span className="rating-label">Your rating</span>
            <Stars value={entry?.rating ?? null} onChange={(rating) => save({ rating })} />
          </div>
          {entry && (
            <button type="button" className="link-btn" onClick={remove}>
              Remove from shelf
            </button>
          )}
          {saveError && <p className="notice-error small">Couldn’t save: {saveError}</p>}
        </section>

        {media.ratings.length > 0 && (
          <section className="scores">
            {media.ratings.map((r) => (
              <div key={r.source} className="score">
                <div className="score-value">{r.value}</div>
                <div className="score-source">{r.source}</div>
                {r.note && <div className="score-note">{r.note}</div>}
              </div>
            ))}
          </section>
        )}

        {media.overview && <p className="overview">{media.overview}</p>}

        {facts.length > 0 && (
          <dl className="facts">
            {facts.map((f) => (
              <div key={f.label} className="fact">
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        )}

        <p className="links">
          {media.links.map((l) => (
            <a key={l.label} href={l.value} target="_blank" rel="noreferrer">
              View on {l.label} ↗
            </a>
          ))}
        </p>
      </div>
    </article>
  );
}

function formatPlaytime(minutes) {
  if (!minutes) return 'Not played yet';
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return `${hours < 10 ? hours.toFixed(1) : Math.round(hours).toLocaleString()} hours`;
}
