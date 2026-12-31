import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, login } from './helpers.js';
import { periodRange, summarize } from '../src/stats.js';

test('rolling window crosses January without changing calendar stats', () => {
  const now = Date.UTC(2027, 0, 1, 10);
  assert.equal(periodRange('30d', { now, tz: 240 }).from, Date.UTC(2026, 11, 2, 10));
  assert.equal(periodRange('month', { now, tz: 240 }).from, Date.UTC(2026, 11, 31, 20));
});

test('profile and 30d agree, exact deletion survives retries and does not erase repeats', async t => {
  const { server, call } = await setup();
  t.after(() => server.close());
  const { token, user } = await login(call, 'Desktop');
  const owner = user.id;
  const post = (body, path = '/history') => call('POST', path, { token, body });
  const get = async path => (await call('GET', path, { token })).json;
  const profile = '/users/' + (await get('/profile')).nick;
  const now = Date.now() - 1000;
  const p = { trackId: 'sp:X', source: 'sp', title: 'X', artist: 'A', duration: 40, listened: 40,
    playedAt: now, repeatOne: true, actualId: 'ya:1', actualTitle: 'X', actualArtist: 'A', reason: 'region' };
  const plays = [p, { ...p, playedAt: now - 40000, title: 'old' }, { ...p, playedAt: now - 31 * 86400000 }];
  assert.equal((await post({ owner: '999999', plays })).status, 409);
  assert.equal((await post({ owner, plays })).json.saved, 3);
  const history = await get('/history?sync=1');
  assert.equal(history.plays[0].device, 'Desktop');
  assert.equal(history.plays[0].reason, 'region');
  assert.equal(history.plays[0].actualId, 'ya:1');
  for (const data of [(await get(profile)).stats, await get('/stats?period=30d')]) {
    assert.equal(data.plays, 2);
    assert.equal(data.topTracks[0].title, 'X');
  }
  const remove = id => post({ owner: id, trackId: p.trackId, playedAt: now }, '/history/remove');
  assert.equal((await remove('999999')).status, 409);
  assert.equal((await remove(owner)).status, 200);
  assert.equal((await remove(owner)).status, 200);
  await post({ plays });
  assert.equal((await post({ plays: [{ ...p, imported: true }] })).json.saved, 0);
  assert.deepEqual((await get('/history?sync=1')).removed, [[p.trackId, now]]);
  assert.equal((await get('/history')).plays.length, 1);
  assert.equal((await get(profile)).stats.plays, 1);
  assert.equal((await get('/stats?period=30d')).plays, 1);
  assert.equal((await get('/stats?period=all')).plays, 2);
});

test('repair only corrupt VK metadata for the exact owner and recording', () => {
  const r = { source: 'vk', track_id: 'vk:-9_3', title: '���', artist: '�', listened: 60, played_at: new Date(5000) };
  const data = summarize([r, { ...r, track_id: 'vk:2_3' }, { ...r, title: 'Good', artist: 'A', played_at: new Date(2000) }]);
  assert.deepEqual(data.topTracks.map(x => x.title), ['Good', '���']);
  assert.equal(data.plays, 3);
});

test('fresh VK playback repairs only this recording in stored history', async t => {
  const { server, call } = await setup();
  t.after(() => server.close());
  const { token } = await login(call, 'Desktop');
  const now = Date.now() - 1000;
  const bad = { source: 'vk', trackId: 'vk:-9_3', title: '��', artist: '�', listened: 50, playedAt: now - 60000 };
  const plays = [bad, { ...bad, trackId: 'vk:2_3' }, { ...bad, playedAt: now, title: 'Correct', artist: 'A' }];
  assert.equal((await call('POST', '/history', { token, body: { plays } })).status, 200);
  const rows = (await call('GET', '/history', { token })).json.plays;
  assert.deepEqual(rows.filter(p => p.trackId === bad.trackId).map(p => p.title), ['Correct', 'Correct']);
  assert.equal(rows.find(p => p.trackId === 'vk:2_3').title, '��');
});
