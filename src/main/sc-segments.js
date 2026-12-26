// Some SoundCloud MP3 playlists describe contiguous byte intervals in the CDN paths.
// Only advertise ranges when every boundary is known. Other playlists use downloadHls.
export function segmentIndex(text, base) {
  if (typeof text !== 'string' || !/^#EXTM3U/m.test(text) || !/#EXT-X-ENDLIST/.test(text) ||
      /#EXT-X-(KEY|MAP|STREAM-INF|BYTERANGE|DISCONTINUITY|GAP)/.test(text)) return null;
  const parts = [];
  let size = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const url = new URL(line, base);
    const m = /\/media\/(\d+)\/(\d+)\//.exec(url.pathname);
    if (!m || url.protocol !== 'https:') return null;
    const start = Number(m[1]), end = Number(m[2]);
    if (start !== size || !Number.isSafeInteger(end + 1) || end < start || end - start >= 8 * 1024 * 1024) return null;
    parts.push({ start, end, url: url.href });
    size = end + 1;
  }
  return parts.length > 1 ? { parts, size } : null;
}

function interval(range, size) {
  if (!range) return [0, size - 1];
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!m || !(m[1] || m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end ? [start, end] : null;
}

// Demand-driven, bounded read-ahead. Never wait for the full song before delivering byte zero.
export async function segmentResponse(index, range, fetchFn, headers, signal, adaptive, measure) {
  const { parts, size } = index;
  const span = interval(range, size);
  if (!span) return new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + size } });
  const [start, end] = span;
  const stop = new AbortController();
  const active = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const pending = new Map();
  let at = parts.findIndex(p => p.end >= start);
  let depth = 1;
  async function get(i) {
    const part = parts[i];
    const before = performance.now();
    const res = await fetchFn(part.url, { headers, signal: AbortSignal.any([active, AbortSignal.timeout(15000)]) });
    const length = part.end - part.start + 1;
    if (!res.ok || (res.headers.has('content-length') && Number(res.headers.get('content-length')) !== length)) {
      await res.body?.cancel();
      throw Error('HLS: invalid segment response');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length !== length || (buf[0] === 0x47 && buf[188] === 0x47)) throw Error('HLS: unexpected segment format');
    const elapsed = Math.max(1, performance.now() - before);
    return { buf, elapsed };
  }
  // An unsupported layout or transport stream can still fall back before committing headers.
  const first = await get(at);
  measure(first.buf.length, first.elapsed);
  pending.set(at, Promise.resolve(first));
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const part = parts[at];
        const { buf, elapsed, error } = await pending.get(at);
        if (error) throw error;
        pending.delete(at++);
        controller.enqueue(buf.subarray(Math.max(0, start - part.start), Math.min(buf.length, end - part.start + 1)));
        if (part.end >= end) { controller.close(); return; }
        if (adaptive) depth = elapsed > 450 ? 3 : elapsed > 180 ? 2 : 1;
        for (let i = at; i < at + depth && parts[i]?.start <= end; i++) {
          if (!pending.has(i)) pending.set(i, get(i).catch(error => ({ error })));
        }
      } catch (e) {
        stop.abort();
        pending.clear();
        controller.error(e);
      }
    },
    cancel() { stop.abort(); pending.clear(); }
  });
  const out = { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes', 'content-length': String(end - start + 1) };
  if (range) out['content-range'] = 'bytes ' + start + '-' + end + '/' + size;
  return new Response(body, { status: range ? 206 : 200, headers: out });
}
