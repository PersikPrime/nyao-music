import { test } from 'node:test';
import assert from 'node:assert/strict';
import { typo, sceneList, listenerType, Timeline } from '../src/renderer/recap.js';

test('итоги: типографика набора — разряды, короткие слова, тире, время', () => {
  assert.equal(typo('3 120 прослушиваний'), '3 120 прослушиваний');
  assert.equal(typo('мои дорогие, я больше'), 'мои дорогие, я больше');
  assert.equal(typo('ТЫ — НОЧНАЯ СОВА'), 'ТЫ — НОЧНАЯ СОВА');
  assert.equal(typo('пик 23:00–00:00'), 'пик 23:00⁠–⁠00:00');
});

test('итоги: сцены только по имеющимся данным, пустой сезон — без сцен', () => {
  assert.deepEqual(sceneList({ minutes: 0 }), []);
  assert.deepEqual(sceneList({ minutes: 5 }), ['intro', 'minutes', 'final']);
  const full = sceneList({ minutes: 5, first: {}, topArtists: [{}], topTracks: [{}], topHour: 3, hours: [], sources: { ya: 1 } });
  assert.deepEqual(full, ['intro', 'minutes', 'first', 'artist', 'tracks', 'hours', 'sources', 'final']);
  assert.equal(listenerType(23).title, 'ночная сова');
  assert.equal(listenerType(7).title, 'ранняя пташка');
});

test('итоги: таймлайн детерминирован — одно t даёт одно состояние при любом порядке перемотки', () => {
  const node = () => ({ style: {} });
  const a = node();
  const tl = new Timeline();
  tl.add(0, 1, (p) => { tl.s(a).x = p * 100; }, (p) => p);
  tl.add(0.5, 1, (p) => { tl.s(a).o = p; }, (p) => p);
  tl.seek(0.75); const first = { ...a.style };
  tl.seek(1.5); tl.seek(0); tl.seek(0.75);
  assert.deepEqual(a.style, first);
  assert.match(a.style.transform, /translate3d\(75\.00px/);
  assert.equal(a.style.opacity, '0.250');
});
