import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackPerformance } from '../src/renderer/playback-performance.js';
import { SoundCloudProvider } from '../src/main/providers/soundcloud.js';
import { SpotifyProvider } from '../src/main/providers/spotify.js';
import { StreamService } from '../src/main/stream.js';
import { retryDelay, failureKind } from '../src/main/playback-policy.js';

const song = { source: 'sp', srcId: 'private-id', title: 'private-title' };
const sc = { ...song, source: 'sc' };
test('Spotify: ignore silent queue, wrong, stale, paused and loading snapshots', () => {
  let now = 100;
  const stats = new PlaybackPerformance(() => now);
  stats.begin(song, { ready: true, input: 50 });
  const snap = { uri: 'spotify:track:private-id', at: Date.now(), paused: false };
  stats.media('playing');
  for (const bad of [{ uri: 'x' }, { at: 1 }, { paused: true }, { loading: true }]) {
    stats.spotify(song.srcId, { ...snap, ...bad });
  }
  assert.equal(stats.samples.length, 0);
  now = 900;
  stats.spotify(song.srcId, { ...snap, uri: 'other', linked: snap.uri });
  stats.spotify(song.srcId, snap);
  const report = stats.report();
  assert.equal(report.samples.length, 1);
  assert.equal(report.summary[0].max, 850);
  assert.equal(report.summary[0].over, 0);
  assert.doesNotMatch(JSON.stringify(report), /private|spotify:track/);
  stats.begin(song, { fallback: true });
  stats.media('playing');
  assert.equal(stats.samples.length, 1);
});

test('SoundCloud: split cold/warm, count strict overruns, failures and nearest-rank P95 separately', () => {
  let now = 0;
  const stats = new PlaybackPerformance(() => now);
  for (const duration of [1600, ...Array(18).fill(200), 1000, 1001]) {
    stats.begin(sc);
    now += 50;
    stats.media('metadata');
    now += duration - 50;
    stats.media('playing');
  }
  stats.begin(sc);
  stats.finish('error');
  const [cold, warm] = stats.report().summary;
  assert.equal(cold.warm, false);
  assert.equal(cold.max, 1600);
  assert.deepEqual([warm.count, warm.p50, warm.p95, warm.max, warm.over, warm.failures], [20, 200, 1000, 1001, 1, 1]);
  assert.equal(stats.samples[0].stages.metadata, 50);
});

test('Replacement, clear, cancellation and retention do not leak stale measurements', () => {
  const stats = new PlaybackPerformance();
  stats.begin(song);
  stats.begin(sc);
  stats.cancel();
  stats.media('playing');
  assert.equal(stats.samples.length, 0);
  for (let i = 0; i < 215; i++) { stats.begin(sc); stats.media('playing'); }
  assert.equal(stats.samples.length, 200);
  stats.begin(song);
  stats.clear();
  assert.equal(stats.pending, null);
  assert.deepEqual(stats.lines(), []);
});

test('SoundCloud: concurrent cold starts share setup and recover from a failed lookup', async () => {
  const provider = new SoundCloudProvider();
  let calls = 0;
  provider.loadClientId = async () => { if (++calls === 1) throw Error('offline'); return 'ok'; };
  const failed = await Promise.allSettled([provider.getClientId(), provider.getClientId()]);
  assert.ok(failed.every(x => x.status === 'rejected'));
  assert.equal(calls, 1);
  assert.deepEqual(await Promise.all([provider.getClientId(), provider.getClientId()]), ['ok', 'ok']);
  assert.equal(calls, 2);
});

test('Stream: queue preparation and playback resolve once and skip unsupported sources', async () => {
  let calls = 0;
  const streams = new StreamService({ sc: { streamUrl: async () => { calls++; return { url: 'https://example.invalid' }; } } });
  streams.prepare('sp:1');
  streams.prepare('sc:2');
  await Promise.all([streams.resolve('sc:2'), streams.resolve('sc:2')]);
  assert.equal(calls, 1);
  assert.equal(streams.pending.size, 0);
  assert.equal(streams.errors.size, 0);
});

test('Spotify: rate limits do not trigger OAuth refresh or an early retry', async () => {
  const forced = [];
  let count = 0;
  const provider = new SpotifyProvider({ fetchFn: async () => ++count === 1 ?
    new Response('', { status: 429, headers: { 'Retry-After': '0.01' } }) : new Response('{}') });
  provider.accessToken = async force => { forced.push(force); return 'test'; };
  await provider.request('GET', 'me');
  assert.deepEqual(forced, [false, false]);
  assert.equal(failureKind(401), 'auth');
  assert.equal(failureKind(403), 'expired-or-denied');
  assert.equal(retryDelay(0, '15'), 15000);
});
