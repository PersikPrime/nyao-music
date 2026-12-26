// Expose only a finite, plain SoundCloud audio playlist. The renderer never
// supplies a URL to fetch. Signed URLs and provider headers stay in main.
export function vod(text, base) {
  if (!text.startsWith('#EXTM3U') || text.length > 1024 * 1024) return null;
  const urls = [], lines = [];
  let ended = false, duration = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (ended) return null;
    if (line.startsWith('#')) {
      if (line === '#EXT-X-ENDLIST') ended = true;
      else if (/^#EXTINF:\d+(\.\d+)?,/.test(line)) {
        duration = true;
        lines.push(line.split(',')[0] + ',');
        continue;
      } else if (!/^#(EXTM3U$|EXT-X-((VERSION|TARGETDURATION|MEDIA-SEQUENCE):\d+$|PLAYLIST-TYPE:VOD$|ALLOW-CACHE:(YES|NO)$|INDEPENDENT-SEGMENTS$|DISCONTINUITY$))/.test(line)) {
        if (line.startsWith('#EXT')) return null;
        continue;
      }
      lines.push(line);
      continue;
    }
    if (!duration || urls.length >= 4096) return null;
    const url = new URL(line, base);
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !url.hostname.endsWith('.sndcdn.com')) return null;
    lines.push('https://nyao.invalid/' + urls.length);
    urls.push(url.href);
    duration = false;
  }
  return ended && urls.length && !duration ? { urls, text: lines.join('\n') + '\n' } : null;
}

export class ScVod {
  constructor(service) { this.service = service; }

  close(key = this.active?.key) {
    if (!this.active || key !== this.active.key) return;
    this.active.controller.abort();
    this.active = null;
  }

  async open(key, id) {
    if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key) ||
        typeof id !== 'string' || !/^sc:\d{1,24}$/.test(id)) return null;
    this.close();
    const s = this.service;
    if (s.hls.has(id)) return null;
    const state = this.active = { key, controller: new AbortController() };
    const cache = s.cache.get(id)?.expires > Date.now() ? 'hit' : s.pending.has(id) ? 'pending' : 'miss';
    s.planned.delete(id);
    const entry = await s.resolve(id);
    if (!entry.hls || this.active !== state) return null;
    const list = await s.manifest(entry);
    if (this.active !== state) return null;
    const parsed = vod(list.text, entry.url);
    if (!parsed) return null;
    state.urls = parsed.urls;
    state.headers = entry.headers;
    return { text: parsed.text, cache };
  }

  async segment(key, index) {
    const state = this.active;
    if (!state || key !== state.key || !Number.isInteger(index) || !state.urls?.[index]) throw Error('Inactive segment');
    const signal = AbortSignal.any([state.controller.signal, AbortSignal.timeout(10000)]);
    const response = await this.service.fetchers.sc(state.urls[index], {
      headers: state.headers, redirect: 'error', signal
    });
    if (!response.ok || !response.body) {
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
