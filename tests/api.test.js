// API tests against the running dev server (npm run dev). Run with: npm test
// They skip if the server is down, and remove every library row they add.
// Rows use ids prefixed "zz-test-" so they can never collide with real entries.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.API_URL || 'http://localhost:3001';
const added = new Set(); // "type/id" of rows this run created

let up = false;
try {
  up = (await fetch(`${BASE}/api/library`, { signal: AbortSignal.timeout(3000) })).ok;
} catch {
  up = false;
}
if (!up) console.log(`# API server not reachable at ${BASE}; skipping API tests.`);
const opts = { skip: !up && 'API server is not running' };

// Every body seen is checked for anything that looks like an API key.
const bodies = [];
async function call(method, path, body, headers = {}) {
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(30000) };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    init.headers['Content-Type'] ??= 'application/json';
  }
  const res = await fetch(`${BASE}${path}`, init);
  const text = await res.text();
  bodies.push(text);
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { status: res.status, type: res.headers.get('content-type') || '', json, text };
}
const put = (type, id, body) => {
  added.add(`${type}/${id}`);
  return call('PUT', `/api/library/${type}/${encodeURIComponent(id)}`, body);
};

let baseline = [];
before(async () => {
  if (up) baseline = (await call('GET', '/api/library')).json;
});
after(async () => {
  if (!up) return;
  for (const key of added) await call('DELETE', `/api/library/${key}`);
  // Other people may use the app meanwhile, so check only our rows are gone and existing rows are untouched.
  const now = (await call('GET', '/api/library')).json;
  for (const key of added) assert.ok(!now.some((i) => `${i.type}/${i.id}` === key), `${key} was not cleaned up`);
  for (const row of baseline) {
    if (added.has(`${row.type}/${row.id}`)) continue;
    assert.deepEqual(now.find((i) => i.type === row.type && i.id === row.id), row, `${row.type}/${row.id} changed`);
  }
});

describe('search', opts, () => {
  const cases = { screen: ['dune', ['movie', 'tv']], book: ['dune', ['book']], game: ['hades', ['game']] };
  for (const [source, [q, types]] of Object.entries(cases)) {
    test(`${source}: normal query returns normalised suggestions`, async () => {
      const r = await call('GET', `/api/search/${source}?q=${q}`);
      assert.equal(r.status, 200);
      assert.ok(Array.isArray(r.json) && r.json.length > 0);
      for (const item of r.json) {
        assert.ok(types.includes(item.type), item.type);
        assert.equal(typeof item.id, 'string');
        assert.equal(typeof item.title, 'string');
      }
    });
    test(`${source}: short, blank and missing queries return []`, async () => {
      for (const qs of ['?q=a', '?q=%20a%20', '?q=', '']) {
        const r = await call('GET', `/api/search/${source}${qs}`);
        assert.equal(r.status, 200, qs);
        assert.deepEqual(r.json, [], qs);
      }
    });
    test(`${source}: special characters, unicode and very long input don't fail`, async () => {
      for (const q of ['&?#/%', '<script>', 'Amélie', '千と千尋', '💥💥', 'x'.repeat(2000)]) {
        const r = await call('GET', `/api/search/${source}?q=${encodeURIComponent(q)}`);
        assert.equal(r.status, 200, `${q.slice(0, 20)}: ${r.text.slice(0, 100)}`);
        assert.ok(Array.isArray(r.json));
      }
    });
  }
  test('unknown source is a JSON 404', async () => {
    const r = await call('GET', '/api/search/music?q=dune');
    assert.equal(r.status, 404);
    assert.equal(r.json.error, 'Unknown source');
  });
});

