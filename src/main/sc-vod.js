import { failureKind } from './playback-policy.js';

// Expose only a finite, plain SoundCloud audio playlist. The renderer never
// supplies a URL to fetch. Signed URLs and provider headers stay in main.
function segmentUrl(line, base) {
  let url;
  try { url = new URL(line, base); } catch { return { reason: 'url-invalid' }; }
  if (url.protocol !== 'https:') return { reason: 'url-scheme' };
  if (url.port) return { reason: 'url-port' };
  if (url.username || url.password) return { reason: 'url-credentials' };
  // SoundCloud's AAC playlists use this specific host outside sndcdn.com.
  // https://developers.soundcloud.com/blog/api-streaming-urls/
  if (url.hostname === 'playback.media-streaming.soundcloud.cloud') return { href: url.href, cdn: 'playback' };
  if (url.hostname.endsWith('.sndcdn.com')) return { href: url.href, cdn: 'classic' };
  return { reason: 'url-host' };
}

function parseVod(text, base) {
  if (!text.startsWith('#EXTM3U') || text.length > 1024 * 1024) return { reason: 'invalid' };
  const urls = [], lines = [];
  let cdn;
  function addSegment(path, urlPart) {
    const part = segmentUrl(path, base);
    if (part.reason) return { reason: part.reason, urlPart };
    cdn = cdn && cdn !== part.cdn ? 'mixed' : part.cdn;
    urls.push(part.href);
  }
  let ended = false, duration = false, segments = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (ended) return { reason: 'invalid' };
    if (line.startsWith('#')) {
      if (line === '#EXT-X-ENDLIST') ended = true;
      else if (line.startsWith('#EXT-X-MAP:')) {
        // One standalone fMP4 init segment. Never forward provider attributes or byte ranges.
        const map = /^#EXT-X-MAP:URI="([^"]+)"$/.exec(line);
        if (!map || urls.length || duration) return { reason: 'map' };
        const error = addSegment(map[1], 'init');
        if (error) return error;
        lines.push('#EXT-X-MAP:URI="https://nyao.invalid/0"');
        continue;
      } else if (/^#EXTINF:\d+(\.\d+)?(,|$)/.test(line)) {
        if (duration) return { reason: 'invalid' };
        duration = true;
        lines.push(line.split(',')[0] + ',');
        continue;
      } else if (!/^#(EXTM3U$|EXT-X-((VERSION|TARGETDURATION|MEDIA-SEQUENCE):\d+$|PLAYLIST-TYPE:VOD$|ALLOW-CACHE:(YES|NO)$|INDEPENDENT-SEGMENTS$|DISCONTINUITY$))/.test(line)) {
        if (line.startsWith('#EXT-X-BYTERANGE:')) return { reason: 'range' };
        if (line.startsWith('#EXT-X-STREAM-INF:')) return { reason: 'master' };
        if (line.startsWith('#EXT')) return { reason: 'tag' };
        continue;
      }
      lines.push(line);
      continue;
    }
    if (!duration || urls.length >= 4096) return { reason: 'invalid' };
    const error = addSegment(line, 'media');
    if (error) return error;
    lines.push('https://nyao.invalid/' + (urls.length - 1));
    segments++;
    duration = false;
  }
  return ended && segments && !duration ? { urls, cdn, text: lines.join('\n') + '\n' } : { reason: 'invalid' };
}

export function vod(text, base) {
  const list = parseVod(text, base);
  return list.reason ? null : list;
}

export class ScVod {
  constructor(service) { this.service = service; }

  close(key = this.active?.key) {
    if (!this.active || key !== this.active.key) return;
    this.active.controller.abort();
    this.active = null;
  }

  // A late rejection must not evict a newer link or another account's entry.
  discardDenied(state, status) {
    if (!state.entry || failureKind(status) !== 'expired-or-denied') return false;
    if (this.active === state && this.service.cache.get(state.id) === state.entry) {
      this.service.cache.delete(state.id);
    }
    return true;
  }

  async open(key, id) {
    if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key) ||
        typeof id !== 'string' || !/^sc:\d{1,24}$/.test(id)) return null;
    this.close();
    const s = this.service;
    if (s.scAudio.status(id) !== 'miss') return { reason: 'buffered' };
    const state = this.active = { key, id, controller: new AbortController() };
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const metrics = { cache: s.cacheState(id) };
    s.planned.delete(id);
    let entry, list;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        entry = await s.resolve(id);
      } catch {
        return { ...metrics, reason: 'resolve' };
      }
      if (this.active !== state) return null;
      state.entry = entry;
      if (attempt) metrics.refresh = elapsed();
      else {
        metrics.resolve = elapsed();
        metrics.linkAge = Math.max(0, Date.now() - entry.created);
      }
      if (!entry.hls) return { ...metrics, reason: 'progressive' };
      try {
        list = await s.manifest(entry);
        metrics.playlist = elapsed();
        break;
      } catch (error) {
        if (this.active !== state) return null;
        if (!this.discardDenied(state, error?.status)) return { ...metrics, reason: 'playlist' };
        if (attempt) return { ...metrics, reason: 'denied' };
        // Reuse a newer link if another request already replaced the rejected one.
        metrics.retries = 1;
        metrics.retryReason = 'denied';
        metrics.deniedAt = elapsed();
        s.planned.delete(id);
      }
    }
    if (this.active !== state) return null;
    const parsed = parseVod(list.text, list.base || entry.url);
    if (parsed.reason) return { ...metrics, reason: parsed.reason, urlPart: parsed.urlPart };
    state.urls = parsed.urls;
    return { ...metrics, cdn: parsed.cdn, text: parsed.text };
  }

  async segment(key, index) {
    const state = this.active;
    if (!state || key !== state.key || !Number.isInteger(index) || !state.urls?.[index]) throw Error('Inactive segment');
    const signal = AbortSignal.any([state.controller.signal, AbortSignal.timeout(10000)]);
    const response = await this.service.fetchers.sc(state.urls[index], {
      headers: state.entry.headers, redirect: 'error', signal
    });
    if (!response.ok || !response.body) {
      this.discardDenied(state, response.status);
      await response.body?.cancel();
      throw Error('HLS HTTP ' + response.status);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) throw Error('Oversized HLS segment');
      chunks.push(chunk);
    }
    signal.throwIfAborted();
    return new Uint8Array(Buffer.concat(chunks));
  }
}
