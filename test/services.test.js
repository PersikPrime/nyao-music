import test from 'node:test';
import assert from 'node:assert/strict';
import { PendingLikes } from '../src/main/pending-likes.js';
import { safeDiagnostic } from '../src/main/diagnostics.js';
import { VKProvider } from '../src/main/providers/vk.js';
import { YTMusicProvider, STREAM_CLIENTS } from '../src/main/providers/ytmusic.js';
import { YandexProvider } from '../src/main/providers/yandex.js';
import { SoundCloudProvider } from '../src/main/providers/soundcloud.js';
import { findMatch, similarity } from '../src/main/match.js';
import { SpotifyProvider } from '../src/main/providers/spotify.js';
import { SpotifySync } from '../src/renderer/spotify-sync.js';
import { spMode } from '../src/renderer/sp-mode.js';
spMode.fallback = false; // в этих проверках Spotify играет сам (Premium)
import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function outbox(send = async () => {}) {
  let data = [], account = 'one';
  const box = new PendingLikes({ read: () => data, write: x => { data = x; }, account: () => account, send });
  return { box, data: () => data, account: x => { account = x; } };
}

test('outbox: toggle while sending preserves latest intent and serializes writes', async () => {
  const gate = deferred(), entered = deferred(), sent = [];
  const x = outbox(async item => { sent.push(item.on); if (sent.length === 1) { entered.resolve(); await gate.promise; } });
  x.box.enqueue({ srcId: '42' }, true);
  const flushing = x.box.flush();
  await entered.promise;
  x.box.enqueue({ srcId: '42' }, false);
  assert.equal(x.box.flush(), flushing);
  gate.resolve();
  assert.equal((await flushing).left, 0);
  assert.deepEqual(sent, [true, false]);
});

test('outbox: failures survive restart and never go to another account', async () => {
  const x = outbox(async () => { throw new Error('403'); });
  x.box.enqueue({ srcId: '42' }, true);
  assert.equal((await x.box.flush()).left, 1);
  x.account('two');
  assert.equal((await x.box.flush()).sent, 0);
  assert.equal(x.data().length, 1);
  x.box.enqueue({ srcId: '43' }, false);
  assert.deepEqual(x.box.list().map(i => i.srcId), ['43']);
});

test('outbox: a hopeless like (track gone) is dropped and does not block the rest', async () => {
  const sent = [];
  const x = outbox(async item => { if (item.srcId === 'gone') throw Object.assign(new Error('HTTP 404'), { status: 404 }); sent.push(item.srcId); });
  const gone = x.box.enqueue({ srcId: 'gone' }, true); x.box.enqueue({ srcId: 'ok' }, true);
  const r = await x.box.flush();
  assert.deepEqual(sent, ['ok']);
  assert.equal(r.sent, 1);
  assert.equal(r.failures.get(gone.revision).status, 404);
  assert.equal(r.dropped, 1);
  assert.equal(r.left, 0);
});

test('SoundCloud: stream link 404 is retried with a fresh track', async () => {
  let n = 0, tracks = 0;
  const track = () => ({ id: 5, title: 'x', track_authorization: 'auth' + (++tracks), media: { transcodings: [{ url: 'https://api-v2.soundcloud.com/media/5/hls', format: { protocol: 'hls', mime_type: 'audio/mpeg' } }] } });
  const res = (status, body) => ({ status, ok: status < 300, text: async () => JSON.stringify(body) });
  const sc = new SoundCloudProvider({ fetch: async url => {
    if (url.includes('/media/5/hls')) { n++; return n < 3 ? res(404, {}) : res(200, { url: 'https://cdn/ok.m3u8?' + new URL(url).searchParams.get('track_authorization') }); }
    if (url.includes('/tracks')) return res(200, [track()]);
    throw new Error(url);
  } });
  sc.clientId = 'c'.repeat(32);
  sc.getClientId = async () => sc.clientId;
  const s = await sc.streamUrl('5');
  assert.equal(n, 3);
  assert.match(s.url, /ok\.m3u8\?auth3/);
});

