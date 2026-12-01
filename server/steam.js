// Steam sign-in (OpenID 2.0) and library sync.
//
// Sign-in only tells us your SteamID64; Steam never shares a password with Shelf.
// Sync reads your owned games with the Steam Web API key from .env (STEAM_API_KEY),
// which never leaves the server.

import crypto from 'node:crypto';
import * as db from './db.js';
import { getJson } from './sources.js';

const OPENID = 'https://steamcommunity.com/openid/login';
const OPENID_NS = 'http://specs.openid.net/auth/2.0';
const IDENTIFIER_SELECT = 'http://specs.openid.net/auth/2.0/identifier_select';
const CLAIMED_ID = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;
const API = 'https://api.steampowered.com';
const CDN = 'https://cdn.akamai.steamstatic.com/steam/apps';
const STORE_ASSETS = 'https://shared.akamai.steamstatic.com/store_item_assets/';
const SYNC_EVERY_MS = 6 * 60 * 60 * 1000;

export const SERVICE = 'steam';
export const isConfigured = () => Boolean(process.env.STEAM_API_KEY);
const apiKey = () => {
  if (!process.env.STEAM_API_KEY) throw httpError(400, 'STEAM_API_KEY is missing from .env');
  return process.env.STEAM_API_KEY;
};
const httpError = (status, message) => Object.assign(new Error(message), { status, expose: true });

// ---------------------------------------------------------------- sign-in

// One-time values that tie Steam's reply to a sign-in this server started (10 minutes).
const pendingStates = new Map();

export function loginUrl(origin) {
  const now = Date.now();
  for (const [state, at] of pendingStates) if (now - at > 10 * 60 * 1000) pendingStates.delete(state);
  const state = crypto.randomBytes(16).toString('hex');
  pendingStates.set(state, now);
  const params = new URLSearchParams({
    'openid.ns': OPENID_NS,
    'openid.mode': 'checkid_setup',
    'openid.return_to': `${origin}/api/steam/callback?state=${state}`,
    'openid.realm': origin,
    'openid.identity': IDENTIFIER_SELECT,
    'openid.claimed_id': IDENTIFIER_SELECT,
  });
  return `${OPENID}?${params}`;
}

/**
 * Checks the shape of Steam's reply and returns the SteamID64 it claims.
 * This alone proves nothing; verifyLogin() also asks Steam to confirm the signature.
 */
export function parseLoginReply(query, origin) {
  const q = (k) => (typeof query[k] === 'string' ? query[k] : '');
  if (q('openid.mode') === 'cancel') throw httpError(400, 'Steam sign-in was cancelled.');
  if (q('openid.mode') !== 'id_res') throw httpError(400, 'Steam sign-in did not complete.');
  if (q('openid.ns') !== OPENID_NS) throw httpError(400, 'Unexpected reply from Steam.');
  if (q('openid.op_endpoint') !== OPENID) throw httpError(400, 'The sign-in reply did not come from Steam.');
  const returnTo = q('openid.return_to');
  if (!returnTo.startsWith(`${origin}/api/steam/callback?`)) throw httpError(400, 'The sign-in reply was for a different site.');
  const state = new URL(returnTo).searchParams.get('state');
  if (!state || state !== q('state')) throw httpError(400, 'The sign-in reply did not match this sign-in.');
  const match = q('openid.claimed_id').match(CLAIMED_ID);
  if (!match || q('openid.identity') !== q('openid.claimed_id')) throw httpError(400, 'Steam did not return a valid account.');
  return { steamId: match[1], state };
}

