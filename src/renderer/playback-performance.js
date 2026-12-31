// Keep identifiers only in the active attempt. The report contains fixed labels and timings.
const targets = { sp: 850, sc: 1000 };
const names = { sp: 'Spotify', sc: 'SoundCloud', ya: 'Яндекс', yt: 'YouTube', vk: 'VK' };
const stages = ['request', 'metadata', 'buffer', 'command'];
const historyKey = 'nyao.performance.158';
export const hlsReasons = {
  buffered: 'трек уже в буфере', progressive: 'прямая ссылка', open: 'сеанс недоступен',
  denied: 'сервер отклонил ссылку',
  'url-invalid': 'ошибка разбора адреса', 'url-scheme': 'требуется HTTPS',
  'url-port': 'нестандартный порт', 'url-credentials': 'данные входа в адресе',
  'url-host': 'домен вне списка разрешённых',
  resolve: 'нет ссылки', playlist: 'не загрузился плейлист', invalid: 'неполный плейлист',
  map: 'сложная разметка инициализации', range: 'байтовые диапазоны', master: 'варианты потока',
  tag: 'неподдерживаемый тег', url: 'недопустимый адрес сегмента', module: 'модуль недоступен',
  mse: 'нет поддержки MediaSource', segment: 'не загрузился сегмент', parse: 'ошибка разбора плейлиста',
  decode: 'ошибка разбора сегмента', media: 'ошибка аудио', engine: 'ошибка hls.js', timeout: 'таймаут'
};
function safeMetrics(data) {
  const clean = {};
  if (['resolve', 'network', 'http', 'retry'].includes(data?.failure)) clean.failure = data.failure;
  if (['progressive', 'hls-js', 'hls-buffer', 'hls-segments'].includes(data?.format)) clean.format = data.format;
  if (['hit', 'miss', 'pending'].includes(data?.cache)) clean.cache = data.cache;
  if (['hit', 'miss', 'pending'].includes(data?.audioCache)) clean.audioCache = data.audioCache;
  if (['classic', 'playback', 'mixed'].includes(data?.cdn)) clean.cdn = data.cdn;
  if (['init', 'media'].includes(data?.urlPart)) clean.urlPart = data.urlPart;
  if (['denied', 'playlist', 'segments'].includes(data?.retryReason)) clean.retryReason = data.retryReason;
  for (const k of ['dns', 'tcp', 'resolve', 'linkAge', 'deniedAt', 'refresh', 'retries', 'playlist', 'headers', 'init', 'firstChunk', 'kbps', 'api']) {
    if (Number.isSafeInteger(data?.[k]) && data[k] >= 0) clean[k] = data[k];
  }
  return clean;
}

function safeFallback(data) {
  if (typeof data?.reason !== 'string' || !Object.hasOwn(hlsReasons, data.reason) ||
      !Number.isSafeInteger(data.ms) || data.ms < 0) return;
  return { ...safeMetrics(data), reason: data.reason, ms: data.ms };
}

function restore(row) {
  if (!row || !Object.hasOwn(names, row.source) || typeof row.source !== 'string' ||
      !['auto', 'input', 'load'].includes(row.origin) || !['sdk', 'playing', 'error', 'timeout'].includes(row.result) ||
      !Number.isSafeInteger(row.ms) || row.ms < 0) return null;
  const marks = {};
  for (const k of stages) if (Number.isSafeInteger(row.stages?.[k])) marks[k] = row.stages[k];
  return { source: row.source, warm: !!row.warm, origin: row.origin, result: row.result,
    ms: row.ms, stages: marks, network: safeMetrics(row.network), hlsFallback: safeFallback(row.hlsFallback) };
}

export class PlaybackPerformance {
  constructor(clock = () => performance.now()) {
    this.now = clock;
    this.seq = 0;
    this.attempts = new Map();
    this.samples = [];
    this.warm = new Set();
    this.pending = null;
  }

  history(enabled, storage) {
    try { storage ??= globalThis.localStorage; } catch { return; }
    this.storage = enabled ? storage : null;
    try {
      if (!enabled) { storage?.removeItem(historyKey); return; }
      const saved = JSON.parse(storage?.getItem(historyKey) || '[]');
      if (Array.isArray(saved) && !this.samples.length) this.samples = saved.slice(-200).map(restore).filter(Boolean);
    } catch { /* Corrupt or unavailable storage cannot block playback. */ }
    this.save();
  }

  save() {
    try { this.storage?.setItem(historyKey, JSON.stringify(this.samples)); } catch {}
  }

  hlsFallback(seq, data) {
    if (seq === this.seq && this.pending?.row.source === 'sc') {
      this.pending.row.hlsFallback ??= safeFallback(data);
    }
  }

