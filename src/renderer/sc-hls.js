const manifest = 'https://nyao.invalid/track.m3u8';

// Keep connect-src 'none'. Only the main process can resolve segment numbers.
export function ipcLoader(Base, text, read) {
  return class extends Base {
    abort() { this.stats.aborted = true; }
    destroy() { if (!this.stats.loading.end) this.abort(); super.destroy(); }

    async load(context, config, callbacks) {
      this.context = context;
      const stats = this.stats;
      stats.loading.start = performance.now();
      const url = context.url;
      let data;
      try {
        if (url === manifest) data = await Promise.resolve(text);
        else {
          const index = /^https:\/\/nyao\.invalid\/(\d+)$/.exec(url);
          if (!index) throw Error();
          const bytes = await read(Number(index[1]));
          data = new Uint8Array(bytes).buffer;
        }
      } catch {
        if (!stats.aborted) callbacks.onError({ code: 0, text: 'HLS segment unavailable' }, context, null, stats);
        return;
      }
      if (stats.aborted) return;
      stats.loading.end = stats.loading.first = performance.now();
      stats.total = stats.loaded = data.byteLength ?? data.length;
      callbacks.onSuccess({ url, data, code: 200 }, stats, context, null);
    }
  };
}

// The sanitized VOD has one standalone init at 0 and the first audio at 1.
// Overlap the two reads on playback only. hls.js still controls append order.
export function startupReader(read, hasInit) {
  if (!hasInit) return read;
  let started = false, first;
  return index => {
    if (!started) {
      started = true;
      if (index === 0) {
        const init = read(0);
        first = read(1);
        // A skip or failed init can cancel the session before hls.js asks for 1.
        first.catch(() => {});
        return init;
      }
    }
    if (index === 1 && first) {
      const job = first;
      first = null;
      return job;
    }
    return read(index);
  };
}

export function startHls(audio, api, track, fallback) {
  const key = crypto.randomUUID();
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const metrics = { format: 'hls-js' };
  let hls, stopped = false, playing = false, hasInit = false;
  const timer = setTimeout(() => fail('timeout'), 5000);
  const session = {
    attaching: true,
    played() {
      clearTimeout(timer);
      playing = true;
      return metrics;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      api.close(key).catch(() => {});
      hls?.destroy();
    },
    fail
  };
  function fail(reason = 'media') {
    if (stopped) return;
    const pos = audio.currentTime || 0;
    session.stop();
    // A later seek or playback error must not rewrite a successful start.
    fallback(pos, playing ? null : { ...metrics, reason, ms: elapsed() });
  }
  async function read(index) {
    const bytes = await api.segment(key, index);
    if (hasInit && index === 0) metrics.init ??= elapsed();
    else metrics.firstChunk ??= elapsed();
    return bytes;
  }
  async function attach() {
    const [list, module] = await Promise.all([
      api.open(key, track.id).catch(() => null),
      api.module().then(url => import(url)).catch(() => fail('module'))
    ]);
    if (stopped) return;
    if (list) {
      for (const k of ['cache', 'resolve', 'playlist', 'cdn', 'urlPart', 'linkAge', 'deniedAt', 'refresh', 'retries', 'retryReason']) {
        if (list[k] != null) metrics[k] = list[k];
      }
    }
    if (!list?.text) return fail(list?.reason || 'open');
    hasInit = list.text.includes('#EXT-X-MAP:');
    const Hls = module.default;
    if (!Hls.isSupported()) return fail('mse');
    hls = new Hls({
      enableWorker: false, maxBufferLength: 20, maxMaxBufferLength: 40, backBufferLength: 15,
      loader: ipcLoader(Hls.DefaultConfig.loader, list.text, startupReader(read, hasInit))
    });
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR) return fail('segment');
      if (!data.fatal) return;
      if (data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR) return fail('parse');
      if (data.details === Hls.ErrorDetails.FRAG_PARSING_ERROR) return fail('decode');
      fail(data.type === Hls.ErrorTypes.MEDIA_ERROR ? 'media' : 'engine');
    });
    hls.loadSource(manifest);
    if (stopped) return;
    hls.attachMedia(audio);
    session.attaching = false;
    audio.play().catch(() => {});
  }
  attach().catch(() => fail('engine'));
  return session;
}
