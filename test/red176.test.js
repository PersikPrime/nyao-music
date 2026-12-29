import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VKProvider, apiAudioToItem } from '../src/main/providers/vk.js';
import { StreamService } from '../src/main/stream.js';
import { findMatch, playbackScore } from '../src/main/match.js';
import { PlaybackPerformance } from '../src/renderer/playback-performance.js';
import { performancePanel, sourcePanel } from '../src/renderer/performance-panel.js';

const item = (owner_id, id, key) => ({ owner_id, id, title: 'Title', artist: 'Artist', url: key ? 'https://test.invalid/' + key : '' });
const row = (...args) => apiAudioToItem(item(...args));
const request = () => new Request('nyao://stream/vk%3A7_8?seq=1');
async function fixture(fetch) {
  let streams;
  const vk = new VKProvider({ getUserId: async () => 7, onAccountChange: () => streams.resetVK() });
  streams = new StreamService({ vk, fetch: fetch || (() => { throw Error('unexpected network'); }) });
  await vk.refresh();
  vk.post = async () => [];
  vk.api = async () => [];
  return { vk, streams };
}

test('VK: never accept a different owner or track on either lookup route', async () => {
  const { vk } = await fixture();
  vk.post = async () => [row(6, 8, 'wrong')];
  vk.api = async () => [item(7, 9, 'wrong')];
  await assert.rejects(vk.streamUrl('7_8'), /не дал ссылку/);
  assert.equal(vk.raw.size, 0);
  vk.api = async () => ({ items: [item(6, 8, 'wrong'), item(7, 8, 'correct')] });
  assert.equal((await vk.streamUrl('7_8')).url, 'https://test.invalid/correct');
  vk.post = async () => [row(7, 8, 'other'), row(-7, 8, 'group')];
  assert.equal((await vk.streamUrl('-7_8')).url, 'https://test.invalid/group');
});

test('VK: expired raw URL and rejected cached URL both trigger fresh lookups', async () => {
  const calls = [];
  const { vk, streams } = await fixture(async url => {
    calls.push(url);
    return calls.length === 1 ? new Response(null, { status: 403 }) : new Response('ok');
  });
  const a = row(7, 8, 'old');
  a[13] = 'like//h/delete//k';
  vk.remember([a]);
  vk.urlExpiry.set('7_8', Date.now() - 10);
  let count = 0;
  vk.post = async () => [row(7, 8, ++count)];
  const stats = [];
  const resp = await streams.handle(request(), { report: r => stats.push(r) });
  assert.equal(await resp.text(), 'ok');
  assert.deepEqual(calls, ['https://test.invalid/1', 'https://test.invalid/2']);
  assert.equal(vk.hashes('7_8')[0], 'like');
  assert.equal(stats.length, 1);
  assert.equal(stats[0].retryReason, 'denied');
  assert.equal(stats[0].retries, 1);
  assert.ok(stats[0].firstChunk >= stats[0].resolve);
  assert.ok(!JSON.stringify(stats).includes('test.invalid'));
});

test('VK: switching accounts discards cached audio, token and late results without clearing other services', async () => {
  const { vk, streams } = await fixture();
  const gate = Promise.withResolvers();
  vk.post = () => gate.promise;
  vk.token = { value: 'old' };
  streams.cache.set('ya:1', {});
  streams.cache.set('vk:1_2', {});
  streams.hls.set('vk:1_2', Promise.resolve('old'));
  const pending = streams.resolve('vk:7_8');
  vk.getUserId = async () => 9;
  await vk.refresh();
  gate.resolve([row(7, 8, 'old')]);
  await assert.rejects(pending, /изменился/);
  assert.equal(vk.token, null);
  assert.equal(vk.raw.size, 0);
  assert.equal(streams.hls.size, 0);
  assert.deepEqual([...streams.cache.keys()], ['ya:1']);
  assert.equal(streams.errors.size, 0);
});

test('Playback substitution rejects a different release, artist, duration, preview or recording code', async () => {
  const song = { id: 'sp:a', title: 'Dolce Vita', artist: 'Ryan Paris', duration: 230, isrc: 'AA' };
  const exact = { ...song, source: 'ya', id: 'ya:2', duration: 232 };
  const wrong = [
    { title: 'Dolce Vita - Extended Version' }, { title: 'Dolce Vita (Radio Edit)' },
    { title: 'Dolce Vita (Live)' }, { title: 'Dolce Vita 2' }, { artist: 'Other' },
    { artist: 'Other feat. Ryan Paris' }, { duration: 450 }, { preview: true }, { isrc: 'BB' },
    { available: false }
  ].map(p => ({ ...exact, ...p }));
  const opts = { playback: true, minScore: 0.85 };
  assert.equal(await findMatch(song, async () => wrong, opts), null);
  assert.equal((await findMatch(song, async () => [...wrong, exact], opts)).track, exact);
  assert.ok(playbackScore(song, { ...exact, source: 'yt', title: 'Ryan Paris - Dolce Vita (Official Video)', artist: 'Channel' }) >= 0.85);
  assert.ok(playbackScore({ title: 'Группа крови', artist: 'Кино' }, { title: 'Gruppa krovi', artist: 'Kino' }) >= 0.85);
});

