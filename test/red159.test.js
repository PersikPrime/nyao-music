import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamService } from '../src/main/stream.js';
import { vod } from '../src/main/sc-vod.js';
import { options } from '../src/renderer/playback-options.js';
import { startHls } from '../src/renderer/sc-hls.js';
import { PlaybackPerformance } from '../src/renderer/playback-performance.js';

const base = 'https://cf-media.sndcdn.com/playlist';
const manifest = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,secret\n/part?secret=123\n#EXT-X-ENDLIST';
const flush = () => new Promise(resolve => setImmediate(resolve));

test('SoundCloud hls.js defaults on and accepts a finite VOD without byte offsets', () => {
  assert.equal(options().hlsJs, true);
  assert.equal(options({ fast: false }).hlsJs, true);
  assert.equal(options({ hlsJs: false }).hlsJs, false);
  assert.equal(options().persist, false);
  const list = vod(manifest, base);
  assert.deepEqual(list.urls, ['https://cf-media.sndcdn.com/part?secret=123']);
  assert.doesNotMatch(list.text, /secret|sndcdn/);
  assert.match(list.text, /nyao.invalid\/0/);
  for (const tag of ['KEY', 'MAP', 'BYTERANGE', 'STREAM-INF']) {
    assert.equal(vod(manifest.replace('#EXTINF', '#EXT-X-' + tag + ':X\n#EXTINF'), base), null);
  }
  assert.equal(vod(manifest.replace('#EXT-X-ENDLIST', ''), base), null);
  assert.equal(vod(manifest, 'https://somewhere.invalid'), null);
});

test('VOD rejects foreign indices and drops sessions on track or account change', async () => {
  const sc = { streamUrl: async () => ({ url: base, hls: true }) };
  const s = new StreamService({ sc, fetch: async url => new Response(url === base ? manifest : 'abc') });
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  assert.equal(await s.vod.open(a, 'ya:1'), null);
  assert.equal((await s.vod.open(a, 'sc:1')).cache, 'miss');
  await assert.rejects(s.vod.segment(a, 1));
  assert.equal((await s.vod.open(b, 'sc:1')).cache, 'hit');
  s.vod.close(a);
  await assert.rejects(s.vod.segment(a, 0));
  assert.deepEqual([...await s.vod.segment(b, 0)], [97, 98, 99]);
  s.resetSoundCloud();
  await assert.rejects(s.vod.segment(b, 0));
});

test('HLS fallback runs once and never after skipping the track', async () => {
  const calls = [];
  const api = { module: async () => { throw Error('missing'); }, open: async () => null, close: async () => {} };
  const start = () => startHls({ currentTime: 9 }, api, { id: 'sc:1' }, pos => calls.push(pos));
  start().stop();
  const active = start();
  await flush();
  active.fail();
  assert.deepEqual(calls, [9]);
});

test('HLS metrics distinguish the experimental engine', () => {
  const p = new PlaybackPerformance();
  p.begin({ source: 'sc' });
  p.network(p.seq, { format: 'hls-js', cache: 'hit', url: 'secret' });
  p.media('playing');
  assert.deepEqual(p.samples[0].network, { format: 'hls-js', cache: 'hit' });
});

test('Queue takes precedence over hover and library, single tracks leave all slots free', async () => {
  let plan;
  globalThis.window = { nyao: { plan: async ids => { plan = ids; } } };
  try {
    const { Player } = await import('../src/renderer/player.js');
    const player = new Player(Object.assign(new EventTarget(), { paused: false }));
    const tracks = (...ids) => ids.map(id => ({ id: 'sc:' + id, source: 'sc' }));
    player.index = 0;
    player.queue = tracks(1,2,3,4);
    player.hint(tracks(5));
    assert.deepEqual(plan, ['sc:2','sc:3','sc:4']);
    player.queue = tracks(1,2);
    player.hint(tracks(2,5,6));
    assert.deepEqual(plan, ['sc:2','sc:5','sc:6']);
    player.queue = tracks(1);
    player.hint(tracks(5));
    assert.deepEqual(plan, ['sc:5']);
  } finally { delete globalThis.window; }
});
