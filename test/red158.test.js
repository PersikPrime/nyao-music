import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamService } from '../src/main/stream.js';
import { segmentIndex, segmentResponse } from '../src/main/sc-segments.js';
import { PlaybackPerformance } from '../src/renderer/playback-performance.js';
import { options, ahead } from '../src/renderer/playback-options.js';
import { performancePanel } from '../src/renderer/performance-panel.js';
import { SpotifyProvider } from '../src/main/providers/spotify.js';

const base = 'https://example.invalid/list';
const manifest = ['#EXTM3U', '/media/0/2/a', '/media/3/5/b', '/media/6/8/c', '#EXT-X-ENDLIST'].join('\n');
const index = segmentIndex(manifest, base);
const fetchPart = async url => new Response(url === base ? manifest : { a: '123', b: '456', c: '789' }[url.at(-1)]);
const sc = { streamUrl: async () => ({ url: base, mime: 'audio/mpeg', hls: true }) };
const request = () => new Request('nyao://stream/sc%3A1?seq=1', { headers: { range: 'bytes=0-' } });
const open = (range, fetchFn = fetchPart) => segmentResponse(index, range, fetchFn, {}, null, true, () => {});

test('HLS ranges: suffix, seek across a boundary, invalid range, whole file', async () => {
  for (const [range, expected] of [['bytes=1-3', '234'], ['bytes=-2', '89'], ['bytes=6-', '789'], [null, '123456789']]) {
    const r = await open(range);
    assert.equal(r.status, range ? 206 : 200);
    assert.equal(await r.text(), expected);
    assert.equal(Number(r.headers.get('content-length')), expected.length);
  }
  assert.equal((await open('bytes=11-')).status, 416);
  assert.equal((await open('bytes=3-5')).headers.get('content-range'), 'bytes 3-5/9');
});

test('HLS can deliver the first segment with segment two blocked and cancellation stops pending work', async () => {
  let cancelled = false;
  const r = await open('bytes=0-', (url, opts) => url.endsWith('/a') ? fetchPart(url) : new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => { cancelled = true; reject(Error('aborted')); });
  }));
  const reader = r.body.getReader();
  assert.equal(String((await reader.read()).value), '123');
  await reader.cancel();
  assert.ok(cancelled);
});

test('Uncertain HLS layouts use buffered playback', async () => {
  for (const bad of [manifest.replace('3/5', '4/5'), manifest.replace('ENDLIST', 'GAP'), manifest + '\n#EXT-X-MAP:URI="init"']) {
    assert.equal(segmentIndex(bad, base), null);
  }
  const service = new StreamService({ sc, fetch: async url => url === base ? new Response(manifest.replace('3/5', '4/5')) : fetchPart(url) });
  let metrics;
  const r = await service.handle(request(), { streaming: true, report: data => { metrics = data; } });
  assert.equal(await r.text(), '123456789');
  assert.equal(metrics.format, 'hls-buffer');
});

test('Speculative HLS fetch stops at the playlist, preserving signed contents and the active request', async () => {
  const urls = [];
  const service = new StreamService({ sc, fetch: async url => { urls.push(url); return fetchPart(url); } });
  service.plan(['sc:1']);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(urls, [base]);
  let metrics;
  const r = await service.handle(request(), { streaming: true, report: data => { metrics = data; } });
  assert.equal(await r.text(), '123456789');
  assert.equal(urls.length, 4);
  assert.equal(metrics.cache, 'hit');
  assert.equal(metrics.format, 'hls-segments');
  assert.doesNotMatch(JSON.stringify(metrics), /https|example|sc:/);
});

test('Queue replacement aborts unused lookups, not lookups promoted to playback', async () => {
  const waiting = new Map();
  const provider = { streamUrl: (id, { signal }) => new Promise(resolve => waiting.set(id, { resolve, signal })) };
  const s = new StreamService({ sc: provider, fetch: fetchPart });
  s.plan(['sc:1', 'sc:2']);
  const playing = s.handle(request(), { streaming: true });
  s.plan([]);
  assert.equal(waiting.get('1').signal.aborted, false);
  assert.equal(waiting.get('2').signal.aborted, true);
  for (const w of waiting.values()) w.resolve(await sc.streamUrl());
  assert.equal(await (await playing).text(), '123456789');
  assert.equal(s.cache.has('sc:2'), false);
});

test('No mobile speculative traffic; queue window limited to three', () => {
  const items = [1,2,3,4].map(id => ({ id: 'sc:' + id, source: 'sc' }));
  assert.deepEqual(ahead(items, { saveData: true }, true), []);
  assert.deepEqual(ahead(items, { type: 'cellular' }, true), []);
  assert.equal(ahead(items, {}, true).length, 3);
  assert.equal(ahead(items, {}, false).length, 1);
  assert.equal(options().persist, false);
});

