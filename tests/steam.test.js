// Steam sync rules and sign-in checks. Runs against a throwaway in-memory database,
// never your real library, and makes no network calls.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SHELF_DB_PATH = ':memory:';
const db = await import('../server/db.js');
const steam = await import('../server/steam.js');

const game = (appid, playtime = 0, name = `Game ${appid}`) => ({ appid: String(appid), name, playtime, lastPlayed: null });

describe('sync rules', () => {
  test('first sync adds games by playtime', () => {
    const r = steam.applySnapshot([game(10, 0), game(20, 90)], 'run-1');
    assert.deepEqual(r, { added: 2, promoted: 0, unchanged: 0, total: 2 });
    assert.equal(db.get('game', '10').status, 'planned');
    assert.equal(db.get('game', '20').status, 'ongoing');
    assert.match(db.get('game', '10').poster, /\/10\/library_600x900\.jpg$/);
  });

  test('a second identical sync changes nothing', () => {
    const r = steam.applySnapshot([game(10, 0), game(20, 90)], 'run-2');
    assert.deepEqual(r, { added: 0, promoted: 0, unchanged: 2, total: 2 });
  });

  test('a planned game moves to playing when its playtime goes up', () => {
    const r = steam.applySnapshot([game(10, 15), game(20, 120)], 'run-3');
    assert.equal(r.promoted, 1);
    assert.equal(db.get('game', '10').status, 'ongoing');
  });

  test('finished, dropped and ratings are never changed', () => {
    db.upsert('game', '30', { title: 'Done', status: 'finished', rating: 9 });
    db.upsert('game', '40', { title: 'Nope', status: 'dropped', rating: 3 });
    steam.applySnapshot([game(30, 0), game(40, 0)], 'run-4');
    steam.applySnapshot([game(30, 500), game(40, 500)], 'run-5');
    assert.equal(db.get('game', '30').status, 'finished');
    assert.equal(db.get('game', '30').rating, 9);
    assert.equal(db.get('game', '40').status, 'dropped');
    assert.equal(db.get('game', '40').rating, 3);
  });

  test('a planned game you set yourself is only promoted after a sync has seen it', () => {
    db.upsert('game', '50', { title: 'Mine', status: 'planned' });
    steam.applySnapshot([game(50, 300)], 'run-6'); // no earlier Steam record: no baseline, keep planned
    assert.equal(db.get('game', '50').status, 'planned');
    steam.applySnapshot([game(50, 360)], 'run-7');
    assert.equal(db.get('game', '50').status, 'ongoing');
  });

  test('undo removes only untouched games from that run, and they are not re-added', () => {
    steam.applySnapshot([game(60), game(70), game(80)], 'run-8');
    db.upsert('game', '70', { title: 'Game 70', status: 'finished', rating: 8 }); // you changed it: undo must keep it
    assert.equal(db.countAddedBySync('run-8'), 2);
    assert.equal(db.undoSync('run-8'), 2);
    assert.equal(db.get('game', '60'), undefined);
    assert.equal(db.get('game', '70').status, 'finished');
    const r = steam.applySnapshot([game(60), game(70), game(80)], 'run-9');
    assert.equal(r.added, 0);
    assert.equal(db.get('game', '60'), undefined);
  });

  test('undo targets the latest run that still has untouched games', () => {
    steam.applySnapshot([game(90)], 'steam-0001');
    steam.applySnapshot([game(90)], 'steam-0002'); // adds nothing
    assert.equal(db.latestSyncRun(), 'steam-0001');
    assert.equal(db.undoSync(db.latestSyncRun()), 1);
  });

  test('a game you remove yourself is not added back', () => {
    db.remove('game', '20');
    steam.applySnapshot([game(20, 999)], 'run-10');
    assert.equal(db.get('game', '20'), undefined);
  });

  test('playtime is recorded for the detail page', () => {
    assert.deepEqual(steam.playtimeFor('10'), { playtimeMinutes: 15, lastPlayedAt: null });
    assert.equal(steam.playtimeFor('999999'), null);
  });
});

