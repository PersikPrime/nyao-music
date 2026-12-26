const manifest = 'https://nyao.invalid/track.m3u8';

// Keep connect-src 'none'. Only the main process can resolve segment numbers.
export function ipcLoader(Base, text, read) {
  return class extends Base {
    abort() { this.stats.aborted = true; }
    destroy() { this.abort(); super.destroy(); }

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

export function startHls(audio, api, track, fallback) {
  const key = crypto.randomUUID();
  let hls, stopped = false;
  const timer = setTimeout(fail, 5000);
  const session = {
    attaching: true,
    played() { clearTimeout(timer); },
    stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      api.close(key).catch(() => {});
      hls?.destroy();
    },
    fail
  };
  function fail() {
    if (stopped) return;
    const pos = audio.currentTime || 0;
    session.stop();
    fallback(pos);
  }
  async function attach() {
    const [list, { default: Hls }] = await Promise.all([
      api.open(key, track.id), api.module().then(url => import(url))
    ]);
    if (stopped) return;
    if (!list || !Hls.isSupported()) return fail();
    session.cache = list.cache;
    hls = new Hls({
      enableWorker: false, maxBufferLength: 20, maxMaxBufferLength: 40, backBufferLength: 15,
      loader: ipcLoader(Hls.DefaultConfig.loader, list.text, i => api.segment(key, i))
    });
    hls.on(Hls.Events.ERROR, (_, data) => { if (data.fatal || data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR) fail(); });
    hls.loadSource(manifest);
    if (stopped) return;
    hls.attachMedia(audio);
    session.attaching = false;
    audio.play().catch(() => {});
  }
  attach().catch(fail);
  return session;
}