test('outbox: account switch during sending stops further old operations', async () => {
  const gate = deferred(), entered = deferred(), ids = [];
  const x = outbox(async item => { ids.push(item.srcId); entered.resolve(); await gate.promise; });
  x.box.enqueue({ srcId: '1' }, true); x.box.enqueue({ srcId: '2' }, true);
  const running = x.box.flush(); await entered.promise;
  x.account('two'); gate.resolve(); await running;
  assert.deepEqual(ids, ['1']);
  assert.equal(x.data().length, 1);
});

test('diagnostics omit credentials and signed addresses', () => {
  for (const sample of ['Authorization: Bearer SECRET', 'Cookie: oauth_token=SECRET; datadome=SECRET', '{"access_token":"SECRET"}', 'failure https://cdn.test/SECRET?token=SECRET']) {
    assert.ok(!safeDiagnostic(sample).includes('SECRET'));
  }
  assert.ok(safeDiagnostic('HTTP 403').includes('403'));
});

const reply = code => new Response(JSON.stringify({ payload: [code, ['ok']] }));
test('VK: concurrent expired requests share one renewal and retry', async () => {
  let renewed = false, refreshes = 0;
  const gate = deferred(), entered = deferred();
  const vk = new VKProvider({ getUserId: async () => 7, fetch: async () => reply(renewed ? '0' : '3'),
    refreshSession: async () => { refreshes++; entered.resolve(); await gate.promise; renewed = true; return true; } });
  await vk.refresh();
  const a = vk.post('test'), b = vk.post('test');
  await entered.promise; gate.resolve();
  assert.deepEqual(await Promise.all([a, b]), [['ok'], ['ok']]);
  assert.equal(refreshes, 1);
  assert.ok(vk.loggedIn);
});

test('VK: network failure during renewal retains login', async () => {
  const vk = new VKProvider({ getUserId: async () => 7, fetch: async () => reply('3'), refreshSession: async () => null });
  await assert.rejects(vk.post('test'), /попробуй позже/);
  assert.ok(vk.loggedIn);
});

test('VK: a second explicit session rejection stops retrying', async () => {
  let calls = 0;
  const vk = new VKProvider({ getUserId: async () => 7, fetch: async () => { calls++; return reply('3'); }, refreshSession: async () => true });
  await assert.rejects(vk.post('test'), /войди заново/);
  assert.equal(calls, 2);
  assert.equal(vk.loggedIn, false);
});

test('VK: malformed responses are not copied into logs', async () => {
  const messages = [];
  const vk = new VKProvider({ getUserId: async () => 7, fetch: async () => new Response('SECRET web_token=sensitive'), debug: s => messages.push(s) });
  await assert.rejects(vk.post('test'));
  assert.ok(messages.length);
  assert.ok(!messages.join().includes('SECRET'));
});

test('YouTube: track cooldown survives session reset, expires, and leaves other songs alone', () => {
  const yt = new YTMusicProvider({});
  yt.reportBlocked(STREAM_CLIENTS[0], 'song');
  yt.resetStreamSession();
  assert.ok(!yt.clientOrder([], 'song').includes(STREAM_CLIENTS[0]));
  assert.ok(yt.clientOrder([], 'other').includes(STREAM_CLIENTS[0]));
  yt.blocked.set('song:' + STREAM_CLIENTS[0], Date.now() - 1);
  assert.ok(yt.clientOrder([], 'song').includes(STREAM_CLIENTS[0]));
});

test('YouTube: all rejected clients stay on cooldown without an immediate new round', async () => {
  const yt = new YTMusicProvider({});
  let calls = 0;
  yt.streamClient = async () => ({ session: { player: {} }, getBasicInfo: async () => {
    calls++; return { playability_status: { status: 'OK' }, chooseFormat: () => ({ decipher: async () => 'https://cdn.test/audio?expire=9999999999' }) };
  } });
  await assert.rejects(yt.streamUrl('song', async () => 403));
  assert.equal(calls, STREAM_CLIENTS.length);
});

