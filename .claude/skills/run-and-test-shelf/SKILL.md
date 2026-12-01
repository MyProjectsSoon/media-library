---
name: run-and-test-shelf
description: Start Shelf locally, run its tests and check the user's real library was not changed. Use after any change to server/ or src/, before saying a change works, or when asked to run, test or verify the app.
---

# Run and test Shelf

Shelf is a personal app. `data/library.db` is the user's real library, so every check must leave it as it was.

## 1. Note the library before testing

```bash
curl -s http://localhost:3001/api/library > "$TEMP/shelf-before.json"
```

If that fails, the server isn't running yet: do step 2 first, then come back.

## 2. Start the app

- Preferred: `preview_start` with the `media-library` entry in `.claude/launch.json`. It runs `npm run dev`.
- Otherwise run `npm run dev` in the background.
- API: http://localhost:3001. Web: http://localhost:5173 (proxies `/api`).
- `node --watch` restarts the API whenever a server file changes, and OneDrive syncs can trigger extra restarts. Wait until `curl -s http://localhost:3001/api/library` answers 200 before testing.
- The server reads `.env` only at start-up. After the user edits `.env`, restart the app. Never read `.env` yourself: it holds the user's keys and is blocked by settings.

## 3. Run the tests

```bash
npm test
```

- `tests/steam.test.js` uses an in-memory database (`SHELF_DB_PATH=:memory:`) and makes no network calls.
- `tests/api.test.js` runs against the live server. It skips when the server is down, and deletes every row it adds (ids start with `zz-test-`).
- Failures in `api.test.js` right after a server restart are usually requests made mid-restart: rerun once before investigating.
- Some tests depend on TMDB, OMDb, Open Library and Steam. An upstream change (for example a missing score) can fail a test without any bug in Shelf: check the live response before changing code.

## 4. Check the UI

Use the built-in browser on the pages the change touches: `/`, `/media/movie/438631`, `/media/game/1145360`, `/library/game`. Check:
- desktop width, and the `mobile` preset (375 px): `document.documentElement.scrollWidth === clientWidth`, and tap targets at least 38 px
- the console has no errors
- reset the viewport to `desktop` when done.

## 5. Confirm the library is unchanged

```bash
curl -s http://localhost:3001/api/library | diff -q - "$TEMP/shelf-before.json" && echo "library unchanged"
```

If it differs, delete exactly the rows your testing added, or restore the status and rating you changed, and say so in your report. Steam sync can also add rows on its own every 6 hours: those are expected, not test leftovers.
