import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamService } from '../src/main/stream.js';
import { ScAudioCache } from '../src/main/sc-audio-cache.js';
import { PlaybackPerformance } from '../src/renderer/playback-performance.js';
import { performancePanel } from '../src/renderer/performance-panel.js';

const host = 'playback.media-streaming.soundcloud.cloud';
const base = 'https://' + host + '/track/aac_160k/id/playlist.m3u8?private';
const list = '#EXTM3U\n#EXT-X-MAP:URI="init.mp4?private"\n#EXTINF:2,\npart.m4s?private\n#EXT-X-ENDLIST';
const sc = { streamUrl: async () => ({ url: base, hls: true, mime: 'audio/mp4' }) };
const request = (n, range) => new Request('nyao://stream/sc%3A' + n, { headers: range ? { range } : {} });

test('AAC uses the final approved playlist URL, preserves signatures and sends only numbers to the renderer', async () => {
  const calls = [];
  const s = new StreamService({ sc: { streamUrl: async () => ({ url: 'https://test.sndcdn.com/list', hls: true }) },
    fetch: async (url, opts) => {
      if (!calls.length && url.endsWith('/list')) return Object.defineProperty(new Response(list), 'url', { value: base });
      assert.equal(opts.redirect, 'error');
      calls.push(url);
      return new Response('abc');
    } });
  const key = crypto.randomUUID();
  const result = await s.vod.open(key, 'sc:1');
  assert.equal(result.cdn, 'playback');
  assert.doesNotMatch(JSON.stringify(result), /private|soundcloud|\.mp4|\.m4s/);
  assert.match(result.text, /nyao.invalid\/0/);
  assert.match(result.text, /nyao.invalid\/1/);
  await s.vod.segment(key, 0);
  await s.vod.segment(key, 1);
  assert.deepEqual(calls, ['init.mp4?private', 'part.m4s?private'].map(path => new URL(path, base).href));
});

test('Restrict both init and media to approved HTTPS hosts and report only fixed reason codes', async () => {
  for (const [url, reason] of [
    ['https://' + host + '.invalid/x', 'url-host'], ['https://other.soundcloud.cloud/x', 'url-host'],
    ['https://sub.' + host + '/x', 'url-host'], ['http://' + host + '/x', 'url-scheme'],
    ['https://name:private@' + host + '/x', 'url-credentials'], ['https://' + host + ':8443/x', 'url-port'],
    ['https://[invalid/x', 'url-invalid']
  ]) {
    for (const [part, path] of [['init', 'init.mp4?private'], ['media', 'part.m4s?private']]) {
      const s = new StreamService({ sc, fetch: async () => new Response(list.replace(path, url)) });
      const key = crypto.randomUUID();
      const result = await s.vod.open(key, 'sc:1');
      assert.equal(result.reason, reason);
      assert.equal(result.urlPart, part);
      assert.doesNotMatch(JSON.stringify(result), /private|soundcloud|https:/);
      await assert.rejects(s.vod.segment(key, 0));
    }
  }
});

test('Five buffered tracks over three rounds only download once each, including range reads', async () => {
  let parts = 0;
  const s = new StreamService({ sc, fetch: async url => {
    if (url === base) return new Response(list);
    parts++;
    return new Response('abc');
  } });
  for (let round = 0; round < 3; round++) {
    for (let n = 1; n <= 5; n++) {
      let metrics;
      const r = await s.handle(request(n, round ? 'bytes=2-4' : null), { report: data => { metrics = data; } });
      assert.equal(await r.text(), round ? 'cab' : 'abcabc');
      assert.equal(metrics.audioCache, round ? 'hit' : 'miss');
    }
    assert.equal(parts, 10);
  }
  assert.equal((await s.vod.open(crypto.randomUUID(), 'sc:1')).reason, 'buffered');
  s.resetSoundCloud();
  assert.equal(s.scAudio.bytes, 0);
  assert.equal((await s.vod.open(crypto.randomUUID(), 'sc:1')).cdn, 'playback');
});

test('Audio retention follows recency, byte budget, count and expiry', async () => {
  const c = new ScAudioCache(10, 3);
  const load = (id, n) => c.load(id, Date.now() + 60000, async () => Buffer.alloc(n));
  await load(1, 4);
  await load(2, 4);
  await load(1, 4);
  await load(3, 5);
  assert.equal(c.status(1), 'hit');
  assert.equal(c.status(2), 'miss');
  assert.equal(c.bytes, 9);
  assert.equal((await load(4, 11)).length, 11);
  assert.equal(c.status(4), 'miss');
  assert.equal(c.bytes, 9);
  await load(5, 1);
  await load(6, 1);
  await load(7, 1);
  assert.equal(c.status(3), 'miss');
  assert.equal(c.bytes, 3);
  await c.load(8, Date.now() - 1, async () => Buffer.alloc(1));
  assert.equal(c.status(8), 'miss');
});

test('Concurrent reads share work and late downloads never refill a cleared account', async () => {
  const c = new ScAudioCache();
  let finish;
  const first = c.load('a', Infinity, () => new Promise(resolve => { finish = resolve; }));
  const second = c.load('a', Infinity, () => assert.fail('duplicate'));
  assert.equal(c.status('a'), 'pending');
  c.clear();
  await c.load('a', Infinity, async () => Buffer.alloc(5));
  finish(Buffer.alloc(22));
  await Promise.all([first, second]);
  assert.equal(c.bytes, 5);
  await assert.rejects(c.load('b', Infinity, async () => { throw Error('failed'); }));
  assert.equal(c.status('b'), 'miss');
});

test('Diagnostics distinguish link hits from audio hits and skip cached tracks in hls.js attempts', () => {
  const p = new PlaybackPerformance();
  p.begin({ source: 'sc' });
  p.hlsFallback(p.seq, { reason: 'buffered', ms: 1, urlPart: base });
  p.network(p.seq, { format: 'hls-buffer', cache: 'hit', audioCache: 'hit', cdn: base });
  p.media('playing');
  const html = performancePanel(p, x => x);
  assert.match(html, /Аудио из памяти 1\/1/);
  assert.doesNotMatch(html, /hls\.js 0\/1/);
  p.begin({ source: 'sc' });
  p.network(p.seq, { format: 'hls-js', cdn: 'playback', audioCache: base });
  p.media('playing');
  assert.equal(p.samples[1].network.cdn, 'playback');
  assert.doesNotMatch(JSON.stringify(p.report()), /private|soundcloud\.cloud/);
});
