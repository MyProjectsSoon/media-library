# Shelf — personal media library

Single-user web app: search movies, TV, books and games, then file them under a status
(planned / ongoing / finished / dropped) with a 1–10 rating. No sign-in.

Runs locally only, by the user's choice: it is not deployed to a host. The source is kept in a
private GitHub repository. Phone access is over the home Wi-Fi (Vite's Network address). Because
there is no sign-in, never deploy it publicly without adding a password first.

## Commands

- `npm run dev` — API server (port 3001, `node --watch`) + Vite (port 5173, proxies `/api`)
- `npm run build` — production build into `dist/`
- `npm start` — build, then serve app + API from port 3001

## Layout

- `server/index.js` — Express routes
- `server/sources.js` — external API calls, normalised into one media shape
- `server/db.js` — SQLite (`data/library.db`) via better-sqlite3. `SHELF_DB_PATH` overrides the file (tests use `:memory:`)
- `server/steam.js` — Steam sign-in (OpenID 2.0) and library sync
- `src/` — React 18 + react-router, plain CSS in `src/styles.css`
  - `components/SearchBar.jsx`, `Poster.jsx`, `Stars.jsx`, `SteamBar.jsx` (Games tab)
  - `pages/Home.jsx`, `Detail.jsx`, `Library.jsx`
  - `labels.js` — media types, statuses and their per-type wording

## API

- `GET /api/search/:source?q=` — `source` is `screen` (movies + TV), `book` or `game`
- `GET /api/media/:type/:id` — `{ media, entry }`; `type` is `movie|tv|book|game`
- `GET /api/library[?type=]`
- `PUT /api/library/:type/:id` — body `{ title, year, poster, posterFallback, creator, status, rating }`
- `DELETE /api/library/:type/:id` — for a Steam game, also stops sync re-adding it
- `GET /api/steam/status` — configured / connected / persona / lastSync / undoCount / syncing
- `GET /api/steam/login` → Steam; `GET /api/steam/callback` verifies, connects, starts a sync, redirects to `/library/game`
- `POST /api/steam/sync`, `POST /api/steam/undo`, `DELETE /api/steam` (disconnect; shelf entries stay)
- `GET /api/media/game/:id` also returns `steam: { playtimeMinutes, lastPlayedAt } | null`

## Steam sync

- Runs 5 s after server start, every 6 hours, and on "Sync now"; one run at a time.
- New owned games are added (0 playtime → planned, otherwise ongoing). A planned game whose
  playtime rose since the previous sync moves to ongoing. Nothing else on the shelf is changed.
- Tables: `steam_games` (Steam's playtime per app id; `ignored = 1` once you remove the game or
  undo the sync that added it, so it is never re-added), `connections` (Steam id, persona, last
  sync result — never keys), and `library.added_by_sync` (run id; cleared by any manual PUT).
- An empty GetOwnedGames reply is an error (usually "Game details" privacy), never an empty library.

## Data sources

- Movies/TV: TMDB (search, details) + OMDb (IMDb, Rotten Tomatoes, Metacritic scores)
- Books: Open Library (no key; covers load slowly)
- Games: Steam store API (no key; PC games only). Steam Web API (`STEAM_API_KEY`) for sync. The Steam reviews endpoint is not usable,
  so games show Metacritic and the recommendation count.

## Conventions

- Keys live in `.env` (`TMDB_API_KEY`, `OMDB_API_KEY`, `STEAM_API_KEY`, `API_PORT`). Never send them to the
  browser, log them, or put them in error messages. Do not use `PORT`; preview tools set it.
- ES modules everywhere; no TypeScript; no CSS framework.
- Styling: warm paper theme driven by the CSS variables at the top of `src/styles.css`.
  Reuse those variables rather than adding new colours. Serif for headings, sans for body.
- Must stay usable on Android phones: no horizontal scroll at 375px, tap targets ≥ 38px,
  inputs ≥ 16px font size.
- The project folder is inside OneDrive: keep SQLite in its default journal mode (no WAL).
- `data/library.db` is the user's real library. Tests must clean up what they add.
