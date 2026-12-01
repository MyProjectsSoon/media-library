# Shelf — personal media library

Search movies, TV shows, books and games, then file them under
Plan to watch/read/play, Ongoing, Finished or Dropped with a rating out of 10.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:5173. On a phone connected to the same Wi-Fi, open the
"Network" address that the command prints (for example http://192.168.1.11:5173).

`npm start` builds the app and serves everything from http://localhost:3001 instead.

## Setup

Copy `.env.example` to `.env` and fill in the keys:

- `TMDB_API_KEY` — themoviedb.org (search, posters, details for movies and TV)
- `OMDB_API_KEY` — omdbapi.com (IMDb, Rotten Tomatoes and Metacritic scores)

- `STEAM_API_KEY` — optional, steamcommunity.com/dev/apikey (syncs your Steam library)

Books come from Open Library and games from the Steam store; neither needs a key.

## Steam sync

Add `STEAM_API_KEY` to `.env` and restart. Then open My Library → Games and press
**Sign in through Steam**. Shelf adds the games you own (unplayed ones as Plan to play,
played ones as Playing) and syncs again every 6 hours and whenever you press **Sync now**.
It never changes games you marked Finished or Dropped, or your ratings. Games you remove
from Shelf are not added back. If Steam returns no games, set your Steam profile's
"Game details" privacy to Public.

## Where things live

- `server/` — Express API: `sources.js` talks to the public APIs, `db.js` stores the library
- `src/` — React app (Vite)
- `data/library.db` — your library (SQLite). Back this file up to keep your lists.