test('SoundCloud: account change while reading /me cannot poison the new account cache', async () => {
  const gate = deferred(), entered = deferred();
  const sc = new SoundCloudProvider({ token: 'one', fetch: async () => { entered.resolve(); await gate.promise; return new Response(JSON.stringify({ id: 1 })); } });
  sc.clientId = 'id';
  const call = sc.getAccount(); await entered.promise; sc.setToken('two'); gate.resolve();
  await assert.rejects(call, /Аккаунт/);
  assert.equal(sc.account, null);
});

test('Yandex radio sends dislike to radio session without changing wave', async () => {
  const ya = new YandexProvider({});
  ya.radio = { sessionId: 'radio', batchId: 'batch' }; ya.wave = { sessionId: 'wave' };
  const calls = []; ya.request = async (...args) => { calls.push(args); };
  await ya.radioFeedback('dislike', { source: 'ya', srcId: '12', albumId: '34' }, 11);
  assert.equal(calls[0][1], '/rotor/session/radio/feedback');
  assert.equal(calls[0][2].json.event.trackId, '12:34');
  assert.equal(calls[0][2].json.event.totalPlayedSeconds, 11);
  assert.equal(ya.wave.sessionId, 'wave');
  await ya.radioFeedback('dislike', { source: 'yt' });
  assert.equal(calls.length, 1);
});

const song = { source: 'sp', srcId: '1', title: 'Song', artist: 'Artist', duration: 180 };
test('matching refuses live/remix substitutions and preview tracks', async () => {
  for (const title of ['Song (Live)', 'Song (Remix)', 'Song (Acoustic)', 'Song (Slowed)']) assert.equal(similarity(song, { ...song, title }), 0);
  assert.equal(await findMatch(song, async () => [{ ...song, preview: true }]), null);
  assert.equal((await findMatch(song, async () => [song])).score, 1);
});

test('Spotify: unconfirmed playback pauses instead of holding silence forever or consuming queue', () => {
  let pauses = 0, skips = 0;
  const player = { current: song, next: () => { skips++; }, audio: { paused: false, currentTime: 0, pause() { this.paused = true; } } };
  const sync = new SpotifySync(player, { pause: async () => { pauses++; } });
  sync.loaded = song.srcId; sync.pendingSince = Date.now() - 46_000;
  sync.tick();
  assert.equal(player.audio.paused, true);
  assert.equal(skips, 0);
  assert.equal(sync.loaded, null);
});

test('all shipped desktop JavaScript parses in Node', () => {
  const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(x => x.isDirectory() ? walk(dir + '/' + x.name) : [dir + '/' + x.name]);
  for (const path of walk('src').filter(p => /\.(js|cjs)$/.test(p))) {
    const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
    assert.equal(result.status, 0, path + ': ' + result.stderr);
  }
});


// Isolate the production class from Electron's native host for lifecycle tests.
function engineClass() {
  const source = readFileSync('src/main/spotify/spotify-engine.js', 'utf8');
  const start = source.indexOf('export class SpotifyEngine');
  const end = source.indexOf('/** «', start);
  return new Function('safeDiagnostic', source.slice(start, end).replace('export class', 'class') + '\nreturn SpotifyEngine;')(safeDiagnostic);
}
test('Spotify readiness deadline includes a stalled engine start and removes its waiter', async () => {
  const Engine = engineClass();
  const engine = new Engine({ sp: {}, widevine: Promise.resolve({ ok: true }) });
  engine.open = () => new Promise(() => {});
  await assert.rejects(engine.awaitReady(20), /не ответил/);
  assert.equal(engine.readyWaiters.length, 0);
});