test('Playback history is opt-in, filters arbitrary fields, supports late timing and clear', () => {
  const s = new PlaybackPerformance();
  let stored;
  const storage = { getItem: () => stored, setItem: (_, v) => { stored = v; }, removeItem: () => { stored = undefined; } };
  s.begin({ source: 'sp', srcId: 'private' }, { ready: true });
  s.finish('sdk');
  assert.equal(stored, undefined);
  s.history(true, storage);
  s.network(s.seq, { api: 222, url: 'private', cache: '<script>' });
  assert.doesNotMatch(stored, /private|script/);
  const a = new PlaybackPerformance();
  a.history(true, storage);
  assert.equal(a.report().samples[0].network.api, 222);
  assert.match(performancePanel(a, String), /Ответ API 222/);
  a.clear();
  assert.equal(stored, '[]');
  a.history(false, storage);
  assert.equal(stored, undefined);
});

test('Superseded Spotify command cannot run after auth finishes', async () => {
  const abort = new AbortController();
  const api = new SpotifyProvider({ fetchFn: () => assert.fail('superseded command') });
  api.accessToken = async () => { abort.abort(); return 'mock'; };
  await assert.rejects(api.playUris('device', [], 0, { signal: abort.signal }), { name: 'AbortError' });
});

test('Progressive response: preserve bytes and report the first body chunk once', async () => {
  const service = new StreamService({ sc: { streamUrl: async () => ({ url: base, mime: 'audio/mpeg' }) },
    fetch: async () => new Response('123', { status: 206, headers: { 'content-range': 'bytes 0-2/3' } }) });
  const timings = [];
  const r = await service.handle(request(), { report: d => timings.push(d) });
  assert.equal(r.headers.get('content-range'), 'bytes 0-2/3');
  assert.equal(await r.text(), '123');
  assert.equal(timings.length, 1);
  assert.equal(timings[0].format, 'progressive');
  assert.ok(timings[0].firstChunk >= timings[0].headers);
});

test('SoundCloud: resetting the session drops links and manifest jobs', async () => {
  const service = new StreamService({ sc, fetch: fetchPart });
  service.plan(['sc:1']);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(service.cache.has('sc:1'));
  service.resetSoundCloud();
  assert.equal(service.cache.has('sc:1'), false);
  assert.equal(service.planned.size, 0);
});

test('Panel computes the share within target without mixing cold starts', () => {
  let ms = 100;
  const stats = new PlaybackPerformance(() => ms);
  for (const [source, values] of [['sp', [1050,800,640,710,880,1500,650]], ['sc', [1850,1780,2000,1840]]]) {
    for (const value of values) {
      stats.begin({ source, srcId: 'private' }, { ready: true, input: ms });
      ms += value;
      stats.finish(source === 'sp' ? 'sdk' : 'playing');
    }
  }
  const html = performancePanel(stats, String);
  assert.match(html, /57% ≤ 850 мс/);
  assert.match(html, /0% ≤ 1000 мс/);
  assert.equal((html.match(/perf-tile/g) || []).length, 3);
  assert.doesNotMatch(html, /private|NaN|undefined/);
});

test('A new selection cancels recovery and cannot inherit an old seek', async () => {
  globalThis.window = { nyao: { plan: async () => {}, prepare: async () => {} } };
  try {
    const { Player } = await import('../src/renderer/player.js');
    class Audio extends EventTarget {
      currentTime = 0;
      paused = true;
      play() { this.paused = false; this.currentSrc = this.src; return Promise.resolve(); }
      pause() { this.paused = true; }
    }
    const audio = new Audio();
    const player = new Player(audio);
    const song = id => ({ source: 'sc', id: 'sc:' + id, srcId: id, duration: 150 });
    player.playList([song('1')]);
    audio.currentTime = 17;
    player.onError();
    assert.equal(player.retry.pos, 17);
    player.playList([song('2')]);
    audio.currentTime = 0;
    player.recover();
    audio.dispatchEvent(new Event('loadedmetadata'));
    audio.dispatchEvent(new Event('playing'));
    assert.equal(audio.currentTime, 0);
    assert.equal(player.current.srcId, '2');
    assert.equal(player.performance.samples.length, 2);
    player.onError();
    player.toggle();
    assert.equal(player.retry, null);
  } finally { delete globalThis.window; }
});

test('An early Spotify probe cannot consume the recovery probe', async () => {
  const { SpotifySync } = await import('../src/renderer/spotify-sync.js');
  let probes = 0;
  const sync = new SpotifySync({ audio: { paused: false } }, {
    snapshot: async () => { probes++; return { verified: false }; }
  });
  sync.loaded = 'mock';
  sync.probeStartup('mock', true);
  await new Promise(resolve => setImmediate(resolve));
  sync.probeStartup('mock');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(probes, 2);
});
