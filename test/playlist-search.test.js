import test from 'node:test';
import assert from 'node:assert/strict';
import { playlistMatches } from '../src/renderer/playlist-search.js';

test('playlist search matches title and artist beyond the first page with original queue indices', () => {
  const song = { title: 'Всё пройдёт', artist: 'Михаил Боярский' };
  const tracks = [...Array(80).fill({ title: 'Другая песня' }), song, { title: 'Интерлюдия' }, song];
  assert.deepEqual(playlistMatches(tracks, '  БОЯРСКИЙ все  ').map(x => x.index), [80, 82]);
  assert.equal(playlistMatches(tracks, '   ').length, tracks.length);
  assert.deepEqual(playlistMatches(tracks, 'боярский неизвестно'), []);
});