test('Spotify starts a fresh engine when Play is retried after a startup timeout', async () => {
  const Engine = engineClass();
  const engine = new Engine({ sp: {}, widevine: Promise.resolve({ ok: true }) });
  let starts = 0;
  engine.open = () => {
    if (++starts === 1) return new Promise(() => {});
    engine.setStatus({ state: 'ready', deviceId: 'new-device' });
    return Promise.resolve();
  };
  await assert.rejects(engine.awaitReady(20), /не ответил/);
  assert.equal(await engine.awaitReady(1000), 'new-device');
  assert.equal(starts, 2);
});

test('Spotify concurrent readiness requests share startup and release rejects pending waiters', async () => {
  const Engine = engineClass();
  const engine = new Engine({ sp: {}, widevine: Promise.resolve({ ok: true }) });
  let starts = 0;
  engine.open = () => { starts++; return new Promise(() => {}); };
  const a = engine.awaitReady(1000), b = engine.awaitReady(1000);
  engine.setStatus({ state: 'ready', deviceId: 'device' });
  assert.deepEqual(await Promise.all([a, b]), ['device', 'device']);
  assert.equal(starts, 1);
  assert.equal(engine.readyWaiters.length, 0);
  engine.setStatus({ state: 'loading' });
  const pending = engine.awaitReady(1000);
  engine.release();
  await assert.rejects(pending, /остановлен/);
  assert.equal(engine.readyWaiters.length, 0);
});

test('ultrareview: застрявший лайк не держит очередь, битая ссылка не роняет запуск, «Кино» = «Kino»', async () => {
  const { PendingLikes } = await import('../src/main/pending-likes.js');
  let store = [];
  const q = new PendingLikes({ read: () => store, write: (v) => { store = v; }, account: () => 'me', send: async (it) => { if (it.srcId === 'bad') throw Object.assign(new Error('403'), { status: 403 }); } });
  q.enqueue({ srcId: 'bad', title: 'b' }, true);
  q.enqueue({ srcId: 'ok', title: 'o' }, true);
  const r = await q.flush();
  assert.equal(r.sent, 1, 'новый лайк отправлен, хотя старый получает 403');
  assert.deepEqual(store.map((x) => [x.srcId, x.tries]), [['bad', 1]]);
  for (let i = 0; i < 4; i++) await q.flush();
  assert.equal(store.length, 0, 'после 5 отказов застрявший лайк выброшен');

  const { parseDeepLink } = await import('../src/main/deeplink.js');
  assert.equal(parseDeepLink('nyao://u/%ZZ'), null);

  const { similarity } = await import('../src/main/match.js');
  assert.ok(similarity({ title: 'Группа крови', artist: 'Кино', duration: 285 }, { title: 'Gruppa krovi', artist: 'Kino', duration: 286 }) >= 0.85);
  assert.ok(similarity({ title: 'Группа крови', artist: 'Кино', duration: 285 }, { title: 'Kukushka', artist: 'Kino', duration: 400 }) < 0.62);
});

test('ultrareview: короткий список лайков для волны не обрезает «Мне нравится»', async () => {
  const yt = new YTMusicProvider({});
  const calls = [];
  yt.playlistTracks = async (_id, limit) => { calls.push(limit); return Array.from({ length: Math.min(limit, 500) }, (_, i) => ({ id: 'yt:' + i })); };
  assert.equal((await yt.likedTracks(300)).length, 300);
  assert.equal((await yt.likedTracks()).length, 500, 'полный список запрошен заново');
  assert.equal((await yt.likedTracks(300)).length, 300, 'короткий — из полного кэша');
  assert.deepEqual(calls, [300, 5000]);
});

test('Spotify sends likes and removals directly to the library endpoint', async () => {
  const sp = new SpotifyProvider({});
  const calls = [];
  sp.request = async (...args) => { calls.push(args); };
  await sp.like({ srcId: 'abc' });
  await sp.like({ srcId: 'abc' }, false);
  assert.deepEqual(calls, ['PUT', 'DELETE'].map(method =>
    [method, 'me/library', { uris: 'spotify:track:abc' }]));
});

