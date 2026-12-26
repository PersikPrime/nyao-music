// Keep identifiers only in the active attempt. The report contains fixed labels and timings.
const targets = { sp: 850, sc: 1000 };
const names = { sp: 'Spotify', sc: 'SoundCloud', ya: 'Яндекс', yt: 'YouTube', vk: 'VK' };
const stages = ['request', 'metadata', 'buffer', 'command'];
export class PlaybackPerformance {
  constructor(clock = () => performance.now()) {
    this.now = clock;
    this.samples = [];
    this.warm = new Set();
    this.pending = null;
  }

  begin(track, { fallback, ready, auto, input } = {}) {
    this.cancel();
    const source = track?.source;
    if (!Object.hasOwn(names, source) || (source === 'sp' && (fallback || auto))) return;
    const now = this.now();
    const fromInput = !auto && input > 0 && input <= now;
    const warm = source === 'sp' ? !!ready : this.warm.has(source);
    this.pending = {
      id: track.srcId, since: fromInput ? input : now, wall: Date.now(),
      row: { source, warm, origin: auto ? 'auto' : fromInput ? 'input' : 'load', stages: {} }
    };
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
    this.samples.push({ ...p.row, result: ok || result === 'timeout' ? result : 'error', ms });
    if (this.samples.length > 200) this.samples.shift();
    this.onChange?.();
  }

  clear() {
    this.cancel();
    this.samples.length = 0;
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
      return { ...group, count: times.length, p50: percentile(.5), p95: percentile(.95), max: percentile(1),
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
