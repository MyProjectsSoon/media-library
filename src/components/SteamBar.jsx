import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { disconnectSteam, getSteamStatus, syncSteam, undoSteamSync } from '../api.js';

// Steam connection and sync controls, shown at the top of the Games tab.
export default function SteamBar({ onLibraryChange }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(null); // 'sync' | 'undo' | 'disconnect'
  const [message, setMessage] = useState(null); // { text, error }
  const [params, setParams] = useSearchParams();
  const wasSyncing = useRef(false);

  const refresh = () =>
    getSteamStatus()
      .then((s) => {
        setStatus(s);
        // A background sync (e.g. the first one after sign-in) just finished: show its result and reload the shelf.
        if (wasSyncing.current && !s.syncing) {
          if (s.lastSync) setMessage(resultMessage(s.lastSync));
          onLibraryChange?.();
        }
        wasSyncing.current = s.syncing;
        return s;
      })
      .catch((err) => setMessage({ text: `Couldn’t check Steam: ${err.message}`, error: true }));

  useEffect(() => {
    refresh();
  }, []);

  // Messages from the Steam sign-in redirect.
  useEffect(() => {
    const error = params.get('steam_error');
    if (params.get('steam') === 'connected') setMessage({ text: 'Signed in. Syncing your Steam library…' });
    else if (error) setMessage({ text: error, error: true });
    if (error || params.get('steam')) setParams({}, { replace: true });
  }, []);

  // While a sync runs in the background, check on it every couple of seconds.
  useEffect(() => {
    if (!status?.syncing) return undefined;
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [status?.syncing]);

  const act = async (kind, fn) => {
    setBusy(kind);
    setMessage(null);
    try {
      const out = await fn();
      if (kind === 'sync') setMessage(resultMessage(out));
      if (kind === 'undo') setMessage({ text: `Removed ${plural(out.removed, 'game')}. They won’t be added again.` });
      onLibraryChange?.();
    } catch (err) {
      setMessage({ text: err.message, error: true });
    } finally {
      setBusy(null);
      refresh();
    }
  };

  if (!status) return null;

  let body;
  if (!status.configured) {
    body = (
      <p className="steam-text steam-text-plain">
        To sync your Steam library, add <code>STEAM_API_KEY</code> to <code>.env</code> (get a key at{' '}
        <a href="https://steamcommunity.com/dev/apikey" target="_blank" rel="noreferrer">
          steamcommunity.com/dev/apikey
        </a>
        ), then restart the app.
      </p>
    );
  } else if (!status.connected) {
    body = (
      <>
        <p className="steam-text">Sign in to keep this list in sync with the games you own on Steam.</p>
        <a className="steam-btn steam-btn-primary" href="/api/steam/login">
          Sign in through Steam
        </a>
      </>
    );
  } else {
    const syncing = status.syncing || busy === 'sync';
    body = (
      <>
        <p className="steam-text">
          <strong>Steam{status.persona ? ` · ${status.persona}` : ''}</strong>
          <span className="steam-meta">
            {syncing
              ? 'Syncing…'
              : status.lastSync?.at
                ? `${status.lastSync.ok === false ? 'Last sync failed' : 'Synced'} ${timeAgo(status.lastSync.at)} · ${plural(status.gameCount, 'game')}`
                : 'Not synced yet'}
          </span>
        </p>
        <div className="steam-actions">
          <button type="button" className="steam-btn steam-btn-primary" disabled={syncing || Boolean(busy)} onClick={() => act('sync', syncSteam)}>
            {syncing && <span className="steam-spinner" aria-hidden="true" />}
            {syncing ? 'Syncing' : 'Sync now'}
          </button>
          {status.undoCount > 0 && !syncing && (
            <button type="button" className="steam-btn" disabled={Boolean(busy)} onClick={() => act('undo', undoSteamSync)}>
              Undo last sync ({status.undoCount})
            </button>
          )}
          <button type="button" className="steam-btn steam-btn-quiet" disabled={syncing || Boolean(busy)} onClick={() => act('disconnect', disconnectSteam)}>
            Disconnect
          </button>
        </div>
      </>
    );
  }

  return (
    <section className="steam-bar" aria-label="Steam sync">
      {body}
      {message && (
        <p className={`steam-message ${message.error ? 'steam-message-error' : ''}`} role="status">
          {message.text}
        </p>
      )}
      {!message && status.lastSync?.ok === false && status.lastSync.error && (
        <p className="steam-message steam-message-error" role="status">
          {status.lastSync.error}
        </p>
      )}
    </section>
  );
}

function resultMessage(r) {
  if (r.ok === false) return { text: r.error || 'Sync failed.', error: true };
  const parts = [];
  if (r.added) parts.push(`added ${plural(r.added, 'game')}`);
  if (r.promoted) parts.push(`moved ${r.promoted} to Playing`);
  return { text: parts.length ? `Sync done: ${parts.join(', ')}.` : 'Sync done: no changes.' };
}

const plural = (n, word) => `${(n ?? 0).toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString();
}
