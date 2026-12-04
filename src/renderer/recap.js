// «Отпечаток» — итоги Nyao 2026 (концепция, система и раскадровка: docs/rewind-2026.md).
// Пока открываются только из раздела «Разработчик»; запуск для всех — через nAutomator.
//
// Устройство: у каждой сцены свой таймлайн с детерминированной перемоткой (seek). Один rAF ведёт время сцены,
// двигает генеративный «отпечаток» на canvas между позами сцен и раскрывает фон следующей сцены кругом из его
// центра. Пауза, перемотка, назад/вперёд и повтор — это просто другое t; при закрытии всё снимается.

const SEASON_FROM = '2026-10';
const HOLD = 3.4; // секунд на спокойное чтение после раскрытия
const C = { paper: '#efe8dc', ink: '#16121d', lav: '#b5a3ff', pink: '#ff4f8b', sun: '#ffc93c' };
// сервисы печатаются тремя плашками и их наложениями (как краска поверх краски), а не фирменными цветами
const SRC = {
  ya: ['Яндекс Музыка', '#ffc93c'], yt: ['YouTube Music', '#ff4f8b'], sc: ['SoundCloud', '#ff7f45'], sp: ['Spotify', '#b5a3ff'],
  vk: ['VK Музыка', '#9a73e0'], live: ['Яндекс Радио', '#d9b06a'], mix: ['Мой микс', '#c79ad9']
};
const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

