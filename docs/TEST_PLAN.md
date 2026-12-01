# Shelf — Test plan

Scope: the Express API (`server/`) and the React UI (`src/`), run against the dev servers
(API `http://localhost:3001`, web `http://localhost:5173`).

Rules for running it:

- `data/library.db` is the real library. Record its contents before starting, use titles that
  are not already in it for add/remove tests, and delete everything you add.
- Automated API checks: `npm test` (runs `tests/api.test.js` against the running server; skips if
  the server is down; cleans up its own rows). Everything else is run by hand with curl and the browser.
- Result column: **Pass**, **Fail** or **Not tested**, with a one-line note.

Test ids used: movie `603` (The Matrix), tv `1399` (Game of Thrones), book `OL45804W`
(Fantastic Mr Fox), game `620` (Portal 2); fake ids prefixed `zz-test-` for pure API CRUD.

## Last run — 2026-11-12

- **84 items: 80 Pass (8 of them only after a back-end fix made during the run), 4 Fail, 0 Not tested.**
  Two items (A5.2/A5.3 upstream failure/timeout, and the empty-library half of B1.11) were verified
  by code reading because they can't be triggered without breaking the upstreams or emptying the real library.
- `npm test`: 27/27 pass.
- Library before and after: identical (byte-for-byte same `GET /api/library` output, 4 rows: movie Dune
  438631, book Dune OL893414W, game Hades 1145360, and game Hades II 1145350 which was already present
  when testing started).

### Back-end fixes made during the run

