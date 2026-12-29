import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SpotifyProvider } from '../src/main/providers/spotify.js';
import { SpotifySync } from '../src/renderer/spotify-sync.js';
import { spMode } from '../src/renderer/sp-mode.js';

function engineClass() {
  const src = readFileSync('src/main/spotify/spotify-engine.js', 'utf8');
  return new Function(src.slice(src.indexOf('export class SpotifyEngine'), src.indexOf('/** «'))
    .replace('export class', 'class') + '\nreturn SpotifyEngine;')();
}

function setup(t, repeat = 'one') {
  t.mock.method(globalThis, 'setInterval', () => 0);
  spMode.fallback = false;
  const calls = [];
  const audio = Object.assign(new EventTarget(), { currentTime: 42, duration: 600, paused: false,
    pause() { this.paused = true; } });
  const queue = ['a', 'b'].map(srcId => ({ source: 'sp', srcId }));
  const player = Object.assign(new EventTarget(), { audio, queue, current: queue[0], index: 0,
    repeat, next: () => calls.push('next') });
  const api = { onState(fn) { this.emit = fn; }, async play(...args) { calls.push(args); },
    async pause() { calls.push('pause'); }, async volume() {}, async modes() {} };
  const sync = new SpotifySync(player, api);
  sync.start();
  sync.reconcile();
  return { sync, api, player, audio, calls };
}

test('Repeat One queues one URI and restarts it at zero on ended', t => {
  const { audio, calls } = setup(t);
  audio.currentTime = 0;
  audio.dispatchEvent(new Event('ended'));
  assert.deepEqual(calls, [[['spotify:track:a'], 42000], [['spotify:track:a'], 0]]);
});

test('After idle, reissue play at saved position instead of blind resume', t => {
  const { sync, calls } = setup(t);
  sync.confirmed = true;
  sync.pausedAt = Date.now() - 7200000;
  sync.reconcile();
  assert.deepEqual(calls[1], [['spotify:track:a'], 42000]);
});

test('One retry, then stop without skipping the Spotify queue', t => {
  const { api, audio, calls } = setup(t);
  for (const kind of ['auth', 'playback', 'playback']) api.emit({ error: { kind } });
  assert.equal(audio.paused, true);
  assert.equal(calls.length, 2);
  assert.ok(!calls.includes('next'));
});

test('Late SDK audio is paused after source switch', async t => {
  const { player, api, calls } = setup(t);
  player.current = { source: 'ya' };
  api.emit({ snapshot: { paused: false } });
  await Promise.resolve();
  assert.ok(calls.includes('pause'));
});

test('SDK duration replaces 600s clock and triggers repeat', t => {
  const { sync, audio, calls } = setup(t);
  sync.snap = { uri: 'spotify:track:a', duration: 180000, at: Date.now(), position: 42000, paused: false };
  sync.tick();
  assert.equal(sync.duration(), 180);
  audio.currentTime = 180;
  sync.tick();
  assert.deepEqual(calls[1], [['spotify:track:a'], 0]);
});

test('Expired token refreshes before reconnect and cancelled play never reaches device', async () => {
  const Engine = engineClass();
  const calls = [];
  const engine = new Engine({ sp: { tokens: { refresh: true, expires: 1 },
    async accessToken() { calls.push('refresh'); }, async playUris() { calls.push('play'); } } });
  engine.awaitReady = async () => calls.push('ready');
  const controller = new AbortController();
  const pending = engine.playUris([], 0, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await engine.playUris([]);
  assert.deepEqual(calls, ['refresh', 'refresh', 'ready', 'play']);
  assert.equal(engine.generation, 1);
});

const flush = () => new Promise(resolve => setImmediate(resolve));

test('Turning Repeat One on during playback replaces an already submitted queue', async t => {
  globalThis.window = { nyao: {} };
  t.after(() => { delete globalThis.window; });
  const { Player } = await import('../src/renderer/player.js');
  const { sync, player, calls } = setup(t, 'all');
  player.prepareNext = () => {};
  player.emit = Player.prototype.emit;
  sync.confirmed = true;
  assert.equal(calls[0][0].length, 2);
  Player.prototype.cycleRepeat.call(player);
  assert.deepEqual(calls.at(-1), [['spotify:track:a'], 42000]);
});

test('Pausing before SDK confirmation cancels pending play and resumes at the requested position', async t => {
  const { sync, audio, calls } = setup(t);
  await flush();
  audio.currentTime = 48;
  audio.paused = true;
  audio.dispatchEvent(new Event('pause'));
  await flush();
  assert.equal(calls.at(-1), 'pause');
  audio.paused = false;
  sync.reconcile();
  assert.deepEqual(calls.at(-1), [['spotify:track:a'], 42000]);
});

test('Deferred pause for an old source must not abort a newer Spotify play', async t => {
  const { sync, player, calls } = setup(t);
  player.current = { source: 'ya' };
  sync.onTrack();
  player.current = player.queue[1];
  player.index = 1;
  sync.onTrack();
  await flush();
  assert.equal(calls.at(-1)[0][0], 'spotify:track:b');
});

test('A transient wrong URI cannot rewind a confirmed repeat', async t => {
  const { sync, api, calls } = setup(t);
  sync.confirmed = true;
  sync.lastCommand = Date.now() - 3000;
  sync.snap = { uri: 'spotify:track:b', paused: false, at: Date.now() };
  api.snapshot = async () => ({ verified: true, snapshot: {
    uri: 'spotify:track:a', paused: false, position: 42000, at: Date.now()
  } });
  sync.tick();
  await flush();
  assert.equal(calls.length, 1);
});

test('SDK resume failure falls back to one play at the paused position', async t => {
  const { sync, api, calls } = setup(t);
  sync.confirmed = true;
  api.resume = async () => { throw new Error('device unavailable'); };
  sync.reconcile();
  await flush();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.at(-1), [['spotify:track:a'], 42000]);
});