  network(seq, data) {
    const row = this.attempts.get(seq);
    if (!row || row.network) return;
    const valid = safeMetrics(data);
    if (!Object.keys(valid).length) return;
    row.network = valid;
    if (this.samples.includes(row)) { this.save(); this.onChange?.(); }
  }

  begin(track, { fallback, ready, auto, input } = {}) {
    this.cancel();
    this.seq++;
    const source = track?.source;
    if (!Object.hasOwn(names, source) || (source === 'sp' && (fallback || auto))) return;
    const now = this.now();
    const fromInput = !auto && input > 0 && input <= now;
    const warm = source === 'sp' ? !!ready : this.warm.has(source);
    this.pending = {
      id: track.srcId, since: fromInput ? input : now, wall: Date.now(),
      row: { source, warm, origin: auto ? 'auto' : fromInput ? 'input' : 'load', stages: {} }
    };
    this.attempts.set(this.seq, this.pending.row);
    if (this.attempts.size > 12) this.attempts.delete(this.attempts.keys().next().value);
    this.timer = setTimeout(() => this.finish('timeout'), 45000);
    this.timer.unref?.();
  }

  mark(name) {
    const p = this.pending;
    if (p && stages.includes(name)) p.row.stages[name] ??= Math.round(this.now() - p.since);
  }

  media(name) {
    const p = this.pending;
    if (!p || p.row.source === 'sp') return;
    if (name === 'playing') this.finish('playing');
    else this.mark(name);
  }

  spotify(id, snapshot) {
    const p = this.pending;
    if (!p || p.row.source !== 'sp' || id !== p.id || !snapshot || snapshot.paused ||
        snapshot.loading || !(snapshot.at >= p.wall)) return;
    const uri = 'spotify:track:' + id;
    if (snapshot.uri === uri || snapshot.linked === uri) this.finish('sdk');
  }

  cancel() {
    clearTimeout(this.timer);
    this.pending = null;
  }

  finish(result) {
    const p = this.pending;
    if (!p) return;
    this.cancel();
    const ok = result === 'playing' || result === 'sdk';
    if (ok) this.warm.add(p.row.source);
    const ms = Math.ceil(this.now() - p.since);
    this.samples.push(Object.assign(p.row, { result: ok || result === 'timeout' ? result : 'error', ms }));
    if (this.samples.length > 200) this.samples.shift();
    this.save();
    this.onChange?.();
  }

  clear() {
    this.cancel();
    this.samples.length = 0;
    this.attempts.clear();
    this.lastCopy = null;
    this.save();
    this.onChange?.();
  }

  report() {
    const groups = new Map();
    for (const row of this.samples) {
      const { source, warm, origin } = row;
      const key = [source, warm, origin].join('/');
      if (!groups.has(key)) groups.set(key, { source, warm, origin, times: [], failures: 0 });
      const group = groups.get(key);
      if (['sdk', 'playing'].includes(row.result)) group.times.push(row.ms);
      else group.failures++;
    }
    const summary = Array.from(groups.values(), ({ times, ...group }) => {
      times.sort((a, b) => a - b);
      const percentile = q => times[Math.ceil(q * times.length) - 1] ?? null;
      const limit = group.warm && group.origin !== 'auto' ? targets[group.source] : undefined;
      const within = limit && times.length ? Math.round(100 * times.filter(ms => ms <= limit).length / times.length) : undefined;
      return { ...group, within, count: times.length, p50: percentile(.5), p95: percentile(.95), max: percentile(1),
        limit, over: limit ? times.filter(ms => ms > limit).length : undefined };
    });
    return { unit: 'ms', summary, samples: this.samples.slice() };
  }

  lines() {
    const { summary, samples } = this.report();
    const lines = summary.map(g => {
      const origin = { auto: 'авто', input: 'нажатие', load: 'загрузка' }[g.origin];
      const label = names[g.source] + ' · ' + (g.warm ? 'тёплый' : 'холодный') + ' · ' + origin;
      const values = g.count ? [g.p50, g.p95, g.max].join(' / ') + ' мс' : '—';
      return [label, values + ' · ' + g.count + ' запусков · ошибок ' + g.failures +
        (g.limit ? ' · > ' + g.limit + ' мс — ' + g.over : '')];
    });
    const last = samples.at(-1);
    if (last) {
      const labels = { request: 'запрос', command: 'команда', metadata: 'метаданные', buffer: 'буфер' };
      const marks = Object.entries(last.stages).map(([k, v]) => labels[k] + ' ' + v);
      lines.unshift([names[last.source] + ' · последний', [...marks, last.result + ' ' + last.ms].join(' → ') + ' мс']);
    }
    return lines;
  }
}