| File | Change | Items |
|------|--------|-------|
| `server/sources.js` | Movie/TV ids must be digits; before, `/api/media/movie/%2E%2E%2Fconfiguration` reached TMDB's `/3/configuration` (with the API key) and returned a bogus 200 "movie" | A2.10 |
| `server/sources.js` + `server/index.js` | Bad ids / titles the upstream doesn't know return **404** instead of 502 (`notFound()` helper, `upstreamStatus` on upstream errors) | A2.9 |
| `server/sources.js` | Open Library 422 (query it can't parse, e.g. only emoji) is treated as "no results" instead of a 502 | A1.7 |
| `server/index.js` | Search query capped at 100 chars (TMDB answered 400 → 502 for long queries) | A1.8 |
| `server/index.js` | PUT: title must be a non-blank string; year/poster/posterFallback/creator must be strings or null (objects caused a 500 HTML page with a stack trace; `123` was stored as `"123.0"`; `"   "` was accepted) | A4.5 |
| `server/index.js` | JSON error handler: malformed JSON → `400 {"error":"Malformed JSON body"}`, other errors → JSON without stack traces | A4.6 |
| `server/index.js` | Unknown `/api/*` routes → JSON 404 (was Express HTML, and would be the SPA's index.html with 200 after a build) | A1.9, A5.4 |

---

## A. Back end (API)

### A1. Search — `GET /api/search/:source?q=`

| # | Steps | Expected | Result |
|---|-------|----------|--------|
| A1.1 | `GET /api/search/screen?q=dune` | 200, array (≤ 8) of `{type: movie\|tv, id, title, year, thumb}`; ids are strings | **Pass** — 8 results, movies + TV mixed |
| A1.2 | `GET /api/search/book?q=dune` | 200, array (≤ 6) of `{type: book, id: OL…W, title, year, subtitle, thumb}` | **Pass** |
| A1.3 | `GET /api/search/game?q=hades` | 200, array (≤ 6) of `{type: game, id: digits, title, thumb}` | **Pass** |
| A1.4 | Each source with `q=a` (1 char) and `q=%20a%20` | 200 `[]` without calling upstream | **Pass** |
| A1.5 | Each source with `q=` and no `q` at all | 200 `[]` | **Pass** |
| A1.6 | Each source with special characters: `q=%26%3F%23%2F%25` and `q=<script>` | 200 array, no 5xx, query URL-encoded upstream | **Pass** |
| A1.7 | Each source with unicode: `q=Amélie`, `q=千と千尋`, `q=💥💥` | 200 array, no 5xx | **Pass (after fix)** — book `💥💥` was 502 (Open Library 422) |
| A1.8 | Each source with a 2,000-char query | 200 array or clean JSON error | **Pass (after fix)** — screen was 502 (TMDB 400); query now capped at 100 chars |
| A1.9 | `GET /api/search/music?q=dune`, `GET /api/search/?q=dune` | 404 JSON | **Pass (after fix)** — unknown source was fine; missing segment returned Express HTML |
| A1.10 | Repeated `q` (`?q=du&q=ne`) | 200, no crash | **Pass** — treated as "du,ne" |

### A2. Media details — `GET /api/media/:type/:id`

| # | Steps | Expected | Result |
|---|-------|----------|--------|
| A2.1 | `GET /api/media/movie/603` | 200 `{media, entry}` with full media shape, "Directed by" | **Pass** |
| A2.2 | `GET /api/media/tv/1399` | "Created by"; Seasons/Episodes/Status facts | **Pass** |
| A2.3 | `GET /api/media/book/OL45804W` | "By"; Open Library link | **Pass** |
| A2.4 | `GET /api/media/game/620` | "Developed by"; poster + posterFallback; Steam link | **Pass** |
| A2.5 | Screen ratings for movie 603 | IMDb, Rotten Tomatoes, Metacritic (+ TMDB) | **Pass** — 8.7/10, 83%, 73/100, TMDB 8.3 (TV 1399 has IMDb + TMDB only; OMDb has no RT/MC for it) |
| A2.6 | Book ratings | "Open Library" `x.x/5` with count | **Pass** — 4.0/5 (121), Dune 4.3/5 (462) |
| A2.7 | Game ratings for 620 | Metacritic `NN/100` (+ Steam) | **Pass** — 95/100, 392,994 recommendations |
| A2.8 | `entry` field | library row for Dune 438631; `null` otherwise | **Pass** |
| A2.9 | Invalid ids (movie `99999999999`, tv `abc`, book `OL1X`/`12345`/`OL999999999W`, game `abc`/`999999999`) | JSON error, no stack/key | **Pass (after fix)** — were JSON 502s, now JSON 404s; game `0` stays 502 (Steam answers 400) |
| A2.10 | Malformed ids: `%2E%2E%2Fconfiguration`, `603%3Fx%3D1`, `603%20`, very long, unicode | JSON error, never reaches another upstream endpoint | **Pass (after fix)** — path traversal returned 200 from TMDB `/configuration`; `603%3F…` produced TMDB 401; now 404 "Unknown movie id" |
| A2.11 | `GET /api/media/album/1`, `GET /api/media/MOVIE/603` | 404 "Unknown media type" | **Pass** |

### A3. Library CRUD

| # | Steps | Expected | Result |
|---|-------|----------|--------|
| A3.1 | `GET /api/library` | 200 array, newest first, full row shape | **Pass** |
| A3.2 | `GET /api/library?type=…` for each type | only that type | **Pass** |
| A3.3 | `GET /api/library?type=album` | 400 | **Pass** |
| A3.4 | Add `PUT /api/library/movie/zz-test-1` | 200 row, rating null, in list | **Pass** |
| A3.5 | Update status | status changed, addedAt unchanged, updatedAt bumped | **Pass** |
| A3.6 | Update rating 7 | rating 7 | **Pass** |
| A3.7 | Clear rating (`null`, and omitted) | rating null | **Pass** — note PUT is a full replace, omitting rating clears it (the UI always sends it) |
| A3.8 | Delete | 204, gone from list, `entry: null` | **Pass** |
| A3.9 | Delete missing item | 204, nothing else touched | **Pass** (also 204 for unknown type) |
| A3.10 | Same PUT twice | one row | **Pass** |
| A3.11 | Same id under movie and tv | two rows | **Pass** |
| A3.12 | Persistence across server restart | rows still there | **Pass** — `node --watch` restarted after the fixes; rows survived |

### A4. Validation

| # | Steps | Expected | Result |
|---|-------|----------|--------|
| A4.1 | Type `album` | 400 | **Pass** |
| A4.2 | Status `watching` / missing / `""` | 400 "Unknown status" | **Pass** |
| A4.3 | Rating `0`, `11`, `1.5`, `"8"`, `-3`, `true`, `"abc"` | 400 | **Pass** (`10.0`/`1e1` are the JSON number 10 and are accepted, correctly) |
| A4.4 | Rating `1` and `10` | 200 | **Pass** |
| A4.5 | Missing / empty / blank / non-string title; object year | 400 | **Pass (after fix)** — `"   "` and `123` were accepted (stored `"123.0"`); `{a:1}` title or year gave 500 HTML with stack trace and file paths |
| A4.6 | Malformed JSON body `{bad`, `null` | 400 JSON, no stack | **Pass (after fix)** — was Express HTML 400 with stack trace |
| A4.7 | No body / `text/plain` | 400 JSON | **Pass** — "Title is required"; 200 kB body → 413 JSON |
| A4.8 | Nothing invalid written | library unchanged | **Pass** |

### A5. Security & failure handling

| # | Steps | Expected | Result |
|---|-------|----------|--------|
| A5.1 | Every response checked for `api_key=`/`apikey=`/32-hex keys | never present | **Pass** — checked by `npm test` over all responses, and in curl output |
| A5.2 | Upstream error messages contain only hostname + status | code review + observed | **Pass** — `getJson` builds `"<host> responded <status>"`; fetch/timeout errors carry no URL; missing key says "TMDB_API_KEY is missing from .env" without a value |
| A5.3 | Upstream failure / timeout handling | search 502 JSON; details 502 JSON; OMDb failure only drops ratings | **Pass (code review + observed 4xx)** — 9 s `AbortSignal.timeout`; OMDb errors caught → `[]`; book search-doc failure caught. Note: TMDB then OMDb run sequentially, so a details page can wait up to ~18 s |
| A5.4 | Unknown `/api/*` route | JSON 404 | **Pass (after fix)** |

---

## B. Front end (UI)

### B1. Home and search

| # | Steps | Expected | Result |
|---|-------|----------|--------|
| B1.1 | Open `/` | heading, focused input, hint; no compact search in top bar | **Pass** |
| B1.2 | Type `dune` | one request per source after debounce | **Pass** — exactly 3 requests |
| B1.3 | Suggestions | grouped Movies/TV/Books/Games, ≤ 5 each, meta | **Pass** — 5/2/5/5 |
| B1.4 | ArrowDown / ArrowUp | moves `aria-selected`, wraps | **Pass** |
| B1.5 | Enter | opens highlighted (or first) suggestion | **Pass** — 2×Down + Enter opened Dune: Part Two |
| B1.6 | Escape | closes panel | **Pass** — note: Chrome also clears the text because the input is `type="search"` |
| B1.7 | Click outside | panel closes, text kept | **Pass** |
| B1.8 | No-results query | "Nothing found for “…”." | **Pass** |
| B1.9 | Clear input / 1 char | panel disappears, no stale results | **Pass** |
| B1.10 | Click a suggestion | navigates, search text cleared | **Pass** |
| B1.11 | "Recently added" strip | newest first, ≤ 12, links; hidden when empty | **Pass** — order updated after adds; empty case by code review (`recent.length > 0`) |
| B1.12 | Type a new query and press Enter before its results arrive (`ho` → `hollow knight` + Enter) | opens a result for the new query, or nothing | **Fail** — opened "Ho !" (movie 85392), a stale result from the previous query |
| B1.13 | Type a new query and watch the panel during the 250 ms debounce | "Searching…" (or old results), never "Nothing found" | **Fail** — "Nothing found for “ho”." flashes before results arrive |

### B2. Detail pages

| # | Steps | Expected | Result |
|---|-------|----------|--------|
| B2.1 | `/media/movie/603` | full render, IMDb/RT/MC/TMDB scores | **Pass** |
| B2.2 | `/media/tv/1399` | "TV", "Created by", Seasons/Episodes | **Pass** |
| B2.3 | `/media/book/OL45804W` | "Book", "By", "Plan to read"/"Reading" | **Pass** |
| B2.4 | `/media/game/620` | "Game", "Developed by", "Plan to play"/"Playing", Metacritic | **Pass** |
| B2.5 | Add with each status | `aria-pressed`, "On your shelf", persisted | **Pass** — all four statuses, verified via API and after reload |
| B2.6 | Change status | persisted | **Pass** |
| B2.7 | Rate 7, tap 7 again | "7/10" then "Not rated"; persisted | **Pass** |
| B2.8 | Rate before choosing a status | filed under Finished | **Pass** — Matrix rated 6 → finished:6 |
| B2.9 | Status then rating in quick succession | both persisted | **Pass** — two real clicks back-to-back, plus 16 same-tick status+rating pairs, all persisted |
| B2.10 | Remove from shelf | entry gone, button hidden | **Pass** |
| B2.11 | Compact search on detail/library pages | works, detail→detail | **Pass** |

### B3. Library

| # | Steps | Expected | Result |
|---|-------|----------|--------|
| B3.1 | `/library` | Movies tab by default; counts match API | **Pass** |
| B3.2 | Switch tabs | URL changes, only that type, filter resets to All | **Pass** |
| B3.3 | Status filters | counts, filtering, "Nothing with this status." | **Pass** |
| B3.4 | Sort recent / rating / title / year | order changes; back to recent restores | **Pass** |
| B3.5 | Empty type tab | "Nothing here yet…" | **Pass** (TV after removing the test show) |
| B3.6 | Card click | opens detail | **Pass** |

### B4. Routing and errors

| # | Steps | Expected | Result |
|---|-------|----------|--------|
| B4.1 | Direct load `/media/game/1145360`, `/library/book` | renders | **Pass** |
| B4.2 | Back/forward library → tab → detail | correct page each step | **Pass** (status filter/sort are not kept on back — expected) |
| B4.3 | `/nope`, `/media/movie` | "Page not found." | **Pass** |
| B4.4 | `/media/movie/abc`, `/media/book/xyz`, `/media/album/1`, `/media/game/999999999` | error message | **Pass** — "Couldn’t load this title: …" |
| B4.5 | `/library/album` | not-found/error | **Fail** — renders the library with no active tab, a "Plan to undefined" filter, a blank-labelled filter, and "Nothing here yet" |

### B5. Phone layout (375 × 812)

| # | Steps | Expected | Result |
|---|-------|----------|--------|
| B5.1 | Home, suggestions open | no horizontal scroll; inputs ≥ 16 px | **Pass** — 375 = 375; input/select 16 px; options 56 px tall |
| B5.2 | Detail (all 4 types) | no horizontal scroll; tap targets ≥ 38 px | **Fail** — no horizontal scroll, but the 10 rating stars are 30 × 40 px (re-checked twice) |
| B5.3 | Library (items + empty tab) | no horizontal scroll; controls ≥ 38 px | **Pass** |
| B5.4 | Not-found / error pages | no horizontal scroll | **Pass** |

---

## Front-end failures (not fixed; `src/` is owned by the restyle)

1. **B1.12 Stale result opened on Enter** — `src/components/SearchBar.jsx`. The debounce effect (lines 32–61) clears
   `results` only when the query is under 2 chars (line 35), so the previous query's results stay in `flat` while the new
   query is debouncing/loading, and the Enter handler (lines 100–103) opens `flat[0]`.
   Fix: at the top of the effect for `q.length >= 2`, call `setResults({})` (or store which query the results belong to
   and ignore Enter while they don't match the current query).
2. **B1.13 False "Nothing found" during debounce** — same file. `setPending(SOURCES.length)` runs inside the 250 ms
   timer (line 42), so for the first 250 ms `pending === 0` and `groups` is empty, which meets the "Nothing found"
   condition (line 168). Fix: set `pending` (and clear `failed`) before `setTimeout`, i.e. move lines 42–43 above it.
3. **B4.5 Unknown library type** — `src/pages/Library.jsx` line 15 takes `type` from the URL without checking it against
   `TYPES`; `statusLabel()` then produces "Plan to undefined" and an empty label. Fix: after the hooks,
   `if (!TYPES.some((t) => t.key === type)) return <p className="notice">Page not found.</p>;` (or `<Navigate to="/library" replace />`).
4. **B5.2 Rating stars below 38 px on phones** — `src/styles.css` phone media query (`.star { width: 9.6%; max-width: 34px; min-width: 26px }`,
   around line 1275) gives 30 × 40 px stars. Ten 38 px stars don't fit in 343 px, so lay them out as two rows of five on
   phones (e.g. `.stars { display: grid; grid-template-columns: repeat(5, 40px); }`) or otherwise give each star ≥ 38 px.

Code-level risks noticed (not failures in testing):

- `src/pages/Detail.jsx` `save()` (lines 46–69): saves aren't serialised, so two PUTs could in theory land out of order
  (not observed in 16 tries on localhost); and on a failed save it restores the snapshot taken before *that* save,
  which can undo a later successful change. Queueing saves (chain each PUT on the previous promise) would remove both.

## Re-test after fixes (2026-11-12)

The four failed front-end items were fixed and re-checked in the browser:

- **B1.12 Stale Enter** — Pass. Enter is ignored until the list shows results for the current query (`SearchBar.jsx`).
- **B1.13 "Nothing found" flash** — Pass. The message only appears once the current query has finished searching.
- **B4.5 Unknown library type** — Pass. `/library/album` shows "Page not found." (`Library.jsx`).
- **B5.2 Star tap targets on phones** — Pass. Stars are 48×44 px in two rows of five at 375 px (`styles.css`).

Also changed: saves on the detail page now run one after another, and a failed save re-reads the entry from the server (`Detail.jsx`).

## C. Steam sync (run 2026-12-01)

Automated items run in `tests/steam.test.js` against an in-memory database. Live items used the user's own Steam account.

| # | Check | Expected | Result |
|---|---|---|---|
| C1 | Sign in through Steam (live) | Steam's own sign-in page; back on Games tab, connected with persona name | **Pass** (2026-11-25) |
| C2 | Forged sign-in replies (wrong endpoint, wrong account URL, other site, state mismatch, cancel, unknown state, Steam says invalid) | Rejected; only a reply Steam confirms connects | **Pass** — automated, 5 tests |
| C3 | First sync (live) | Owned games added: unplayed → Plan to play, played → Playing | **Pass** — 85 added (2026-11-25) |
| C4 | Re-sync with no changes (live) | Nothing added or changed | **Pass** — `added 0, unchanged 85` |
| C5 | Games already on the shelf (Hades 9/10 Playing, Hades II 10/10 Finished) | Status and rating untouched | **Pass** — unchanged after 4 syncs |
| C6 | Planned game whose playtime rises | Moves to Playing; Finished/Dropped and ratings never change | **Pass** — automated |
| C7 | Undo last sync | Removes only untouched games from the latest adding run; they are not re-added; still offered after a no-change sync | **Pass** — automated; live shows "Undo last sync (85)" after no-change syncs |
| C8 | Removing a synced game | Not added back by later syncs | **Pass** — automated |
| C9 | Private library / empty reply | Error naming the "Game details" privacy setting, shelf untouched | **Pass** — automated. Not triggered live (profile is public) |
| C10 | Covers | Store artwork used; every cover loads | **Pass with note** — 84/87 load, 1 uses its header, 2 "Public Test" apps have no artwork on Steam |
| C11 | Playtime on game page (live) | "Steam playtime" and "Last played" for synced games; absent for non-Steam games | **Pass** — Batomon Showdown shows 22 hours; Hades returns `steam: null` |
| C12 | Status endpoint | No API key or Steam id in any response | **Pass** — automated (`tests/api.test.js`) |
| C13 | Steam bar at 375 px (live) | No sideways scroll, buttons ≥ 38 px, no console errors | **Pass** — width 375, buttons 40 px |
| C14 | Automatic sync | Runs after start-up and every 6 hours | **Pass** — a sync ran on its own after the server started (18:42) |

## Full suite (2026-12-01)

- `npm test`: 48 tests, 48 pass, 0 fail, 2 skipped (they avoid touching a real Steam sync and a real library entry).
- One earlier run that day had 2 failures caused by the API server restarting mid-run (`node --watch` restarted twice after start-up, most likely OneDrive touching files). Rerunning passed.
- `A2.5` was relaxed: OMDb stopped returning Rotten Tomatoes for The Matrix, so the test now requires IMDb and Metacritic and accepts Rotten Tomatoes only when present.
- Real library identical before and after the run.