test('Yandex aborts a stalled metadata request at its deadline', async () => {
  const ya = new YandexProvider({ timeoutMs: 10, fetch: async (_, { signal }) => {
    assert.ok(signal);
    await new Promise((_, reject) => {
      const guard = setTimeout(() => reject(new Error('deadline missed')), 500);
      signal.addEventListener('abort', () => { clearTimeout(guard); reject(signal.reason); });
    });
  } });
  await assert.rejects(ya.likedTracks(), { name: 'TimeoutError' });
});

test('Spotify distinguishes an omitted profile tier from an explicit free account', async () => {
  const sp = new SpotifyProvider({});
  for (const [product, expected] of [[undefined, null], [null, null], ['', null], ['free', false], ['premium', true]]) {
    sp.request = async () => ({ id: 'alice', product });
    const account = await sp.getAccount();
    assert.equal(account.premium, expected);
    assert.equal(account.uid, 'alice');
  }
});

test('Spotify holds the displayed clock while starting and never echoes a sync seek', () => {
  const commands = [];
  const audio = { currentTime: 1.2, paused: false, duration: 180 };
  const sync = new SpotifySync({ current: song, audio }, {
    seek: async ms => commands.push(ms), modes: async () => {},
  });
  sync.loaded = song.srcId;
  sync.pendingSince = Date.now() - 1500;
  sync.tick();
  assert.equal(audio.currentTime, 1.2);
  assert.equal(sync.displayPosition(), 0);
  sync.snap = { uri: 'spotify:track:1', at: Date.now(), position: 100, duration: 180000, paused: false };
  sync.tick();
  assert.ok(sync.confirmed);
  sync.onSeeked();
  assert.deepEqual(commands, []);
});

test('Spotify verifies an apparent stop before pausing and ignores recovered SDK playback', async () => {
  const now = Date.now();
  const audio = { currentTime: 15, paused: false, pause() { this.paused = true; } };
  const playing = { uri: 'spotify:track:1', at: now, position: 15000, duration: 180000, paused: false };
  let fresh = playing;
  let polls = 0;
  const sync = new SpotifySync({ current: song, audio }, {
    snapshot: async refresh => { assert.equal(refresh, true); polls++; return { verified: true, snapshot: fresh }; },
  });
  sync.loaded = song.srcId;
  sync.confirmed = true;
  sync.snap = null;
  sync.tick();
  assert.equal(audio.paused, false);
  assert.equal(polls, 0);
  sync.disruption.at = now - 2000;
  sync.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(polls, 1);
  assert.equal(audio.paused, false);
  assert.equal(sync.loaded, song.srcId);
  fresh = null;
  sync.snap = null;
  sync.tick();
  sync.disruption.at = now - 2000;
  sync.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(audio.paused, true);
  assert.equal(sync.loaded, null);
  assert.ok(audio.currentTime >= 15);
});

test('maintenance access requires a live admin role and the same Nyao session', async () => {
  const source = readFileSync('src/main/main.js', 'utf8');
  const start = source.indexOf('async function maintenanceAdmin()');
  const end = source.indexOf('async function pollStatus()', start);
  const status = { maintenance: { active: true } };
  let token = 'session-1', role = 'owner', requests = 0;
  const cloud = {
    get loggedIn() { return !!token; },
    getToken: () => token,
    request: async (method, path) => {
      assert.equal(method + ' ' + path, 'GET /admin/me');
      requests++;
      return { role };
    },
  };
  const allowed = new Function('svcStatus', 'cloud', source.slice(start, end) + ';return maintenanceAdmin;')(status, cloud);
  assert.equal(await allowed(), true);
  role = null;
  assert.equal(await allowed(), false);
  token = null;
  assert.equal(await allowed(), false);
  assert.equal(requests, 2);
  token = 'session-1';
  role = 'owner';
  const pending = allowed();
  token = 'session-2';
  assert.equal(await pending, false);
  status.maintenance.active = false;
  assert.equal(await allowed(), false);
});
