import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamService } from '../src/main/stream.js';
import { vod } from '../src/main/sc-vod.js';
import { PlaybackPerformance } from '../src/renderer/playback-performance.js';
import { performancePanel } from '../src/renderer/performance-panel.js';
import { startHls } from '../src/renderer/sc-hls.js';

const base = 'https://test.sndcdn.com/list';
const manifest = '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\npart?private\n#EXT-X-ENDLIST';
const map = '#EXT-X-MAP:URI="init.mp4?private"\n';
const mapped = manifest.replace('#EXTINF', map + '#EXTINF');
const sc = { streamUrl: async () => ({ url: base, hls: true, mime: 'audio/mp4' }) };
const request = () => new Request('nyao://stream/sc%3A1');
const key = () => crypto.randomUUID();

test('A standalone HLS init segment is numbered and checked like the media', async () => {
  const calls = [];
  const s = new StreamService({ sc, fetch: async url => {
    calls.push(url);
    return new Response(url === base ? mapped : 'abc');
  } });
  const session = key();
  const result = await s.vod.open(session, 'sc:1');
  assert.match(result.text, /#EXT-X-MAP:URI="https:\/\/nyao\.invalid\/0"/);
  assert.match(result.text, /nyao.invalid\/1\n/);
  assert.doesNotMatch(JSON.stringify(result), /private|sndcdn/);
  assert.deepEqual(calls, [base]);
  await s.vod.segment(session, 0);
  await s.vod.segment(session, 1);
  assert.deepEqual(calls, [base, 'https://test.sndcdn.com/init.mp4?private', 'https://test.sndcdn.com/part?private']);
  await assert.rejects(s.vod.segment(session, 2));
  for (const bad of [mapped.replace('init.mp4', 'https://foreign.invalid/a'),
    mapped.replace('init.mp4', 'http://test.sndcdn.com/a'), mapped.replace(map, map + map),
    mapped.replace(map, map.trim() + ',BYTERANGE="1@0"\n'), mapped.replace('#EXTINF:2,\npart?private\n', ''),
    mapped.replace('part?private', 'https://foreign.invalid/a'), mapped.replace(map, '#EXT-X-KEY:METHOD=AES-128\n' + map)]) {
    assert.equal(vod(bad, base), null);
  }
  assert.equal(vod(manifest.replace('2,', '2'), base).text, vod(manifest, base).text);
});

test('A denied playlist is refreshed once inside hls.js without reusing the rejected URL', async () => {
  for (const status of [403, 410]) {
    let calls = 0, links = 0;
    const service = new StreamService({ sc: { streamUrl: async () => ({ hls: true, url: base + ++links }) },
      fetch: async url => {
        if (url === base + '1') { calls++; return new Response(null, { status }); }
        return new Response(url === base + '2' ? manifest : 'abc');
      } });
    await service.resolve('sc:1');
    const info = await service.vod.open(key(), 'sc:1');
    assert.equal(info.retryReason, 'denied');
    assert.equal(info.retries, 1);
    assert.match(info.text, /nyao.invalid/);
    assert.ok(info.resolve <= info.deniedAt && info.deniedAt <= info.refresh && info.refresh <= info.playlist);
    assert.equal(info.cache, 'hit');
    assert.equal(await (await service.handle(request())).text(), 'abc');
    assert.equal(links, 2);
    assert.equal(calls, 1);
  }
});

test('Forced refresh keeps the initial resolve mark and reports the failed stage', async () => {
  let links = 0, net;
  const s = new StreamService({ sc: { streamUrl: async () => ({ url: base + ++links, hls: true }) },
    fetch: async url => url === base + '1' ? new Response(null, { status: 403 }) :
      new Response(url === base + '2' ? manifest : 'abc') });
  await s.resolve('sc:1');
  const response = await s.handle(request(), { report: data => { net = data; } });
  assert.equal(await response.text(), 'abc');
  assert.equal(net.cache, 'hit');
  assert.equal(net.retries, 1);
  assert.equal(net.retryReason, 'playlist');
  assert.ok(net.resolve <= net.refresh && net.refresh <= net.playlist);
  assert.equal(net.format, 'hls-buffer');
});

test('The original cache state and the fallback reason survive export and restore without URLs', async () => {
  const s = new StreamService({ sc, fetch: async () => new Response(manifest.replace('#EXTINF', '#EXT-X-BYTERANGE:4@0\n#EXTINF')) });
  const p = new PlaybackPerformance();
  let json;
  const storage = { getItem: () => json, setItem: (_, v) => { json = v; } };
  p.history(true, storage);
  p.begin({ source: 'sc' });
  const api = { module: async () => 'data:text/javascript,export default {}',
    open: (key, id) => s.vod.open(key, id), close: async key => s.vod.close(key) };
  const failed = await new Promise(resolve => startHls({}, api, { id: 'sc:1' }, (_, data) => resolve(data)));
  assert.equal(failed.reason, 'range');
  assert.ok(failed.ms >= 0);
  p.hlsFallback(p.seq, { ...failed, url: 'private' });
  p.network(p.seq, { format: 'hls-buffer', cache: 'hit', retryReason: 'private', refresh: 817, retries: 1 });
  p.media('playing');
  const restored = new PlaybackPerformance();
  restored.history(true, storage);
  assert.doesNotMatch(json, /private|sndcdn/);
  assert.equal(restored.samples[0].hlsFallback.cache, 'miss');
  assert.equal(restored.samples[0].network.refresh, 817);
  const html = performancePanel(restored, x => x);
  assert.match(html, /Ссылка из кэша 0\/1/);
  assert.match(html, /байтовые диапазоны/);
  p.begin({ source: 'sc' });
  p.hlsFallback(p.seq - 1, failed);
  p.hlsFallback(p.seq, { reason: 'private', ms: 12 });
  p.media('playing');
  assert.equal(p.samples[1].hlsFallback, undefined);
});

test('All SoundCloud flag combinations preserve the queue plan and fallback route', async () => {
  let opens = 0;
  globalThis.window = { nyao: { vod: {
    module: async () => 'data:text/javascript,export default {}',
    open: async () => { opens++; return { reason: 'range', cache: 'pending' }; },
    close: async () => {}
  } } };
  try {
    const { Player } = await import('../src/renderer/player.js');
    const tracks = [1, 2, 3, 4].map(id => ({ id: 'sc:' + id, source: 'sc' }));
    for (let mask = 0; mask < 16; mask++) {
      const [smart, hlsJs, streaming, adaptive] = [1, 2, 4, 8].map(bit => !!(mask & bit));
      const audio = Object.assign(new EventTarget(), {
        paused: true, removeAttribute() {}, load() {},
        async play() { this.paused = false; this.currentSrc = this.src; }
      });
      const p = new Player(audio);
      Object.assign(p.options, { smart, hlsJs, streaming, adaptive });
      opens = 0;
      p.playList(tracks);
      assert.deepEqual(p.queuePlan(), smart ? ['sc:2', 'sc:3', 'sc:4'] : ['sc:2']);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(opens, Number(hlsJs));
      const url = new URL(audio.src);
      assert.equal(url.searchParams.has('seg'), streaming);
      assert.equal(url.searchParams.has('adaptive'), adaptive);
      assert.equal(url.searchParams.get('seq'), String(p.performance.seq));
      audio.dispatchEvent(new Event('playing'));
      clearTimeout(p.prepareTimer);
      assert.equal(p.performance.samples.length, 1);
      assert.equal(p.performance.samples[0].hlsFallback?.reason, hlsJs ? 'range' : undefined);
      assert.equal(p.current.id, 'sc:1');
    }
  } finally { delete globalThis.window; }
});

test('A rejected segment cannot evict a replacement link or a new session', async () => {
  for (const replace of [false, true]) {
    const s = new StreamService({ sc, fetch: async url => url === base ? new Response(manifest) : new Response(null, { status: 403 }) });
    const first = key();
    await s.vod.open(first, 'sc:1');
    if (replace) await s.resolve('sc:1', true);
    await assert.rejects(s.vod.segment(first, 0), /403/);
    assert.equal(s.cache.has('sc:1'), replace);
  }
});
