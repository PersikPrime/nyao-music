import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { NyaoCloud } from '../src/main/cloud.js';

const track = { id: 'ya:42', source: 'ya', srcId: '42', title: 'X', artist: 'A', duration: 35 };
function client(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'red177-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const c = new NyaoCloud({ dir, getToken: () => 'test' });
  c.user = { id: '1' };
  return c;
}
test('outboxes are scoped and old ownerless events stay on disk', async t => {
  const c = client(t);
  fs.writeFileSync(c.file('cloud-outbox.json'), '[{"title":"old"}]');
  c.recordPlay({ track, at: 1, listened: 20 });
  c.user = { id: '2' };
  assert.deepEqual(c.history(), []);
  c.recordPlay({ track, at: 2, listened: 25 });
  const calls = [];
  c.request = async (_, url, body) => calls.push([body.owner, ...body.plays.map(p => p.playedAt)]);
  await c.flush();
  c.user = { id: '1' };
  await c.flush();
  assert.deepEqual(calls, [['2', 2], ['1', 1]]);
  assert.ok(fs.existsSync(c.file('cloud-outbox.json')));
});
test('remote deletion prunes local queue and keeps short consecutive plays', async t => {
  const c = client(t);
  for (const at of [1, 35001, 70001]) c.recordPlay({ track, at, listened: 35 });
  c.request = async () => ({ removed: [[track.id, 1]], plays: [{ trackId: track.id, device: 'PC', playedAt: 70001 }] });
  const rows = await c.historyAll();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].device, 'PC');
  await c.removePlay(rows[0]);
  assert.deepEqual(c.history().map(p => p.playedAt), [35001]);
  c.request = async (_, url, body) => assert.deepEqual(body.plays.map(p => p.playedAt), [35001]);
  await c.flush();
});
test('late flush and deletion preserve events recorded during upload', async t => {
  const c = client(t);
  c.recordPlay({ track, at: 1, listened: 35 });
  let release;
  c.request = async (_, url) => url === '/history' ? new Promise(resolve => { release = resolve; }) : {};
  const pending = c.flush();
  await c.removePlay({ owner: '1', trackId: track.id, playedAt: 1 });
  c.recordPlay({ track, at: 2, listened: 35 });
  release();
  await pending;
  assert.equal(JSON.parse(fs.readFileSync(c.historyFile('cloud-outbox')))[0].playedAt, 2);
});
test('silent Spotify clock, stale queue and preloading never log a play', async t => {
  const plays = [];
  globalThis.window = { nyao: { cloud: { play: async p => plays.push(p) } } };
  t.after(() => { delete globalThis.window; });
  const { Player } = await import('../src/renderer/player.js');
  const audio = Object.assign(new EventTarget(), { currentTime: 34, duration: 35, paused: false });
  const player = new Player(audio);
  const sp = { ...track, id: 'sp:X', source: 'sp', srcId: 'X' };
  player.queue = [sp];
  player.index = 0;
  player.playingTrack = sp.id;
  player.reportLeave(false);
  player.startedAt++;
  player.confirmedSpotify = 'wrong';
  player.reportLeave(false);
  player.startedAt++;
  player.confirmedSpotify = 'X';
  player.playingTrack = 'sp:stale';
  player.reportLeave(false);
  assert.equal(plays.length, 0);
  player.startedAt++;
  player.playingTrack = sp.id;
  player.substitute = { track, reason: 'region' };
  player.reportLeave(false);
  player.reportLeave(false);
  assert.equal(plays.length, 1);
  assert.equal(plays[0].actual.id, 'ya:42');
  assert.equal(plays[0].track.id, 'sp:X');
});
test('account switch ignores a late play, an imported batch and previous cached history', async t => {
  const c = client(t);
  c.request = async () => ({ plays: [{ trackId: track.id, playedAt: Date.now() }] });
  assert.ok((await c.recentIds()).has(track.id));
  c.user = { id: '2' };
  c.request = async () => { throw new Error('offline'); };
  c.recordPlay({ owner: '1', track, listened: 35 });
  assert.deepEqual(c.history(), []);
  assert.equal(await c.importPlays([{ track, at: 1 }], '1'), 0);
  assert.equal((await c.recentIds()).size, 0);
  await assert.rejects(() => c.removePlay({ owner: '1', trackId: track.id, playedAt: 1 }));
});

test('replacement diagnostics stay local and disappear on clear', async () => {
  const { PlaybackPerformance } = await import('../src/renderer/playback-performance.js');
  const { performancePanel } = await import('../src/renderer/performance-panel.js');
  const stats = new PlaybackPerformance();
  stats.lastCopy = { source: 'ya', reason: 'region' };
  assert.match(performancePanel(stats, String), /Spotify → Яндекс Музыка · региональное ограничение/);
  assert.doesNotMatch(JSON.stringify(stats.report()), /region|lastCopy/);
  stats.clear();
  assert.doesNotMatch(performancePanel(stats, String), /Последняя замена/);
});
