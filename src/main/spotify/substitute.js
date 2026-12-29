import { findMatch, playbackScore } from '../match.js';

export function createSpotifyMatcher({ usable, search, now = Date.now }) {
  const cache = new Map();
  const pending = new Map();
  return async (id, params) => {
    const track = {
      id, source: 'sp', srcId: id.slice(3),
      title: (params.get('t') || '').slice(0, 200),
      artist: (params.get('a') || '').slice(0, 200),
      duration: Number(params.get('d')) || 0,
      isrc: (params.get('isrc') || '').slice(0, 24)
    };
    if (!track.title || !track.artist) return null;
    const key = JSON.stringify(track);
    const old = cache.get(key);
    if (old && old.until > now() && usable(old.track.source) && playbackScore(track, old.track) >= 0.85) return old.track;
    cache.delete(key);
    if (pending.has(key)) return pending.get(key);
    const job = (async () => {
      for (const source of ['ya', 'yt', 'vk', 'sc']) {
        if (!usable(source)) continue;
        const match = await findMatch(track, q => search(source, q), { minScore: 0.85, playback: true });
        if (!match || match.track.source !== source || !usable(source)) continue;
        cache.set(key, { track: match.track, until: now() + 300_000 });
        if (cache.size > 500) cache.delete(cache.keys().next().value);
        return match.track;
      }
      return null;
    })().finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  };
}
