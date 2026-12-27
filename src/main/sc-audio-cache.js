// Only complete SoundCloud buffers count towards the retention budget.
// A range request can join a download without evicting any ready tracks.
export class ScAudioCache {
  constructor(maxBytes = 64 * 1024 * 1024, maxTracks = 12) {
    this.maxBytes = maxBytes;
    this.maxTracks = maxTracks;
    this.ready = new Map();
    this.pending = new Map();
    this.bytes = 0;
  }

  clear() {
    this.ready.clear();
    this.pending.clear();
    this.bytes = 0;
  }

  drop(id) {
    const item = this.ready.get(id);
    if (!item) return;
    this.bytes -= item.size;
    this.ready.delete(id);
  }

  status(id) {
    const item = this.ready.get(id);
    if (item?.expires <= Date.now()) this.drop(id);
    if (this.ready.has(id)) return 'hit';
    return this.pending.has(id) ? 'pending' : 'miss';
  }

  async load(id, expires, download) {
    const status = this.status(id);
    if (status === 'hit') {
      const item = this.ready.get(id);
      this.ready.delete(id);
      this.ready.set(id, item);
      return item.buf;
    }
    if (status === 'pending') return this.pending.get(id);
    const job = download();
    this.pending.set(id, job);
    try {
      const buf = await job;
      // A completed job from an old account must never refill the cache.
      const size = buf.buffer.byteLength;
      if (this.pending.get(id) !== job || size > this.maxBytes || expires <= Date.now()) return buf;
      this.ready.set(id, { buf, expires, size });
      this.bytes += size;
      while (this.bytes > this.maxBytes || this.ready.size > this.maxTracks) {
        this.drop(this.ready.keys().next().value);
      }
      return buf;
    } finally {
      if (this.pending.get(id) === job) this.pending.delete(id);
    }
  }
}