// ---------- кривые: у каждого движения своя ----------
const E = {
  lin: (t) => t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  outQuart: (t) => 1 - Math.pow(1 - t, 4),
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  // штамп: короткий дотяг, не больше ~6%
  stamp: (t) => { const c1 = 1.15, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  // тяжёлый набор: предвосхищение (чуть назад) и уверенная остановка
  heavy: (t) => (t < 0.18 ? -0.06 * Math.sin((t / 0.18) * Math.PI) : 1 - Math.pow(2, -10 * ((t - 0.18) / 0.82)))
};
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const NB = '\u00a0';
/** Типографика набора: короткие слова и тире не отрываются, числа не рвутся по разрядам */
export function typo(s) {
  return String(s)
    .replace(/(\d) (?=\d{3}\b)/g, `$1${NB}`)
    .replace(/(^|[\s(«])([а-яёa-z]{1,2}) /gi, `$1$2${NB}`)
    .replace(/ —/g, `${NB}—`)
    .replace(/(\d{1,2}:\d{2})–(\d{1,2}:\d{2})/g, '$1\u2060–\u2060$2');
}
const lerp = (a, b, t) => a + (b - a) * t;
const seg = (t, a, d) => clamp((t - a) / d);

function hashStr(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hex(c) { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function mixc(a, b, t) { const x = hex(a), y = hex(b); return `rgb(${Math.round(lerp(x[0], y[0], t))},${Math.round(lerp(x[1], y[1], t))},${Math.round(lerp(x[2], y[2], t))})`; }

/** Кто ты по часу, когда музыки больше всего */
export function listenerType(hour) {
  if (hour == null) return null;
  if (hour >= 5 && hour < 11) return { title: 'ранняя пташка', note: 'Музыка у тебя начинается с утра' };
  if (hour >= 11 && hour < 17) return { title: 'дневной слушатель', note: 'Больше всего музыки — посреди дня' };
  if (hour >= 17 && hour < 22) return { title: 'вечерний слушатель', note: 'Главное время для музыки — вечер' };
  return { title: 'ночная сова', note: 'Больше всего музыки — после 22:00' };
}

/** Какие сцены показывать по данным: без данных — без сцены, а не с нулями */
export function sceneList(d) {
  if (!d || !d.minutes) return [];
  const s = ['intro', 'minutes'];
  if (d.first) s.push('first');
  if (d.topArtists && d.topArtists.length) s.push('artist');
  if (d.topTracks && d.topTracks.length) s.push('tracks');
  if (d.topHour != null && d.hours) s.push('hours');
  if (d.sources && Object.keys(d.sources).length) s.push('sources');
  s.push('final');
  return s;
}

// ---------- таймлайн с детерминированной перемоткой ----------
export class Timeline {
  constructor() { this.tw = []; this.dur = 0; this.st = new Map(); this.loops = []; }
  /** Поддерживающее движение после раскрытия: f(сек с момента from) задаёт idle-поля (ix, iy, ir, is) — без накопления */
  loop(from, f) { this.loops.push({ from, f }); return this; }
  /** f(p) на отрезке [at, at+dur] с кривой ease; вызывается при каждом seek — состояние зависит только от t */
  add(at, dur, f, ease = E.outExpo) { this.tw.push({ at, dur, f, ease }); this.dur = Math.max(this.dur, at + dur); return this; }
  s(node) { let v = this.st.get(node); if (!v) { v = { x: 0, y: 0, s: 1, r: 0, o: 1, clip: null, ix: 0, iy: 0, ir: 0, is: 1 }; this.st.set(node, v); } return v; }
  seek(t) {
    for (const w of this.tw) w.f(w.ease(w.dur > 0 ? clamp((t - w.at) / w.dur) : t >= w.at ? 1 : 0));
    for (const [, v] of this.st) { v.ix = 0; v.iy = 0; v.ir = 0; v.is = 1; }
    // петли вступают мягко: первые 1,2 с амплитуда растёт от нуля, чтобы не было рывка после раскрытия
    for (const l of this.loops) { const e = t - l.from; if (e > 0) l.f(e, E.inOutCubic(clamp(e / 1.2))); }
    for (const [node, v] of this.st) {
      node.style.transform = `translate3d(${(v.x + v.ix).toFixed(2)}px,${(v.y + v.iy).toFixed(2)}px,0) rotate(${(v.r + v.ir).toFixed(2)}deg) scale(${(v.s * v.is).toFixed(4)})`;
      node.style.opacity = v.o.toFixed(3);
      if (v.clip != null) node.style.clipPath = v.clip;
    }
  }
}

// ---------- типографика: размер под самое длинное слово, переносы только наши ----------
let measureCtx = null;
function textW(text, font, size, ls = -0.035) {
  measureCtx = measureCtx || document.createElement('canvas').getContext('2d');
  measureCtx.font = font.replace('$', String(size));
  return measureCtx.measureText(text).width + ls * size * Math.max(0, text.length - 1);
}
/** Для длинных текстов — жадная раскладка на n строк примерно равной ширины */
function greedy(words, n, font) {
  const w = (s) => textW(s, font, 100);
  const target = w(words.join(' ')) / n;
  const lines = [];
  let line = [];
  for (const word of words) {
    const next = [...line, word].join(' ');
    if (line.length && w(next) > target * 1.08 && lines.length < n - 1) { lines.push(line.join(' ')); line = [word]; } else line.push(word);
  }
  if (line.length) lines.push(line.join(' '));
  return hangFix(lines);
}
/** Русская типографика: короткое слово («я», «в», «и», «не») не висит в конце строки — уходит на следующую */
function hangFix(lines) {
  for (let i = 0; i < lines.length - 1; i++) {
    const m = /\s(\S{1,2})$/.exec(lines[i]);
    if (m) { lines[i] = lines[i].slice(0, -m[0].length); lines[i + 1] = `${m[1]} ${lines[i + 1]}`; }
  }
  return lines;
}
function splits(words, n, font) {
  if (n === 1) return [[words.join(' ')]];
  if (words.length < n) return [];
  if (words.length > 9) return [greedy(words, n, font)];
  const out = [];
  const rec = (start, left, acc) => {
    if (left === 1) { out.push([...acc, words.slice(start).join(' ')]); return; }
    for (let i = start + 1; i <= words.length - left + 1; i++) rec(i, left - 1, [...acc, words.slice(start, i).join(' ')]);
  };
  rec(0, n, []);
  return out;
}
/** Лучшая раскладка текста в рамку: число строк и разрывы выбираются, а не случаются */
export function fitLines(text, maxW, maxH, { min = 22, max = 220, lh = 0.92, maxLines = 3, font = '700 $px Unbounded' } = {}) {
  const words = typo(String(text).trim()).split(/[ \t\n]+/).filter(Boolean);
  let best = { lines: [words.join(' ')], size: min };
  let bestScore = -1;
  for (let n = 1; n <= Math.min(maxLines, words.length); n++) {
    for (const lines of splits(words, n, font)) {
      const widest = Math.max(...lines.map((l) => textW(l, font, 100)));
      const size = Math.min(max, (maxW * 100) / widest, maxH / (n * lh * 1.06));
      // штраф за лишнюю строку и за «висячее» короткое слово в конце
      const tail = (lines.length > 1 && lines[lines.length - 1].length < 4 ? 0.85 : 1) * (lines.slice(0, -1).some((l) => /\s\S{1,2}$/.test(l)) ? 0.8 : 1);
      const score = size * tail * (1 - 0.05 * (n - 1));
      if (score > bestScore) { bestScore = score; best = { lines, size }; }
    }
  }
  best.size = Math.max(min, Math.floor(best.size));
  // даже минимальным кеглем не влезает — честное многоточие в последней строке, а не вылет за край
  const last = best.lines.length - 1;
  while (best.lines[last].length > 2 && textW(best.lines[last], font, best.size) > maxW) best.lines[last] = best.lines[last].replace(/\s*\S\s*…?$/, '…');
  return best;
}

// ---------- генеративный «отпечаток» ----------
class Print {
  constructor(d, seed) {
    const hrs = (d.hours && d.hours.length === 24 ? d.hours : Array(24).fill(1)).map(Number);
    const mx = Math.max(1, ...hrs);
    this.h = hrs.map((v) => v / mx);
    this.peak = d.topHour == null ? -1 : d.topHour;
    // колец больше у того, кто слушал больше дней
    this.n = Math.round(clamp(10 + (d.activeDays || 0) * 0.32, 12, 34));
    const r = rng(seed);
    this.noise = Array.from({ length: this.n }, () => ({ k: 2 + Math.floor(r() * 5), ph: r() * Math.PI * 2, a: 0.4 + r() * 0.6 }));
    const src = Object.entries(d.sources || {}).filter(([, m]) => m > 0).sort((a, b) => b[1] - a[1]);
    const tot = src.reduce((a, [, m]) => a + m, 0) || 1;
    let acc = 0;
    this.bands = src.map(([k, m]) => { acc += m / tot; return { to: acc, color: (SRC[k] || [k, C.lav])[1] }; });
    if (!this.bands.length) this.bands = [{ to: 1, color: C.lav }];
    // брызги краски при «ударе пресса» в финале — детерминированы от того же зерна
    this.specks = Array.from({ length: 70 }, () => ({ a: r() * Math.PI * 2, d: 1.02 + r() * 0.32, s: 0.004 + r() * 0.012, c: r() }));
  }
  /** часовой профиль по углу (0 — полночь сверху), сглаженный */
  hourAt(a) {
    const f = (((a / (Math.PI * 2)) * 24) % 24 + 24) % 24;
    const i = Math.floor(f), j = (i + 1) % 24, u = f - i;
    return lerp(this.h[i], this.h[j], (1 - Math.cos(u * Math.PI)) / 2);
  }
  bandColor(f) { for (const b of this.bands) if (f <= b.to + 1e-6) return b.color; return this.bands[this.bands.length - 1].color; }
  draw(g, p) {
    // розовая форма печатается первой и со сдвигом — как вторая плашка ризографа
    if (p.ghostA > 0.005) this.drawRings(g, { ...p, x: p.x + (p.gx || 0), y: p.y + (p.gy || 0), alpha: p.alpha * p.ghostA, mono: C.pink, spokes: 0, line: 0 });
    this.drawRings(g, p);
    if (p.specks > 0 && p.specks < 1) {
      g.save();
      g.globalCompositeOperation = p.surface === 'paper' ? 'multiply' : 'screen';
      for (const sp of this.specks) {
        const k = E.outCubic(p.specks);
        const rr = p.R * (1 + (sp.d - 1) * k);
        g.globalAlpha = p.alpha * (1 - p.specks) * 0.9;
        g.fillStyle = sp.c < 0.55 ? C.pink : sp.c < 0.8 ? C.ink : C.sun;
        g.beginPath(); g.arc(p.x + Math.cos(sp.a) * rr, p.y + Math.sin(sp.a) * rr, p.R * sp.s, 0, Math.PI * 2); g.fill();
      }
      g.restore();
    }
  }
  drawRings(g, p) {
    const { x, y, R } = p;
    if (p.alpha <= 0.005 || R < 2) return;
    const base = p.mono || (p.surface === 'paper' ? C.ink : C.paper);
    g.save();
    g.globalCompositeOperation = p.surface === 'paper' ? 'multiply' : 'screen';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    // 1) игла: линия, дрожащая по профилю часов (пролог)
    if (p.lineFade > 0.005 && p.line > 0) {
      const L = Math.min(p.W * 0.86, R * 3.2);
      const x0 = x - L / 2;
      g.globalAlpha = p.alpha * p.lineFade;
      g.strokeStyle = base;
      g.lineWidth = Math.max(1.5, R * 0.012);
      g.beginPath();
      const steps = 220;
      for (let k = 0; k <= steps * p.line; k++) {
        const u = k / steps;
        const env = Math.sin(Math.PI * u);
        const wave = (this.hourAt(u * Math.PI * 2) - 0.3) * Math.sin(u * 60 + p.time * 3) * env;
        const yy = y - wave * R * 0.42 * p.lineAmp;
        if (k === 0) g.moveTo(x0 + u * L, yy); else g.lineTo(x0 + u * L, yy);
      }
      g.stroke();
    }
    // 2) кольца: радиус гнут часы прослушивания, цвет — доли сервисов
    const N = this.n;
    const M = R > 120 ? 180 : 96;
    const dim = 1 - 0.55 * clamp(p.spokes * 3);
    if (p.form > 0) {
      for (let i = 0; i < N; i++) {
        const q = clamp((p.form * (N + 6) - i) / 6);
        if (q <= 0) continue;
        const w = i / (N - 1);
        const rr = R * (0.16 + 0.84 * w);
        const nz = this.noise[i];
        const ci = p.mono ? 0 : clamp((p.colorize * (N + 4) - i) / 4);
        g.strokeStyle = ci > 0 && i < N - 1 ? mixc(base, this.bandColor((i + 0.5) / (N - 1)), ci) : base;
        g.globalAlpha = p.alpha * dim * (0.55 + 0.45 * w);
        g.lineWidth = Math.max(1, R * (0.009 + 0.006 * w)) * (1 + ci * 0.6);
        g.beginPath();
        const end = Math.max(2, Math.round(M * q));
        for (let j = 0; j <= end; j++) {
          const a = (j / M) * Math.PI * 2;
          // форма — часы прослушивания; дыхание и музыка только чуть шевелят линию, не меняя рисунок
          const def = (this.hourAt(a) - 0.45) * 0.24 * (0.3 + 0.7 * w) + 0.018 * nz.a * Math.sin(nz.k * a + nz.ph)
            + (p.breath || 0) * 0.011 * Math.sin(2 * a + p.time * 0.9 + i * 0.28)
            + p.pulse * 0.07 * Math.sin(3 * a + p.time * 2.2 + i * 0.35);
          const ang = a - Math.PI / 2 + p.rot;
          const rad = rr * (1 + def);
          const px = x + Math.cos(ang) * rad, py = y + Math.sin(ang) * rad;
          if (j === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
        if (q >= 1) g.closePath();
        g.stroke();
      }
    }
    // 3) циферблат: 24 луча по часам, пик — розовым, бегущая стрелка
    if (p.spokes > 0) {
      g.globalAlpha = p.alpha;
      const r0 = R * 0.2;
      for (let h = 0; h < 24; h++) {
        const grow = E.outCubic(clamp((p.spokes * 26 - h) / 2));
        if (grow <= 0) continue;
        const ang = -Math.PI / 2 + (h / 24) * Math.PI * 2 + p.rot + Math.PI / 24;
        const beat = h === this.peak ? 1 + (p.peakPulse || 0) * 0.06 * (0.5 + 0.5 * Math.sin(p.time * 2.6)) + p.pulse * 0.08 : 1 + p.pulse * 0.03 * Math.sin(p.time * 3 + h);
        const len = R * 0.8 * Math.max(0.05, this.h[h]) * grow * beat;
        g.strokeStyle = h === this.peak ? C.pink : base;
        g.lineWidth = Math.max(3, R * 0.055);
        g.beginPath();
        g.moveTo(x + Math.cos(ang) * r0, y + Math.sin(ang) * r0);
        g.lineTo(x + Math.cos(ang) * (r0 + len), y + Math.sin(ang) * (r0 + len));
        g.stroke();
      }
      if (p.spokes < 1) {
        const ang = -Math.PI / 2 + p.spokes * Math.PI * 2 * (26 / 24) + p.rot;
        g.strokeStyle = C.pink;
        g.lineWidth = Math.max(1.5, R * 0.01);
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(ang) * R * 1.05, y + Math.sin(ang) * R * 1.05); g.stroke();
      }
    }
    g.restore();
  }
}

// ---------- DOM-помощники ----------
function el(tag, cls, parent, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; if (parent) parent.appendChild(e); return e; }
function at(e, x, y, w, h) { e.style.left = `${Math.round(x)}px`; e.style.top = `${Math.round(y)}px`; if (w != null) e.style.width = `${Math.round(w)}px`; if (h != null) e.style.height = `${Math.round(h)}px`; return e; }
const cookie = (k = 1) => 'polygon(' + Array.from({ length: 64 }, (_, i) => { const a = (i / 64) * Math.PI * 2; const r = 50 * k * (0.94 + 0.06 * Math.cos(8 * a)); return `${(50 + r * Math.cos(a)).toFixed(2)}% ${(50 + r * Math.sin(a)).toFixed(2)}%`; }).join(',') + ')';
const COOKIE = cookie(1);

export function createRecap({ api, esc, num, plural, nick, analyser }) {
  const pl = (n, a, b, c) => plural(Math.round(n), a, b, c);
  let root = null, canvas = null, g = null, grain = null, ui = null;
  let data = null, print = null, scenes = [], idx = 0, t = 0, playing = true, raf = 0, last = 0;
  let cur = null, prevPose = null, bgLayers = [], held = false, scrub = false, frame = 0, tap = null, level = 0, down = null, ro = null;
  let W = 0, H = 0;
  const par = { x: 0, y: 0, tx: 0, ty: 0 };
  const reduce = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pad = () => Math.round(Math.max(20, Math.min(64, Math.min(W, H) * 0.042)));
  const topY = () => Math.max(pad() * 1.6, 54);
  const isTall = () => W / H < 0.95;
  const initial = (s) => (String(s || '?').trim()[0] || '?').toUpperCase();

  // ---------- строительные блоки сцен ----------
  /** Заголовок с несовмещением: розовая форма печатается первой и «съезжает» под краску */
  function reg(parent, size, lines) {
    const box = el('div', 'rw-a rw-reg rw-d', parent);
    box.style.fontSize = `${size}px`;
    const ghost = el('div', 'rw-ghost', box);
    const front = el('div', 'rw-front', box);
    const spans = [];
    for (const l of lines) {
      el('span', '', el('span', 'ln', ghost), esc(l));
      spans.push(el('span', '', el('span', 'ln', front), esc(l)));
    }
    return { box, ghost, spans, size, lines };
  }
  /** Появление заголовка: строки выезжают из-под линейки, розовая форма садится на место */
  function regIn(tl, r, t0, { dx = 0.09, dy = -0.05, ease = E.outExpo, gap = 0.1, dur = 1.05 } = {}) {
    r.spans.forEach((s, i) => tl.add(t0 + i * gap, dur, (p) => { const v = tl.s(s); v.y = (1 - p) * r.size * 1.3; v.o = p > 0 ? 1 : 0; }, ease));
    tl.add(t0 - 0.05, dur + 0.5, (p) => { const v = tl.s(r.ghost); v.x = lerp(r.size * dx, 2, p); v.y = lerp(r.size * dy, -1, p); v.o = clamp(p * 4); }, E.outQuart);
  }
  /** Розовая форма без «съезда»: проявляется в конце и остаётся с лёгким сдвигом */
  function ghostLate(tl, r, t0, dx = 2, dy = -1) { tl.add(t0, 0.5, (p) => { const v = tl.s(r.ghost); v.o = p; v.x = dx; v.y = dy; }, E.outCubic); }
  /** Протяжка листа: каждая строка печатается слева направо, валик чуть тянет её за собой */
  function revealFeed(tl, r, t0, { gap = 0.16, dur = 1.1 } = {}) {
    r.spans.forEach((sp, i) => tl.add(t0 + i * gap, dur, (p) => { const v = tl.s(sp); v.o = p > 0 ? 1 : 0; v.clip = `inset(-0.2em ${((1 - p) * 100).toFixed(2)}% -0.25em 0)`; v.x = (1 - p) * -r.size * 0.12; }, E.outQuart));
    ghostLate(tl, r, t0 + dur + gap * r.spans.length);
  }
  /** Рассыпанный набор: литеры прилетают из своих мест и встают в строку (место — от зерна, кадры повторяемы) */
  function revealScatter(tl, r, t0, seed) {
    const rnd = rng(seed);
    r.spans.forEach((sp) => {
      const text = sp.textContent;
      sp.textContent = '';
      [...text].forEach((ch, j) => {
        const c = el('span', '', sp, ch === ' ' ? NB : esc(ch));
        c.style.display = 'inline-block';
        const dx = (rnd() - 0.5) * r.size * 2.4, dy = (rnd() - 0.6) * r.size * 1.6, dr = (rnd() - 0.5) * 70;
        tl.add(t0 + j * 0.035 + rnd() * 0.2, 1.05, (p) => { const v = tl.s(c); v.o = clamp(p * 3); v.x = dx * (1 - p); v.y = dy * (1 - p); v.r = dr * (1 - p); }, E.outQuart);
      });
    });
    ghostLate(tl, r, t0 + 1.6, -2, 1.5);
  }
  /** Строки с разных сторон: нечётные слева, чётные справа — набор «сходится» к центру листа */
  function revealSlide(tl, r, t0) {
    r.spans.forEach((sp, i) => tl.add(t0 + i * 0.14, 1.15, (p) => { const v = tl.s(sp); v.o = p > 0 ? 1 : 0; v.x = (1 - p) * (i % 2 ? 1 : -1) * W * 0.45; }, E.outExpo));
    ghostLate(tl, r, t0 + 1.2 + r.spans.length * 0.14);
  }
  /** Ракель: краска продавливается через сетку сверху вниз одним проходом по всему заголовку */
  function revealSqueegee(tl, r, t0, dur = 1.1) {
    r.spans.forEach((sp) => tl.s(sp));
    tl.add(t0, dur, (p) => { const v = tl.s(r.box); v.clip = `inset(-0.2em -0.2em ${((1 - p) * 100).toFixed(2)}% -0.2em)`; v.o = p > 0 ? 1 : 0; }, E.inOutCubic);
    tl.add(t0, dur + 0.3, (p) => { const v = tl.s(r.ghost); v.o = clamp(p * 2); v.x = 2; v.y = lerp(-r.size * 0.12, -1, p); }, E.outQuart);
  }
  /** Буквы-штампы: каждая литера прижимается с лёгким дотягом */
  function revealStamp(tl, node, t0) {
    const text = node.textContent;
    node.textContent = '';
    [...text].forEach((ch, j) => {
      const c = el('span', '', node, ch === ' ' ? NB : esc(ch));
      c.style.display = 'inline-block';
      tl.add(t0 + j * 0.06, 0.42, (p) => { const v = tl.s(c); v.o = clamp(p * 4); v.s = lerp(1.6, 1, p); v.y = (1 - p) * -10; }, E.stamp);
    });
  }
  /** Фон: розовая форма живёт — чуть «плавает», как несовмещение на тираже */
  function idleGhost(tl, r, from) { tl.loop(from, (e, k) => { const v = tl.s(r.ghost); v.ix = Math.sin(e * 1.1) * 1.6 * k; v.iy = Math.cos(e * 0.9) * 1.2 * k; }); }
  function idleFloat(tl, node, from, amp = 3, rot = 0, ph = 0) { tl.loop(from, (e, k) => { const v = tl.s(node); v.iy = Math.sin(e * 0.75 + ph) * amp * k; v.ir = Math.sin(e * 0.55 + ph) * rot * k; }); }
  function fadeUp(tl, node, t0, dur = 0.7, dist = 14) { tl.add(t0, dur, (p) => { const v = tl.s(node); v.o = p; v.y = (1 - p) * dist; }, E.outCubic); }
  function odometer(parent, n, size) {
    const box = el('div', 'rw-a rw-num', parent);
    box.style.fontSize = `${size}px`;
    const cols = [];
    num(n).split('').forEach((ch) => {
      if (!/\d/.test(ch)) { el('span', 'rw-sp', box); return; }
      const dg = el('span', 'rw-dg', box);
      cols.push({ col: el('span', '', dg, Array.from({ length: 20 }, (_, k) => `<i>${k % 10}</i>`).join('')), d: Number(ch) });
    });
    return { box, cols, size };
  }
  /** Счётчик станка: каждая цифра прокручивает полный круг и встаёт на место, старшие — первыми */
  function roll(tl, od, t0) {
    tl.add(t0, 0.25, (p) => { tl.s(od.box).o = p; }, E.outCubic);
    od.cols.forEach((c, i) => tl.add(t0 + i * 0.09, 1.9 + i * 0.05, (p) => { tl.s(c.col).y = -(p * (10 + c.d)) * od.size; }, E.outQuart));
  }
  function duo(parent, url, tint, letter) {
    const box = el('div', 'rw-a rw-duo', parent);
    box.style.setProperty('--tint', tint);
    const fallback = () => el('div', 'rw-init', box, esc(letter));
    if (url) {
      const img = el('img', '', box);
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.onerror = () => { img.remove(); fallback(); };
      img.src = url;
    } else fallback();
    return box;
  }
  const kicker = (parent, text) => el('div', 'rw-a rw-k', parent, esc(text));
  const still = { line: 0, lineFade: 0, lineAmp: 0, spokes: 0, colorize: 0, form: 1, alpha: 1, rot: 0 };

  // ---------- сцены (раскадровка — docs/rewind-2026.md, §3) ----------
  const SCENES = {
    intro: {
      surface: 'ink',
      build(sc, tl) {
        const P = pad(), tall = isTall();
        const k = at(kicker(sc, 'Nyao Music'), P, topY());
        const k2 = at(kicker(sc, 'Сезон 2026 · с 8 октября'), 0, topY());
        k2.style.left = 'auto'; k2.style.right = `${P}px`;
        const fit = fitLines('ТВОЙ ОТПЕЧАТОК', W - P * 2, tall ? H * 0.26 : H * 0.34, { max: tall ? 120 : 210, maxLines: 2 });
        const title = reg(sc, fit.size, fit.lines);
        const subY = H - P * 1.8 - 70;
        at(title.box, P - fit.size * 0.03, subY - 24 - fit.lines.length * fit.size * 0.94);
        const sub = at(el('div', 'rw-a rw-t', sc, 'Каждый, кто слушал музыку этой осенью, оставил свой рисунок. Его нарисовали твои часы, дни и сервисы.'), P, subY, Math.min(540, W - P * 2));
        tl.add(0.15, 0.8, (p) => { tl.s(k).o = p; tl.s(k2).o = p; }, E.outCubic);
        regIn(tl, title, 2.7, { gap: 0.14, dur: 1.2 });
        fadeUp(tl, sub, 3.5, 0.9, 18);
        idleGhost(tl, title, 4.4);
        return { read: 4.4 };
      },
      pose(tt) {
        const tall = isTall();
        return { ...still, x: W * (tall ? 0.5 : 0.7), y: H * (tall ? 0.36 : 0.43), R: Math.min(W, H) * (tall ? 0.32 : 0.29),
          line: seg(tt, 0.2, 1.1), lineAmp: E.inOutCubic(seg(tt, 0.6, 1.0)), lineFade: 1 - seg(tt, 1.8, 0.8),
          form: E.outQuart(seg(tt, 1.5, 2.3)), rot: tt * 0.04 };
      }
    },
    minutes: {
      surface: 'paper',
      build(sc, tl) {
        const P = pad(), tall = isTall();
        const top = topY();
        const k = at(kicker(sc, 'Ты слушал музыку'), P, top);
        const digits = num(data.minutes).length;
        const size = Math.floor(Math.min((tall ? W - P * 2 : W * 0.56) / (digits * 0.72), tall ? H * 0.18 : H * 0.3));
        const od = odometer(sc, data.minutes, size);
        const ny = top + 40 + (tall ? 0 : H * 0.04);
        at(od.box, P - size * 0.05, ny);
        const unit = at(el('div', 'rw-a rw-d', sc, esc(pl(data.minutes, 'минуту', 'минуты', 'минут'))), P, ny + size * 1.04);
        unit.style.fontSize = `${Math.round(size * 0.34)}px`;
        const days = Math.floor(data.minutes / 1440);
        const line = (days >= 1 ? `Это ${num(days)} ${pl(days, 'сутки', 'суток', 'суток')} без единой паузы. ` : '') + `${num(data.plays)} ${pl(data.plays, 'прослушивание', 'прослушивания', 'прослушиваний')}, ${num(data.tracksUnique)} ${pl(data.tracksUnique, 'разный трек', 'разных трека', 'разных треков')}.`;
        const note = at(el('div', 'rw-a rw-t', sc, esc(line)), P, ny + size * 1.04 + size * 0.34 + 18, Math.min(520, W - P * 2));
        tl.add(0.55, 0.6, (p) => { tl.s(k).o = p; }, E.outCubic);
        roll(tl, od, 0.75);
        tl.s(unit);
        revealStamp(tl, unit, 1.95);
        idleFloat(tl, od.box, 4.4, 2.5);
        fadeUp(tl, note, 2.6, 0.8);
        // месяцы печатаются полосами, как лист через валик
        const ms = (data.months || []).filter((m) => m.month >= SEASON_FROM);
        if (ms.length) {
          // шкала — не меньше «плотного месяца» (60 ч), чтобы 47 минут не выглядели рекордом
          const mx = Math.max(3600, ...ms.map((m) => m.minutes));
          const boxW = tall ? W - P * 2 : W * 0.62;
          const x0 = P;
          const rowH = Math.min(58, Math.max(30, H * 0.06));
          const y0 = H - P * 1.9 - ms.length * (rowH + 8);
          const peak = ms.reduce((a, b) => (b.minutes > a.minutes ? b : a));
          ms.forEach((m, i) => {
            const strip = at(el('div', 'rw-a rw-strip', sc), x0, y0 + i * (rowH + 10), boxW, rowH);
            const w = Math.max(0.2, m.minutes / mx);
            const bar = el('i', '', strip); bar.style.width = `${w * 100}%`;
            if (m === peak) bar.style.background = C.pink;
            el('span', '', strip, esc(MONTHS[Number(m.month.slice(5)) - 1]));
            const val = el('small', '', strip, `${num(m.minutes)} мин`);
            if (w > 0.7) { val.style.right = '0.8em'; val.style.color = C.paper; } else val.style.left = `calc(${(w * 100).toFixed(1)}% + .7em)`;
            tl.add(2.9 + i * 0.16, 0.9, (p) => { const v = tl.s(strip); v.clip = `inset(0 ${((1 - p) * 100).toFixed(2)}% 0 0)`; v.o = p > 0 ? 1 : 0; }, E.outQuart);
          });
        }
        return { read: 4.2 };
      },
      pose(tt) {
        const P = pad();
        // отпечаток уходит в угол и работает как штамп-марка; на телефоне — крупным оттиском в середине листа
        if (isTall()) { const R = W * 0.4; return { ...still, x: W - R * 0.5, y: H * 0.5, R, rot: tt * 0.08, alpha: 0.9 }; }
        const R = Math.min(W * 0.2, H * 0.3);
        return { ...still, x: W - P - R * 1.05, y: topY() + 40 + R * 0.95, R, rot: tt * 0.08, alpha: 0.9 };
      }
    },
    first: {
      surface: 'ink',
      build(sc, tl) {
        const P = pad(), tall = isTall();
        const f = data.first;
        const side = tall ? Math.min(W - P * 2, H * 0.4) : Math.min(H * 0.64, W * 0.4);
        const cx = tall ? (W - side) / 2 : P;
        const cy = tall ? P * 3 : (H - side) / 2;
        const cover = at(duo(sc, f.cover, C.lav, initial(f.title)), cx, cy, side, side);
        this._c = { x: cx + side / 2, y: cy + side / 2, r: side };
        const tx = tall ? P : cx + side + P * 1.4;
        const tw = tall ? W - P * 2 : W - tx - P;
        const ty = tall ? cy + side + P * 1.1 : cy + side * 0.3;
        const k = at(kicker(sc, 'С этого всё началось'), tx, ty);
        const date = new Date(f.at);
        const ssize = tall ? Math.min(118, W * 0.3) : Math.min(176, tw * 0.36);
        const stamp = at(el('div', 'rw-a rw-stamp', sc, `<span style="font-family:Unbounded,sans-serif;font-size:${Math.round(ssize * 0.15)}px;line-height:1.02;letter-spacing:-.02em"><span style="font-size:2em;display:block;margin-bottom:.12em">${date.getDate()}</span>${esc(MONTHS_GEN[date.getMonth()])}</span>`), tall ? W - P - ssize : cx + side - ssize * 0.5, tall ? cy + side - ssize * 0.55 : cy - ssize * 0.42, ssize, ssize);
        stamp.style.color = C.pink;
        const fit = fitLines(f.title, tw, tall ? H * 0.15 : side * 0.46, { max: tall ? 64 : 124, maxLines: 3 });
        const title = reg(sc, fit.size, fit.lines);
        at(title.box, tx - fit.size * 0.02, ty + 34);
        const art = at(el('div', 'rw-a rw-t', sc, esc(f.artist)), tx, ty + 34 + fit.lines.length * fit.size * 0.94 + 14, tw);
        // обложка проявляется из точки, в которую сжался отпечаток
        tl.add(0.35, 1.4, (p) => { tl.s(cover).clip = p >= 1 ? 'none' : cookie(p * 1.5); }, E.inOutCubic);
        tl.add(0.35, 7, (p) => { tl.s(cover).s = 1.07 - 0.07 * p; }, E.outCubic);
        tl.add(1.3, 0.6, (p) => { tl.s(k).o = p; }, E.outCubic);
        revealFeed(tl, title, 1.45);
        fadeUp(tl, art, 2.1, 0.7, 12);
        tl.add(2.5, 0.42, (p) => { const v = tl.s(stamp); v.o = clamp(p * 4); v.s = lerp(1.6, 1, p); v.r = lerp(-18, -7, p); }, E.stamp);
        idleFloat(tl, stamp, 3.2, 2, 2.2);
        return { read: 3.2 };
      },
      pose(tt) {
        const c = this._c || { x: W / 2, y: H / 2, r: 200 };
        // отпечаток сжимается в точку и сам становится маской обложки
        return { ...still, x: c.x, y: c.y, R: lerp(c.r * 0.3, c.r * 0.05, E.inOutCubic(seg(tt, 0, 0.9))), rot: tt * 0.3, alpha: 1 - seg(tt, 0.7, 0.6) };
      }
    },
    artist: {
      surface: 'paper',
      build(sc, tl) {
        const P = pad(), tall = isTall();
        const a = data.topArtists[0];
        const top = topY();
        const k = at(kicker(sc, 'Чаще всех у тебя играл'), P, top);
        const cs = tall ? Math.min(W * 0.6, H * 0.33) : Math.min(H * 0.6, W * 0.33);
        const ccx = tall ? W - P - cs * 0.95 : W - P - cs * 1.08;
        const ccy = tall ? H - topY() - cs * 1.05 - H * 0.07 : H * 0.53 - cs * 0.5;
        const cookie = at(duo(sc, a.cover, C.pink, initial(a.name)), ccx, ccy, cs, cs);
        cookie.style.clipPath = COOKIE;
        this._c = { x: ccx + cs / 2, y: ccy + cs / 2, r: cs };
        const nameW = tall ? W - P * 2 : ccx + cs / 2 - cs * 0.74 - P - 16;
        const rest0 = data.topArtists.slice(1, 5).length;
        const zoneTop = top + 40, zoneBottom = tall ? ccy - 24 : H - P * 1.8 - rest0 * 38 - 30;
        const fit = fitLines(a.name.toUpperCase(), nameW, Math.min(zoneBottom - zoneTop, tall ? H * 0.3 : H * 0.5), { max: tall ? 130 : 260, maxLines: 3 });
        const name = reg(sc, fit.size, fit.lines);
        const nameH = fit.lines.length * fit.size * 0.94;
        // имя стоит в оптическом центре своей зоны (чуть выше середины), а не прилипает к верху
        at(name.box, P - fit.size * 0.04, tall ? zoneTop : zoneTop + Math.max(0, (zoneBottom - zoneTop - nameH) * 0.42));
        name.box.style.zIndex = 2;

        const m = a.minutes;
        const ss = Math.min(150, cs * 0.42);
        const stamp = at(el('div', 'rw-a rw-stamp', sc, `<div style="line-height:1.1"><div style="font-size:${Math.round(ss * 0.22)}px;font-family:Unbounded,sans-serif">${num(m)}</div><div style="font-size:${Math.round(ss * 0.1)}px">${pl(m, 'минута', 'минуты', 'минут')}<br>вместе</div></div>`), ccx + cs * 0.66 - ss / 2, ccy - ss * 0.3, ss, ss);
        stamp.style.background = C.paper; stamp.style.zIndex = 3;
        const rest = data.topArtists.slice(1, 5);
        const listY = tall ? zoneTop + nameH + 24 : H - P * 1.8 - rest.length * 38;
        const list = at(el('div', 'rw-a', sc), P, listY, tall ? W - P * 2 : Math.min(440, W * 0.36));
        list.style.fontSize = 'clamp(15px, 2.3vmin, 21px)';
        const rows = rest.map((x, i) => el('div', 'rw-row', list, `<em>${i + 2}</em><b>${esc(x.name)}</b><small>${num(x.minutes)} мин</small>`));
        rows.forEach((r) => { r.style.padding = '5px 0'; });
        // подготовка: подзаголовок и пауза; событие: тяжёлый набор имени с предвосхищением
        tl.add(0.6, 0.6, (p) => { tl.s(k).o = p; }, E.outCubic);
        regIn(tl, name, 1.6, { dx: 0.1, dy: 0.05, ease: E.heavy, gap: 0.12, dur: 1.2 });
        tl.add(2.3, 1.4, (p) => { const v = tl.s(cookie); v.o = clamp(p * 2); v.s = lerp(0.86, 1, p); }, E.outExpo);
        tl.add(2.3, 40, (p) => { tl.s(cookie).r = p * 40 * 4; }, (p) => p);
        tl.add(3.3, 0.45, (p) => { const v = tl.s(stamp); v.o = clamp(p * 4); v.s = lerp(1.7, 1, p); v.r = lerp(14, -8, p); }, E.stamp);
        rows.forEach((r, i) => tl.add(3.5 + i * 0.09, 0.7, (p) => { const v = tl.s(r); v.o = p; v.x = (1 - p) * 24; }, E.outCubic));
        idleGhost(tl, name, 4.3);
        idleFloat(tl, stamp, 4.3, 2.5, 2.5, 1);
        return { read: 4.3 };
      },
      pose(tt) {
        const c = this._c || { x: W / 2, y: H / 2, r: 300 };
        // кольца вокруг портрета — тот же отпечаток, тише
        return { ...still, x: c.x, y: c.y, R: c.r * lerp(0.4, 0.7, E.outExpo(seg(tt, 1.9, 1.6))), rot: -tt * 0.05, alpha: 0.75 };
      }
    },
    tracks: {
      surface: 'ink',
      build(sc, tl) {
        const P = pad(), tall = isTall();
        const list = data.topTracks.slice(0, 5);
        const tp = list[0];
        const top = topY();
        const k = at(kicker(sc, 'Трек сезона'), P, top);
        const cs = tall ? Math.min(W * 0.48, H * 0.26) : Math.min(H * 0.5, W * 0.28);
        const px = tall ? W - P - cs * 1.08 : W - P - cs * 1.3;
        const py = tall ? top + 30 : H * 0.5 - cs * 0.6;
        const r = rng(hashStr(tp.title));
        const tints = [C.lav, C.sun, C.pink, C.lav, C.sun];
        const pile = list.slice().reverse().map((x, i) => {
          const c = at(duo(sc, x.cover, tints[i % 5], initial(x.title)), px, py, cs, cs);
          c.style.boxShadow = '0 18px 40px rgba(0,0,0,.4)';
          return { c, rot: (r() - 0.5) * 16, dx: (r() - 0.5) * cs * 0.24, dy: (r() - 0.5) * cs * 0.18, topmost: i === list.length - 1 };
        });
        const tw = tall ? W - P * 2 : W - P * 2 - cs * 1.55;
        const listTop = H - P * 1.8 - (list.length - 1) * 38;
        const fit = fitLines(tp.title, tw, tall ? H * 0.24 : H * 0.36, { max: tall ? 96 : 170, maxLines: 4 });
        const tH = fit.lines.length * fit.size * 0.94 + 50;
        const ty = tall ? py + cs * 1.22 : Math.max(top + 40, top + 40 + (listTop - 40 - top - 40 - tH) * 0.42);
        const title = reg(sc, fit.size, fit.lines);
        at(title.box, P - fit.size * 0.03, ty);
        const meta = at(el('div', 'rw-a rw-t', sc, `${esc(tp.artist)} · <b style="color:${C.sun}">${num(tp.plays)} ${pl(tp.plays, 'раз', 'раза', 'раз')}</b>`), P, ty + fit.lines.length * fit.size * 0.94 + 16, tw);
        const ix = at(el('div', 'rw-a', sc), P, H - P * 1.8 - (list.length - 1) * 38, Math.min(500, tw));
        ix.style.fontSize = 'clamp(15px, 2.2vmin, 20px)';
        const rows = list.slice(1).map((x, i) => el('div', 'rw-row', ix, `<em>${i + 2}</em><b>${esc(x.title)} — ${esc(x.artist)}</b><small>${num(x.plays)}</small>`));
        rows.forEach((rw) => { rw.style.padding = '5px 0'; });
        tl.add(0.5, 0.6, (p) => { tl.s(k).o = p; }, E.outCubic);
        // пачка пробных оттисков: каждый прилетает со своей инерцией и ложится под своим углом
        pile.forEach((o, i) => tl.add(0.55 + i * 0.15, 1.05, (p) => {
          const v = tl.s(o.c);
          v.x = lerp(W * 0.55, o.topmost ? 0 : o.dx, p);
          v.y = lerp(-H * 0.1, o.topmost ? 0 : o.dy, p);
          v.o = p > 0 ? 1 : 0;
        }, E.outQuart));
        pile.forEach((o, i) => tl.add(0.55 + i * 0.15, 1.2, (p) => { tl.s(o.c).r = lerp(30, o.topmost ? -3 : o.rot, p); }, E.stamp));
        revealScatter(tl, title, 1.5, hashStr(tp.title));
        fadeUp(tl, meta, 2.5, 0.7, 12);
        pile.forEach((o, i) => idleFloat(tl, o.c, 3.6, o.topmost ? 5 : 2.5, o.topmost ? 1.4 : 0.8, i * 0.9));
        rows.forEach((rw, i) => tl.add(2.8 + i * 0.09, 0.7, (p) => { const v = tl.s(rw); v.o = p; v.x = (1 - p) * 24; }, E.outCubic));
        return { read: 3.7 };
      },
      pose(tt) {
        const m = Math.min(W, H);
        return { ...still, x: isTall() ? W * 0.1 : W * 0.06, y: H * 0.97, R: m * 0.4, rot: tt * 0.03, alpha: 0.14 };
      }
    },
    hours: {
      surface: 'paper',
      build(sc, tl) {
        const P = pad(), tall = isTall();
        const type = listenerType(data.topHour);
        const k = at(kicker(sc, 'Как ты слушаешь'), P, topY());
        const tw = tall ? W - P * 2 : W * 0.4;
        const fit = fitLines(`ТЫ — ${type.title.toUpperCase()}`, tw, tall ? H * 0.2 : H * 0.4, { max: tall ? 100 : 150, maxLines: 3 });
        const ty = tall ? H - P * 1.8 - fit.lines.length * fit.size - 64 : H * 0.5 - (fit.lines.length * fit.size) / 2 - 20;
        const title = reg(sc, fit.size, fit.lines);
        at(title.box, P - fit.size * 0.03, ty);
        const h = data.topHour;
        const span = `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`;
        const note = at(el('div', 'rw-a rw-t', sc, `${esc(type.note)}. Пик — <b>${span}</b>.`), P, ty + fit.lines.length * fit.size * 0.94 + 18, tw);
        // подписи часов вокруг циферблата
        const pz = this.pose(0);
        const labels = [0, 6, 12, 18].map((hr) => {
          const a = -Math.PI / 2 + (hr / 24) * Math.PI * 2;
          return at(el('div', 'rw-a rw-k', sc, String(hr).padStart(2, '0')), pz.x + Math.cos(a) * pz.R * 1.17 - 11, pz.y + Math.sin(a) * pz.R * 1.17 - 8);
        });
        tl.add(0.5, 0.6, (p) => { tl.s(k).o = p; }, E.outCubic);
        labels.forEach((lb, i) => tl.add(0.8 + i * 0.55, 0.5, (p) => { tl.s(lb).o = p; }, E.outCubic));
        revealSlide(tl, title, 2.6);
        fadeUp(tl, note, 3.5, 0.7, 12);
        return { read: 4.2 };
      },
      pose(tt) {
        const tall = isTall(), m = Math.min(W, H);
        return { ...still, x: tall ? W * 0.5 : W * 0.73, y: tall ? H * 0.34 : H * 0.53, R: m * (tall ? 0.29 : 0.31), spokes: seg(tt, 0.6, 2.2), peakPulse: seg(tt, 3, 1) };
      }
    },
    sources: {
      surface: 'ink',
      build(sc, tl) {
        const P = pad(), tall = isTall();
        const entries = Object.entries(data.sources).filter(([, m]) => m > 0).sort((a, b) => b[1] - a[1]);
        const total = entries.reduce((a, [, m]) => a + m, 0) || 1;
        const lead = (SRC[entries[0][0]] || [entries[0][0]])[0];
        const top = topY();
        const k = at(kicker(sc, 'Откуда музыка'), P, top);
        const tw = tall ? W - P * 2 : W * 0.44;
        const fit = fitLines(lead.toUpperCase(), tw, tall ? H * 0.13 : H * 0.24, { max: tall ? 80 : 120, maxLines: 2 });
        const title = reg(sc, fit.size, fit.lines);
        at(title.box, P - fit.size * 0.03, top + 40);
        const share = Math.round((entries[0][1] / total) * 100);
        const by = top + 40 + fit.lines.length * fit.size * 0.94;
        const sub = at(el('div', 'rw-a rw-t', sc, `${share}% всей музыки сезона. Остальное — так:`), P, by + 14, tw);
        const legend = at(el('div', 'rw-a', sc), P, by + 60, Math.min(420, tw));
        legend.style.fontSize = 'clamp(15px, 2.3vmin, 20px)';
        const rows = entries.map(([key, m]) => el('div', 'rw-row', legend, `<span class="rw-chip" style="--c:${(SRC[key] || [key, C.lav])[1]}"></span><b>${esc((SRC[key] || [key])[0])}</b><small>${Math.round((m / total) * 100)}%</small>`));
        rows.forEach((r) => { r.style.padding = '7px 0'; r.style.borderBottom = '1px solid rgba(239,232,220,.16)'; });
        // серия и дни — набором, без карточек
        const fx = tall ? P : W * 0.5 + P * 0.5;
        const fsz = Math.round(tall ? Math.min(54, W * 0.12) : Math.min(88, H * 0.1));
        const facts = at(el('div', 'rw-a', sc), fx, H - P * 1.8 - fsz - 60, tall ? W - P * 2 : W * 0.5 - P * 1.5);
        facts.style.display = 'flex'; facts.style.gap = '6vmin';
        const fact = (n, label) => el('div', '', facts, `<div class="rw-num" style="font-size:${fsz}px">${num(n)}</div><div class="rw-t" style="margin-top:6px;opacity:.75;max-width:14em">${esc(label)}</div>`);
        const f1 = fact(data.longestStreak, `${pl(data.longestStreak, 'день', 'дня', 'дней')} подряд — самая длинная серия`);
        const f2 = fact(data.activeDays, `${pl(data.activeDays, 'день', 'дня', 'дней')} с музыкой за сезон`);
        tl.add(0.5, 0.6, (p) => { tl.s(k).o = p; }, E.outCubic);
        revealSqueegee(tl, title, 0.75);
        tl.add(1.5, 0.6, (p) => { tl.s(sub).o = p; }, E.outCubic);
        idleFloat(tl, f1, 4.4, 2.5, 0, 0);
        idleFloat(tl, f2, 4.4, 2.5, 0, 1.4);
        rows.forEach((r, i) => tl.add(1.6 + i * 0.22, 0.7, (p) => { const v = tl.s(r); v.o = p; v.x = (1 - p) * 20; }, E.outCubic));
        [f1, f2].forEach((f, i) => tl.add(3 + i * 0.18, 0.9, (p) => { const v = tl.s(f); v.o = p; v.y = (1 - p) * 26; }, E.outExpo));
        return { read: 3.9 };
      },
      pose(tt) {
        const tall = isTall(), m = Math.min(W, H);
        // кольца перекрашиваются изнутри наружу — по долям сервисов
        return { ...still, x: tall ? W * 0.66 : W * 0.74, y: tall ? H * 0.62 : H * 0.42, R: m * (tall ? 0.2 : 0.27), rot: tt * 0.05, colorize: seg(tt, 1.6, 2.4) };
      }
    },
    final: {
      surface: 'paper',
      build(sc, tl) {
        const P = pad(), tall = isTall();
        const a = data.topArtists && data.topArtists[0];
        const tr = data.topTracks && data.topTracks[0];
        const type = listenerType(data.topHour);
        const pz = this.pose(10);
        const x0 = tall ? P : W * 0.555;
        const cw = tall ? W - P * 2 : W * 0.445 - P;
        const k = kicker(sc, 'Отпечаток сезона 2026');
        // число — главный набор постера, почти во всю колонку
        const osz = Math.floor(Math.min((cw + P * 0.4) / (num(data.minutes).length * 0.72), tall ? H * 0.11 : H * 0.24));
        const rowsData = [['Исполнитель сезона', a && a.name], ['Трек сезона', tr && `${tr.title} — ${tr.artist}`], ['Ты', type && type.title], ['Самая длинная серия', `${num(data.longestStreak)} ${pl(data.longestStreak, 'день', 'дня', 'дней')} подряд`]].filter(([, v]) => v);
        const rowH = tall ? 54 : Math.min(74, H * 0.08);
        const colH = osz * 1.04 + 30 + rowsData.length * rowH;
        const y0 = tall ? H - P * 1.8 - 56 - colH - 16 : Math.max(topY() + 40, (H - 56 - P * 1.8 - colH) * 0.5 + 10);
        const od = odometer(sc, data.minutes, osz);
        at(od.box, x0 - osz * 0.05, y0);
        // на телефоне подпись — над числом: верх листа занят оттиском
        at(k, x0, y0 - 26);
        const unit = at(el('div', 'rw-a rw-k', sc, 'минут музыки'), x0, y0 + osz * 1.04);
        const wrap = at(el('div', 'rw-a', sc), x0, y0 + osz * 1.04 + 30, cw);
        const rows = rowsData.map(([kk, v]) => {
          const r = el('div', '', wrap, `<div class="rw-k" style="opacity:.6;font-size:11px">${esc(kk)}</div><div style="font-family:Unbounded,sans-serif;font-weight:600;font-size:${tall ? 16 : Math.round(Math.min(24, H * 0.026))}px;line-height:1.15;letter-spacing:-.02em;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:5px">${esc(v)}</div>`);
          r.style.borderTop = '1.5px solid #16121d';
          r.style.padding = '9px 0 12px';
          return r;
        });
        // штамп с ником на краю оттиска
        const ss = tall ? 92 : Math.min(140, H * 0.16);
        const who = nick() || 'Nyao';
        const stamp = at(el('div', 'rw-a rw-stamp', sc, `<div style="font-size:${Math.round(ss * 0.12)}px;line-height:1.15;padding:0 8px">${esc(who)}<br><span style="font-family:Unbounded,sans-serif;font-size:1.9em">2026</span></div>`), pz.x + pz.R * Math.cos(tall ? 0.45 : -0.6) * 0.86 - ss / 2, pz.y + pz.R * Math.sin(tall ? 0.45 : -0.6) * 0.86 - ss / 2, ss, ss);
        stamp.style.color = C.pink;
        stamp.style.background = C.paper;
        const btns = at(el('div', 'rw-a rw-btns', sc), x0, H - P * 1.8 - 48, cw);
        el('button', `rw-btn${tall ? ' sm' : ''}`, btns, 'Сохранить постер').dataset.rw = 'save';
        el('button', `rw-btn ghost${tall ? ' sm' : ''}`, btns, 'Ещё раз').dataset.rw = 'again';
        el('button', `rw-btn ghost${tall ? ' sm' : ''}`, btns, 'Закрыть').dataset.rw = 'close';
        // сначала только оттиск: текст ждёт удара пресса (2,6 с)
        const T = 3.1;
        tl.add(T, 0.6, (p) => { tl.s(k).o = p; }, E.outCubic);
        roll(tl, od, T + 0.15);
        tl.s(unit); revealStamp(tl, unit, T + 1.1);
        // строки печатаются по одной: линейка проходит, затем текст
        rows.forEach((r, i) => tl.add(T + 1.3 + i * 0.14, 0.8, (p) => { const v = tl.s(r); v.clip = `inset(0 ${((1 - p) * 100).toFixed(2)}% 0 0)`; v.o = p > 0 ? 1 : 0; }, E.outQuart));
        tl.add(2.6, 0.45, (p) => { const v = tl.s(stamp); v.o = clamp(p * 4); v.s = lerp(1.8, 1, p); v.r = lerp(12, -9, p); }, E.stamp);
        fadeUp(tl, btns, T + 2.1, 0.7, 12);
        idleFloat(tl, stamp, T + 2.6, 2, 2.5);
        return { read: T + 2.6, final: true };
      },
      pose(tt) {
        const tall = isTall(), m = Math.min(W, H);
        // оттиск больше листа: режется краем, как настоящий постер
        const R0 = tall ? W * 0.46 : m * 0.52;
        const x = tall ? W * 0.42 : R0 * 0.56, y = tall ? topY() + R0 * 0.72 : H * 0.54;
        // кульминация: прежний оттиск снимается к центру, новый печатается кольцо за кольцом сразу в цвете,
        // затем удар пресса — лёгкий дожим, розовая форма совмещается, по краю разлетаются брызги краски
        const form = tt < 0.95 ? 1 - E.inOutCubic(seg(tt, 0.05, 0.85)) : E.outQuart(seg(tt, 0.95, 1.55));
        const press = seg(tt, 2.5, 0.55);
        const R = R0 * (tt < 2.5 ? lerp(1, 1.045, seg(tt, 1.6, 0.9)) : lerp(1.045, 1, E.stamp(press)));
        const reg = E.outQuart(seg(tt, 2.5, 1.3));
        return { ...still, x, y, R, rot: tt * 0.03, form, colorize: form,
          ghostA: 0.85 * seg(tt, 0.95, 0.5) * (1 - 0.65 * reg), gx: lerp(R0 * 0.06, 2.5, reg), gy: lerp(-R0 * 0.04, -1.5, reg),
          specks: tt > 2.5 ? seg(tt, 2.5, 1.4) : 0, keep: ['form', 'colorize', 'R'] };
      }
    }
  };

  // ---------- воспроизведение ----------
  function size() {
    W = root.clientWidth; H = root.clientHeight;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function show(n, { keepT = false, instant = false } = {}) {
    const from = cur;
    idx = clamp(n, 0, scenes.length - 1);
    const id = scenes[idx];
    const def = SCENES[id];
    if (from && !instant) {
      prevPose = posed(from, t);
      from.el.classList.add('leaving');
      const old = from.el;
      setTimeout(() => old.remove(), 450);
    } else {
      if (from) from.el.remove();
      prevPose = null;
    }
    if (!keepT) t = 0;
    const sc = el('div', `rw-scene ${def.surface}`, null);
    root.insertBefore(sc, ui);
    // новый фон раскрывается кругом из центра отпечатка — общий элемент ведёт переход
    const bg = el('div', `rw-bg ${def.surface}`, null);
    root.insertBefore(bg, canvas);
    if (instant) { bgLayers.forEach((b) => b.remove()); bgLayers = []; }
    bgLayers.push(bg);
    const tl = new Timeline();
    const meta = def.build.call(def, sc, tl) || {};
    const walk = document.createTreeWalker(sc, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.parentElement && n.parentElement.closest('.rw-t, .rw-row, .rw-k, .rw-stamp')) n.nodeValue = typo(n.nodeValue);
    root.dataset.scene = id;
    cur = { id, def, el: sc, tl, bg, read: meta.read || tl.dur, final: !!meta.final, origin: prevPose ? { x: prevPose.x, y: prevPose.y } : { x: W / 2, y: H / 2 }, instant: instant || !from };
    root.dataset.surface = def.surface;
    if (reduce() && !keepT) t = cur.read;
    renderSegments();
    frameOnce();
    kick();
  }
  function posed(c, tt) {
    const base = c.def.pose.call(c.def, tt);
    if (!prevPose || c.instant || c !== cur) return base;
    const k = reduce() ? 1 : E.inOutCubic(seg(tt, 0, 0.95));
    if (k >= 1) return base;
    const out = { ...base };
    for (const key of ['x', 'y', 'R', 'alpha', 'rot', 'form', 'colorize', 'spokes']) if (!(base.keep && base.keep.includes(key))) out[key] = lerp(prevPose[key] ?? base[key], base[key], k);
    return out;
  }
  function total(c) { return c.final ? Infinity : Math.max(c.tl.dur > 20 ? c.read : c.tl.dur, c.read) + HOLD; }
  function frameOnce() {
    if (!cur) return;
    const diag = Math.hypot(W, H);
    const k = cur.instant || reduce() ? 1 : E.inOutCubic(seg(t, 0, 0.85));
    cur.bg.style.clipPath = k >= 1 ? 'none' : `circle(${(k * diag).toFixed(1)}px at ${cur.origin.x.toFixed(1)}px ${cur.origin.y.toFixed(1)}px)`;
    if (k >= 1) while (bgLayers.length > 1) bgLayers.shift().remove();
    cur.tl.seek(reduce() ? Math.max(t, cur.read) : t);
    const p = posed(cur, reduce() ? Math.max(t, cur.read) : t);
    // глубина: оттиск и набор чуть расходятся вслед за курсором
    const calm = reduce();
    par.x += ((calm ? 0 : par.tx) - par.x) * 0.06;
    par.y += ((calm ? 0 : par.ty) - par.y) * 0.06;
    cur.el.style.translate = `${(par.x * 7).toFixed(2)}px ${(par.y * 5).toFixed(2)}px`;
    g.clearRect(0, 0, W, H);
    print.draw(g, { ...p, x: p.x - par.x * 16, y: p.y - par.y * 11, R: p.R * (1 + (calm ? 0 : level) * 0.02), W, surface: cur.def.surface,
      pulse: calm ? 0 : level, breath: calm ? 0 : 1, time: performance.now() / 1000 });
    ui.querySelectorAll('.rw-seg b').forEach((b, i) => { b.style.width = `${i < idx ? 100 : i > idx ? 0 : cur.final ? 100 : clamp(t / total(cur)) * 100}%`; });
  }
  function readLevel() {
    if (!tap) return 0;
    tap.node.getByteTimeDomainData(tap.buf);
    let s = 0;
    for (let i = 0; i < tap.buf.length; i += 4) { const v = (tap.buf[i] - 128) / 128; s += v * v; }
    return Math.min(1, Math.sqrt(s / (tap.buf.length / 4)) * 3.2);
  }
  function loop(now) {
    raf = 0;
    if (!root || !cur) return;
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    level += (readLevel() - level) * 0.12;
    if (playing && !held && !scrub) {
      t += dt;
      if (t >= total(cur) && idx < scenes.length - 1) { show(idx + 1); return; }
    }
    // зерно бумаги дрожит раз в три кадра — как печать, а не как видеошум
    if (!reduce() && ++frame % 3 === 0) grain.style.transform = `translate(${((frame * 37) % 20) - 10}px,${((frame * 53) % 20) - 10}px)`;
    frameOnce();
    // продолжаем тот же цикл без сброса отметки времени (kick её обнуляет — только для старта с места)
    if (playing || scrub || held || level > 0.01 || t < cur.tl.dur + 1) raf = requestAnimationFrame(loop);
  }
  function kick() { if (!raf && root) { last = 0; raf = requestAnimationFrame(loop); } }
  function renderSegments() {
    const bar = ui.querySelector('.rw-segs');
    if (bar.childElementCount !== scenes.length) bar.innerHTML = scenes.map((s, i) => `<button class="rw-seg" data-seg="${i}" aria-label="Сцена ${i + 1} из ${scenes.length}"><i><b></b></i></button>`).join('');
  }

  // ---------- постер 1080×1920: целиком на canvas, без обложек (чужие картинки не отдают пиксели) ----------
  function drawPoster() {
    const cw = 1080, ch = 1920;
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const x = cv.getContext('2d');
    x.fillStyle = C.paper; x.fillRect(0, 0, cw, ch);
    const r = rng(hashStr(`${nick()}|${data.minutes}`));
    x.fillStyle = 'rgba(22,18,29,.06)';
    for (let i = 0; i < 26000; i++) x.fillRect(r() * cw, r() * ch, 1.4, 1.4);
    print.draw(x, { ...still, x: cw / 2, y: 700, R: 430, W: cw, colorize: 1, surface: 'paper', pulse: 0, time: 0 });
    const fitFont = (text, maxW, max, w = 700, fam = 'Unbounded', min = 20) => { let s = max; x.font = `${w} ${s}px ${fam}`; while (s > min && x.measureText(text).width > maxW) { s -= 2; x.font = `${w} ${s}px ${fam}`; } return s; };
    x.fillStyle = C.ink; x.textBaseline = 'alphabetic';
    x.font = '600 30px Onest'; x.fillText('NYAO MUSIC · ОТПЕЧАТОК 2026', 80, 120);
    const who = nick(); if (who) { x.textAlign = 'right'; x.fillText(who, cw - 80, 120); x.textAlign = 'left'; }
    const mins = num(data.minutes);
    fitFont(mins, cw - 170, 230);
    x.globalCompositeOperation = 'multiply'; x.fillStyle = C.pink; x.fillText(mins, 88, 1356 - 5);
    x.fillStyle = C.ink; x.fillText(mins, 80, 1356); x.globalCompositeOperation = 'source-over';
    x.font = '600 38px Onest'; x.fillText('минут музыки за сезон', 80, 1416);
    const a = data.topArtists && data.topArtists[0], tr = data.topTracks && data.topTracks[0], type = listenerType(data.topHour);
    let y = 1520;
    for (const [k, v] of [['Исполнитель', a && a.name], ['Трек', tr && `${tr.title} — ${tr.artist}`], ['Ты', type && type.title]]) {
      if (!v) continue;
      x.fillStyle = 'rgba(22,18,29,.3)'; x.fillRect(80, y - 52, cw - 160, 2);
      x.fillStyle = C.ink; x.font = '500 30px Onest'; x.fillText(k, 80, y);
      const maxW = cw - 160 - 260;
      fitFont(v, maxW, 42, 700, 'Unbounded', 26);
      let shown = v;
      while (shown.length > 2 && x.measureText(shown).width > maxW) shown = shown.slice(0, -2).trimEnd() + '…';
      x.fillText(shown, 340, y);
      y += 96;
    }
    x.font = '600 28px Onest'; x.fillText('music.withnyao.app', 80, ch - 90);
    return cv;
  }
  async function savePoster() {
    const blob = await new Promise((res) => drawPoster().toBlob(res, 'image/png'));
    const url = URL.createObjectURL(blob);
    const link = el('a', '', document.body);
    link.href = url; link.download = 'nyao-otpechatok-2026.png';
    link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  // ---------- управление ----------
  function go(n) {
    if (!scenes.length) return;
    if (n < 0) { t = 0; frameOnce(); kick(); return; }
    if (n >= scenes.length) return;
    playing = true;
    show(n);
  }
  function onKey(e) {
    if (!root) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(idx + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(idx - 1); }
    else if (e.key === ' ') { e.preventDefault(); playing = !playing; kick(); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
  }
  function onDown(e) {
    if (e.target.closest('button') || !cur) return;
    down = { x: e.clientX, t0: t, at: performance.now() };
    held = true;
  }
  function onMove(e) {
    if (root && W) { par.tx = clamp((e.clientX / W) * 2 - 1, -1, 1); par.ty = clamp((e.clientY / H) * 2 - 1, -1, 1); }
    if (!down) return;
    const dx = e.clientX - down.x;
    if (!scrub && Math.abs(dx) > 10) scrub = true;
    // перемотка сцены жестом: таймлайн детерминирован, поэтому кадр всегда честный
    if (scrub) {
      const span = Math.max(cur.tl.dur > 20 ? cur.read : cur.tl.dur, cur.read) + 1;
      t = clamp(down.t0 + (dx / W) * span * 1.4, 0, span);
      frameOnce();
    }
  }
  function onUp(e) {
    if (!down) return;
    const wasScrub = scrub, long = performance.now() - down.at > 320;
    held = false; scrub = false; down = null;
    if (!wasScrub && !long && !e.target.closest('button')) go(e.clientX < W / 3 ? idx - 1 : idx + 1);
    kick();
  }
  function onClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.seg) return go(Number(b.dataset.seg));
    if (b.dataset.rw === 'close') return close();
    if (b.dataset.rw === 'again') return go(0);
    if (b.dataset.rw === 'save') savePoster().catch(() => {});
  }
  async function open() {
    if (root) return;
    root = el('div', 'rw', document.body);
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Итоги Nyao — отпечаток 2026');
    canvas = el('canvas', 'rw-fp', root);
    g = canvas.getContext('2d');
    grain = el('div', 'rw-grain', root);
    ui = el('div', 'rw-ui', root, '<div class="rw-segs" style="flex:1;display:flex;gap:6px"></div><button class="rw-x" data-rw="close" aria-label="Закрыть"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>');
    el('div', 'rw-help', root, 'тап — дальше · удержание — пауза · протяни — перемотка · Esc');
    el('div', 'rw-brand', root, 'Nyao Music · Отпечаток 2026');
    const loading = el('div', 'rw-loading', root, 'Печатаем отпечаток…');
    requestAnimationFrame(() => root && root.classList.add('open'));
    grain.style.backgroundImage = `url(${grainTile()})`;
    root.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    root.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey, true);
    let d;
    try {
      [d] = await Promise.all([api.stats('year'), document.fonts ? Promise.all([document.fonts.load('700 100px Unbounded'), document.fonts.load('600 16px Onest')]).catch(() => {}) : null]);
    } catch (e) {
      if (root) loading.textContent = `Не получилось собрать итоги: ${e.message || e}`;
      return;
    }
    if (!root) return;
    data = d;
    scenes = sceneList(data);
    if (!scenes.length) { loading.textContent = 'За сезон пока мало музыки — включи что-нибудь любимое, и отпечаток проявится'; return; }
    loading.remove();
    print = new Print(data, hashStr(`${nick()}|${data.minutes}|${data.plays}`));
    const an = analyser && analyser();
    if (an) tap = { node: an, buf: new Uint8Array(an.fftSize) };
    size();
    ro = new ResizeObserver(() => { if (!root || !cur) return; const keep = t; size(); show(idx, { keepT: true, instant: true }); t = keep; frameOnce(); });
    ro.observe(root);
    playing = true; t = 0; idx = 0; cur = null; prevPose = null;
    show(0);
  }
  function close() {
    if (!root) return;
    cancelAnimationFrame(raf); raf = 0;
    if (ro) ro.disconnect();
    ro = null;
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    const node = root;
    root = null; cur = null; prevPose = null; bgLayers = []; tap = null; scenes = []; data = null; print = null; down = null; held = false; scrub = false; level = 0;
    node.classList.remove('open');
    setTimeout(() => node.remove(), 380);
  }
  /** Для проверки кадров: сцена n в момент tt, без автопроигрывания */
  function debugSeek(n, tt) {
    if (!root || !scenes.length) return;
    playing = false;
    if (n !== idx) show(n);
    t = tt;
    frameOnce();
  }
  function play(on = true) { playing = on; kick(); }
  return { open, close, debugSeek, play, poster: () => drawPoster(), get isOpen() { return !!root; }, get scenes() { return scenes.slice(); }, get state() { return { idx, t: +t.toFixed(2), playing, held, scrub, raf: !!raf }; } };
}

/** Тайл зерна 192×192: рисуется один раз, дальше только сдвигается */
function grainTile() {
  const c = document.createElement('canvas');
  c.width = c.height = 192;
  const x = c.getContext('2d');
  const r = rng(7);
  const img = x.createImageData(192, 192);
  for (let i = 0; i < img.data.length; i += 4) { const v = r() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = r() < 0.5 ? 70 : 0; }
  x.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}