describe('media details', opts, () => {
  test('movie has director, IMDb and Metacritic (Rotten Tomatoes when OMDb has it)', async () => {
    const { status, json } = await call('GET', '/api/media/movie/603');
    assert.equal(status, 200);
    assert.equal(json.media.title, 'The Matrix');
    assert.equal(json.media.creatorLabel, 'Directed by');
    const sources = json.media.ratings.map((r) => r.source);
    for (const s of ['IMDb', 'Metacritic']) assert.ok(sources.includes(s), s);
    // OMDb stopped returning Rotten Tomatoes for many titles (seen 2026-11); when present it must be a percentage.
    const rt = json.media.ratings.find((r) => r.source === 'Rotten Tomatoes');
    if (rt) assert.match(rt.value, /^\d+%$/);
    assert.ok('entry' in json);
  });
  test('tv has creator and seasons', async () => {
    const { status, json } = await call('GET', '/api/media/tv/1399');
    assert.equal(status, 200);
    assert.equal(json.media.creatorLabel, 'Created by');
    assert.ok(json.media.facts.some((f) => f.label === 'Seasons'));
    assert.ok(json.media.ratings.some((r) => r.source === 'IMDb'));
  });
  test('book has author and an Open Library rating', async () => {
    const { status, json } = await call('GET', '/api/media/book/OL45804W');
    assert.equal(status, 200);
    assert.equal(json.media.creatorLabel, 'By');
    assert.ok(json.media.ratings.some((r) => r.source === 'Open Library' && /\/5$/.test(r.value)));
  });
  test('game has developer and a Metacritic score', async () => {
    const { status, json } = await call('GET', '/api/media/game/620');
    assert.equal(status, 200);
    assert.equal(json.media.creatorLabel, 'Developed by');
    assert.ok(json.media.posterFallback);
    assert.ok(json.media.ratings.some((r) => r.source === 'Metacritic' && /\/100$/.test(r.value)));
  });
  test('invalid and malformed ids give a JSON 404', async () => {
    const ids = [
      'movie/abc', 'tv/abc', 'movie/%2E%2E%2Fconfiguration', 'movie/603%3Fx%3D1', 'movie/99999999999',
      'book/OL1X', 'book/12345', 'book/OL999999999W', 'game/abc', 'game/999999999',
    ];
    for (const p of ids) {
      const r = await call('GET', `/api/media/${p}`);
      assert.equal(r.status, 404, `${p}: ${r.text.slice(0, 100)}`);
      assert.equal(typeof r.json?.error, 'string', p);
    }
  });
  test('unknown type is a 404', async () => {
    for (const p of ['album/1', 'MOVIE/603']) {
      const r = await call('GET', `/api/media/${p}`);
      assert.equal(r.status, 404);
      assert.equal(r.json.error, 'Unknown media type');
    }
  });
});

describe('library CRUD', opts, () => {
  const path = '/api/library/movie/zz-test-crud';
  test('add, update status, rate, clear rating, delete', async () => {
    let r = await put('movie', 'zz-test-crud', { title: 'ZZ Test', year: '2001', status: 'planned' });
    assert.equal(r.status, 200);
    assert.equal(r.json.status, 'planned');
    assert.equal(r.json.rating, null);
    const addedAt = r.json.addedAt;

    r = await put('movie', 'zz-test-crud', { title: 'ZZ Test', year: '2001', status: 'ongoing' });
    assert.equal(r.json.status, 'ongoing');
    assert.equal(r.json.addedAt, addedAt);

    r = await put('movie', 'zz-test-crud', { title: 'ZZ Test', year: '2001', status: 'ongoing', rating: 7 });
    assert.equal(r.json.rating, 7);
    r = await put('movie', 'zz-test-crud', { title: 'ZZ Test', year: '2001', status: 'ongoing', rating: null });
    assert.equal(r.json.rating, null);

    const list = (await call('GET', '/api/library?type=movie')).json;
    assert.equal(list.filter((i) => i.id === 'zz-test-crud').length, 1, 'upsert keeps one row');
    assert.equal(list[0].id, 'zz-test-crud', 'newest first');

    r = await call('DELETE', path);
    assert.equal(r.status, 204);
    assert.ok(!(await call('GET', '/api/library')).json.some((i) => i.id === 'zz-test-crud'));
  });
  test('entry shows up on the details endpoint', async (t) => {
    if (baseline.some((i) => i.type === 'game' && i.id === '620')) return t.skip('Portal 2 is in the real library');
    await put('game', '620', { title: 'Portal 2', status: 'finished', rating: 9 });
    let r = await call('GET', '/api/media/game/620');
    assert.equal(r.json.entry.rating, 9);
    await call('DELETE', '/api/library/game/620');
    r = await call('GET', '/api/media/game/620');
    assert.equal(r.json.entry, null);
  });
  test('deleting a missing item is a no-op 204', async () => {
    const before = (await call('GET', '/api/library')).json;
    const r = await call('DELETE', '/api/library/movie/zz-test-missing');
    assert.equal(r.status, 204);
    assert.deepEqual((await call('GET', '/api/library')).json, before);
  });
  test('same id under two types is two rows', async () => {
    await put('movie', 'zz-test-twin', { title: 'A', status: 'planned' });
    await put('tv', 'zz-test-twin', { title: 'B', status: 'dropped' });
    const twins = (await call('GET', '/api/library')).json.filter((i) => i.id === 'zz-test-twin');
    assert.deepEqual(twins.map((i) => i.type).sort(), ['movie', 'tv']);
  });
  test('list filtered by type; unknown type is 400', async () => {
    for (const t of ['movie', 'tv', 'book', 'game']) {
      const r = await call('GET', `/api/library?type=${t}`);
      assert.ok(r.json.every((i) => i.type === t));
    }
    assert.equal((await call('GET', '/api/library?type=album')).status, 400);
  });
});

