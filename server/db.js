import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

// SHELF_DB_PATH lets the tests use a throwaway database (e.g. ':memory:') instead of your real library.
const db = new Database(process.env.SHELF_DB_PATH || path.join(dataDir, 'library.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS library (
    type       TEXT NOT NULL CHECK (type IN ('movie','tv','book','game')),
    source_id  TEXT NOT NULL,
    title      TEXT NOT NULL,
    year       TEXT,
    poster     TEXT,
    poster_fallback TEXT,
    creator    TEXT,
    status     TEXT NOT NULL CHECK (status IN ('planned','ongoing','finished','dropped')),
    rating     INTEGER CHECK (rating IS NULL OR (rating BETWEEN 1 AND 10)),
    added_at   TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (type, source_id)
  );

  -- Steam's own data for each game you own, kept apart from your shelf.
  -- ignored = 1 means you removed the game from your shelf, so sync must not add it back.
  CREATE TABLE IF NOT EXISTS steam_games (
    appid            TEXT PRIMARY KEY,
    name             TEXT,
    playtime_minutes INTEGER NOT NULL DEFAULT 0,
    last_played_at   INTEGER,
    ignored          INTEGER NOT NULL DEFAULT 0,
    synced_at        TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Linked accounts (currently only Steam): ids and the last sync result. Never API keys.
  CREATE TABLE IF NOT EXISTS connections (
    service    TEXT PRIMARY KEY,
    data       TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Which Steam sync run added a row. Cleared as soon as you change the row yourself,
// so "Undo last sync" only removes games you haven't touched.
// Whether a Steam game's cover has been looked up in Steam's store data (newer games keep art at hashed addresses).
if (!db.prepare('PRAGMA table_info(steam_games)').all().some((c) => c.name === 'art_checked')) {
  db.exec('ALTER TABLE steam_games ADD COLUMN art_checked INTEGER NOT NULL DEFAULT 0');
}

if (!db.prepare('PRAGMA table_info(library)').all().some((c) => c.name === 'added_by_sync')) {
  db.exec('ALTER TABLE library ADD COLUMN added_by_sync TEXT');
}

export const TYPES = ['movie', 'tv', 'book', 'game'];
export const STATUSES = ['planned', 'ongoing', 'finished', 'dropped'];

const row = (r) =>
  r && {
    type: r.type,
    id: r.source_id,
    title: r.title,
    year: r.year,
    poster: r.poster,
    posterFallback: r.poster_fallback,
    creator: r.creator,
    status: r.status,
    rating: r.rating,
    addedAt: r.added_at,
    updatedAt: r.updated_at,
  };

export function list(type) {
  const rows = type
    ? db.prepare('SELECT * FROM library WHERE type = ? ORDER BY added_at DESC, rowid DESC').all(type)
    : db.prepare('SELECT * FROM library ORDER BY added_at DESC, rowid DESC').all();
  return rows.map(row);
}

export function get(type, id) {
  return row(db.prepare('SELECT * FROM library WHERE type = ? AND source_id = ?').get(type, String(id)));
}

export function upsert(type, id, item) {
  db.prepare(
    `INSERT INTO library (type, source_id, title, year, poster, poster_fallback, creator, status, rating)
     VALUES (@type, @id, @title, @year, @poster, @posterFallback, @creator, @status, @rating)
     ON CONFLICT (type, source_id) DO UPDATE SET
       title = excluded.title, year = excluded.year, poster = excluded.poster,
       poster_fallback = excluded.poster_fallback, creator = excluded.creator,
       status = excluded.status, rating = excluded.rating, added_by_sync = NULL,
       updated_at = datetime('now')`
  ).run({
    type,
    id: String(id),
    title: item.title,
    year: item.year ?? null,
    poster: item.poster ?? null,
    posterFallback: item.posterFallback ?? null,
    creator: item.creator ?? null,
    status: item.status,
    rating: item.rating ?? null,
  });
  return get(type, id);
}

export function remove(type, id) {
  const removed = db.prepare('DELETE FROM library WHERE type = ? AND source_id = ?').run(type, String(id)).changes > 0;
  // A Steam game you remove stays off your shelf on later syncs.
  if (removed && type === 'game') db.prepare('UPDATE steam_games SET ignored = 1 WHERE appid = ?').run(String(id));
  return removed;
}

// ---------------------------------------------------------------- Steam sync

/** Adds a row only if it isn't on the shelf yet. Returns true when it was added. */
export function insertIfMissing(type, id, item, runId) {
  return (
    db
      .prepare(
        `INSERT INTO library (type, source_id, title, year, poster, poster_fallback, creator, status, rating, added_by_sync)
         VALUES (@type, @id, @title, @year, @poster, @posterFallback, @creator, @status, NULL, @runId)
         ON CONFLICT (type, source_id) DO NOTHING`
      )
      .run({
        type,
        id: String(id),
        title: item.title,
        year: item.year ?? null,
        poster: item.poster ?? null,
        posterFallback: item.posterFallback ?? null,
        creator: item.creator ?? null,
        status: item.status,
        runId,
      }).changes > 0
  );
}

/** Moves a game from Plan to play to Playing. Returns true when it changed. */
export function promotePlanned(id) {
  return (
    db
      .prepare(
        "UPDATE library SET status = 'ongoing', updated_at = datetime('now') WHERE type = 'game' AND source_id = ? AND status = 'planned'"
      )
      .run(String(id)).changes > 0
  );
}

/** The most recent sync run that still has untouched games on the shelf (run ids sort by time). */
export function latestSyncRun() {
  return db.prepare('SELECT MAX(added_by_sync) AS run FROM library WHERE added_by_sync IS NOT NULL').get().run || null;
}

export function countAddedBySync(runId) {
  return runId ? db.prepare('SELECT COUNT(*) AS n FROM library WHERE added_by_sync = ?').get(runId).n : 0;
}

/** Removes the untouched games a sync run added, and keeps later syncs from adding them back. */
export const undoSync = db.transaction((runId) => {
  const ids = db.prepare("SELECT source_id FROM library WHERE type = 'game' AND added_by_sync = ?").all(runId);
  const ignore = db.prepare('UPDATE steam_games SET ignored = 1 WHERE appid = ?');
  for (const { source_id } of ids) ignore.run(source_id);
  return db.prepare('DELETE FROM library WHERE added_by_sync = ?').run(runId).changes;
});

export function getSteamGame(appid) {
  return db.prepare('SELECT * FROM steam_games WHERE appid = ?').get(String(appid));
}

export function countSteamGames() {
  return db.prepare('SELECT COUNT(*) AS n FROM steam_games').get().n;
}

export const upsertSteamGames = db.transaction((games) => {
  const stmt = db.prepare(
    `INSERT INTO steam_games (appid, name, playtime_minutes, last_played_at)
     VALUES (@appid, @name, @playtime, @lastPlayed)
     ON CONFLICT (appid) DO UPDATE SET
       name = excluded.name, playtime_minutes = excluded.playtime_minutes,
       last_played_at = excluded.last_played_at, synced_at = datetime('now')`
  );
  for (const g of games) stmt.run(g);
});

/** Runs fn inside one transaction (all of a sync's changes land together or not at all). */
export const transaction = (fn) => db.transaction(fn)();

export function appidsNeedingArtwork(limit = 500) {
  return db.prepare('SELECT appid FROM steam_games WHERE art_checked = 0 LIMIT ?').all(limit).map((r) => r.appid);
}

/** Saves looked-up covers (shelf rows for those games get them) and marks the games as checked. */
export const saveArtwork = db.transaction((found, checked) => {
  const setArt = db.prepare(
    "UPDATE library SET poster = @poster, poster_fallback = @posterFallback WHERE type = 'game' AND source_id = @appid"
  );
  const mark = db.prepare('UPDATE steam_games SET art_checked = 1 WHERE appid = ?');
  for (const art of found) setArt.run(art);
  for (const appid of checked) mark.run(appid);
});

export function getConnection(service) {
  const r = db.prepare('SELECT data FROM connections WHERE service = ?').get(service);
  return r ? JSON.parse(r.data) : null;
}

export function setConnection(service, data) {
  db.prepare(
    `INSERT INTO connections (service, data) VALUES (?, ?)
     ON CONFLICT (service) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`
  ).run(service, JSON.stringify(data));
}

export function deleteConnection(service) {
  db.prepare('DELETE FROM connections WHERE service = ?').run(service);
}
