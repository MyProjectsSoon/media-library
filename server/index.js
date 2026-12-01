import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as db from './db.js';
import { SEARCHERS, getDetails } from './sources.js';
import * as steam from './steam.js';

const app = express();
app.use(express.json());

const validType = (t) => db.TYPES.includes(t);

// Suggestions. One endpoint per source so the UI can show each group as soon as it arrives.
app.get('/api/search/:source', async (req, res) => {
  const search = SEARCHERS[req.params.source];
  // Capped: upstreams reject very long queries (TMDB answers 400), which would show as a failed search.
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!search) return res.status(404).json({ error: 'Unknown source' });
  if (q.length < 2) return res.json([]);
  try {
    res.json(await search(q));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Full details for one title, plus its entry in the library if it has one.
app.get('/api/media/:type/:id', async (req, res) => {
  const { type, id } = req.params;
  if (!validType(type)) return res.status(404).json({ error: 'Unknown media type' });
  try {
    const media = await getDetails(type, id);
    const extra = type === 'game' ? { steam: steam.playtimeFor(id) } : {};
    res.json({ media, entry: db.get(type, id) || null, ...extra });
  } catch (err) {
    // Bad ids and titles the upstream doesn't know are 404; anything else is an upstream failure.
    res.status(err.status || (err.upstreamStatus === 404 ? 404 : 502)).json({ error: err.message });
  }
});

app.get('/api/library', (req, res) => {
  const { type } = req.query;
  if (type && !validType(type)) return res.status(400).json({ error: 'Unknown media type' });
  res.json(db.list(type));
});

// Add to the library, or change status / rating of something already in it.
app.put('/api/library/:type/:id', (req, res) => {
  const { type, id } = req.params;
  const { title, year, poster, posterFallback, creator, status, rating } = req.body || {};
  if (!validType(type)) return res.status(400).json({ error: 'Unknown media type' });
  if (typeof title !== 'string' || !title.trim()) return res.status(400).json({ error: 'Title is required' });
  if (![year, poster, posterFallback, creator].every((v) => v == null || typeof v === 'string')) {
    return res.status(400).json({ error: 'year, poster, posterFallback and creator must be text' });
  }
  if (!db.STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status' });
  if (rating != null && !(Number.isInteger(rating) && rating >= 1 && rating <= 10)) {
    return res.status(400).json({ error: 'Rating must be a whole number from 1 to 10' });
  }
  res.json(db.upsert(type, id, { title, year, poster, posterFallback, creator, status, rating }));
});

app.delete('/api/library/:type/:id', (req, res) => {
  db.remove(req.params.type, req.params.id);
  res.status(204).end();
});

// ---------------------------------------------------------------- Steam sync
// The address the browser used (e.g. localhost:5173 through the Vite proxy, or a phone on Wi-Fi).
const originOf = (req) => `${req.protocol}://${req.get('host')}`;

app.get('/api/steam/status', (req, res) => res.json(steam.status()));

app.get('/api/steam/login', (req, res) => {
  if (!steam.isConfigured()) return res.redirect('/library/game?steam_error=' + encodeURIComponent('Add STEAM_API_KEY to .env first.'));
  res.redirect(steam.loginUrl(originOf(req)));
});

app.get('/api/steam/callback', async (req, res) => {
  try {
    const steamId = await steam.verifyLogin(req.query, originOf(req));
    await steam.connect(steamId);
    steam.syncNow().catch(() => {}); // first sync; the Games tab shows its progress and result
    res.redirect('/library/game?steam=connected');
  } catch (err) {
    res.redirect('/library/game?steam_error=' + encodeURIComponent(err.expose ? err.message : 'Steam sign-in failed. Try again.'));
  }
});

app.post('/api/steam/sync', async (req, res, next) => {
  try {
    res.json(await steam.syncNow());
  } catch (err) {
    next(err.status ? err : Object.assign(err, { status: 502, expose: true }));
  }
});

app.post('/api/steam/undo', (req, res) => res.json({ removed: steam.undoLastSync() }));

app.delete('/api/steam', (req, res) => {
  steam.disconnect();
  res.status(204).end();
});

// Unknown API routes get a JSON 404 rather than Express's HTML page (or the SPA, after a build).
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// After `npm run build`, the server also serves the app itself.
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// JSON errors without stack traces (e.g. a malformed JSON body), instead of Express's HTML page.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' });
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.expose ? err.message : 'Internal server error' });
});

const port = Number(process.env.API_PORT) || 3001;
app.listen(port, '0.0.0.0', () => console.log(`Media library server on http://localhost:${port}`));
steam.startScheduler();