/** Full check: reply shape, our one-time state, then Steam's own confirmation of the signature. */
export async function verifyLogin(query, origin, fetchImpl = fetch) {
  const { steamId, state } = parseLoginReply(query, origin);
  if (!pendingStates.delete(state)) throw httpError(400, 'This sign-in link has expired. Sign in again.');

  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (k.startsWith('openid.') && typeof v === 'string') body.set(k, v);
  body.set('openid.mode', 'check_authentication');
  const res = await fetchImpl(OPENID, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(10000),
  });
  const text = res.ok ? await res.text() : '';
  if (!/^is_valid\s*:\s*true\s*$/m.test(text)) throw httpError(400, 'Steam could not confirm the sign-in. Try again.');
  return steamId;
}

// Exposed for tests: lets a test register a state as if loginUrl() had issued it.
export const _pendingStates = pendingStates;

// ---------------------------------------------------------------- Steam Web API

async function fetchPersona(steamId) {
  const data = await getJson(`${API}/ISteamUser/GetPlayerSummaries/v2/?key=${apiKey()}&steamids=${steamId}`);
  return data?.response?.players?.[0]?.personaname || null;
}

async function fetchOwnedGames(steamId) {
  const data = await getJson(
    `${API}/IPlayerService/GetOwnedGames/v1/?key=${apiKey()}&steamid=${steamId}` +
      '&include_appinfo=1&include_played_free_games=1&format=json',
    20000
  );
  return normaliseOwnedGames(data);
}

/** Steam's reply → [{appid, name, playtime, lastPlayed}]. An empty or missing list is an error, never "you own nothing". */
export function normaliseOwnedGames(data) {
  const games = data?.response?.games;
  if (!Array.isArray(games) || games.length === 0) {
    throw httpError(
      502,
      'Steam returned no games. In Steam, open your profile → Edit Profile → Privacy Settings, set "Game details" to Public, then sync again.'
    );
  }
  return games
    .filter((g) => Number.isInteger(g?.appid) && g.appid > 0)
    .map((g) => ({
      appid: String(g.appid),
      name: typeof g.name === 'string' && g.name.trim() ? g.name.trim() : `Steam app ${g.appid}`,
      playtime: Number.isFinite(g.playtime_forever) ? g.playtime_forever : 0,
      lastPlayed: Number.isFinite(g.rtime_last_played) && g.rtime_last_played > 0 ? g.rtime_last_played : null,
    }));
}

// ---------------------------------------------------------------- sync

/**
 * Applies one Steam snapshot to the shelf:
 *  - owned games not on the shelf are added (unplayed → planned, played → ongoing), unless you removed them before
 *  - a game still planned whose playtime went up since the last sync moves to ongoing
 *  - anything else on the shelf (finished, dropped, ratings, your own status choices) is left alone
 */
export function applySnapshot(games, runId) {
  const result = { added: 0, promoted: 0, unchanged: 0, total: games.length };
  db.transaction(() => {
    for (const g of games) {
      const previous = db.getSteamGame(g.appid);
      const onShelf = db.get('game', g.appid);
      if (!onShelf) {
        if (previous?.ignored) {
          result.unchanged += 1;
          continue;
        }
        const added = db.insertIfMissing(
          'game',
          g.appid,
          {
            title: g.name,
            poster: `${CDN}/${g.appid}/library_600x900.jpg`,
            posterFallback: `${CDN}/${g.appid}/header.jpg`,
            status: g.playtime > 0 ? 'ongoing' : 'planned',
          },
          runId
        );
        result[added ? 'added' : 'unchanged'] += 1;
      } else if (onShelf.status === 'planned' && previous && g.playtime > previous.playtime_minutes && db.promotePlanned(g.appid)) {
        result.promoted += 1;
      } else {
        result.unchanged += 1;
      }
    }
    db.upsertSteamGames(games);
  });
  return result;
}

// ---------------------------------------------------------------- covers

/**
 * Steam's store data → {appid, poster, posterFallback}. Newer games keep their art at hashed
 * addresses that only this data knows; the plain CDN address 404s for them.
 */