describe('Steam API replies', () => {
  test('an empty or private library is an error, not an empty shelf', () => {
    assert.throws(() => steam.normaliseOwnedGames({ response: {} }), /Game details/);
    assert.throws(() => steam.normaliseOwnedGames({ response: { game_count: 0, games: [] } }), /Game details/);
    assert.throws(() => steam.normaliseOwnedGames(null), /Game details/);
  });

  test('owned games are normalised', () => {
    const out = steam.normaliseOwnedGames({
      response: { games: [{ appid: 1145360, name: ' Hades ', playtime_forever: 1200, rtime_last_played: 1700000000 }, { appid: 'bad' }] },
    });
    assert.deepEqual(out, [{ appid: '1145360', name: 'Hades', playtime: 1200, lastPlayed: 1700000000 }]);
  });
});

describe('covers', () => {
  test('hashed store artwork is turned into full addresses', () => {
    const art = steam.artworkFromStoreItem({
      appid: 2149010,
      assets: {
        asset_url_format: 'steam/apps/2149010/${FILENAME}?t=1',
        library_capsule: 'abc/library_600x900.jpg',
        header: 'def/header.jpg',
      },
    });
    assert.deepEqual(art, {
      appid: '2149010',
      poster: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2149010/abc/library_600x900.jpg?t=1',
      posterFallback: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2149010/def/header.jpg?t=1',
    });
  });

  test('a game with no portrait art falls back to its header', () => {
    const art = steam.artworkFromStoreItem({ appid: 5, assets: { asset_url_format: 'steam/apps/5/${FILENAME}', header: 'header.jpg' } });
    assert.equal(art.poster, 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/5/header.jpg');
    assert.equal(art.posterFallback, null);
  });

  test('missing store data gives nothing', () => {
    assert.equal(steam.artworkFromStoreItem({ appid: 5 }), null);
    assert.equal(steam.artworkFromStoreItem(null), null);
  });

  test('saved covers replace the default ones and the game is not looked up again', () => {
    steam.applySnapshot([game(77)], 'steam-0077');
    assert.ok(db.appidsNeedingArtwork().includes('77'));
    db.saveArtwork([{ appid: '77', poster: 'https://example.test/p.jpg', posterFallback: null }], ['77']);
    assert.equal(db.get('game', '77').poster, 'https://example.test/p.jpg');
    assert.ok(!db.appidsNeedingArtwork().includes('77'));
  });
});

describe('Steam sign-in', () => {
  const origin = 'http://localhost:5173';
  const id = '76561198000000000';
  const reply = (state, overrides = {}) => ({
    state,
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.op_endpoint': 'https://steamcommunity.com/openid/login',
    'openid.claimed_id': `https://steamcommunity.com/openid/id/${id}`,
    'openid.identity': `https://steamcommunity.com/openid/id/${id}`,
    'openid.return_to': `${origin}/api/steam/callback?state=${state}`,
    'openid.sig': 'abc',
    'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to',
    ...overrides,
  });
  const steamSays = (text) => async () => ({ ok: true, text: async () => text });

  test('the login link asks Steam to return to this app', () => {
    const url = new URL(steam.loginUrl(origin));
    assert.equal(url.origin + url.pathname, 'https://steamcommunity.com/openid/login');
    assert.match(url.searchParams.get('openid.return_to'), /^http:\/\/localhost:5173\/api\/steam\/callback\?state=[0-9a-f]{32}$/);
  });

  test('a reply Steam confirms gives the Steam ID', async () => {
    steam._pendingStates.set('s1', Date.now());
    assert.equal(await steam.verifyLogin(reply('s1'), origin, steamSays('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n')), id);
  });

  test('a reply Steam does not confirm is rejected', async () => {
    steam._pendingStates.set('s2', Date.now());
    await assert.rejects(steam.verifyLogin(reply('s2'), origin, steamSays('is_valid:false\n')), /could not confirm/);
  });

  test('forged or mismatched replies are rejected before asking Steam', async () => {
    const neverCalled = async () => assert.fail('Steam should not be asked');
    const cases = [
      { 'openid.op_endpoint': 'https://evil.example/openid/login' },
      { 'openid.claimed_id': 'https://evil.example/openid/id/76561198000000000' },
      { 'openid.return_to': 'http://evil.example/api/steam/callback?state=s3' },
      { state: 'other' },
      { 'openid.mode': 'cancel' },
    ];
    for (const overrides of cases) {
      steam._pendingStates.set('s3', Date.now());
      await assert.rejects(steam.verifyLogin(reply('s3', overrides), origin, neverCalled));
    }
  });

  test('a state this server never issued is rejected', async () => {
    await assert.rejects(steam.verifyLogin(reply('unknown'), origin, steamSays('is_valid:true')), /expired/);
  });
});
