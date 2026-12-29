import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamService, scPlaylistExpiry } from '../src/main/stream.js';
import { startupReader, startHls } from '../src/renderer/sc-hls.js';
import { PlaybackPerformance } from '../src/renderer/playback-performance.js';
import { performancePanel } from '../src/renderer/performance-panel.js';

const url = 'https://playback.media-streaming.soundcloud.cloud/list';
const id = 'sc:1';
const key = () => crypto.randomUUID();
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(fetch) {
  let links = 0;
  const sc = { streamUrl: async () => ({ url: url + ++links, hls: true, ttl: 1200000 }) };
  return { service: new StreamService({ sc, fetch }), count: () => links };
}

test('SC playlist retention respects provider TTL, signed seconds and milliseconds with a safety margin', () => {
  const now = 1800000000000;
  const expiry = (q, ttl = 1200000) => scPlaylistExpiry(url + '?' + q, now, now + ttl) - now;
  assert.equal(expiry('Expires=1800000060'), 45000);
  assert.equal(expiry('exp=1800000060000'), 45000);
  assert.equal(expiry('EXP=1800000005'), 0);
  assert.equal(expiry('Expires=1800000060', 2000), 2000);
  assert.equal(expiry('Expires=bad'), 300000);
  assert.equal(expiry(''), 300000);
});

test('Denied speculative links are evicted without starting a background retry', async () => {
  const { service, count } = fixture(async () => new Response(null, { status: 403 }));
  service.plan([id]);
  await flush();
  assert.equal(count(), 1);
  assert.equal(service.cacheState(id), 'miss');
  assert.equal(service.planned.size, 0);
});

test('Only a denied playlist is refreshed, and only once before ordinary playback', async () => {
  for (const status of [403, 410, 429, 500, 401]) {
    const { service, count } = fixture(async () => new Response(null, { status }));
    const info = await service.vod.open(key(), id);
    const denied = [403, 410].includes(status);
    assert.equal(info.reason, denied ? 'denied' : 'playlist');
    assert.equal(count(), denied ? 2 : 1);
    assert.equal(info.retries, denied ? 1 : undefined);
    if (denied) assert.equal(service.cacheState(id), 'miss');
  }
});

test('A late refusal after skip or reset never starts another request', async () => {
  for (const reset of [false, true]) {
    const pending = Promise.withResolvers();
    const { service, count } = fixture(() => pending.promise);
    const session = key();
    const result = service.vod.open(session, id);
    await flush();
    if (reset) service.resetSoundCloud();
    else service.vod.close(session);
    pending.resolve(new Response(null, { status: 410 }));
    assert.equal(await result, null);
    assert.equal(count(), 1);
  }
});

test('Parallel read is scoped to an init segment, deduplicates audio and allows later seeks', async () => {
  const gate = Promise.withResolvers();
  const calls = [];
  const read = startupReader(async i => { calls.push(i); return i === 0 ? gate.promise : i; }, true);
  const init = read(0);
  assert.deepEqual(calls, [0, 1]);
  assert.equal(await read(1), 1);
  gate.resolve(0);
  assert.equal(await init, 0);
  assert.deepEqual(calls, [0, 1]);
  await read(1);
  await read(0);
  await startupReader(async i => calls.push(i), false)(0);
  assert.deepEqual(calls, [0, 1, 1, 0, 0]);
});

test('A parallel audio failure reaches hls.js once, even if it happens before init finishes', async () => {
  const read = startupReader(async i => { if (i === 1) throw Error('segment'); }, true);
  await read(0);
  await flush();
  await assert.rejects(read(1), /segment/);
});

test('Successful link refresh survives IPC, diagnostics and history without signed data', async () => {
  const list = '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\npart?private\n#EXT-X-ENDLIST';
  const { service } = fixture(async u => u === url + '1' ? new Response(null, { status: 403 }) : new Response(list));
  const entry = await service.resolve(id);
  entry.created -= 30000;
  const module = 'data:text/javascript,' + encodeURIComponent(`export default class Hls {
    static isSupported() { return true; }
    static Events = { ERROR: 'error' };
    static DefaultConfig = { loader: class {} };
    on() {} attachMedia() {} loadSource() {} destroy() {}
  }`);
  const api = { module: async () => module, open: (k, t) => service.vod.open(k, t), close: async k => service.vod.close(k) };
  const started = Promise.withResolvers();
  const session = startHls({ play: async () => started.resolve() }, api, { id }, () => started.reject(Error('fallback')));
  await started.promise;
  const metrics = session.played();
  session.stop();
  const p = new PlaybackPerformance();
  let json;
  const storage = { getItem: () => json, setItem: (_, value) => { json = value; } };
  p.history(true, storage);
  p.begin({ source: 'sc' });
  p.network(p.seq, metrics);
  p.media('playing');
  const restored = new PlaybackPerformance();
  restored.history(true, storage);
  const net = restored.samples[0].network;
  assert.equal(net.retryReason, 'denied');
  assert.equal(net.retries, 1);
  assert.ok(net.linkAge >= 30000);
  assert.ok(net.deniedAt <= net.refresh);
  assert.doesNotMatch(json, /private|https:|soundcloud.cloud/);
  const panel = performancePanel(restored, x => x);
  assert.match(panel, /После обновления ссылки 1/);
  assert.match(panel, /Ссылка из кэша 0\/1/);
});