export function artworkFromStoreItem(item) {
  const a = item?.assets;
  if (!Number.isInteger(item?.appid) || typeof a?.asset_url_format !== 'string') return null;
  const url = (file) => (typeof file === 'string' && file ? STORE_ASSETS + a.asset_url_format.replace('${FILENAME}', file) : null);
  const poster = url(a.library_capsule) || url(a.header) || url(a.main_capsule);
  if (!poster) return null;
  const posterFallback = url(a.header) || url(a.main_capsule);
  return { appid: String(item.appid), poster, posterFallback: posterFallback === poster ? null : posterFallback };
}

/** Looks up covers for synced games not checked yet, 50 per request. Failures leave them for the next sync. */
export async function refreshArtwork() {
  const appids = db.appidsNeedingArtwork();
  for (let i = 0; i < appids.length; i += 50) {
    const batch = appids.slice(i, i + 50);
    const input = {
      ids: batch.map((appid) => ({ appid: Number(appid) })),
      context: { language: 'english', country_code: 'US' },
      data_request: { include_assets: true },
    };
    const data = await getJson(`${API}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`, 20000);
    const found = (data?.response?.store_items || []).map(artworkFromStoreItem).filter(Boolean);
    db.saveArtwork(found, batch);
  }
}

let running = null;
export const isSyncing = () => Boolean(running);

/** Fetches your library and applies it. Concurrent calls share one run. */
export function syncNow() {
  if (running) return running;
  running = (async () => {
    const conn = db.getConnection(SERVICE);
    if (!conn?.steamId) throw httpError(400, 'Steam is not connected. Sign in through Steam first.');
    const at = new Date().toISOString();
    try {
      const games = await fetchOwnedGames(conn.steamId);
      const runId = `steam-${Date.now()}`;
      const result = applySnapshot(games, runId);
      // Covers are a bonus: a failed lookup never fails the sync.
      await refreshArtwork().catch((err) => console.error(`Steam cover lookup failed: ${err.message}`));
      const lastSync = { at, ok: true, ...result };
      db.setConnection(SERVICE, { ...db.getConnection(SERVICE), lastSync });
      return lastSync;
    } catch (err) {
      const current = db.getConnection(SERVICE);
      if (current) db.setConnection(SERVICE, { ...current, lastSync: { ...current.lastSync, at, ok: false, error: err.message } });
      throw err;
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

export async function connect(steamId) {
  const persona = await fetchPersona(steamId).catch(() => null);
  db.setConnection(SERVICE, { steamId, persona, connectedAt: new Date().toISOString(), lastSync: null });
}

export function disconnect() {
  db.deleteConnection(SERVICE);
}

/** Undoes the most recent sync that added games. Returns how many games were removed. */
export function undoLastSync() {
  // Read from the shelf itself, so a later sync that added nothing doesn't hide the undo.
  const runId = db.latestSyncRun();
  if (!runId) throw httpError(400, 'There is no sync to undo.');
  return db.undoSync(runId);
}

export function status() {
  const conn = db.getConnection(SERVICE);
  return {
    configured: isConfigured(),
    connected: Boolean(conn?.steamId),
    persona: conn?.persona || null,
    gameCount: db.countSteamGames(),
    lastSync: conn?.lastSync || null,
    undoCount: db.countAddedBySync(db.latestSyncRun()),
    syncing: isSyncing(),
  };
}

export function playtimeFor(appid) {
  const g = db.getSteamGame(appid);
  return g ? { playtimeMinutes: g.playtime_minutes, lastPlayedAt: g.last_played_at } : null;
}

/** Syncs shortly after start-up and then every 6 hours, whenever Steam is connected. */
export function startScheduler() {
  const tick = () => {
    if (!isConfigured() || !db.getConnection(SERVICE)?.steamId) return;
    syncNow().catch((err) => console.error(`Steam sync failed: ${err.message}`));
  };
  setTimeout(tick, 5000).unref();
  setInterval(tick, SYNC_EVERY_MS).unref();
}