test('Performance: failed resolution has no first chunk, raw messages or personal data', async () => {
  const { streams } = await fixture();
  const p = new PlaybackPerformance();
  p.begin({ source: 'vk', id: 'vk:7_8' });
  const res = await streams.handle(request(), { report: data => p.network(p.seq, { ...data, title: 'private' }) });
  p.finish('error');
  assert.equal(res.status, 502);
  const report = p.report();
  assert.equal(report.samples[0].network.failure, 'resolve');
  assert.equal(report.samples[0].network.firstChunk, undefined);
  assert.doesNotMatch(JSON.stringify(report), /private|7_8|ссылку/);
  assert.match(performancePanel(p, s => s), /нет ссылки/);
  const panel = sourcePanel({ vk: { name: 'private', cached: true } }, { blocked: ['vk'], outages: ['sc'] }, true);
  assert.doesNotMatch(panel, /private/);
  assert.match(panel, /сохранённый вход · сеть недоступна/);
  assert.match(panel, /сбой сервиса/);
});

test('VK: HLS reports playlist, then reuses buffered data with no extra fetch', async () => {
  const calls = [];
  const { vk, streams } = await fixture();
  streams.fetchers.vk = async url => {
    calls.push(url);
    return new Response(url.endsWith('.m3u8') ? '#EXTM3U\n#EXTINF:1,\npart\n#EXT-X-ENDLIST' : 'fixture');
  };
  vk.remember([row(7, 8, 'list.m3u8')]);
  const reports = [];
  for (let i = 0; i < 2; i++) {
    const reply = await streams.handle(request(), { report: data => reports.push(data) });
    assert.equal(await reply.text(), 'fixture');
  }
  assert.equal(calls.length, 2);
  assert.equal(reports[0].format, 'hls-buffer');
  assert.ok(reports[0].playlist >= reports[0].resolve);
  assert.equal(reports[1].audioCache, 'hit');
  assert.equal(reports[1].cache, 'hit');
});

test('Failed link refresh counts the retry without inventing a first chunk', async () => {
  const { vk, streams } = await fixture(async () => new Response(null, { status: 410 }));
  vk.remember([row(7, 8, 'expired')]);
  const rows = [];
  await streams.handle(request(), { report: data => rows.push(data) });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].retries, 1);
  assert.equal(rows[0].failure, 'resolve');
  assert.equal(rows[0].firstChunk, undefined);
});

import { SpotifyProvider } from '../src/main/providers/spotify.js';
import { createSpotifyMatcher } from '../src/main/spotify/substitute.js';
import { mapTrack as yaTrack } from '../src/main/providers/yandex.js';

test('Spotify: only country-specific 403 temporarily disables the service', async () => {
  for (const [message, code] of [['Forbidden', 403], ['Unavailable in this country', 451]]) {
    const sp = new SpotifyProvider({ fetchFn: async () => Response.json({ error: { message } }, { status: 403 }) });
    sp.accessToken = async () => 'fixture';
    await assert.rejects(sp.playUris('fixture', ['spotify:track:1']), e => e.code === code);
    assert.equal(sp.regionBlocked, code === 451);
  }
});

test('Spotify substitution: reject Yandex edit and different ISRC, recheck cache and availability', async () => {
  const song = { title: 'Dolce Vita', artists: [{ name: 'Ryan Paris' }], durationMs: 230000 };
  const ya = yaTrack({ ...song, id: 1, isrc: 'AA' });
  const yt = { ...ya, id: 'yt:2', source: 'yt' };
  const params = new URLSearchParams({ t: song.title, a: 'Ryan Paris', d: '230', isrc: 'AA' });
  let now = 0, allow = true, results = [yaTrack({ ...song, id: 3, version: 'Extended Version' }), { ...ya, isrc: 'BB' }];
  const resolve = createSpotifyMatcher({ now: () => now, usable: s => s === 'ya' || s === 'yt' && allow,
    search: async s => s === 'ya' ? results : [yt] });
  assert.equal(await resolve('sp:1', params), yt);
  results = [ya];
  allow = false;
  assert.equal(await resolve('sp:1', params), ya);
  params.set('t', 'Dolce Vita (Live)');
  assert.equal(await resolve('sp:1', params), null);
  params.set('t', song.title);
  results = [];
  now = 300001;
  assert.equal(await resolve('sp:1', params), null);
});