function provider(fetchFn) {
  const store = new Map([['spTokens', { access: 'old', refresh: 'r', expires: 1 }]]);
  return new SpotifyProvider({ store, fetchFn });
}

test('Delayed OAuth refresh cannot restore a signed-out session', async () => {
  const pending = Promise.withResolvers();
  const sp = provider(() => pending.promise);
  const request = sp.accessToken();
  sp.logout();
  pending.resolve(Response.json({ access_token: 'late', refresh_token: 'late-refresh' }));
  await assert.rejects(request);
  assert.equal(sp.tokens, null);
});

test('Old invalid_grant cannot log out a newly connected account', async () => {
  const pending = Promise.withResolvers();
  const sp = provider(() => pending.promise);
  const request = sp.accessToken();
  sp.logout();
  sp.saveTokens({ access_token: 'second', refresh_token: 'other' });
  pending.resolve(Response.json({ error: 'invalid_grant' }, { status: 400 }));
  await assert.rejects(request);
  assert.equal(sp.tokens?.access, 'second');
});

test('Prewarming the API alone does not make an expired SDK session ready', async () => {
  const Engine = engineClass();
  const sp = provider(async () => { throw new Error('Already fresh'); });
  sp.saveTokens({ access_token: 'fresh' });
  const calls = [];
  sp.playUris = async (...args) => calls.push(args);
  const engine = new Engine({ sp });
  engine.sdkExpires = Date.now() - 1000;
  engine.status = { state: 'ready', deviceId: 'stale' };
  engine.open = async () => engine.setStatus({ state: 'ready', deviceId: 'new' });
  await assert.rejects(engine.resume());
  await engine.playUris(['spotify:track:a'], 42000);
  assert.deepEqual(calls, [['new', ['spotify:track:a'], 42000, undefined]]);
});

test('API prewarm and SDK share one token refresh and retain the refresh token', async () => {
  let requests = 0;
  const sp = provider(async () => {
    requests++;
    return Response.json({ access_token: 'new' });
  });
  assert.deepEqual(await Promise.all([sp.accessToken(), sp.accessToken(true)]), ['new', 'new']);
  assert.equal(requests, 1);
  assert.equal(sp.tokens.refresh, 'r');
});

test('Verified mismatch restarts Repeat One, but not after source switch', async t => {
  const { player, api, sync, calls } = setup(t);
  const wrong = { uri: 'spotify:track:b', paused: false, at: Date.now() };
  const verify = () => {
    sync.confirmed = true;
    sync.lastCommand = Date.now() - 3000;
    sync.snap = wrong;
    sync.tick();
  };
  api.snapshot = async () => ({ verified: true, snapshot: wrong });
  verify();
  await flush();
  assert.deepEqual(calls[1], [['spotify:track:a'], 0]);
  verify();
  player.current = { source: 'ya' };
  sync.onTrack();
  await flush();
  assert.equal(calls.filter(Array.isArray).length, 2);
});

test('Pause, switch to Repeat One and seek: play only the current track at the new position', t => {
  const { player, audio, sync, calls } = setup(t, 'all');
  sync.confirmed = true;
  audio.paused = true;
  audio.dispatchEvent(new Event('pause'));
  player.repeat = 'one';
  player.dispatchEvent(new Event('repeat'));
  assert.equal(calls.length, 1);
  audio.currentTime = 87;
  audio.paused = false;
  audio.dispatchEvent(new Event('play'));
  assert.deepEqual(calls.at(-1), [['spotify:track:a'], 87000]);
});

test('Player and SpotifySync stay on the same URI for ten end events, then advance normally', async t => {
  globalThis.window = { nyao: { plan: async () => {} } };
  t.after(() => { delete globalThis.window; });
  t.mock.method(globalThis, 'setInterval', () => 0);
  const { Player } = await import('../src/renderer/player.js');
  const audio = Object.assign(new EventTarget(), {
    currentTime: 0, duration: 180, paused: true, volume: 1,
    async play() { this.paused = false; },
    pause() { this.paused = true; }
  });
  const player = new Player(audio);
  const plays = [];
  const api = {
    onState(fn) { this.emit = fn; },
    async play(uris, position) { plays.push([uris, position]); },
    async pause() {}, async resume() {}, async modes() {}, async seek() {}, async volume() {}
  };
  spMode.fallback = false;
  const sync = new SpotifySync(player, api);
  sync.start();
  player.repeat = 'one';
  player.playList(['a', 'b'].map(srcId => ({ source: 'sp', id: 'sp:' + srcId, srcId, duration: 180 })));
  for (let i = 0; i < 10; i++) {
    api.emit({ snapshot: { uri: 'spotify:track:a', duration: 180000, at: Date.now(), position: 0, paused: false } });
    assert.equal(sync.confirmed, true);
    audio.currentTime = 180;
    audio.pause();
    audio.dispatchEvent(new Event('pause'));
    await flush();
    audio.dispatchEvent(new Event('ended'));
    audio.dispatchEvent(new Event('play'));
    audio.dispatchEvent(new Event('seeked'));
    await flush();
    assert.equal(player.index, 0);
    assert.deepEqual(plays.at(-1), [['spotify:track:a'], 0]);
  }
  assert.equal(plays.length, 11);
  player.cycleRepeat();
  audio.dispatchEvent(new Event('ended'));
  assert.equal(player.index, 1);
  assert.deepEqual(plays.at(-1)[0], ['spotify:track:b']);
  player.performance.cancel();
});