describe('validation', opts, () => {
  const ok = { title: 'ZZ Valid', status: 'planned' };
  const expect400 = async (type, body, why) => {
    added.add(`${type}/zz-test-invalid`);
    const r = await call('PUT', `/api/library/${type}/zz-test-invalid`, body);
    assert.equal(r.status, 400, `${why}: ${r.text.slice(0, 120)}`);
    assert.match(r.type, /json/, why);
    assert.equal(typeof r.json.error, 'string', why);
    assert.doesNotMatch(r.text, /at .*\.js:\d+/, `${why}: stack trace in response`);
  };
  test('bad type, status, title', async () => {
    await expect400('album', ok, 'type');
    for (const status of ['watching', '', undefined]) await expect400('movie', { ...ok, status }, `status ${status}`);
    for (const title of [undefined, '', '   ', 123, { a: 1 }]) await expect400('movie', { ...ok, title }, `title ${title}`);
    await expect400('movie', { ...ok, year: { a: 1 } }, 'object year');
  });
  test('ratings outside 1–10 or not whole numbers', async () => {
    for (const rating of [0, 11, 1.5, '8', -3, true]) await expect400('movie', { ...ok, rating }, `rating ${rating}`);
    for (const rating of [1, 10]) {
      const r = await put('movie', 'zz-test-bounds', { ...ok, rating });
      assert.equal(r.json.rating, rating);
    }
  });
  test('malformed JSON body', async () => {
    await expect400('movie', '{bad', 'malformed');
    await expect400('movie', 'null', 'null body');
  });
  test('nothing invalid was stored', async () => {
    const list = (await call('GET', '/api/library')).json;
    assert.ok(!list.some((i) => i.id === 'zz-test-invalid'));
  });
});

describe('steam', opts, () => {
  test('status describes the connection without exposing the key or Steam id', async () => {
    const r = await call('GET', '/api/steam/status');
    assert.equal(r.status, 200);
    for (const k of ['configured', 'connected', 'syncing']) assert.equal(typeof r.json[k], 'boolean', k);
    assert.doesNotMatch(r.text, /steamId|STEAM_API_KEY|7656119\d{10}/);
  });
  test('sync, undo and a bad sign-in reply fail clearly when not connected', async (t) => {
    if ((await call('GET', '/api/steam/status')).json.connected) return t.skip('Steam is connected; not touching a real sync');
    for (const [method, path] of [['POST', '/api/steam/sync'], ['POST', '/api/steam/undo']]) {
      const r = await call(method, path);
      assert.equal(r.status, 400, path);
      assert.match(r.json.error, /not connected|no sync/i, path);
    }
    const res = await fetch(`${BASE}/api/steam/callback?openid.mode=id_res`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.match(res.headers.get('location'), /^\/library\/game\?steam_error=/);
  });
  test('game details include Steam playtime (null when unknown)', async () => {
    const r = await call('GET', '/api/media/game/1145360');
    assert.equal(r.status, 200);
    assert.ok('steam' in r.json);
  });
});

describe('robustness', opts, () => {
  test('unknown API route is a JSON 404', async () => {
    const r = await call('GET', '/api/nope');
    assert.equal(r.status, 404);
    assert.match(r.type, /json/);
  });
  test('no response contained anything that looks like an API key', () => {
    for (const text of bodies) {
      assert.doesNotMatch(text, /api_?key=/i);
      assert.doesNotMatch(text, /(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/i, 'TMDB-style 32-hex key');
    }
  });
});
