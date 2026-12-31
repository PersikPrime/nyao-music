import { accountPage, accountDialog } from './account.js';
import { playlistMatches } from './playlist-search.js';
import { performancePanel, playbackFlags, sourcePanel } from './performance-panel.js';
import { options, experiments } from './playback-options.js';
import { Player } from './player.js';
import { spMode } from './sp-mode.js';
import { librespotCard } from './librespot-ui.js';
import { SpotifySync } from './spotify-sync.js';
import { Ribbon } from './ribbon.js';
import { Onboarding } from './onboarding.js';
import { layoutChoiceHtml } from './layouts.js';
import { Equalizer, EQ_BANDS, EQ_PRESETS, normalizeEq, bandLabel, normalizeGain } from './eq.js';
import { FullScreen, glowFrom, cookiePolygon } from './fullscreen.js';
import { PRANKS, createPranks, fakeWords } from './pranks.js';
import { coverOf, templateCover, installImageFallback } from './covers.js';
import { ACCENTS, paletteFor, applyAccent } from './accent.js';
import { releaseAgo } from './releases.js';
import { arrangeSearch } from './search.js';
import { createFriends } from './friends.js';
import { createQol, startupVolume } from './qol.js';
import { createUi2 } from './ui2.js';
import { createRecap } from './recap.js';
import { handoffPlan, queueSnapshot, REACTIONS, JOIN_BASE, trackLink, profileLink, livePosition, parseRoomCode, roomSyncPlan, queueForTransfer, PERIODS, num, plural as pl, minutesText, periodTitle, statFacts } from './social.js';

const api = window.nyao;
// заставка с логотипом (index.html, #splash): играет сама на CSS, здесь только убираем её из страницы
{
  const splash = document.getElementById('splash');
  if (splash) {
    const done = () => splash.remove();
    splash.addEventListener('animationend', (e) => { if (e.animationName === 'splash-out') done(); });
    setTimeout(done, 2600);
  }
}
/** «Новый интерфейс» (ui2.js) — создаётся ниже, когда готовы все помощники */
let ui2 = null;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const view = $('#view');
const player = new Player($('#audio'));
installImageFallback(document);
// треки Spotify: <audio> ведёт очередь (тишина той же длины), звук — устройство Spotify в главном процессе
const spotifySync = new SpotifySync(player, window.nyao && window.nyao.spotify, { onMessage: (m) => toast(m, true), onBackendChange: () => afterAuthChange() });
player.displayPosition = () => spotifySync.displayPosition();
if (window.nyao && window.nyao.spotify) spotifySync.start();
const eq = new Equalizer(player.audio);

// ---------- Оформление: тема Nyao на всех ПК; на macOS можно включить Liquid Glass (настройки → Вид) ----------
// IS_MAC — включено ли оформление Liquid Glass; ON_MAC — сама система (⌘ в сочетаниях, «светофоры», установщик)
const THEME = new URLSearchParams(location.search).get('theme') || 'win';
const ON_MAC = api.platform === 'darwin';
document.body.classList.add(THEME);
if (ON_MAC) document.body.classList.add('macos');
const IS_MAC = THEME === 'mac';

const state = {
  route: 'home',
  params: {},
  stack: [],
  status: { ya: null, yt: null, sc: null, vk: null },
  update: { info: null, checking: false, progress: null, error: null },
  cloud: { loggedIn: false, user: null, logging: false, devices: null, others: [] },
  recent: null, // недавно слушал (история)
  top: null, // чаще всего за месяц
  outdated: 0, // сервер требует сборку не ниже этой
  settings: null,
  home: null,
  lib: { lists: null, filter: 'all', selected: 'liked', tracks: null, counts: null },
  search: { q: '', res: null, filter: 'all', loading: false },
  radio: { stations: null, genres: [], genre: 'all', q: '', recent: [], error: '' },
  drawer: null,
  lyrics: { id: null, data: undefined },
  artist: { ref: null, data: null, error: null, kind: 'album' },
  album: { ref: null, data: null, error: null },
  trackList: { title: '', sub: '', tracks: null, error: null },
  npArtist: { ref: null, data: null },
  connect: { devices: null, error: null },
  room: null, // «Слушать вместе»: снимок комнаты + isHost
  roomSync: { hostTrackId: null },
  stats: { period: '30d', data: null, error: null, loading: false },
  history: { plays: null, q: '', error: null },
  favArtists: [], // любимые исполнители (сердечко на странице исполнителя)
  version: ''
};
player.historyOwner = () => state.cloud.loggedIn && state.cloud.user?.id ? String(state.cloud.user.id) : 'guest';
let friendsBadge = 0; // заявки + непрочитанные входящие — цифра на вкладке «Друзья»
let hoverTimer;
document.addEventListener('pointerover', e => {
  const row = e.target.closest?.('[data-action="play-row"]');
  if (!row || (e.relatedTarget instanceof Node && row.contains(e.relatedTarget))) return;
  clearTimeout(hoverTimer);
  const t = lists[row.dataset.list]?.[Number(row.dataset.i)];
  if (t && t.available !== false && ['sc', 'sp'].includes(t.source)) {
    hoverTimer = setTimeout(() => {
      if (row.isConnected && row.matches(':hover') && player.current?.id !== t.id) player.hint([t]);
    }, 170);
  }
});
const lists = {}; // списки на экране: клики по строкам берут трек отсюда
const artistCache = new Map();

// ---------- Утилиты ----------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmt(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
function badge(source, extra = '') {
  if (source === 'ya') return `<span class="badge ya ${extra}">Я</span>`;
  if (source === 'yt') return `<span class="badge yt ${extra}">YT</span>`;
  if (source === 'sc') return `<span class="badge sc ${extra}">SC</span>`;
  if (source === 'vk') return `<span class="badge vk ${extra}">VK</span>`;
  if (source === 'sp') return `<span class="badge sp ${extra}">SP</span>`;
  if (source === 'mix') return '<span class="badge mix">Я+YT</span>';
  if (source === 'live') return `<span class="badge live ${extra}">FM</span>`;
  return '';
}
/** Значок трека; трек Spotify, играющий копией из другого сервиса, — «SP → Я» */
function trackBadge(t) {
  const sub = t && t.source === 'sp' && spMode.subs.get(t.id);
  if (!sub) return badge(t && t.source);
  return `<span class="badge-sub" title="Spotify сам не играет — звучит копия из другого сервиса">${badge('sp')}<i>→</i>${badge(sub.source)}</span>`;
}
const RING = { ya: '#FFD60A', yt: '#FF6A5C', sc: '#FF8A3D', vk: '#5AA9FF', sp: '#1ED760', mix: '#C6B8FF' };
// кромка «печеньки» для фигур интерфейса (clip-path: var(--cookie))
document.documentElement.style.setProperty('--cookie', cookiePolygon(10, 0.05));
function coverHtml(item, cls = '', withBadge = false) {
  const src = item && item.source;
  // станция эфира: логотип прозрачный — под ним цвет станции, а не шаблонный диск
  if (src === 'live') return `<div class="cover ${cls}" style="background:${esc(item.bg || '#222226')}">${item.cover ? `<img src="${esc(item.cover)}" alt="" loading="lazy">` : ''}</div>`;
  const bgCls = src === 'ya' ? 'ya-bg' : src === 'yt' ? 'yt-bg' : src === 'sc' ? 'sc-bg' : src === 'vk' ? 'vk-bg' : src === 'sp' ? 'sp-bg' : '';
  const ring = `<svg width="45%" height="45%" viewBox="0 0 72 72" fill="none" stroke="${RING[src] || RING.mix}" stroke-width="3"><circle cx="36" cy="36" r="26"/><circle cx="36" cy="36" r="12"/></svg>`;
  // у трека без своей обложки — шаблонный диск; не загрузилась — через сервер Nyao, потом шаблон
  const c = item && item.srcId ? coverOf(item) : item && item.cover;
  const img = c ? `<img src="${esc(c)}" alt="" loading="lazy"${item.srcId ? ` data-tpl="${esc(templateCover(item.id))}"` : ''}>` : '';
  return `<div class="cover ${cls} ${bgCls}">${ring}${img}${withBadge ? badge(src) : ''}</div>`;
}
function artistLink(t) {
  if (!t.artistRef) return esc(t.artist);
  return `<button class="link-plain" data-action="open-artist" data-ref="${esc(t.artistRef)}">${esc(t.artist)}</button>`;
}
function rowHtml(t, i, key, opts = {}) {
  const cur = player.current && player.current.id === t.id;
  const event = opts.event;
  const copy = event?.actualId?.split(':')[0];
  const mark = copy ? `<span class="badge-sub">${badge(t.source)}<i>→</i>${badge(copy)}</span>` : badge(t.source);
  const hist = event ? (event.skipped ? 'hist skipped ' : 'hist ') : '';
  return `<div class="trow ${hist}${cur ? 'cur' : ''} ${t.available === false ? 'unavail' : ''}" data-action="${opts.action || 'play-row'}" data-list="${key}" data-i="${i}">
    ${event ? `<span class="hist-time">${esc(opts.time)}</span>` : ''}
    ${opts.num === false ? '' : `<span class="n">${cur ? '▶' : i + 1}</span>`}
    ${coverHtml(t, 'xs')}
    <div class="meta"><div class="t">${esc(t.title)}</div><div class="s">${artistLink(t)}</div></div>
    ${event ? mark : trackBadge(t)}
    <span class="dur">${t.duration ? fmt(t.duration) : ''}</span>
    ${event ? `<button class="link" data-action="history-detail" data-i="${i}" aria-label="Подробности прослушивания">Детали</button>` : ''}
    <button class="more" data-action="row-more" data-list="${key}" data-i="${i}" aria-label="Действия с треком"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></button>
  </div>`;
}
function tracksHtml(tracks, key, opts) {
  lists[key] = tracks;
  return `<div class="tracks">${tracks.map((t, i) => rowHtml(t, i, key, opts)).join('')}</div>`;
}

// Объединённые строки (исполнитель/альбом): у строки до двух вариантов — ya и yt
function sourcePref() {
  return (state.settings && state.settings.sourcePref) || 'auto';
}
function pick(row, pref = sourcePref()) {
  if (pref === 'ya') return row.ya || null;
  if (pref === 'yt') return row.yt || null;
  return row.ya || row.yt || null;
}
function availHtml(row, chosen) {
  const one = (src) => {
    if (!row[src]) return `<span class="badge off">${src === 'ya' ? 'Я' : 'YT'}</span>`;
    return badge(src, chosen && chosen.source === src ? '' : 'dim');
  };
  return `<span class="avail">${one('ya')}${one('yt')}</span>`;
}
function mergedRowHtml(row, i, key, opts = {}) {
  const t = pick(row);
  const cur = t && player.current && (player.current.id === (row.ya && row.ya.id) || player.current.id === (row.yt && row.yt.id));
  const any = row.ya || row.yt;
  return `<div class="trow ${cur ? 'cur' : ''} ${t ? '' : 'unavail'}" data-action="play-merged" data-list="${key}" data-i="${i}">
    <span class="n">${cur ? '▶' : i + 1}</span>
    ${opts.cover === false ? '' : coverHtml({ cover: row.cover, source: any && any.source }, 'xs')}
    <div class="meta"><div class="t">${esc(row.title)}</div><div class="s">${any ? artistLink(any) : ''}</div></div>
    ${availHtml(row, t)}
    <span class="dur">${row.duration ? fmt(row.duration) : ''}</span>
  </div>`;
}
function playMerged(rows, index, label) {
  const playable = [];
  let start = 0;
  rows.forEach((r, i) => {
    const t = pick(r);
    if (!t) return;
    if (i === index) start = playable.length;
    playable.push(t);
  });
  if (!playable.length) return toast('В выбранном источнике этих треков нет', true);
  player.playList(playable, start, label);
}

let toastTimer;
function toast(msg, isErr = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast show ${isErr ? 'err' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = 'toast'), 4200);
}
function setRangeFill(input) {
  const p = ((input.value - input.min) / (input.max - input.min)) * 100;
  input.style.setProperty('--p', `${p}%`);
}
const SETTINGS_ICON_SM = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>';
const FS_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const ICONS = {
  play: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.2"/><rect x="14" y="4" width="4" height="16" rx="1.2"/></svg>',
  playBig: '<svg width="36" height="36" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 8 5.2z"/></svg>',
  pauseBig: '<svg width="34" height="34" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.4"/><rect x="14" y="4" width="4" height="16" rx="1.4"/></svg>',
  heart: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  heartOn: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  shuffle: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h3c4 0 6 10 10 10h3M4 17h3c1.5 0 2.7-1.4 3.7-3M14 9.5C15 8 16 7 17 7h3M18 4l2 3-2 3M18 14l2 3-2 3"/></svg>',
  repeat: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11V9a3 3 0 0 1 3-3h13l-3-3M20 13v2a3 3 0 0 1-3 3H4l3 3"/></svg>',
  tune: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
  ban: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><path d="M6.5 6.5l11 11"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
  back: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 6-6 6 6 6"/></svg>',
  wave: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0"/></svg>',
  transfer: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"/></svg>',
  prev: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h2v14H6zM20 5v14L9 12z"/></svg>',
  next: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M16 5h2v14h-2zM4 5v14l11-7z"/></svg>',
  star: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
  starOn: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
  stop: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>'
};
const NAV = [
  ['home', 'Главная', 'M4 10.5 12 4l8 6.5V20h-5v-6H9v6H4z'],
  ['search', 'Поиск', 'M11 4.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M20 20l-4.2-4.2'],
  ['wave', 'Моя волна', 'M3 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0'],
  ['radio', 'Радио', 'M5 8h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2M7 8l9-4M15.5 11.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M6.5 12.5h3M6.5 15.5h3'],
  ['library', 'Медиатека', 'M5 4v16M10 4v16M15 5l4 15'],
];
// «Друзья», «Вместе» и «Статистика» живут внутри «Профиля» (как на Android)
const SETTINGS_ICON = 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1';

const DIVERSITY = [['any', 'Всё', 'Без ограничений: и любимое, и новое, и популярное — как обычная «Моя волна».'], ['favorite', 'Любимое', 'В основном твои лайки из всех сервисов. Свежесть задаёт долю недавнего.'], ['discover', 'Незнакомое', 'Только новое: в поток не попадёт ничего из твоих лайков.'], ['popular', 'Популярное', 'Больше рекомендаций сервисов, меньше личных лайков.']];
const MOODS = [['active', 'Бодрое', '#FFB86B', 'M13 22h18M22 13v18'], ['fun', 'Весёлое', '#E8F06B', 'M14 25c3 4 13 4 16 0'], ['calm', 'Спокойное', '#7CE0C3', 'M13 22c3-3 6 3 9 0s6 3 9 0'], ['sad', 'Грустное', '#8FB4FF', 'M14 28c3-4 13-4 16 0']];

function balanceTrack(share) {
  const mid = 100 - share;
  const ytc = IS_MAC ? '#FF453A' : '#FF4433';
  return `linear-gradient(90deg, #FFD60A 0%, #FFD60A ${Math.max(0, mid - 9)}%, var(--accent) ${mid}%, ${ytc} ${Math.min(100, mid + 9)}%, ${ytc} 100%)`;
}
function shareLabel(share) {
  const extra = [state.status.yt && 'YT', state.status.sc && 'SC', state.status.vk && 'VK', state.status.sp && 'Spotify'].filter(Boolean).join('+');
  if (!extra) return 'Другие сервисы не подключены';
  if (!state.status.ya) return `только ${extra}`;
  if (share === 0) return 'только Яндекс';
  if (share === 100) return `только ${extra}`;
  return share >= 50 ? `каждый ${Math.round(100 / (100 - share))}-й трек — Яндекс` : `каждый ${Math.round(100 / share)}-й трек — ${extra}`;
}
function freshLabel(v) {
  v = Number(v);
  if (v >= 80) return 'Приоритет недавних лайков';
  if (v >= 50) return 'Недавнее чаще';
  if (v >= 20) return 'Немного свежее';
  return 'Все лайки поровну';
}
function waveControlsHtml(compact = false) {
  const s = state.settings || {};
  const share = s.ytmShare ?? 30;
  const cur = DIVERSITY.find((d) => d[0] === s.waveDiversity) || DIVERSITY[0];
  return `
  <div class="card">
    <span class="eyebrow">Характер</span>
    <div class="seg" role="radiogroup">${DIVERSITY.map(([v, l]) => `<button role="radio" aria-checked="${s.waveDiversity === v}" class="${s.waveDiversity === v ? 'on' : ''}" data-action="wave-div" data-v="${v}">${l}</button>`).join('')}</div>
    ${compact ? '' : `<span class="hint">${cur[2]}</span>`}
  </div>
  <div class="card">
    <span class="eyebrow">Настроение</span>
    ${s.waveMood && !compact ? '<span class="hint" style="display:block;margin-bottom:10px">Под настроение подбирают «Моя волна» Яндекса и теги Last.fm — так подходят треки всех сервисов. Если трек не размечен, он в волну с настроением не попадёт.</span>' : ''}
    <div class="moods">${MOODS.map(([v, l, c, g]) => `<button class="drop ${s.waveMood === v ? 'on' : ''}" style="--c:${c}" aria-pressed="${s.waveMood === v}" data-action="wave-mood" data-v="${v}"><span class="ball"><svg viewBox="0 0 44 44" fill="none"><path d="${g}" stroke="#000" stroke-width="2.6" stroke-linecap="round"/></svg></span>${l}</button>`).join('')}</div>
  </div>
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:baseline"><span class="eyebrow">Свежесть</span><span style="font-size:12px;color:var(--accent)" id="fresh-label">${freshLabel(s.waveFresh ?? 60)}</span></div>
    <input type="range" min="0" max="100" step="10" value="${s.waveFresh ?? 60}" data-input="fresh" aria-label="Свежесть волны">
    <div class="balance-legend"><span class="hint">Всё время</span><span class="hint">Что слушаю сейчас</span></div>
  </div>
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:baseline"><span class="eyebrow">Баланс источников</span><span style="font-size:12px;color:var(--accent)" id="share-label">${shareLabel(share)}</span></div>
    <div class="balance"><div class="track" id="share-track" style="background:${balanceTrack(share)}"></div><input type="range" min="0" max="100" step="5" value="${share}" data-input="share" aria-label="Доля других сервисов"></div>
    <div class="balance-legend"><span>${badge('ya')}<b id="share-ya">${100 - share}%</b></span><span><b id="share-yt">${share}%</b>${badge('yt')}${state.status.sc ? badge('sc') : ''}${state.status.vk ? badge('vk') : ''}${state.status.sp ? badge('sp') : ''}</span></div>
  </div>
  <div class="card">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px"><span><span class="eyebrow">Своя волна Nyao · бета</span>${compact ? '' : '<span class="hint" style="display:block;margin-top:4px">Похожее по открытым данным (Last.fm, Deezer) — для всех сервисов сразу. Мы находим эти треки в твоих сервисах.</span>'}</span>
      <button class="switch ${s.waveNyao !== false ? 'on' : ''}" role="switch" aria-checked="${s.waveNyao !== false}" aria-label="Своя волна Nyao" data-action="wave-nyao" style="flex-shrink:0"><span></span></button></div>
  </div>
  ${!compact && state.versionInfo && state.versionInfo.channel === 'nightly' ? '<div class="card wave-stats" id="wave-stats"><span class="eyebrow">Отладка волны · только в Red</span><div class="hint" style="margin-top:6px">Включи волну — здесь появятся цифры этой сессии.</div></div>' : ''}`;
}

/** Red: цифры текущей волны — сколько из лайков, сколько скипов, повторы исполнителя и что скипают по источникам */
const WAVE_BUCKET = { likes: 'лайки', artist: 'ещё от исполнителя', nyao: 'своя волна', rotor: 'Моя волна Яндекса', other: 'рекомендации' };
async function fillWaveStats() {
  const box = document.getElementById('wave-stats');
  if (!box || !api.wave || !api.wave.stats) return;
  const st = await api.wave.stats().catch(() => null);
  if (!st || !document.body.contains(box)) return;
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const rows = Object.entries(st.by).sort((a, b) => b[1].started - a[1].started).slice(0, 8).map(([k, v]) => {
    const [src, bucket] = k.split(':');
    return `<div class="ws-row"><span>${badge(src)} ${esc(WAVE_BUCKET[bucket] || bucket)}</span><span>${v.started} · скипов ${pct(v.skipped, v.started)}%</span></div>`;
  }).join('');
  box.innerHTML = `<span class="eyebrow">Отладка волны · только в Red</span>
    <div class="ws-grid">
      <div><b>${(st.startMs / 1000).toFixed(1)} с</b><span>старт</span></div>
      <div><b>${st.retuneMs ? (st.retuneMs / 1000).toFixed(1) + ' с' : '—'}</b><span>перенастройка</span></div>
      <div><b>${st.started}</b><span>треков</span></div>
      <div><b>${pct(st.fromLikes, st.started)}%</b><span>из лайков</span></div>
      <div><b>${pct(st.skipped, st.started)}%</b><span>скипов до 30 с</span></div>
      <div><b>${st.artistRepeats}</b><span>повторов исполнителя за 10</span></div>
    </div>
    ${rows ? `<div class="ws-rows">${rows}</div>` : ''}
    ${spotlightHtml(st.spotlight)}`;
}

/** Red: нейросеть в тени — угадывает ли она то, что ты дослушиваешь */
function spotlightHtml(sp) {
  if (!sp) return '';
  const head = '<span class="eyebrow" style="display:block;margin-top:14px">Нейросеть Nyao Spotlight · в тени</span>';
  if (sp.state === 'downloading') return `${head}<div class="hint" style="margin-top:6px">Скачиваю модель… ${sp.progress}%</div>`;
  if (sp.state === 'loading' || sp.state === 'idle') return `${head}<div class="hint" style="margin-top:6px">Загружаю модель…</div>`;
  if (sp.state === 'error') return `${head}<div class="hint" style="margin-top:6px">Не получилось: ${esc(sp.error)}</div>`;
  const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—');
  const total = sp.judged + sp.unknown;
  return `${head}
    <div class="ws-grid">
      <div><b>${pct(sp.judged, total)}</b><span>треков знает</span></div>
      <div><b>${pct(sp.inTop.n, sp.judged)}</b><span>были в её топ-200</span></div>
      <div><b>${sp.medianRank ?? '—'}</b><span>обычное место в топе</span></div>
      <div><b>${pct(sp.inTop.skipped, sp.inTop.n)}</b><span>скипов: из её топа</span></div>
      <div><b>${pct(sp.outTop.skipped, sp.outTop.n)}</b><span>скипов: остальное</span></div>
    </div>
    ${sp.suggest && sp.suggest.length ? `<div class="hint" style="margin-top:8px">Сейчас предложила бы: ${sp.suggest.map(esc).join(' · ')}</div>` : ''}
    <div class="pref-row" style="margin-top:10px"><span><b>Делиться цифрами</b><span class="hint">${esc(sp.version || 'spotlight')} · раз в 10 минут уходят только эти счётчики — без треков и истории. Нужен вход в аккаунт Nyao.</span></span>
      <button class="switch ${state.settings.spotlightShare ? 'on' : ''}" role="switch" aria-checked="${!!state.settings.spotlightShare}" aria-label="Делиться цифрами Spotlight" data-action="toggle-spotlight-share"><span></span></button></div>`;
}
setInterval(() => { if (document.getElementById('wave-stats')) fillWaveStats(); }, 4000);

// ---------- Акцентный цвет ----------
let accentPalette = paletteFor('lavender', { mac: IS_MAC });
let bgRibbon = null;
let accentCover = { id: null, rgb: null };
function accentColor() {
  return accentPalette.a;
}
/** Применяет палитру из настроек; для «Из обложки» берёт цвет текущей обложки */
function refreshAccent() {
  const id = (state.settings && state.settings.accent) || 'lavender';
  const t = player.current;
  if (id === 'cover' && t && t.cover && accentCover.id !== t.id) {
    const tid = t.id;
    accentCover = { id: tid, rgb: accentCover.rgb };
    api.coverColor(t.cover).then((rgb) => {
      if (accentCover.id !== tid) return;
      accentCover.rgb = rgb;
      refreshAccent();
    }).catch(() => {});
  }
  accentPalette = paletteFor(id, { mac: IS_MAC, coverRgb: accentCover.rgb });
  applyAccent(document.body, accentPalette, IS_MAC);
  if (bgRibbon) bgRibbon.accent = accentPalette.a;
  $$('.wave-shapes').forEach((el) => el.style.setProperty('--sh-a', accentPalette.a));
}

// ---------- Вид приложения ----------
/** 'player' — своя музыка на первом плане (по умолчанию), 'wave' — акцент на «Мою волну» */
function layout() {
  return (state.settings && state.settings.layout) || 'player';
}
const isSettingsRoute = () => state.route === 'settings' || state.route === 'prefs';
const navFriends = () => !!(state.settings && state.settings.navFriends);
const navPrefs = () => !!(state.settings && state.settings.navPrefs);
function navItems() {
  // в режиме «Плеер» вкладка волны прячется (волна — плитка на главной), если не вернуть её в настройках
  const s = state.settings || {};
  return NAV.filter((n) => (n[0] !== 'wave' || layout() === 'wave' || s.waveTab) && (n[0] !== 'radio' || s.radioTab !== false));
}

// ---------- Навигация ----------
function renderRail() {
  const own = (r) => (navFriends() && ['friends', 'user'].includes(r) ? 'friends' : r);
  const isOn = (route) => own(state.route) === route || (route === 'settings' && PROFILE_ROUTES.includes(state.route) && own(state.route) !== 'friends');
  const btn = (route, label, d) => `<button class="nav-btn ${isOn(route) ? 'active' : ''}" data-route="${route}" aria-label="${label}" title="${label}"${route === 'settings' && friendsBadge ? ` data-badge="${friendsBadge > 9 ? '9+' : friendsBadge}"` : ''}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg><span class="lbl">${label}</span></button>`;
  let extra = '';
  if (IS_MAC) {
    const pls = (state.lib.lists || []).slice(0, 7);
    const colors = { ya: '#FFD60A', yt: '#FF453A', sc: '#FF5500', vk: '#0077FF', sp: 'var(--sp)', mix: '#7A6CFF' };
    extra = `<div class="side-extra">
      ${pls.length ? '<div class="side-title">Плейлисты</div>' : ''}
      ${pls.map((p) => `<button class="side-pl" data-open-pl="${esc(p.id)}"><span class="sw" style="background:${colors[p.source] || '#7A6CFF'}"></span><span class="nm">${esc(p.title)}</span></button>`).join('')}
    </div>`;
  }
  const accounts = IS_MAC ? `<div class="side-accounts">${accountButton()}</div>` : '';
  // «Друзья» и «Настройки» можно вынести из профиля отдельными кнопками (Настройки → Вид приложения)
  const friendsBtn = navFriends() ? btn('friends', 'Друзья', 'M9 11a3.2 3.2 0 1 0 0-6.4a3.2 3.2 0 1 0 0 6.4M3 19.5c.7-3.2 3-5 6-5s5.3 1.8 6 5M16 11a2.8 2.8 0 1 0 0-5.6M17.5 14.6c2 .5 3.2 2.2 3.5 4.9') : '';
  const prefsBtn = navPrefs() ? btn('prefs', 'Настройки', SETTINGS_ICON) : '';
  $('#rail').innerHTML = navItems().map((n) => btn(...n)).join('') + friendsBtn + extra + '<div class="spacer"></div>' + prefsBtn + btn('settings', 'Профиль', 'M12 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 1 0 0 7M5 20c.9-3.6 3.6-5.5 7-5.5s6.1 1.9 7 5.5') + accounts;
}
// Подключаемые сервисы. Новый сервис (VK Музыка, SoundCloud…) добавляется сюда — кнопка аккаунта и меню подхватят его сами
/** Страница трека в его сервисе (для «Открыть в …»); эфиру и неизвестному — нет */
function serviceUrl(t) {
  const id = String((t && (t.srcId || t.id)) || '').replace(/^[a-z]+:/, '');
  if (!t || !id) return '';
  if (t.source === 'ya') return t.albumId ? `https://music.yandex.ru/album/${t.albumId}/track/${id}` : `https://music.yandex.ru/track/${id}`;
  if (t.source === 'yt') return `https://music.youtube.com/watch?v=${id}`;
  if (t.source === 'vk') return `https://vk.com/audio${id}`;
  if (t.source === 'sp') return `https://open.spotify.com/track/${id}`;
  if (t.source === 'sc') return `https://soundcloud.com/search/sounds?q=${encodeURIComponent(`${t.artist} ${t.title}`)}`;
  return '';
}
/** Название сервиса: в родительном падеже («из Яндекс Музыки») или обычное */
function srcName(source, gen = false) {
  if (source === 'ya') return gen ? 'Яндекс Музыки' : 'Яндекс Музыка';
  if (source === 'sc') return 'SoundCloud';
  if (source === 'vk') return 'VK Музыка';
  if (source === 'sp') return 'Spotify';
  if (source === 'mix') return gen ? 'моего микса' : 'Мой микс';
  if (source === 'live') return 'Яндекс Радио';
  if (source === 'yt') return 'YouTube Music';
  return 'Nyao';
}
const SERVICES = [
  { id: 'ya', short: 'Я', name: 'Яндекс Музыка', bg: 'var(--ya)', fg: '#000' },
  { id: 'yt', short: 'YT', name: 'YouTube Music', bg: 'var(--yt-bright)', fg: '#fff' },
  { id: 'sc', short: 'SC', name: 'SoundCloud', bg: 'var(--sc)', fg: '#fff' },
  { id: 'vk', short: 'VK', name: 'VK Музыка', bg: 'var(--vk)', fg: '#fff', dev: true },
  { id: 'sp', short: 'SP', name: 'Spotify', bg: 'var(--sp)', fg: '#000' }
];
function svcDot(s, on = true) {
  return `<span class="dot ${on ? '' : 'off'}" style="background:${s.bg};color:${s.fg}">${s.short}</span>`;
}
/** Одна кнопка «Аккаунт» вместо пилюли на каждый сервис: аватар с именем и стопка значков подключённых сервисов */
function accountButton() {
  const first = SERVICES.map((s) => state.status[s.id]).find(Boolean);
  const cu = state.cloud.loggedIn && state.cloud.user;
  const name = cu ? cu.name : first ? first.name : 'Войти';
  const initial = first ? esc(String(first.name).trim().charAt(0).toUpperCase()) : '+';
  return `<button class="acc-btn ${first || cu ? '' : 'off'}" data-acc-menu aria-label="Аккаунт" title="Аккаунт">
    ${cu ? nyaoAvatar('av') : `<span class="av">${initial}</span>`}
    <span class="nm">${esc(name)}</span>
    <span class="stack">${SERVICES.map((s) => svcDot(s, !!state.status[s.id])).join('')}</span>
  </button>`;
}
function openAccountMenu(anchor) {
  const menu = $('#menu');
  const cu = state.cloud.user;
  menu.innerHTML = `<div class="lbl">Аккаунт</div>
    <div class="acc-row">${nyaoAvatar('dot')}
      <span class="acc-info"><b>Аккаунт Nyao</b><span>${state.cloud.loggedIn && cu ? esc(cu.name) : 'синхронизация устройств'}</span></span>
      ${state.cloud.loggedIn ? '<button class="acc-act" data-a="settings">Открыть</button>' : `<button class="acc-act primary" data-a="cloud-login" ${state.cloud.logging ? 'disabled' : ''}>${state.cloud.logging ? 'Жду…' : 'Войти'}</button>`}
    </div>
    ${SERVICES.map((s) => {
      const st = state.status[s.id];
      return `<div class="acc-row">${svcDot(s, !!st)}
        <span class="acc-info"><b>${s.name}</b><span>${st ? esc(st.name) : 'не подключено'}</span></span>
        <button class="acc-act ${st ? '' : 'primary'}" data-a="${st ? 'logout' : 'login'}" data-svc="${s.id}">${st ? 'Выйти' : 'Войти'}</button>
      </div>`;
    }).join('')}
    ${state.spotify?.go?.flag ? '<button data-a="go-settings">Spotify (go-librespot)</button>' : ''}
    ${nativeVisible() ? '<button data-a="native-settings">Spotify (librespot)</button>' : ''}
    <button data-a="settings">${SETTINGS_ICON_SM} Настройки аккаунтов</button>`;
  menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  const left = IS_MAC ? r.left : r.right - m.width;
  const top = IS_MAC ? r.top - m.height - 8 : r.bottom + 8;
  menu.style.left = `${Math.max(8, Math.min(left, innerWidth - m.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(top, innerHeight - m.height - 8))}px`;
  menu.onclick = async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    e.stopPropagation();
    if (b.dataset.a === 'go-settings') { menu.hidden = true; return go('settings', { section: 'svc:sp-go' }); }
    if (b.dataset.a === 'native-settings') { menu.hidden = true; return go('settings', { section: 'svc:sp-native' }); }
    if (b.dataset.a === 'settings') {
      menu.hidden = true;
      return go('settings');
    }
    if (b.dataset.a === 'cloud-login') {
      menu.hidden = true;
      return openCloudSignIn();
    }
    const svc = b.dataset.svc;
    const meta = SERVICES.find((s) => s.id === svc);
    menu.hidden = true;
    try {
      if (b.dataset.a === 'login') {
        await api.auth.login(svc);
        toast(`${meta.name}: вход выполнен`);
      } else {
        await api.auth.logout(svc);
        toast(`${meta.name}: выход выполнен`);
      }
    } catch (err) {
      toast(err.message, true);
    }
    await afterAuthChange();
  };
}
function renderAccounts() {
  if (!IS_MAC) $('#accounts').innerHTML = accountButton();
  renderRail();
}

/**
 * Новая страница въезжает: содержимое поднимается, строки и плитки появляются по очереди.
 * Анимируем один раз только то, что нарисовано сейчас: страницы часто перерисовываются, пока грузятся данные
 * (главная — по три-четыре раза), и анимация на классе запускалась бы заново на каждую перерисовку.
 */
const ENTER_ITEMS = '.trow, .tile, .lib-row, .sgroup, .ad-row';
function pageEnter() {
  if (typeof view.animate !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const ease = 'cubic-bezier(.2, .8, .2, 1)';
  const root = view.firstElementChild;
  if (!root) return;
  root.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: ease });
  const counts = new Map(); // свой счёт у каждого списка: строки второго списка не ждут, пока «доиграет» первый
  view.querySelectorAll(ENTER_ITEMS).forEach((el) => {
    const n = counts.get(el.parentNode) || 0;
    counts.set(el.parentNode, n + 1);
    if (n > 14 || el.getBoundingClientRect().top > innerHeight) return; // за краем экрана — без анимации
    el.animate([{ opacity: 0, transform: 'translateY(10px) scale(.985)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: 40 + n * (el.matches('.tile, .sgroup') ? 36 : 24), easing: ease, fill: 'backwards' });
  });
}
function go(route, params = {}, push = true) {
  // «Сейчас играет» больше не вкладка (0.7.43): старые ссылки открывают выезжающую панель
  if (route === 'player') return openDrawer('info');
  if (push && (state.route !== route || JSON.stringify(state.params) !== JSON.stringify(params))) {
    state.stack.push({ route: state.route, params: state.params });
    if (state.stack.length > 30) state.stack.shift();
  }
  if (state.route !== route) {
    state.waveShown = false;
    state.waveTune = false;
  }
  if (route === 'user' && state.social) state.social.user = null;
  if (route === 'history') state.history.at = 0;
  state.route = route;
  state.params = params;
  renderRail();
  view.scrollTop = 0;
  RENDER[route]();
  pageEnter();
  if (route === 'home') loadHome();
  if (route === 'library') loadLibrary();
  if (route === 'artist') loadArtist(params.ref);
  if (route === 'album') loadAlbum(params.ref);
  if (route === 'settings' && state.cloud.loggedIn) loadCloudDevices();
  if (route === 'together') loadRoom();
  if (route === 'stats') loadStats();
  if (route === 'friends') friends.load();
  if (route === 'radio') loadRadio();
}
function back() {
  const prev = state.stack.pop();
  if (prev) go(prev.route, prev.params, false);
  else go('home', {}, false);
}

// ---------- Экраны ----------
function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Доброй ночи';
  if (h < 12) return 'Доброе утро';
  if (h < 18) return 'Добрый день';
  return 'Добрый вечер';
}

function renderHome() {
  if (ui2 && ui2.on()) return ui2.home();
  if (layout() === 'player') return renderHomePlayer();
  const loggedAny = SERVICES.some(x => state.status[x.id]);
  const name = (state.status.ya && state.status.ya.name) || '';
  const h = state.home;
  const ytSection = h && h.ytHome.find((s) => s.tracks.length);
  const tiles = h ? [...h.mixes, ...h.yaPlaylists, ...h.ytHome.flatMap((s) => s.playlists)].slice(0, 12) : [];
  const waveOn = player.mode === 'wave' && player.playing;
  view.innerHTML = `<div class="scroll">
    <div class="home-top">
      <h1 class="page">${greeting()}${name ? ', ' + esc(name.split(' ')[0]) : ''}</h1>
      <form class="search-field" data-form="home-search">${ICONS.search}<input name="q" type="search" placeholder="Поиск в Яндексе, YouTube Music и SoundCloud" aria-label="Поиск"></form>
    </div>
    ${continueHtml()}
    ${!loggedAny ? `<div class="card"><div class="field"><label>Подключи сервисы</label><div class="hint">Подключи любой музыкальный сервис — здесь появятся волна, плейлисты и лайки.</div></div><div><button class="btn primary" data-action="go" data-route="settings">Открыть настройки</button></div></div>` : ''}
    <div class="hero">
      <section class="wave-card">
        <canvas id="home-ribbon"></canvas>
        <span class="eyebrow">${SERVICES.filter((x) => state.status[x.id]).map((x) => (x.id === 'ya' ? 'Яндекс' : x.name)).join(' + ') || 'Нужен вход'}</span>
        <h2>Моя волна</h2>
        <div class="actions">
          <button class="btn primary" data-action="wave-toggle" ${loggedAny ? '' : 'disabled'}>${waveOn ? ICONS.pause + 'Пауза' : ICONS.play + 'Слушать'}</button>
          <button class="btn" data-action="go" data-route="wave">${ICONS.tune}Настроить</button>
        </div>
      </section>
      ${ytSection ? `<button class="yt-card" data-action="play-section">
        <div style="display:flex;align-items:center;gap:8px">${badge('yt')}<span class="muted" style="font-size:12px">С главной YouTube Music</span></div>
        <div class="art">${ytSection.tracks.slice(0, 4).map((t) => (t.cover ? `<img src="${esc(t.cover)}" alt="">` : '<div></div>')).join('')}</div>
        <h3>${esc(ytSection.title)}</h3>
        <span class="muted" style="font-size:13px">${ytSection.tracks.length} треков · включить</span>
      </button>` : ''}
    </div>
    ${!h && loggedAny ? shelfSkeleton() + shelfSkeleton() : ''}
    ${releasesHtml()}
    ${tiles.length ? `<section><div class="sec-head"><h2 class="sec">Плейлисты и миксы</h2><button class="link" data-action="go" data-route="library">Вся медиатека</button></div>
      <div class="tiles">${tiles.map((p) => `<button class="tile" data-action="open-pl" data-id="${esc(p.id)}">${coverHtml(p, '', true)}<div class="t">${esc(p.title)}</div><div class="s">${esc(p.sub || (p.count ? p.count + ' треков' : ''))}</div></button>`).join('')}</div></section>` : ''}
    ${ytSection ? `<section><h2 class="sec" style="margin-bottom:12px">${esc(ytSection.title)}</h2>${tracksHtml(ytSection.tracks.slice(0, 8), 'home-yt')}</section>` : ''}
  </div>`;
  if (ytSection) lists['home-section'] = ytSection.tracks;
  new Ribbon($('#home-ribbon'), { lines: 14, cy: 0.42, amp: 0.9, accent: accentColor() });
  injectOutage();
}

// ---------- Главная в режиме «Плеер» ----------
const Q_ICON = {
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  list: 'M5 7h14M5 12h14M5 17h9',
  wave: 'M3 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0'
};
const SRC_TINT = { ya: ['#2A2208', '#FFD60A'], yt: ['#2A0E0C', '#FF6A5C'], sc: ['#2A1408', '#FF8A3D'], vk: ['#0A1E36', '#5AA9FF'], sp: ['#0B2E1A', 'var(--sp)'], mix: ['#141220', 'var(--accent)'] };
/** Плитки «Мне нравится»: общая и, если включено, по сервисам */
function likedEntries() {
  const c = state.lib.counts || {};
  const total = (c.ya || 0) + (c.yt || 0) + (c.sc || 0) + (c.vk || 0) + (c.sp || 0);
  const all = { id: 'liked', title: 'Мне нравится', source: 'mix', sub: state.lib.counts ? `Все сервисы · ${total}` : 'Все сервисы', count: total };
  if (!state.settings || !state.settings.splitLiked) return [all];
  const per = SERVICES.filter((x) => state.status[x.id] || c[x.id]).map((x) => ({ id: `liked:${x.id}`, title: `Мне нравится · ${x.id === 'ya' ? 'Яндекс' : x.name}`, source: x.id, sub: `${c[x.id] || 0} ${pl(c[x.id] || 0, 'трек', 'трека', 'треков')}`, count: c[x.id] || 0 }));
  return per.length > 1 ? [all, ...per] : [all];
}
function quickTile(q) {
  const [bg, fg] = SRC_TINT[q.source] || SRC_TINT.mix;
  const img = q.cover ? `<img src="${esc(q.cover)}" alt="" loading="lazy">` : `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="${fg}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${q.icon}"/></svg>`;
  return `<button class="qtile" ${q.attrs}><span class="qart" style="background:${bg}">${img}</span><span class="qmeta"><b>${esc(q.title)}</b><span>${esc(q.sub || '')}</span></span></button>`;
}
function homeName() {
  const n = (state.cloud.loggedIn && state.cloud.user && state.cloud.user.name) || (state.status.ya && state.status.ya.name) || '';
  return n.split(' ')[0];
}
/** Быстрые плитки (лайки, волна, плейлисты) — для новой главной */
function quickGridHtml() {
  if (!state.lib.lists && !state.lib.counts) return qgridSkeleton();
  const waveOn = player.mode === 'wave' && player.playing;
  const tiles = [
    ...likedEntries().slice(0, 4).map((l) => ({ ...l, icon: Q_ICON.heart, attrs: `data-action="open-pl" data-id="${esc(l.id)}"` })),
    ...(state.lib.lists || []).slice(0, 12).map((p) => ({ title: p.title, source: p.source, cover: p.cover, sub: p.source === 'mix' ? `Мой микс · ${p.count || 0}` : srcName(p.source), icon: Q_ICON.list, attrs: `data-action="open-pl" data-id="${esc(p.id)}"` })),
    { title: 'История', source: 'mix', sub: 'Что играло недавно', icon: Q_ICON.list, attrs: 'data-action="go" data-route="history"' }
  ].slice(0, 8);
  void waveOn;
  return `<section class="qgrid">${tiles.map(quickTile).join('')}</section>`;
}
function renderHomePlayer() {
  const loggedAny = SERVICES.some(x => state.status[x.id]);
  const waveOn = player.mode === 'wave' && player.playing;
  const lists2 = (state.lib.lists || []).slice(0, 12);
  const tiles = [
    ...likedEntries().slice(0, 4).map((l) => ({ ...l, icon: Q_ICON.heart, attrs: `data-action="open-pl" data-id="${esc(l.id)}"` })),
    { title: 'Моя волна', source: 'mix', sub: waveOn ? 'Играет' : SERVICES.filter((x) => state.status[x.id]).map((x) => x.short).join(' + ') || 'Нужен вход', icon: Q_ICON.wave, attrs: 'data-action="wave-toggle"' },
    ...lists2.map((p) => ({ title: p.title, source: p.source, cover: p.cover, sub: p.source === 'mix' ? `Мой микс · ${p.count || 0}` : srcName(p.source), icon: Q_ICON.list, attrs: `data-action="open-pl" data-id="${esc(p.id)}"` }))
  ].slice(0, 8);
  const recent = state.recent || [];
  lists['home-recent'] = recent;
  const top = (state.top || []).slice(0, 5);
  const h = state.home;
  const ytSection = h && h.ytHome.find((x) => x.tracks.length);
  if (ytSection) lists['home-section'] = ytSection.tracks;
  view.innerHTML = `<div class="scroll home-player">
    <div class="home-top">
      <h1 class="page">${greeting()}${homeName() ? ', ' + esc(homeName()) : ''}</h1>
      <form class="search-field" data-form="home-search">${ICONS.search}<input name="q" type="search" placeholder="Поиск в Яндексе, YouTube Music и SoundCloud" aria-label="Поиск"></form>
    </div>
    ${continueHtml()}
    ${!loggedAny ? `<div class="card"><div class="field"><label>Подключи сервисы</label><div class="hint">Войди в Яндекс Музыку, YouTube Music или SoundCloud — здесь появятся лайки, плейлисты и волна.</div></div><div><button class="btn primary" data-action="go" data-route="settings">Открыть настройки</button></div></div>` : ''}
    ${loggedAny && !state.lib.lists && !state.lib.counts ? qgridSkeleton() : loggedAny ? `<section class="qgrid">${tiles.map(quickTile).join('')}</section>` : ''}
    ${!recent.length && state.recentLoading ? shelfSkeleton() : ''}
    ${recent.length ? `<section><div class="sec-head"><h2 class="sec">Недавно слушал</h2><button class="link" data-action="go" data-route="history">Вся история</button></div>
      <div class="recent-row">${recent.slice(0, 12).map((t, i) => `<button class="rcard" data-action="play-row" data-list="home-recent" data-i="${i}">${coverHtml(t, '', true)}<b>${esc(t.title)}</b><span>${esc(t.artist)}</span></button>`).join('')}</div></section>` : ''}
    ${releasesHtml()}
    <div class="home-split">
      ${top.length ? `<section class="top-col"><div class="sec-head"><h2 class="sec">Чаще всего за месяц</h2><button class="link" data-action="mix-builder">Собрать микс из них</button></div>
        ${tracksHtml(top.map((x) => x.track), 'home-top')}</section>` : ''}
      <section class="mood-col"><h2 class="sec" style="margin-bottom:12px">Для настроения</h2>
        <button class="mood-wave" data-action="wave-toggle"><canvas id="home-ribbon"></canvas>
          <span class="eyebrow">${SERVICES.filter((x) => state.status[x.id]).map((x) => x.short).join(' + ') || 'Нужен вход'}</span>
          <span class="mw-title">Моя волна</span><span class="mw-sub">Бесконечный поток по твоему вкусу</span>
          <span class="mw-play">${waveOn ? ICONS.pause : ICONS.play}</span></button>
      </section>
    </div>
    ${ytSection ? `<section><h2 class="sec" style="margin-bottom:12px">${esc(ytSection.title)}</h2>${tracksHtml(ytSection.tracks.slice(0, 8), 'home-yt')}</section>` : ''}
  </div>`;
  new Ribbon($('#home-ribbon'), { lines: 12, cy: 0.5, amp: 0.8, accent: accentColor() });
  injectOutage();
}
/** Силуэты загрузки: серые формы будущих элементов с бликом (styles.css .sk) */
function shelfSkeleton() {
  const tile = '<div class="sk-tile"><div class="sk sk-art"></div><div class="sk sk-line" style="width:78%"></div><div class="sk sk-line sm" style="width:50%"></div></div>';
  return `<section aria-busy="true" aria-label="Загружается"><div class="sk sk-title"></div><div class="sk-row">${tile.repeat(6)}</div></section>`;
}
function qgridSkeleton() {
  return `<section class="qgrid" aria-busy="true" aria-label="Загружается">${'<div class="sk sk-q"></div>'.repeat(8)}</section>`;
}

/** История и «чаще всего» для главной */
async function loadRecent() {
  if (!api.cloud) return;
  if (!state.recent) {
    state.recentLoading = !!(state.cloud && state.cloud.loggedIn);
    if (state.recentLoading && state.route === 'home') renderHome();
  }
  try {
    const history = state.history;
    const hist = await api.cloud.history();
    if (history !== state.history) return;
    const seen = new Set();
    state.recent = [];
    for (const p of hist) {
      if (seen.has(p.trackId) || p.skipped) continue;
      seen.add(p.trackId);
      const i = p.trackId.indexOf(':');
      state.recent.push({ id: p.trackId, source: p.source || p.trackId.slice(0, i), srcId: p.trackId.slice(i + 1), title: p.title, artist: p.artist, cover: p.cover, duration: p.duration });
      if (state.recent.length >= 12) break;
    }
    const top = await api.cloud.top({ days: 30 });
    if (history !== state.history) return;
    state.top = top.filter((x) => x.plays >= 2);
  } catch {
    // без истории — просто без этих блоков
  }
  state.recentLoading = false;
  if (state.route === 'home') renderHome();
}

// Фигуры M3 Expressive по краям «Моей волны»: плотные, в цветах акцента, выезжают с краёв по очереди.
// Размеры в em: контейнер масштабируется от ширины окна, фигуры остаются у краёв.
function polarPath(r, lobes, depth, rot = 0, steps = 180) {
  const pts = [];
  const R = r * (1 + depth);
  for (let i = 0; i < steps; i++) {
    const a = (2 * Math.PI * i) / steps;
    const rr = r * (1 + depth * Math.cos(lobes * (a + rot)));
    pts.push(`${(R + rr * Math.cos(a)).toFixed(1)} ${(R + rr * Math.sin(a)).toFixed(1)}`);
  }
  return { d: `M${pts.join(' L')} Z`, size: 2 * R };
}
// [сторона, лепестки, глубина, поворот, радиус, позиция (em), цвет]
const WAVE_SHAPES = [
  ['l', 9, 0.07, 0, 15, { left: -18, top: -4 }, 'deep'],
  ['l', 4, 0.2, 0.4, 9.2, { left: 1, top: 25 }, 'strong'],
  ['l', 8, 0.09, 0, 5.8, { left: 18.7, top: 0.7 }, 'a'],
  ['l', 12, 0.05, 0, 10, { left: -6.5, bottom: -11.5 }, 'dark'],
  ['l', 0, 0, 0, 0, { left: 7, bottom: 9.5, pill: [13, 5.2, 14] }, 'light'],
  ['r', 6, 0.11, 0, 18, { right: -16, top: -6 }, 'deep'],
  ['r', 3, 0.17, 0.3, 8.2, { right: 13.4, top: 28.4 }, 'a'],
  ['r', 5, 0.14, 0.2, 6, { right: 8.2, top: -2.8 }, 'light'],
  ['r', 7, 0.1, 0, 12, { right: 22.8, bottom: -17 }, 'dark'],
  ['r', 0, 0, 0, 0, { right: 27, top: 4.6, pill: [16, 6, -18] }, 'strong']
];
function waveShapesHtml(animate) {
  return `<div class="wave-shapes ${animate ? 'anim' : ''}" aria-hidden="true">${WAVE_SHAPES.map(([side, lobes, depth, rot, r, pos, col], i) => {
    const place = Object.entries(pos).filter(([k]) => k !== 'pill').map(([k, v]) => `${k}:${v}em`).join(';');
    const style = `${place};--i:${i};--dx:${side === 'l' ? -1 : 1};--c:var(${col === 'a' ? '--accent' : `--accent-${col}`})`;
    if (pos.pill) {
      const [w, h, deg] = pos.pill;
      return `<span class="wsh pill" style="${style};width:${w}em;height:${h}em;--rot:${deg}deg"></span>`;
    }
    const { d, size } = polarPath(r * 10, lobes, depth, rot);
    return `<svg class="wsh" style="${style};width:${(size / 10).toFixed(2)}em;height:${(size / 10).toFixed(2)}em" viewBox="0 0 ${size.toFixed(1)} ${size.toFixed(1)}"><path d="${d}"/></svg>`;
  }).join('')}</div><div class="wave-fade" aria-hidden="true"></div>`;
}
function waveSummary() {
  const s = state.settings || {};
  const div = (DIVERSITY.find((d) => d[0] === s.waveDiversity) || DIVERSITY[0])[1];
  const mood = (MOODS.find((m) => m[0] === s.waveMood) || [])[1];
  return [div, mood, shareLabel(s.ytmShare ?? 30)].filter(Boolean).join(' · ');
}
function waveTuneHtml() {
  return `<div class="wave-scrim" data-action="wave-tune-close"></div>
  <aside class="wave-tune" role="dialog" aria-label="Настроить волну">
    <div class="wt-head"><h2>Настроить волну</h2><button class="ic dr-close" data-action="wave-tune-close" aria-label="Закрыть" title="Закрыть (Esc)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <div class="wt-body">${waveControlsHtml()}</div>
  </aside>`;
}
function closeWaveTune() {
  if (!state.waveTune) return false;
  state.waveTune = false;
  $('.wave-tune-layer', view)?.classList.remove('open');
  $('.wave-tune-btn', view)?.setAttribute('aria-expanded', 'false');
  return true;
}
function renderWave() {
  const t = player.current;
  const waveOn = player.mode === 'wave';
  const playing = waveOn && player.playing;
  const next = waveOn ? player.queue.slice(player.index + 1, player.index + 6) : [];
  const animate = !state.waveShown;
  state.waveShown = true;
  const extra = [state.status.yt && ['yt', 'YouTube Music'], state.status.sc && ['sc', 'SoundCloud'], state.status.vk && ['vk', 'VK'], state.status.sp && ['sp', 'Spotify']].filter(Boolean);
  view.innerHTML = `<div class="wave-view">
    <section class="wave-hero">
      ${waveShapesHtml(animate)}
      <div class="top">
        <span class="glass-cap srcs">${state.status.ya ? '<span class="dotsrc ya"></span>Яндекс' : ''}${extra.map(([k, n]) => `<span class="plus">+</span><span class="dotsrc ${k}"></span>${n}`).join('')}<span class="plus">→</span><span class="one">одна волна</span></span>
        <span class="glass-cap" id="wave-summary">${esc(waveSummary())}</span>
      </div>
      <div class="center">
        <h1 class="wave-title">Моя волна</h1>
        <button class="wave-play" data-action="wave-toggle" aria-label="${playing ? 'Пауза' : 'Слушать волну'}">${playing ? ICONS.pauseBig : ICONS.playBig}</button>
        <div class="wave-row">
          ${waveOn && t ? `<button class="now-pill" data-action="fullscreen" title="Полный экран">${coverHtml(t, '')}<span class="ttl">${esc(t.title)}</span><span class="muted">${esc(t.artist)}</span>${trackBadge(t)}</button>` : ''}
          <button class="wave-tune-btn" data-action="wave-tune" aria-haspopup="dialog" aria-expanded="${!!state.waveTune}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4"/></svg>Настроить волну</button>
        </div>
      </div>
    </section>
    <section class="next-up">
      ${waveOn && t && t.waveReason ? `<p class="hint">${esc(t.waveReason)}</p>` : ''}
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px"><h2 class="sec" style="font-size:17px">Дальше в волне</h2><span class="hint">лайки и прослушивания улучшают общую волну</span></div>
      ${next.length ? `<div class="next-grid">${next.map((n, i) => `<button class="next-card" data-action="q-play" data-i="${player.index + 1 + i}">${coverHtml(n, 'xs')}<span class="meta"><span class="t" style="display:block">${esc(n.title)}</span><span class="s" style="display:block">${esc(n.artist)}</span></span><span class="dotsrc ${n.source}"></span></button>`).join('')}</div>` : '<div class="hint">Запусти волну — здесь появятся следующие треки.</div>'}
    </section>
  </div>
  <div class="wave-tune-layer ${state.waveTune ? 'open' : ''}">${waveTuneHtml()}</div>`;
  $$('input[data-input="share"], input[data-input="fresh"]', view).forEach(setRangeFill);
}

// ---------- Выезжающая панель справа: «Об исполнителе / Далее / Об этом треке» и очередь ----------
// Открывается кнопками в плеере, закрывается той же кнопкой, крестиком или Esc
function openDrawer(mode = 'info') {
  // справа одна панель за раз: «Настроить волну» закрываем
  closeWaveTune();
  state.drawer = mode;
  const el = $('#drawer');
  el.classList.add('open');
  el.setAttribute('aria-hidden', 'false');
  el.removeAttribute('inert');
  el.setAttribute('aria-label', mode === 'queue' ? 'Очередь' : 'Об исполнителе и треке');
  renderDrawer(true);
  if (mode === 'info') loadNpArtist();
  syncDrawerButtons();
}
function closeDrawer() {
  if (!state.drawer) return false;
  state.drawer = null;
  const el = $('#drawer');
  el.classList.remove('open');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('inert', '');
  syncDrawerButtons();
  return true;
}
function toggleDrawer(mode) {
  if (state.drawer === mode) closeDrawer();
  else openDrawer(mode);
}
function syncDrawerButtons() {
  $('#pb-panel').classList.toggle('on', state.drawer === 'info');
  $('#pb-panel').setAttribute('aria-pressed', String(state.drawer === 'info'));
  $('#pb-queue').classList.toggle('on', state.drawer === 'queue');
  $('#pb-queue').setAttribute('aria-pressed', String(state.drawer === 'queue'));
}
function queueListHtml() {
  return tracksHtml(player.queue, 'queue', { action: 'q-play' });
}
function renderDrawer(scrollToCur) {
  const el = $('#drawer');
  if (!state.drawer || !el) return;
  const t = player.current;
  const head = (title) => `<div class="dr-head"><span class="dr-title">${title}</span><button class="ic dr-close" data-action="drawer-close" aria-label="Закрыть панель" title="Закрыть (Esc)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`;
  if (state.drawer === 'queue') {
    const label = player.mode === 'wave' ? 'Моя волна · без конца' : player.queue.length ? `${player.label ? esc(player.label) + ' · ' : ''}${player.queue.length}` : 'Очередь пуста';
    el.innerHTML = `${head('Очередь')}<div class="dr-sub">${label}</div><div class="dr-scroll"><div id="qlist">${queueListHtml()}</div></div>`;
    $$('#qlist .trow', el).forEach((r) => (r.draggable = true));
    if (scrollToCur) {
      // только прокрутка списка: scrollIntoView двигал бы всё окно, пока панель ещё за краем
      const cur = $('#qlist .trow.cur', el);
      const sc = $('.dr-scroll', el);
      if (cur && sc) sc.scrollTop = Math.max(0, cur.offsetTop - sc.offsetTop - sc.clientHeight / 2 + cur.offsetHeight / 2);
    }
    return;
  }
  const nx = player.queue[player.index + 1];
  const a = state.npArtist.data && t && state.npArtist.ref === t.artistRef ? state.npArtist.data : null;
  el.innerHTML = `${head('Сейчас играет')}<div class="dr-scroll">
    ${t ? `<div class="np-card artist" ${t.artistRef ? `data-action="open-artist" data-ref="${esc(t.artistRef)}"` : ''}>
      <div class="ph">${a && a.cover ? `<img src="${esc(a.cover)}" alt="">` : ''}<span class="eyebrow" style="position:absolute;left:16px;top:14px;color:#fff">Об исполнителе</span></div>
      <div class="bd"><span style="font-size:18px;font-weight:700">${esc(a ? a.name : t.artist)}</span>
      <span class="muted" style="font-size:12px">${a ? [a.refs.ya ? 'есть в Яндексе' : '', a.refs.yt ? 'есть в YouTube Music' : ''].filter(Boolean).join(' · ') : t.artistRef ? 'Загружаю…' : ''}</span>
      ${a && a.description ? `<span class="np-desc">${esc(a.description)}</span>` : ''}</div>
    </div>` : '<div class="empty">Ничего не играет.<br><br><button class="btn primary" data-action="wave-toggle">' + ICONS.play + 'Моя волна</button></div>'}
    <div class="np-card">
      <div class="h"><span>Далее</span><button class="link" data-action="drawer-queue">Открыть очередь</button></div>
      ${nx ? `<div class="np-next" data-action="q-play" data-i="${player.index + 1}">${coverHtml(nx, 'xs')}<div style="flex:1;min-width:0"><div class="np-next-t">${esc(nx.title)}</div><div class="muted" style="font-size:12px">${esc(nx.artist)}</div></div>${trackBadge(nx)}</div>` : '<span class="muted" style="font-size:13px">Дальше пусто</span>'}
    </div>
    ${t ? `<div class="np-card"><div class="h"><span>Об этом треке</span></div><div class="facts">
      <span>Название</span><span>${esc(t.title)}</span>
      <span>Исполнитель</span><span>${esc(t.artist)}</span>
      ${t.album ? `<span>Альбом</span><span>${t.albumRef ? `<button class="link-plain" data-action="open-album" data-ref="${esc(t.albumRef)}">${esc(t.album)}</button>` : esc(t.album)}</span>` : ''}
      <span>Источник</span><span>${srcName(t.source)}</span>
      <span>Откуда</span><span>${esc(player.label || '—')}</span>
      <span id="facts-more" style="display:contents"></span>
    </div></div>` : ''}
  </div>`;
  if (t) loadTrackFacts(t);
}

// «Об этом треке»: год, жанр, лейбл — догружаются у сервиса
const factsCache = new Map();
async function loadTrackFacts(t) {
  let d = factsCache.get(t.id);
  if (!d) {
    d = await api.trackDetails(t).catch(() => ({}));
    factsCache.set(t.id, d || {});
  }
  const el = $('#facts-more');
  if (!el || !player.current || player.current.id !== t.id || !d) return;
  const rows = [
    ['Год', d.year],
    ['Жанр', d.genre],
    ['Лейбл', d.label],
    ['Номер в альбоме', d.position],
    ['Прослушиваний', Number.isFinite(d.plays) ? d.plays.toLocaleString('ru-RU') : null],
    ['Возраст', d.explicit ? '18+' : null]
  ].filter((r) => r[1]);
  el.innerHTML = rows.map(([k, v]) => `<span>${k}</span><span>${esc(v)}</span>`).join('');
}

/** Текст текущего трека. Один запрос на трек: все, кто спросил (экран, полный экран), ждут его же */
/** opts.exclude — «другой источник»: эти провайдеры пропустить (найденное заменит текст в кэше) */
function ensureLyrics(opts = null) {
  const t = player.current;
  if (!t) return Promise.resolve(null);
  if (opts || state.lyrics.id !== t.id || !state.lyrics.promise) {
    const id = t.id;
    const promise = api.lyrics(t, opts || undefined).catch(() => null).then((data) => {
      if (state.lyrics.id === id) state.lyrics.data = data;
      return data;
    });
    state.lyrics = { id, data: undefined, promise };
  }
  return state.lyrics.promise;
}

function libraryCounts() {
  const l = state.lib.lists || [];
  return { all: l.length + 1, ya: l.filter((p) => p.source === 'ya').length, yt: l.filter((p) => p.source === 'yt').length, sc: l.filter((p) => p.source === 'sc').length, vk: l.filter((p) => p.source === 'vk').length, sp: l.filter((p) => p.source === 'sp').length, mix: l.filter((p) => p.source === 'mix').length };
}

// фигура вкатывается при выборе другого плейлиста. Медиатека перерисовывается несколько раз подряд (догрузились
// треки, цвет), и каждый раз фигура — новый элемент: продолжаем вкатывание с того места, где оно было, а не заново
let libCookieShown = null;
let libCookieAt = 0;
const LIB_COOKIE_MS = 700;
function libraryTrackRows(lib, empty) {
  lists.lib = lib.tracks;
  const rows = playlistMatches(lib.tracks, lib.trackQuery);
  if (!rows.length) return `<div class="empty">${lib.trackQuery?.trim() ? 'Ничего не найдено' : empty}</div>`;
  return `<div class="tracks">${rows.map(({ track, index }) => rowHtml(track, index, 'lib')).join('')}</div>`;
}

function renderLibrary() {
  const lib = state.lib;
  const activeSearch = document.activeElement?.dataset.input === 'lib-track-q' ? document.activeElement : null;
  const c = libraryCounts();
  const likes = likedEntries();
  const all = lib.lists || lib.counts ? [...likes, ...(lib.lists || [])] : null;
  const isLiked = (p) => p.id === 'liked' || p.id.startsWith('liked:');
  const shown = all ? all.filter((p) => lib.filter === 'all' || p.source === lib.filter || (p.id === 'liked' && lib.filter === 'mix')) : null;
  const sel = all ? all.find((p) => p.id === lib.selected) : null;
  if (sel && sel.id !== libCookieShown) { libCookieShown = sel.id; libCookieAt = performance.now(); }
  const cookieAge = performance.now() - libCookieAt;
  const cookieIn = sel && cookieAge < LIB_COOKIE_MS ? Math.round(cookieAge) + 1 : 0; // 1 — «только что», 0 — уже на месте
  const f = (v, label, dot) => `<button class="chip solid ${lib.filter === v ? 'on' : ''}" data-action="lib-filter" data-v="${v}">${dot ? `<span class="d" style="background:${dot}"></span>` : ''}${label}</button>`;
  const heart = (size, src = 'mix') => `<div class="cover" style="background:${(SRC_TINT[src] || SRC_TINT.mix)[0]}">${ICONS.heartOn.replace('width="20" height="20"', `width="${size}" height="${size}" style="color:${(SRC_TINT[src] || SRC_TINT.mix)[1]}"`)}</div>`;
  const kind = (p) => (p.id === 'liked' ? 'Все лайки' : isLiked(p) ? 'Лайки сервиса' : p.source === 'mix' ? 'Микс' : p.source === 'ya' ? 'Плейлист · Яндекс' : p.source === 'sc' ? 'Плейлист · SoundCloud' : p.source === 'vk' ? 'Плейлист · VK' : p.source === 'sp' ? 'Плейлист · Spotify' : 'Плейлист · YouTube Music');
  const row = (p) => `<button class="lib-row ${p.id === lib.selected ? 'sel' : ''}" data-action="lib-select" data-id="${esc(p.id)}">
      ${isLiked(p) ? heart('44%', p.source) : coverHtml(p)}
      <span class="lib-row-meta"><b>${esc(p.title)}</b><span>${isLiked(p) ? esc(p.sub) : esc(p.source === 'ya' ? 'Яндекс' : srcName(p.source)) + (p.count ? ' · ' + p.count : '')}</span></span>
    </button>`;
  const artists = state.favArtists.length ? `<div class="lib-list">${state.favArtists.map((x) => `<button class="lib-row" data-action="open-artist" data-ref="${esc((x.refs && (x.refs.ya || x.refs.yt)) || x.ref)}">
      ${coverHtml({ cover: x.cover, source: String(x.ref).slice(0, 2) }, 'round')}<span class="lib-row-meta"><b>${esc(x.name)}</b><span>${x.at ? 'любимый исполнитель' : 'из Яндекса'}</span></span></button>`).join('')}</div>`
    : '<div class="empty">Здесь будут любимые исполнители. Открой исполнителя и нажми ♥ рядом с «Слушать» — его треки станут чаще попадать в «Мою волну».</div>';
  const tr = lib.tracks;
  const count = (src) => (tr.some((t) => t.source === src) ? `<span class="dotsrc ${src}"></span>${tr.filter((t) => t.source === src).length}` : '');
  // цвет фигуры в углу: у лайков — цвет сервиса, у плейлиста — из обложки (подставится, когда посчитается)
  const tint = sel ? (isLiked(sel) ? (SRC_TINT[sel.source] || SRC_TINT.mix)[1] : lib.glow && lib.glow.id === sel.id ? lib.glow.color : 'var(--accent)') : 'var(--accent)';
  view.innerHTML = `<div class="lib">
    <div class="lib-side">
      <div class="lib-side-head">
        <h1 class="page">Медиатека</h1>
        ${SERVICES.filter(service => lib.likeErrors?.[service.id]).map(service =>
          `<button class="chip" data-action="retry-liked" data-v="${service.id}" title="${esc(lib.likeErrors[service.id])}">${service.name} · Повторить</button>`).join('')}
        <button class="icbtn" data-action="mix-builder" aria-label="Новый микс" title="Новый микс">${ICONS.plus}</button>
      </div>
      <div class="chips">${f('all', `Все · ${c.all}`)}${f('ya', 'Яндекс', 'var(--ya)')}${f('yt', 'YouTube', 'var(--yt-bright)')}${state.status.sc || c.sc ? f('sc', 'SoundCloud', 'var(--sc)') : ''}${state.status.vk ? f('vk', 'VK', 'var(--vk)') : ''}${state.status.sp || c.sp ? f('sp', 'Spotify', 'var(--sp)') : ''}${f('mix', 'Миксы', 'var(--accent)')}${f('artists', `Исполнители${state.favArtists.length ? ' · ' + state.favArtists.length : ''}`)}</div>
      <div class="lib-side-scroll">
        ${lib.filter === 'artists' ? artists : shown ? (shown.length ? `<div class="lib-list">${shown.map(row).join('')}</div>` : '<div class="empty">В этом сервисе плейлистов нет</div>') : `<div class="lib-list">${'<div class="lib-row"><span class="sk" style="width:48px;height:48px;border-radius:14px"></span><span class="lib-row-meta"><span class="sk" style="width:140px;height:13px;border-radius:6px"></span><span class="sk" style="width:80px;height:11px;border-radius:6px"></span></span></div>'.repeat(6)}</div>`}
        <div class="pill-seg lib-split" role="radiogroup" aria-label="Как показывать «Мне нравится»">${[[true, 'Лайки по сервисам'], [false, 'Одним списком']].map(([v, l]) => `<button role="radio" aria-checked="${!!state.settings.splitLiked === v}" class="${!!state.settings.splitLiked === v ? 'on' : ''}" data-action="split-liked" data-v="${v ? 1 : 0}">${l}</button>`).join('')}</div>
      </div>
    </div>
    <section class="lib-main" style="--lib-glow:${tint}">
      ${sel ? `<div class="lib-cookie ${cookieIn ? 'in' : ''}" ${cookieIn ? `style="animation-delay:-${cookieIn - 1}ms"` : ''} aria-hidden="true"></div>
      <div class="lib-main-scroll">
        <header class="lib-head" data-pl="${esc(sel.id)}">
          <span class="lib-eyebrow">${esc(kind(sel))}${tr ? ` · ${tr.length} ${pl(tr.length, 'трек', 'трека', 'треков')} · ${fmt(tr.reduce((a, t) => a + (t.duration || 0), 0))}` : ''}</span>
          <h2>${esc(sel.title)}</h2>
          <div class="row-actions">
            <button class="btn primary lib-play" data-action="pl-play" ${tr && tr.length ? '' : 'disabled'}>${ICONS.play}Слушать</button>
            <button class="btn lib-shuffle" data-action="pl-shuffle" ${tr && tr.length ? '' : 'disabled'}>${ICONS.shuffle}Перемешать</button>
            ${tr?.length ? `<button class="icbtn" data-action="lib-track-search" aria-label="Поиск по списку" title="Поиск по списку" aria-expanded="${!!lib.trackSearch}">${ICONS.search}</button>` : ''}
            ${tr && tr.length ? `<button class="icbtn" data-action="pl-transfer" aria-label="Перенести в другой сервис" title="Перенести в другой сервис">${ICONS.transfer}</button>` : ''}
            ${sel.source === 'mix' && !isLiked(sel) ? `<button class="icbtn" data-action="del-mix" aria-label="Удалить микс" title="Удалить микс">${ICONS.ban}</button>` : ''}
            <span class="grow"></span>
            ${tr ? `<span class="counts">${['ya', 'yt', 'sc', 'vk', 'sp'].map(count).join('')}</span>` : ''}
          </div>
        </header>
        ${tr ? `${lib.trackSearch ? `<div class="lib-track-search"><input type="search" data-input="lib-track-q" aria-label="Поиск по трекам" placeholder="${isLiked(sel) ? 'Найти в любимом' : 'Найти в плейлисте'}" value="${esc(lib.trackQuery || '')}"></div>` : ''}
        <div data-lib-track-rows>${libraryTrackRows(lib, isLiked(sel) ? 'В этом сервисе лайков пока нет.' : sel.source === 'mix' ? 'Микс пустой. Добавляй треки через «⋯» в любом списке.' : 'Здесь пока пусто')}</div>` : `<div class="tracks">${'<div class="trow"><span class="sk" style="width:44px;height:44px;border-radius:10px"></span><span class="sk" style="width:38%;height:13px;border-radius:6px"></span></div>'.repeat(7)}</div>`}
      </div>` : '<div class="empty lib-empty">Выбери плейлист слева</div>'}
    </section>
  </div>`;
  if (activeSearch) {
    const input = $('[data-input="lib-track-q"]', view);
    input?.focus({ preventScroll: true });
  }
  // фигура укатывается, пока листаешь к трекам: 0 — на месте, 1 — ушла (полностью к 280 px прокрутки)
  const libScroll = $('.lib-main-scroll', view);
  if (libScroll) {
    const main = libScroll.parentElement;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; main.style.setProperty('--lib-p', Math.min(1, libScroll.scrollTop / 280).toFixed(3)); });
    };
    libScroll.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }
  // цвет фигуры из обложки плейлиста: считаем один раз на плейлист и подставляем без перерисовки
  if (sel && !isLiked(sel) && sel.cover && !(lib.glow && lib.glow.id === sel.id)) {
    const id = sel.id;
    Promise.resolve(api.coverColor(sel.cover)).catch(() => null).then((rgb) => {
      if (!rgb || state.lib.selected !== id) return;
      state.lib.glow = { id, color: glowFrom(rgb) };
      const main = $('.lib-main', view);
      if (main && state.route === 'library') main.style.setProperty('--lib-glow', state.lib.glow.color);
    });
  }
}

function renderSearch() {
  const s = state.search;
  const arranged = arrangeSearch(s.res, s.filter, s.q);
  const merged = arranged.tracks;
  const { best, albums } = arranged;
  const artists = arranged.artists.filter((a) => a !== best);
  const srcLabel = (x) => (x === 'ya' ? 'Яндекс Музыка' : x === 'yt' ? 'YouTube Music' : srcName(x));
  const extra = s.loading || !s.res ? '' : `
    ${best ? `<button class="best-artist" data-action="open-artist" data-ref="${esc(best.ref)}">${coverHtml(best, 'round')}<span class="ba-meta"><span class="eyebrow">Исполнитель · ${esc(srcLabel(best.source))}</span><b>${esc(best.name)}</b><span class="muted">Популярное, альбомы и все треки</span></span><span class="ba-go">${ICONS.play}</span></button>` : ''}
    ${artists.length ? `<section><h2 class="sec" style="margin:18px 0 12px">Исполнители</h2><div class="artist-row">${artists.map((a) => `<button class="artist-chip" data-action="open-artist" data-ref="${esc(a.ref)}">${coverHtml(a, 'round')}<b>${esc(a.name)}</b><span>${badge(a.source)}</span></button>`).join('')}</div></section>` : ''}
    ${albums.length ? `<section><h2 class="sec" style="margin:18px 0 12px">Альбомы</h2><div class="recent-row">${albums.map((al) => `<button class="rcard" data-action="open-album" data-ref="${esc(al.ref)}">${coverHtml(al, '', true)}<b>${esc(al.title)}</b><span>${esc(al.artist || '')}${al.year ? ' · ' + esc(al.year) : ''}</span></button>`).join('')}</div></section>` : ''}
    ${merged.length ? `<div class="sec-head" style="margin:22px 0 12px"><h2 class="sec">Треки</h2><span class="grow"></span><button class="btn sm" data-action="search-next" title="Сразу после текущего трека">${ICONS.plus}Играть следующими</button><button class="btn sm" data-action="search-last">${ICONS.plus}В конец очереди</button></div>` : ''}`;
  const f = (v, label, dot) => `<button class="chip solid ${s.filter === v ? 'on' : ''}" data-action="search-filter" data-v="${v}">${dot ? `<span class="d" style="background:${dot}"></span>` : ''}${label}</button>`;
  view.innerHTML = `<div class="scroll">
    <h1 class="page">Поиск</h1>
    <form class="search-field" data-form="search" style="max-width:640px">${ICONS.search}<input name="q" type="search" value="${esc(s.q)}" placeholder="Трек или исполнитель" aria-label="Поиск"></form>
    ${s.res ? `<div class="chips">${f('all', 'Все')}${f('ya', `Яндекс · ${s.res.ya.length}`, 'var(--ya)')}${f('yt', `YouTube Music · ${s.res.yt.length}`, 'var(--yt-bright)')}${f('sc', `SoundCloud · ${(s.res.sc || []).length}`, 'var(--sc)')}${(s.res.vk || []).length ? f('vk', `VK · ${s.res.vk.length}`, 'var(--vk)') : ''}${(s.res.sp || []).length || state.status.sp ? f('sp', `Spotify · ${(s.res.sp || []).length}`, 'var(--sp)') : ''}</div>` : ''}
    ${extra}
    ${s.loading ? '<div class="skeleton" style="height:300px"></div>' : s.res ? (merged.length ? tracksHtml(merged, 'search') : !best && !artists.length && !albums.length ? '<div class="empty">Ничего не нашлось</div>' : '') : ''}
  </div>`;
  const input = $('input[name=q]', view);
  if (input && !s.res) input.focus();
}

function renderArtist() {
  const st = state.artist;
  const a = st.data;
  if (!a) {
    view.innerHTML = `<div class="page-view"><div class="artist-hero"><button class="back" data-action="back">${ICONS.back}Назад</button><div class="in">${st.error ? `<h1 class="artist-name" style="font-size:32px">Не удалось открыть исполнителя</h1><span class="muted">${esc(st.error)}</span>` : '<div class="skeleton" style="height:80px;width:50%"></div>'}</div></div></div>`;
    return;
  }
  if (ui2 && ui2.on()) return ui2.artist();
  const pref = sourcePref();
  const kinds = [['album', 'Альбомы'], ['single', 'Синглы и EP'], ['compilation', 'Сборники']].filter(([k]) => a.albums.some((x) => x.kind === k));
  const kind = kinds.some(([k]) => k === st.kind) ? st.kind : (kinds[0] || ['album'])[0];
  const albums = a.albums.filter((x) => x.kind === kind);
  lists['artist-popular'] = a.popular;
  const latest = a.albums.filter((x) => x.year).sort((x, y) => String(y.year).localeCompare(String(x.year)))[0];
  view.innerHTML = `<div class="page-view">
    <section class="artist-hero">
      ${a.cover ? `<img class="bg" src="${esc(a.cover)}" alt="">` : '<canvas id="artist-ribbon"></canvas>'}
      <button class="back" data-action="back">${ICONS.back}Назад</button>
      <div class="in">
        <div class="src-chips">${a.refs.ya ? `<span class="src-chip">${badge('ya')}есть в Яндексе</span>` : ''}${a.refs.yt ? `<span class="src-chip">${badge('yt')}есть в YouTube Music</span>` : ''}</div>
        <h1 class="artist-name">${esc(a.name)}</h1>
        ${a.listeners && a.listeners.ya ? `<span class="muted" style="font-size:14px">${Number(a.listeners.ya).toLocaleString('ru-RU')} слушателей за месяц в Яндексе</span>` : ''}
      </div>
    </section>
    <section class="act-row">
      <button class="bigplay" data-action="artist-play" aria-label="Слушать исполнителя">${ICONS.play}</button>
      <button class="icbtn" data-action="artist-shuffle" aria-label="Перемешать">${ICONS.shuffle}</button>
      <button class="icbtn fav-artist ${favOf(a) ? 'on' : ''}" data-action="artist-like" aria-pressed="${!!favOf(a)}" aria-label="${favOf(a) ? 'Убрать из любимых исполнителей' : 'В любимые исполнители'}" title="${favOf(a) ? 'В любимых — чаще в «Моей волне»' : 'Любимый исполнитель — чаще в «Моей волне»'}">${favOf(a) ? ICONS.heartOn : ICONS.heart}</button>
      <span class="grow"></span>
      <div class="pill-seg" role="radiogroup" aria-label="Источник">${[['auto', 'Вместе', ''], ['ya', 'Яндекс', 'ya'], ['yt', 'YouTube Music', 'yt']].map(([v, l, d]) => `<button role="radio" aria-checked="${pref === v}" class="${pref === v ? 'on' : ''}" data-action="set-pref" data-v="${v}">${d ? `<span class="dotsrc ${d}"></span>` : ''}${l}</button>`).join('')}</div>
    </section>
    <section class="two-col">
      <div class="main">
        <h2 class="sec" style="margin-bottom:10px">Популярное</h2>
        ${a.popular.length ? `<div class="tracks">${a.popular.map((r, i) => mergedRowHtml(r, i, 'artist-popular')).join('')}</div>` : '<div class="hint">Популярных треков нет</div>'}
        <button class="btn all-tracks" data-action="artist-all">${ICONS.list || ''}Все треки</button>
      </div>
      ${latest ? `<div class="side"><button class="release" data-action="open-album" data-ref="${esc(latest.ref)}">
        <span class="eyebrow">Последний релиз</span>
        <span class="row">${coverHtml(latest)}<span style="display:flex;flex-direction:column;gap:4px"><span style="font-size:18px;font-weight:700">${esc(latest.title)}</span><span class="muted" style="font-size:13px">${latest.kind === 'single' ? 'Сингл' : 'Альбом'}${latest.year ? ' · ' + esc(latest.year) : ''}</span></span></span>
      </button></div>` : ''}
    </section>
    ${a.albums.length ? `<section class="sect">
      <div class="sect-head"><h2>Альбомы и синглы</h2>${kinds.map(([k, l]) => `<button class="chip solid ${kind === k ? 'on' : ''}" data-action="artist-kind" data-v="${k}">${l}</button>`).join('')}</div>
      <div class="album-grid">${albums.map((al) => `<button class="album-tile" data-action="open-album" data-ref="${esc(al.ref)}">${coverHtml(al, '', true)}<span class="t">${esc(al.title)}</span><span class="s">${al.kind === 'single' ? 'Сингл' : al.kind === 'compilation' ? 'Сборник' : 'Альбом'}${al.year ? ' · ' + esc(al.year) : ''}</span></button>`).join('')}</div>
    </section>` : ''}
    ${a.similar.length ? `<section class="sect">
      <div class="sect-head"><h2>Похожие исполнители</h2></div>
      <div class="artist-grid">${a.similar.map((s) => `<button class="artist-tile" data-action="open-artist" data-ref="${esc(s.ref)}"><div class="cover round" style="background:#14101e">${esc((s.name || '?').charAt(0).toUpperCase())}${s.cover ? `<img src="${esc(s.cover)}" alt="">` : ''}</div><span class="t">${esc(s.name)}</span></button>`).join('')}</div>
    </section>` : ''}
  </div>`;
  if (!a.cover) new Ribbon($('#artist-ribbon'), { lines: 12, cy: 0.45, amp: 0.8, accent: accentColor() });
}

/** Простой список треков: «Все треки» исполнителя */
function renderTrackList() {
  const tl = state.trackList;
  view.innerHTML = `<div class="scroll">
    <button class="back" data-action="back">${ICONS.back}Назад</button>
    <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin:12px 0 18px">
      <div><span class="eyebrow">${esc(tl.sub)}</span><h1 class="page">${esc(tl.title)}</h1>${tl.tracks ? `<span class="muted" style="font-size:13px">${tl.tracks.length} ${pl(tl.tracks.length, 'трек', 'трека', 'треков')}</span>` : ''}</div>
      <div class="row-actions" style="padding:0"><button class="btn primary" data-action="tl-play" ${tl.tracks && tl.tracks.length ? '' : 'disabled'}>${ICONS.play}Слушать</button><button class="icbtn" data-action="tl-shuffle" aria-label="Вперемешку">${ICONS.shuffle}</button></div>
    </div>
    ${tl.error ? `<div class="hint err">${esc(tl.error)}</div>` : !tl.tracks ? '<div class="skeleton" style="height:320px"></div>' : tl.tracks.length ? tracksHtml(tl.tracks, 'tracklist') : '<div class="empty">Треков не нашлось</div>'}
  </div>`;
}

// ---------- История прослушиваний: что играло, по дням, с поиском ----------
function showPlay(p) {
  if (!p) return;
  const why = { region: 'региональное ограничение', account: 'нет входа', premium: 'нет Premium' };
  const rows = [
    new Date(p.playedAt).toLocaleString('ru-RU'),
    p.imported ? 'Импорт из Spotify · время оценено по длине трека' :
      p.listened != null ? 'Прослушано ' + fmt(p.listened) + (p.duration ? ' из ' + fmt(p.duration) : '') : '',
    p.skipped && 'Пропуск', p.repeatOne && 'Повтор одного трека',
    p.device && (p.imported ? 'Импортировано с устройства ' : '') + p.device,
    p.actualId && 'Spotify → ' + srcName(p.actualId.split(':')[0]) + ' · ' + (why[p.reason] || 'Spotify недоступен'),
    p.actualId && [p.actualArtist, p.actualTitle].filter(Boolean).join(' — ')
  ];
  const dialog = document.createElement('dialog');
  dialog.className = 'card play-info';
  dialog.innerHTML = `<h2>${esc(p.title)}</h2><p>${badge(p.source)} ${esc(p.artist)}</p>
    ${rows.filter(Boolean).map(r => `<p>${esc(r)}</p>`).join('')}
    <div class="row"><button class="btn" type="button">Закрыть</button><button class="link" type="button">Удалить из истории</button></div>`;
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.querySelector('.btn').onclick = () => dialog.close();
  const del = dialog.querySelector('.link');
  del.onclick = async () => {
    if (!del.dataset.ready) {
      del.dataset.ready = '1';
      del.textContent = 'Удалить это прослушивание?';
      return;
    }
    del.disabled = true;
    try {
      await api.cloud.removePlay({ owner: p.owner, trackId: p.trackId, playedAt: p.playedAt });
      dialog.close();
      state.stats.data = null;
      state.history.plays = null;
      await loadHistory();
      loadRecent();
    } catch (e) { del.disabled = false; del.textContent = e.message; }
  };
  dialog.showModal();
}
async function loadHistory() {
  const h = state.history;
  const pending = h.pending = {};
  h.error = null;
  try {
    const plays = await api.cloud.historyAll();
    if (state.history !== h || h.pending !== pending) return;
    h.plays = plays;
  } catch (e) {
    if (state.history !== h || h.pending !== pending) return;
    h.error = e.message;
    h.plays = h.plays || [];
  }
  if (state.route === 'history') renderHistory();
}
function historyDay(ts) {
  const d = new Date(ts);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const diff = Math.round((today - day) / 86_400_000);
  if (diff === 0) return 'Сегодня';
  if (diff === 1) return 'Вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}
function renderHistory() {
  const h = state.history;
  // при каждом открытии подтягиваем свежее (не чаще раза в минуту), пока — то, что уже есть
  if (!h.loading && (!h.plays || Date.now() - (h.at || 0) > 60_000)) { h.loading = true; h.at = Date.now(); loadHistory().finally(() => (h.loading = false)); }
  const q = h.q.trim().toLowerCase();
  const plays = (h.plays || []).filter(p => (!h.source || p.source === h.source) &&
    (!q || `${p.title} ${p.artist}`.toLowerCase().includes(q)));
  h.shown = plays;
  const tracks = plays.map((p) => {
    const i = p.trackId.indexOf(':');
    return { id: p.trackId, source: p.source || p.trackId.slice(0, i), srcId: p.trackId.slice(i + 1), title: p.title, artist: p.artist, cover: p.cover, duration: p.duration };
  });
  lists.history = tracks;
  let body = '';
  let lastDay = '';
  plays.forEach((p, i) => {
    const day = historyDay(p.playedAt);
    if (day !== lastDay) { body += `${lastDay ? '</div>' : ''}<h3 class="hist-day">${esc(day)}</h3><div class="tracks">`; lastDay = day; }
    const time = new Date(p.playedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    body += rowHtml(tracks[i], i, 'history', { num: false, event: p, time });
  });
  if (lastDay) body += '</div>';
  view.innerHTML = `<div class="scroll">
    <button class="back" data-action="back">${ICONS.back}Назад</button>
    ${profileTabs('history')}
    <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin:12px 0 18px">
      <div><span class="eyebrow">Все устройства · 90 дней</span><h1 class="page">История прослушиваний</h1></div>
      <form class="search-field" data-form="history-search" style="max-width:320px">${ICONS.search}<input name="q" type="search" value="${esc(h.q)}" placeholder="Найти трек из истории" aria-label="Поиск по истории"></form>
    </div>
    <div class="pill-seg" style="margin-bottom:16px">${['','ya','sp','sc','vk','yt'].map(id =>
      `<button class="${(h.source || '') === id ? 'on' : ''}" data-action="history-source" data-id="${id}">${id ? esc(srcName(id)) : 'Все'}</button>`).join('')}</div>
    ${h.error ? `<div class="hint err">${esc(h.error)}</div>` : ''}
    ${!h.plays ? '<div class="skeleton" style="height:320px"></div>' : plays.length ? body : `<div class="empty">${q ? 'В истории такого не нашлось' : 'История пока пустая — включи что-нибудь'}</div>`}
  </div>`;
  const input = $('[data-form="history-search"] input', view);
  if (input) {
    input.addEventListener('input', () => { h.q = input.value; const pos = input.selectionStart; renderHistory(); const again = $('[data-form="history-search"] input', view); again.focus(); again.setSelectionRange(pos, pos); });
  }
}

function renderAlbum() {
  const st = state.album;
  const al = st.data;
  if (!al) {
    view.innerHTML = `<div class="page-view"><section class="album-head"><button class="back" data-action="back">${ICONS.back}Назад</button>${st.error ? `<div class="info"><h1 style="font-size:32px">Не удалось открыть альбом</h1><span class="muted">${esc(st.error)}</span></div>` : '<div class="skeleton cover" style="width:240px;height:240px"></div>'}</section></div>`;
    return;
  }
  if (ui2 && ui2.on()) return ui2.album();
  const pref = sourcePref();
  lists['album'] = al.tracks;
  const total = al.tracks.reduce((s, r) => s + (r.duration || 0), 0);
  view.innerHTML = `<div class="page-view">
    <section class="album-head">
      <button class="back" data-action="back">${ICONS.back}Назад</button>
      ${coverHtml({ cover: al.cover, source: al.refs.ya ? 'ya' : 'yt' })}
      <div class="info">
        <span style="font-size:13px;font-weight:600;color:#b4b4bb">${al.kind === 'single' ? 'Сингл' : 'Альбом'}</span>
        <h1>${esc(al.title)}</h1>
        <div class="by">${al.artistRef ? `<button class="link-plain" style="color:var(--text);font-weight:600" data-action="open-artist" data-ref="${esc(al.artistRef)}">${esc(al.artist)}</button>` : esc(al.artist)}${al.year ? `<span>·</span><span>${esc(al.year)}</span>` : ''}<span>·</span><span>${al.tracks.length} треков, ${fmt(total)}</span>
        ${al.refs.ya ? badge('ya') : ''}${al.refs.yt ? badge('yt') : ''}</div>
      </div>
    </section>
    <section class="act-row">
      <button class="bigplay" data-action="album-play" aria-label="Слушать альбом">${ICONS.play}</button>
      <button class="icbtn" data-action="album-shuffle" aria-label="Перемешать">${ICONS.shuffle}</button>
      <span class="grow"></span>
      <span class="muted" style="font-size:13px">Играть из</span>
      <div class="pill-seg" role="radiogroup" aria-label="Источник воспроизведения">${[['auto', 'Авто', ''], ['ya', 'Яндекс', 'ya'], ['yt', 'YouTube Music', 'yt']].map(([v, l, d]) => `<button role="radio" aria-checked="${pref === v}" class="${pref === v ? 'on' : ''}" data-action="set-pref" data-v="${v}">${d ? `<span class="dotsrc ${d}"></span>` : ''}${l}</button>`).join('')}</div>
    </section>
    <section class="album-table">
      <div class="hd"><span style="text-align:right">#</span><span>Название</span><span>Где есть</span><span style="text-align:right">Время</span></div>
      <div class="tracks" style="padding-top:8px">${al.tracks.map((r, i) => {
        const t = pick(r);
        const any = r.ya || r.yt;
        const cur = t && player.current && player.current.id === t.id;
        return `<div class="trow ${cur ? 'cur' : ''} ${t ? '' : 'unavail'}" data-action="play-merged" data-list="album" data-i="${i}">
          <span class="n" style="text-align:right">${cur ? '▶' : i + 1}</span>
          <span class="meta"><span class="t" style="display:block">${esc(r.title)}</span><span class="s" style="display:block">${any ? artistLink(any) : ''}</span></span>
          ${availHtml(r, t)}
          <span class="dur" style="width:auto">${r.duration ? fmt(r.duration) : ''}</span>
        </div>`;
      }).join('')}</div>
      <p class="note">Блёклая метка — трек есть, но играет из другого источника; пустая — в этом сервисе трека нет. «Авто» берёт Яндекс, если трек там есть.</p>
    </section>
  </div>`;
}

const SVC_HELP = {
  ya: { manual: 'Вставить OAuth-токен вручную', input: '<input type="text" data-manual="ya" placeholder="y0_AgAAAA…">' },
  yt: { manual: 'Вставить cookies вручную (если Google не пускает в окне входа)', input: '<textarea rows="3" data-manual="yt" placeholder="SAPISID=…; __Secure-3PAPISID=…; …"></textarea>' },
  sc: {
    manual: 'Войти через свой браузер (если окно входа не пускает)',
    input: `<div class="hint" style="margin-bottom:8px">1. <button class="link-plain" data-action="open-url" data-url="https://soundcloud.com/signin" style="color:var(--accent)">Открой soundcloud.com</button> в своём браузере и войди.<br>2. Нажми F12 (на Mac — ⌥⌘I) → вкладка «Application» / «Хранилище» → Cookies → https://soundcloud.com.<br>3. Скопируй значение <b>oauth_token</b> и вставь сюда.</div><input type="text" data-manual="sc" placeholder="2-123456-…">`
  },
  vk: {
    manual: 'Что-то не работает?',
    input: `<div class="hint">VK Музыка в этой сборке экспериментальная: у VK нет открытого API, Nyao работает через сайт vk.com от имени твоей сессии. Если что-то не грузится — открой лог и пришли его разработчику.</div><button class="btn" data-action="vk-log">Открыть vk-debug.log</button>`
  }
};
/** Spotify: свой Client ID → вход (PKCE) → плеер на Web Playback SDK (нужен Premium) */
function spCard() {
  const s = state.spotify || {};
  const acc = state.status.sp;
  const eng = s.engine || { state: 'idle' };
  const engText = { idle: 'запустится с первым треком', loading: 'загружается…', connecting: 'подключается…', ready: 'готов', not_ready: 'нет связи, переподключается', failed: eng.message || 'ошибка' }[eng.state] || eng.state;
  const wv = s.widevine || {};
  const status = acc
    ? `Вход выполнен: ${esc(acc.name)}${acc.premium === false ? ' · без Premium плеер Spotify не играет — работают поиск и библиотека' : ''}`
    : 'Не подключено';
  return `<div class="card">
    <div class="svc">
      <div class="logo" style="background:var(--sp);color:#000">SP</div>
      <div class="info"><div class="name">Spotify</div><div class="st">${status}</div></div>
      ${acc ? '<button class="btn danger" data-action="sp-logout">Выйти</button>' : `<button class="btn primary" data-action="sp-login" ${s.hasClientId ? '' : 'disabled'}>Войти</button>`}
    </div>
    ${s.regionBlocked ? '<div class="hint" style="color:#ffb37a">Spotify сейчас отвечает «недоступен в этой стране». Без VPN Nyao его пропускает, остальные сервисы работают как обычно.</div>' : ''}
    ${acc ? `<div class="hint">Плеер: <b>${esc(engText)}</b> · Widevine: ${wv.ok ? 'готов' : esc(wv.reason || 'проверяется')}. Звук идёт из официального плеера Spotify — прослушивания засчитываются в твой Spotify.</div>` : ''}
    ${acc ? '' : `<div class="hint" style="margin-top:10px"><b>Один раз настроить</b><br>
      1. Открой <button class="link-plain" data-action="open-url" data-url="https://developer.spotify.com/dashboard" style="color:var(--accent)">developer.spotify.com/dashboard</button> → Create app (или своё приложение с телефона).<br>
      2. В Redirect URIs добавь адрес ниже — посимвольно:<br>
      <code style="user-select:all">${esc(s.redirect || '')}</code> <button class="link-plain" data-action="sp-copy-redirect" style="color:var(--accent)">Копировать</button><br>
      3. Отметь Web API и Web Playback SDK.<br>
      4. В User Management добавь почту своего Spotify.<br>
      5. Вставь Client ID из Basic Information. Client Secret не нужен.</div>
    <div class="manual" style="display:flex;gap:8px;margin-top:8px"><input type="text" data-sp-client placeholder="Client ID (32 символа)" value="${esc(s.clientId || '')}" style="flex:1"><button class="btn" data-action="sp-save-id">Сохранить</button></div>
    <div class="hint">Client ID и вход хранятся только на этом компьютере.</div>`}
    <details><summary>Что-то не работает?</summary><div class="manual"><button class="btn" data-action="sp-debug">Показать журнал</button><pre class="hint" id="sp-log" style="white-space:pre-wrap;max-height:320px;overflow:auto"></pre></div></details>
  </div>`;
}

function svcCard(svc) {
  const st = state.status[svc];
  const meta = SERVICES.find((x) => x.id === svc);
  const extra = svc === 'ya' && st && st.plus === false ? ' · без Плюса полные треки могут не играть' : svc === 'sc' && st ? ' · треки Go+ играют только отрывком' : svc === 'vk' ? ' · бета, только на ПК' : '';
  return `<div class="card">
    <div class="svc">
      <div class="logo" style="background:${meta.bg};color:${meta.fg}">${meta.short}</div>
      <div class="info"><div class="name">${meta.name}</div>
        <div class="st">${st ? `Вход выполнен: ${esc(st.name)}${st.error ? ' (токен не принят — войди заново)' : ''}${extra}` : svc === 'sc' ? 'Не подключено · поиск работает и без входа' : 'Не подключено'}</div></div>
      ${st ? `<button class="btn danger" data-action="logout" data-svc="${svc}">Выйти</button>` : `<button class="btn primary" data-action="login" data-svc="${svc}">Войти</button>`}
    </div>
    ${svc === 'yt' ? `<div class="hint svc-diag">Плейлисты не открываются? <button class="link-plain" data-action="yt-log">Открой отчёт</button> и пришли его разработчику — там только ошибки и структура ответа YouTube, без cookies и личных данных.</div>` : ''}
    <details><summary>${SVC_HELP[svc].manual}</summary>
      <div class="manual">${SVC_HELP[svc].input}
      ${svc === 'vk' ? '' : `<button class="btn" data-action="manual-save" data-svc="${svc}">Сохранить</button>`}</div>
    </details>
  </div>`;
}

/** Центр обновлений: версия, проверка релиза на GitHub, скачивание установщика */
// Каналы обновлений — как в центре обновлений macOS
const UPDATE_CHANNELS = [['stable', 'Обычные'], ['dev', 'Бета'], ['nightly', 'Red']];
const UPDATE_CHANNEL_HINT = {
  stable: 'Проверенные релизы.',
  dev: 'Бета: новое раньше всех, иногда с недочётами. Если обычный релиз новее — придёт он.',
  nightly: 'Nyao Music Red — эксперименты прямо из разработки, могут ломаться.'
};
/** Заметки релиза: текст как есть, а <sub>…</sub> (мелкий шрифт на GitHub) — мелким и здесь */
function notesHtml(text) {
  return esc(text).replace(/&lt;(sub|small)&gt;([\s\S]*?)&lt;\/\1&gt;/g, '<span class="notes-small">$2</span>');
}
function updateCardHtml() {
  const u = state.update;
  const i = u.info;
  const ready = u.hotReady || (i && i.staged);
  const hot = i && i.available && i.hot && api.updates.hot ? i.hot : null;
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);
  let status = 'Нажми «Проверить», чтобы посмотреть свежий релиз на GitHub.';
  if (u.checking) status = 'Проверяю…';
  else if (u.error) status = `Не получилось: ${esc(u.error)}`;
  else if (ready) status = 'Обновление скачано. Перезапуск займёт пару секунд — трек продолжит играть с того же места.';
  else if (hot) status = `Доступна версия <b>${esc(i.latest.label)}</b> · быстрое обновление, ${kb(hot.size)}`;
  else if (i && i.available) status = `Доступна версия <b>${esc(i.latest.label)}</b>${i.asset ? ` · ${(i.asset.size / 1048576).toFixed(0)} МБ` : ' · файла для этой системы в релизе нет'}`;
  else if (i) status = `Установлена последняя версия${i.latest ? ` (${esc(i.latest.label)})` : ''}.`;
  const pct = u.progress != null ? Math.round(u.progress * 100) : null;
  let button;
  if (ready) button = `<button class="btn primary" data-action="update-relaunch">Перезапустить</button>`;
  else if (hot) button = `<button class="btn primary" data-action="update-hot" ${u.hotBusy ? 'disabled' : ''}>${u.hotBusy ? 'Обновляю…' : 'Обновить за секунды'}</button>`;
  else if (i && i.available && i.asset) button = `<button class="btn primary" data-action="update-install" ${pct != null ? 'disabled' : ''}>${pct != null ? `Скачиваю… ${pct}%` : 'Скачать и установить'}</button>`;
  else button = `<button class="btn" data-action="update-check" ${u.checking ? 'disabled' : ''}>Проверить</button>`;
  const installed = state.versionInfo && state.versionInfo.installed;
  const channel = (i && i.channel) || (state.settings && state.settings.updateChannel) || (state.versionInfo && state.versionInfo.channel) || 'stable';
  return `<section class="card update-card">
    <div class="svc">
      <div class="logo" style="background:var(--accent-soft);color:var(--accent)"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg></div>
      <div class="info"><div class="name">Центр обновлений</div><div class="st">Сейчас: Nyao Music ${esc(state.version || '')}</div></div>
      ${button}
    </div>
    <div class="hint" id="update-status">${status}</div>
    ${pct != null ? `<div class="update-bar"><span style="width:${pct}%"></span></div>` : ''}
    ${i && i.available && i.notes ? `<details><summary>Что нового</summary><div class="hint" style="white-space:pre-wrap;margin-top:8px">${notesHtml(i.notes)}</div></details>` : ''}
    ${installed ? `<div class="hint" style="margin-top:6px">Код обновлён без установщика; установщиком стоит ${esc(installed)}.</div>` : ''}
    <div class="update-channel">
      <span>Канал обновлений</span>
      <div class="seg">${UPDATE_CHANNELS.map(([id, label]) => `<button class="${id === channel ? 'on' : ''}" data-action="update-channel" data-v="${id}">${label}</button>`).join('')}</div>
      <div class="hint">${UPDATE_CHANNEL_HINT[channel]}${i && !i.available && i.latest && i.latest.build < (i.current && i.current.build) ? ' Версия в этом канале старше установленной — обновление придёт, когда канал её догонит.' : ''}</div>
    </div>
    <div class="update-links">
      ${i && i.url ? `<button class="link-plain" data-action="update-page">Открыть релизы на GitHub</button>` : ''}
      ${hot && i.asset && !ready ? `<button class="link-plain" data-action="update-install">Скачать полный установщик</button>` : ''}
      ${installed ? `<button class="link-plain" data-action="update-reset-hot">Вернуть версию из установщика</button>` : ''}
    </div>
  </section>`;
}
async function checkUpdates(silent = false) {
  state.update.checking = true;
  state.update.error = null;
  if (isSettingsRoute()) renderSettings();
  try {
    state.update.info = await api.updates.check();
    if (state.update.info.required) showOutdated(state.update.info.minBuild);
    if (silent && state.update.info.available) toast(`Доступна Nyao Music ${state.update.info.latest.label} — ${state.update.info.hot ? 'обновить за секунды' : 'обновить'} можно в Настройках`);
  } catch (e) {
    state.update.error = e.message;
  }
  state.update.checking = false;
  if (isSettingsRoute()) renderSettings();
}

// ---------- Радио: эфир станций Яндекс Радио (main/live-radio.js) ----------
// Станции, жанры и «недавно звучало» — публичный API, вход не нужен. «Мои станции» — настройка radioFavs,
// едет на другие устройства через аккаунт Nyao. В плеере эфир — режим 'live': ‹ › листают станции.
const radioFavs = () => (Array.isArray(state.settings && state.settings.radioFavs) ? state.settings.radioFavs : []);
function stationLogo(st, cls = '') {
  const mark = esc(String(st.name || '?').replace(/^Радио\s+/i, '').slice(0, 2));
  // буквы — запасной вариант: видны, только если логотипа нет или он не загрузился (см. обработчик error ниже)
  return `<span class="st-logo ${cls} ${st.logo ? 'has-img' : ''}" style="background:${esc(st.bg || '#222226')}">${st.logo ? `<img src="${esc(st.logo)}" alt="" loading="lazy">` : ''}<b>${mark}</b></span>`;
}
// логотип станции не загрузился — показываем буквы (inline onerror запрещён CSP, ловим событие на документе)
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img && img.tagName === 'IMG' && img.parentElement && img.parentElement.classList.contains('st-logo')) {
    img.parentElement.classList.remove('has-img');
    img.remove();
  }
}, true);
function radioShown() {
  const r = state.radio;
  if (!r.stations) return null;
  const q = r.q.trim().toLowerCase();
  return r.stations.filter((st) => (r.genre === 'all' || st.genres.includes(r.genre)) && (!q || st.name.toLowerCase().includes(q) || (st.desc || '').toLowerCase().includes(q)));
}
function onAirPanelHtml() {
  const t = player.live ? player.current : null;
  if (!t) return `<div class="aside-head"><div class="empty">Выбери станцию — здесь будет то, что сейчас в эфире, и что звучало до этого.</div></div>`;
  const fav = radioFavs().includes(t.station);
  const a = player.onAir;
  const liked = a && a.yaId && player.liked.has(`ya:${a.yaId}`);
  const streams = t.streams || [];
  const recent = state.radio.recent || [];
  return `<div class="aside-head">
      <div class="onair-st">${stationLogo({ name: t.title, logo: t.cover, bg: t.bg }, 'md')}
        <div style="flex:1;min-width:0"><div class="t">${esc(t.title)}</div><div class="s clamp2">${esc(t.artist)}</div>${t.listeners ? `<div class="s"><span class="live-dot green" style="margin-right:6px"></span>${t.listeners.toLocaleString('ru-RU')} слушают</div>` : ''}</div>
        <button class="icon-btn ${fav ? 'on' : ''}" data-action="radio-fav" data-slug="${esc(t.station)}" aria-label="${fav ? 'Убрать из моих станций' : 'В мои станции'}" title="${fav ? 'Убрать из моих станций' : 'В мои станции'}">${fav ? ICONS.starOn : ICONS.star}</button></div>
      ${streams.length > 1 ? `<div class="pill-seg onair-streams" role="radiogroup" aria-label="Поток">${streams.map((x) => `<button role="radio" aria-checked="${x.slug === t.stream}" class="${x.slug === t.stream ? 'on' : ''}" data-action="radio-stream" data-v="${esc(x.slug)}">${esc(x.name || 'Эфир')}</button>`).join('')}</div>` : ''}
      <section class="onair-now">
        <div class="onair-live"><span class="live-dot"></span>Сейчас в эфире</div>
        ${a ? `<div class="onair-track">${coverHtml({ cover: a.cover, source: 'ya' }, 'sm')}<div style="min-width:0"><div class="t">${esc(a.title)}</div><div class="s">${esc(a.artist)}</div></div></div>
        ${a.yaId ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ${liked ? 'on' : ''}" data-action="radio-like">${liked ? ICONS.heartOn : ICONS.heart}${liked ? 'В лайках Яндекса' : 'В лайки Яндекса'}</button><button class="btn ghost" data-action="radio-full">Слушать целиком</button></div>` : ''}`
          : `<div class="s">${recent.length ? 'Сейчас реклама, новости или ведущие' : 'Станция не сообщает, что играет'}</div>`}
      </section>
    </div>
    ${recent.length ? `<div class="aside-body"><h3 class="onair-h">Недавно звучало</h3>${recent.slice(a ? 1 : 0, 30).map((x, i) => {
      const on = x.yaId && player.liked.has(`ya:${x.yaId}`);
      return `<div class="onair-row"><span class="tm">${x.at ? new Date(x.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : ''}</span><div style="flex:1;min-width:0"><div class="t">${esc(x.title)}</div><div class="s">${esc(x.artist)}</div></div>
        ${x.yaId ? `<button class="icon-btn ${on ? 'on' : ''}" data-action="radio-like" data-i="${i + (a ? 1 : 0)}" aria-label="${on ? 'Убрать из лайков' : 'В лайки Яндекса'}">${on ? ICONS.heartOn : ICONS.heart}</button>` : ''}</div>`;
    }).join('')}</div>` : ''}`;
}
function renderRadio() {
  const r = state.radio;
  const shown = radioShown();
  const favs = r.stations ? radioFavs().map((slug) => r.stations.find((x) => x.slug === slug)).filter(Boolean) : [];
  const cur = player.live && player.current;
  const card = (st) => `<button class="tile st-tile ${cur && cur.station === st.slug ? 'sel' : ''}" data-action="radio-play" data-slug="${esc(st.slug)}">
      <div class="st-box">${stationLogo(st, 'lg')}${st.listeners ? `<span class="st-count"><span class="live-dot green"></span>${st.listeners.toLocaleString('ru-RU')}</span>` : ''}</div>
      <div class="t">${esc(st.name)}</div><div class="s">${esc(st.desc || st.tag)}</div></button>`;
  view.innerHTML = `<div class="split">
    <div class="scroll">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap">
        <div><h1 class="page">Радио</h1><div class="hint">Прямой эфир${r.stations ? ` ${r.stations.length} станций` : ''} из Яндекс Радио</div></div>
        <label class="search-field" style="width:320px;max-width:100%">${ICONS.search}<input type="search" placeholder="Станция или жанр" value="${esc(r.q)}" data-input="radio-q" aria-label="Поиск станции"></label>
      </div>
      ${r.genres.length ? `<div class="chips" role="tablist" aria-label="Жанры"><button class="chip solid ${r.genre === 'all' ? 'on' : ''}" data-action="radio-genre" data-v="all">Все</button>${r.genres.map((g) => `<button class="chip solid ${r.genre === g.slug ? 'on' : ''}" data-action="radio-genre" data-v="${esc(g.slug)}">${esc(g.name)}</button>`).join('')}</div>` : ''}
      ${favs.length && r.genre === 'all' && !r.q ? `<h2 class="sec">Мои станции</h2><div class="tiles">${favs.map(card).join('')}</div>` : ''}
      ${r.error ? `<div class="empty">${esc(r.error)} <button class="btn" data-action="radio-reload">Ещё раз</button></div>`
        : shown ? (shown.length ? `<h2 class="sec">${r.genre === 'all' && !r.q ? 'Все станции' : 'Станции'}</h2><div class="tiles">${shown.map(card).join('')}</div>` : '<div class="empty">Ничего не нашлось</div>')
        : '<div class="tiles">' + '<div class="skeleton" style="aspect-ratio:1"></div>'.repeat(12) + '</div>'}
    </div>
    <aside class="aside" id="onair">${onAirPanelHtml()}</aside>
  </div>`;
}
async function loadRadio(force = false) {
  const r = state.radio;
  if (r.stations && !force) return;
  r.error = '';
  try {
    const [stations, genres] = await Promise.all([api.onair.stations(), api.onair.genres().catch(() => [])]);
    r.stations = stations;
    // жанры — только те, где есть станции, в порядке числа станций
    const n = new Map();
    for (const st of stations) for (const g of st.genres) n.set(g, (n.get(g) || 0) + 1);
    r.genres = genres.filter((g) => n.get(g.slug) >= 2).sort((a, b) => n.get(b.slug) - n.get(a.slug)).slice(0, 14);
  } catch (e) {
    r.error = `Не получилось загрузить станции: ${e.message}`;
  }
  if (state.route === 'radio') renderRadio();
}
function playStation(slug) {
  const r = state.radio;
  if (!r.stations) return;
  // очередь эфира — станции, которые сейчас видно на экране: ‹ › листают их
  const list = radioShown() && radioShown().some((x) => x.slug === slug) ? radioShown() : r.stations;
  r.recent = [];
  player.playLive(list, list.findIndex((x) => x.slug === slug), 'Радио');
}
function refreshOnAirPanel() {
  const el = state.route === 'radio' && $('#onair', view);
  if (el) el.innerHTML = onAirPanelHtml();
}
// что звучит в эфире: раз в 20 секунд, пока играет станция
let onAirTimer = 0;
let radioQTimer = 0;
async function pollOnAir() {
  clearTimeout(onAirTimer);
  const t = player.live && player.current;
  if (!t) return;
  try {
    const list = await api.onair.recent(t.station, t.stream);
    if (player.current !== t) return;
    state.radio.recent = list;
    // свежий трек (до 8 минут) считаем звучащим сейчас; у станций без треклиста — пусто
    const top = list[0] && (!list[0].at || Date.now() - list[0].at < 8 * 60_000) ? list[0] : null;
    player.setOnAir(top);
    refreshOnAirPanel();
  } catch {
    // не критично: эфир играет и без «сейчас звучит»
  }
  onAirTimer = setTimeout(pollOnAir, 20_000);
}

// ---------- Аккаунт Nyao (свой сервер): вход через Telegram, синхронизация, продолжение ----------
function nyaoAvatar(cls = 'av') {
  const u = state.cloud.loggedIn && state.cloud.user;
  if (u && u.picture) return `<span class="${cls} nyao-av"><img src="${esc(u.picture)}" alt=""></span>`;
  const letter = u ? esc(String(u.name || 'N').trim().charAt(0).toUpperCase()) : 'N';
  return `<span class="${cls} nyao-av">${letter}</span>`;
}
const PLATFORM_NAME = { win32: 'Windows', darwin: 'macOS', android: 'Android', linux: 'Linux' };
function ago(ts) {
  const m = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
  if (m < 2) return 'сейчас';
  if (m < 60) return `${m} мин назад`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ч назад`;
  return `${Math.round(h / 24)} дн назад`;
}
function nyaoCardHtml() {
  const c = state.cloud;
  if (!api.cloud) return '';
  if (!c.loggedIn) {
    return `<section class="card nyao-card">
      <div class="svc">${nyaoAvatar('logo')}
        <div class="info"><div class="name">Аккаунт Nyao</div>
          <div class="st">${c.logging ? 'Подтверди вход в браузере, а потом возвращайся сюда.' : 'Миксы, настройки волны и история на всех твоих устройствах + «продолжить с телефона».'}</div></div>
        ${c.logging ? '<button class="btn" data-action="cloud-cancel">Отмена</button>' : `<button class="btn primary" data-action="cloud-login">Войти</button>`}
      </div>
      <div class="hint">Токены Яндекса, YouTube и SoundCloud на сервер не отправляются — они остаются только на этом устройстве.</div>
    </section>`;
  }
  const u = c.user || {};
  const devs = c.devices;
  return `<section class="card nyao-card">
    <div class="svc">${nyaoAvatar('logo')}
      <div class="info"><div class="name">${esc(u.name || 'Аккаунт Nyao')}</div><div class="st">${u.username ? '@' + esc(u.username) + ' · ' : ''}синхронизация включена</div></div>
      <button class="btn" data-action="go" data-route="profile">Мой профиль</button>
      <button class="btn danger" data-action="cloud-logout">Выйти</button>
    </div>
    ${c.signIn ? `<div class="devices">
      <div class="eyebrow">Способы входа</div>
      <div class="dev"><span class="dev-info"><b>Telegram</b><span>Подключён</span></span></div>
      <div class="dev"><span class="dev-info"><b>Google</b><span>${c.signIn.google ? 'Подключён' : 'Не подключён'}</span></span>
        ${c.googleLinking ? '<button class="btn" data-action="cloud-cancel">Отмена</button>' : `<button class="btn" data-action="${c.signIn.google ? 'cloud-google-unlink' : 'cloud-google-link'}">${c.signIn.google ? 'Отвязать' : 'Привязать'}</button>`}
      </div>
    </div>` : ''}
    <div class="devices">
      <div class="eyebrow">Устройства</div>
      ${devs ? devs.map((d) => `<div class="dev"><span class="dev-ic">${d.platform === 'android' ? '📱' : '💻'}</span><span class="dev-info"><b>${esc(d.device || PLATFORM_NAME[d.platform] || 'Устройство')}</b><span>${d.current ? 'это устройство' : 'был ' + ago(d.lastSeen)}</span></span>${d.current ? '' : `<button class="link-plain" data-action="cloud-device-remove" data-id="${esc(d.id)}">Отключить</button>`}</div>`).join('') : '<div class="skeleton" style="height:44px"></div>'}
      <button class="link-plain" data-action="legacy-pair">Подключить по коду — Nyao Legacy на Android 4</button>
    </div>
    <div class="hint">Токены музыкальных сервисов на сервере не хранятся — они остаются на устройствах. Для Nyao Legacy они передаются зашифрованными ключом самого устройства.</div>
  </section>`;
}
const TG_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.9 4.3 18.7 19.4c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 8.9-8c.4-.3-.1-.5-.6-.2L6.5 13.2 1.8 11.7c-1-.3-1-1 .2-1.5L20.6 3c.9-.3 1.6.2 1.3 1.3z"/></svg>';

function resetHistory() {
  state.history = { plays: null, q: '', error: null };
  state.stats = { period: '30d', data: null, error: null, loading: false };
  state.top = state.recent = null;
  state.recentLoading = false;
  player.performance.lastCopy = null;
  lists.history = lists['stats-top'] = lists['home-recent'] = [];
  if (state.social) state.social.user = null;
}
async function loadCloud() {
  if (!api.cloud) return;
  const st = await api.cloud.status().catch(() => null);
  if (!st) return;
  if (state.cloud.user?.id !== st.user?.id) resetHistory();
  state.cloud.loggedIn = st.loggedIn;
  state.cloud.user = st.user;
  if (st.loggedIn && ui2) ui2.closeWelcome();
  await loadStatus();
  renderAccounts();
  if (st.loggedIn) {
    loadOthers();
    // свежий профиль с сервера: в нём, например, отметка разработчика
    loadCloudDevices(true);
    friends.load().then(() => {
      friendsBadge = friends.unread();
      renderRail();
      friends.askNick();
    });
  }
}
async function loadCloudDevices(silent = false) {
  const account = state.cloud;
  try {
    const me = await api.cloud.me();
    if (account !== state.cloud) return;
    state.cloud.user = me.user;
    state.cloud.accountError = false;
    state.cloud.devices = me.devices;
    state.cloud.signIn = me.signIn;
  } catch (e) {
    const st = await api.cloud.status().catch(() => ({ loggedIn: false }));
    if (account !== state.cloud) return;
    state.cloud.loggedIn = st.loggedIn;
    state.cloud.accountError = st.loggedIn;
    if (st.loggedIn && !silent) toast(e.message, true);
  }
  if (isSettingsRoute()) renderSettings();
}
async function loadOthers() {
  if (!state.cloud.loggedIn) return;
  try {
    const list = await api.cloud.others();
    const cur = player.current;
    // показываем только свежее (за последние 12 часов) и не то, что уже играет здесь
    state.cloud.others = list.filter((d) => d.track && Date.now() - d.updatedAt < 12 * 3600_000 && !(cur && cur.id === d.track.id)).slice(0, 1);
  } catch {
    state.cloud.others = [];
  }
  if (state.route === 'home') renderHome();
}
function openCloudSignIn(onSelect = cloudLogin) {
  if (!api.cloud || state.cloud.logging || state.cloud.loggedIn || $('#cloud-sign-in')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'cloud-sign-in';
  dialog.className = 'modal cloud-sign-in';
  dialog.setAttribute('aria-labelledby', 'cloud-sign-in-title');
  dialog.innerHTML = `<h2 id="cloud-sign-in-title">Войти в Nyao</h2>
    <div class="hint">Google подойдёт, если он уже привязан к твоему аккаунту Nyao.</div>
    <button class="btn" data-provider="telegram" autofocus>${TG_ICON}Войти через Telegram</button>
    <button class="btn" data-provider="google" disabled>Войти через Google</button>
    <span class="hint" role="status">Проверяем доступность Google…</span>
    <div class="modal-foot"><button class="btn" data-close>Не сейчас</button></div>`;
  const google = $('[data-provider="google"]', dialog);
  const status = $('[role="status"]', dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button && event.target !== dialog) return;
    if (event.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) return;
    }
    if (button?.disabled) return;
    dialog.close();
    if (button?.dataset.provider && !state.cloud.loggedIn) onSelect(button.dataset.provider);
  });
  document.body.appendChild(dialog);
  dialog.showModal();
  Promise.resolve(api.cloud.providers?.()).then((providers) => {
    if (!dialog.open) return;
    google.disabled = providers?.google !== true;
    status.textContent = google.disabled ? 'Вход через Google сейчас недоступен.' : '';
  }).catch(() => {
    if (dialog.open) status.textContent = 'Не удалось проверить вход через Google. Попробуй открыть окно снова.';
  });
}

async function cloudLogin(provider) {
  if (state.cloud.logging) return;
  state.cloud.logging = true;
  if (isSettingsRoute()) renderSettings();
  try {
    const user = await api.cloud.login(provider);
    resetHistory();
    state.cloud.loggedIn = true;
    state.cloud.user = user;
    pullFlags(true);
    await loadStatus();
    toast(`Привет, ${user.name}! Синхронизация включена`);
    loadOthers();
    loadCloudDevices();
    friends.load().then(() => friends.askNick());
  } catch (e) {
    if (!/отмен/i.test(e.message)) toast(e.message, true);
  }
  state.cloud.logging = false;
  renderAccounts();
  if (isSettingsRoute()) renderSettings();
}
function continueHtml() {
  const d = state.cloud.others[0];
  if (!d) return '';
  const t = d.track;
  const pos = d.playing ? d.position + (Date.now() - d.updatedAt) / 1000 : d.position;
  return `<section class="continue-card">
    ${coverHtml(t, 'sm')}
    <div class="meta"><span class="eyebrow">${d.platform === 'android' ? '📱' : '💻'} Продолжить с «${esc(d.device)}» · ${ago(d.updatedAt)}</span>
      <b>${esc(t.title)}</b><span class="muted">${esc(t.artist)} · ${fmt(Math.min(pos, t.duration || pos))}</span></div>
    <button class="btn primary" data-action="resume-device" data-id="${esc(d.deviceId)}">${ICONS.play}Продолжить</button>
    <button class="icbtn" data-action="resume-dismiss" data-id="${esc(d.deviceId)}" aria-label="Скрыть">✕</button>
  </section>`;
}
let nowTimer;
let lastQueueKey = '';
function pushNow(force = false) {
  roomPush();
  if (!api.cloud || !state.cloud.loggedIn) return;
  clearTimeout(nowTimer);
  nowTimer = setTimeout(() => {
    const t = player.current;
    // очередь («откуда играет и что дальше») — только когда она поменялась, чтобы перенос на другое устройство брал весь список
    const key = t ? `${t.id}|${player.index}|${player.queue.length}|${player.mode}|${player.label}` : '';
    const queue = t && key !== lastQueueKey ? queueSnapshot(player.queue, player.index, player.label, player.mode) : null;
    lastQueueKey = key;
    api.cloud.now({ track: t, position: player.audio.currentTime || 0, playing: player.playing, context: player.mode || '', volume: player.audio.volume, force: force === true, ...(queue ? { queue } : {}) }).catch(() => {});
  }, force === true ? 100 : 800);
}
/** Забрать музыку с другого устройства: весь его список или волну, с того же места */
function playHandoff(d, fallbackLabel) {
  const plan = handoffPlan(d);
  if (!plan) return;
  if (state.room && !state.room.isHost) leaveRoom(true);
  playListAt(plan.tracks, plan.index, plan.label || fallbackLabel, plan.position);
  if (plan.mode === 'wave') {
    player.mode = 'wave';
    player.maybeMore();
  }
  renderBar();
}

/** macOS: оформление Nyao (как на Windows) или Liquid Glass — как выбор темы на Android */
function themePickerHtml() {
  const cur = IS_MAC ? 'glass' : 'nyao';
  const opts = [['nyao', 'Nyao', 'как на Windows'], ['glass', 'Liquid Glass', 'стекло и размытие macOS']];
  return `<div class="accent-pick">
    <div><b>Оформление</b><span class="hint">Окно перезагрузится в новой теме, музыка продолжит играть с того же места.</span></div>
    <div class="seg theme-seg" role="radiogroup" aria-label="Оформление">${opts.map(([v, n, h]) => `<button role="radio" aria-checked="${cur === v}" class="${cur === v ? 'on' : ''}" data-action="set-theme" data-v="${v}"><b>${n}</b><span>${h}</span></button>`).join('')}</div>
  </div>`;
}

function accentPickerHtml() {
  const cur = (state.settings && state.settings.accent) || 'lavender';
  return `<div class="accent-pick">
    <div><b>Акцентный цвет</b><span class="hint">Как в Android 16: один цвет красит фигуры «Моей волны», кнопки, выделение и прогресс. «Из обложки» подстраивается под текущий трек.</span></div>
    <div class="accent-row" role="radiogroup" aria-label="Акцентный цвет">${ACCENTS.map(([id, label]) => {
      const p = id === 'cover' ? null : paletteFor(id, { mac: IS_MAC });
      const sw = p ? `<span class="sw"><i style="background:${p.a}"></i><i style="background:${p.strong}"></i><i style="background:${p.deep}"></i></span>` : '<span class="sw cover"></span>';
      return `<button class="accent-sw ${cur === id ? 'on' : ''}" role="radio" aria-checked="${cur === id}" data-action="set-accent" data-v="${id}">${sw}<span class="nm">${label}</span></button>`;
    }).join('')}</div>
  </div>`;
}

// ---------- Профиль: аккаунт, друзья, комнаты и все настройки (как на Android) ----------
const PROFILE_ROUTES = ['settings', 'friends', 'together', 'stats', 'user', 'profile'];
const RI = {
  stats: 'M5 20V11M12 20V5M19 20v-6',
  devices: 'M3 5.5h13v9H3zM7 18.5h5M9.5 14.5v4M18.5 9h2.5v10.5h-2.5z',
  person: 'M12 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 1 0 0 7M5 20c.9-3.6 3.6-5.5 7-5.5s6.1 1.9 7 5.5',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  sound: 'M4 9.5h3.5L12 5v14l-4.5-4.5H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11',
  keys: 'M3.5 6.5h17v11h-17zM7 10h1M11 10h2M16 10h1M7.5 14h9',
  lyrics: 'M5 7h14M5 12h14M5 17h9',
  dev: 'M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14',
  gear: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1',
  palette: 'M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.7-.8 1.7-1.6 0-1-.9-1.5-.9-2.4 0-.9.7-1.5 1.6-1.5h2c2 0 3.6-1.6 3.6-3.6 0-4.4-3.6-7.9-8-7.9M7.5 12a1 1 0 1 0 0 .1M10 8a1 1 0 1 0 0 .1M14.5 8a1 1 0 1 0 0 .1',
  update: 'M20 12a8 8 0 1 1-2.3-5.7M20 4.5v4h-4',
  info: 'M12 21a9 9 0 1 0 0-18a9 9 0 1 0 0 18M12 11v5M12 7.8v.2',
  puzzle: 'M9.5 4.5a2 2 0 0 1 4 0V6H18v4.5h1.5a2 2 0 0 1 0 4H18V19h-4.5v-1.5a2 2 0 0 0-4 0V19H5v-4.5h1.5a2 2 0 0 0 0-4H5V6h4.5z',
  chevron: 'M9.5 6l6 6-6 6'
};
function rowIcon(d) {
  return `<span class="srow-ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg></span>`;
}
function srow({ icon, lead, title, value, ok, action = 'set-sec', sec, route, extra = '' }) {
  const data = route ? `data-action="go" data-route="${route}"` : `data-action="${action}" data-sec="${esc(sec || '')}"`;
  return `<button class="srow" ${data} ${extra}>${lead || rowIcon(icon)}<span class="srow-t">${title}</span>${value ? `<span class="srow-v ${ok ? 'ok' : ''}">${value}</span>` : ''}<svg class="srow-ch" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="${RI.chevron}"/></svg></button>`;
}
function sgroup(title, rows) {
  return `<section class="sgroup"><div class="sgroup-t">${title}</div><div class="sgroup-b">${rows.join('')}</div></section>`;
}
/** Вкладки раздела профиля: Профиль / Друзья / Вместе */
function profileTabs(active) {
  const t = (route, label) => `<button class="ptab ${active === route ? 'on' : ''}" data-action="go" data-route="${route}">${label}</button>`;
  return `<div class="ptabs">${t('settings', 'Профиль')}${t('friends', 'Друзья')}${t('together', 'Вместе')}${t('history', 'История')}</div>`;
}
const SECTIONS = {
  account: 'Аккаунт Nyao', sound: 'Звук и воспроизведение', lyrics: 'Текст песни', dev: 'Разработчик', keys: 'Управление и окно', view: 'Вид приложения',
  lastfm: 'Last.fm', addons: 'Дополнения', discord: 'Discord', updates: 'Обновления', about: 'О приложении', wave: 'Моя волна'
};
function sectionTitle(sec) {
  if (sec === 'svc:sp-go') return 'Spotify (go-librespot)';
  if (sec === 'svc:sp-native') return 'Spotify (librespot)';
  if (sec && sec.startsWith('svc:')) return (SERVICES.find((x) => x.id === sec.slice(4)) || {}).name || 'Сервис';
  return SECTIONS[sec] || 'Настройки';
}

function renderSettings() {
  const sec = state.params && state.params.section;
  if (sec) return renderSettingsSection(sec);
  if (ui2 && ui2.on()) { ui2.settings(); refreshLastfm(); return; }
  const c = state.cloud;
  const u = c.user || {};
  const prof = state.social && state.social.profile;
  const connected = SERVICES.filter((x) => state.status[x.id]);
  const visLabel = prof ? (prof.invisible ? 'невидимка' : prof.visibility === 'all' ? 'видят все' : prof.visibility === 'nobody' ? 'скрыт' : 'только друзья') : '';
  // отдельные «Настройки» — только группы настроек; профиль тогда — только шапка и «Профиль»
  const part = state.route === 'prefs' ? 'prefs' : navPrefs() ? 'profile' : 'all';
  const showProfile = part !== 'prefs';
  const showPrefs = part !== 'profile';
  view.innerHTML = `<div class="scroll settings phub">
    ${part === 'prefs' ? '<h1 class="page">Настройки</h1>' : profileTabs('settings')}
    ${showProfile ? `
    <button class="pcard" ${c.loggedIn ? 'data-action="fr-me"' : 'data-action="set-sec" data-sec="account"'}>
      ${nyaoAvatar('pcard-av')}
      <span class="pcard-info"><b>${esc(c.loggedIn ? u.name || 'Аккаунт Nyao' : 'Аккаунт Nyao')}</b>
        <span class="hint">${c.loggedIn ? (prof ? '@' + esc(prof.nick) : u.username ? '@' + esc(u.username) : 'синхронизация включена') : c.logging ? 'Подтверди вход в браузере' : 'Войди, чтобы история, миксы и друзья были везде'}</span>
        ${connected.length ? `<span class="pcard-svcs">${connected.map((x) => svcDot(x)).join('')}</span>` : ''}</span>
      ${c.loggedIn ? '' : c.logging ? '<span class="btn" data-action="cloud-cancel">Отмена</span>' : `<span class="btn primary" data-action="cloud-login">Войти</span>`}
    </button>
    ${sgroup('Профиль', [
      srow({ icon: RI.stats, title: 'Статистика', route: 'stats' }),
      srow({ icon: RI.devices, title: 'Устройства', action: 'open-connect' }),
      ...(c.loggedIn ? [srow({ icon: RI.edit, title: 'Мой профиль и приватность', value: visLabel, route: 'profile' })] : []),
      srow({ icon: RI.person, title: 'Аккаунт Nyao', value: c.loggedIn ? 'вход выполнен' : 'не выполнен', ok: c.loggedIn, sec: 'account' })
    ])}` : ''}
    ${part === 'profile' ? sgroup('Настройки', [srow({ icon: RI.gear, title: 'Все настройки', route: 'prefs' })]) : ''}
    ${showPrefs ? `${sgroup('Приложение', [
      srow({ icon: RI.sound, title: 'Звук и воспроизведение', value: normalizeEq(state.settings.eq).on ? 'эквалайзер вкл.' : '', sec: 'sound' }),
      srow({ icon: RI.lyrics, title: 'Текст песни', value: LYRIC_PROVIDERS[(lyricsOrder().find((p) => p.on) || { id: 'ya' }).id].name, sec: 'lyrics' }),
      srow({ icon: RI.keys, title: 'Управление и окно', sec: 'keys' })
    ])}
    ${sgroup('Оформление', [
      srow({ icon: RI.palette, title: 'Вид приложения', value: layout() === 'wave' ? 'Моя волна' : 'Плеер', sec: 'view' })
    ])}
    ${sgroup('Сервисы', [...SERVICES.map((x) => srow({ lead: svcDot(x), title: x.name, value: state.status[x.id] ? 'подключено' : 'войти', ok: !!state.status[x.id], sec: 'svc:' + x.id })), ...(state.spotify?.go?.flag ? [srow({ lead: svcDot(SERVICES.find(x => x.id === 'sp')), title: 'Spotify (go-librespot)', value: state.spotify.go.active ? 'используется' : 'эксперимент', ok: state.spotify.go.active, sec: 'svc:sp-go' })] : []), ...(nativeVisible() ? [srow({ lead: svcDot(SERVICES.find(x => x.id === 'sp')), title: 'Spotify (librespot)', value: state.spotify.native.active ? 'используется' : 'эксперимент', ok: state.spotify.native.active, sec: 'svc:sp-native' })] : [])])}
    ${sgroup('Интеграции', [
      srow({ icon: RI.puzzle, title: 'Дополнения', value: addonsOn() ? `включено ${addonsOn()}` : 'Last.fm, оверлей для OBS', ok: addonsOn() > 0, sec: 'addons' }),
      srow({ lead: '<span class="dot" style="background:#5865F2;color:#fff">D</span>', title: 'Статус в Discord', value: state.settings.discordRpc ? 'включён' : 'выключен', ok: !!state.settings.discordRpc, sec: 'discord' })
    ])}
    ${isDev() ? sgroup('Разработчик', [srow({ icon: RI.dev, title: 'Разработчик', value: 'тесты и диагностика', sec: 'dev' })]) : ''}
    ${sgroup('О приложении', [
      srow({ icon: RI.update, title: 'Обновления', value: state.update.info && state.update.info.available ? 'есть новая версия' : esc(state.version || ''), ok: !!(state.update.info && state.update.info.available), sec: 'updates' }),
      srow({ icon: RI.info, title: 'О приложении', sec: 'about' })
    ])}` : ''}
  </div>`;
  refreshLastfm();
}

function renderSettingsSection(sec) {
  if (sec === 'lastfm') { state.addonSel = 'nyao.lastfm'; sec = 'addons'; }
  if (sec === 'addons') return renderAddons();
  let body = '';
  if (sec === 'account') body = state.cloud.loggedIn && !ui2.on()
    ? accountPage(state.cloud, { esc, ago, avatar: nyaoAvatar, telegram: TG_ICON, icons: RI, icon: rowIcon, platforms: PLATFORM_NAME })
    : nyaoCardHtml();
  else if (sec === 'sound') body = soundCardHtml() + eqCardHtml();
  else if (sec === 'lyrics') body = lyricsCardHtml();
  else if (sec === 'dev' && isDev()) body = devCardHtml();
  else if (sec === 'keys') body = controlCardHtml();
  else if (sec === 'wave') body = waveControlsHtml();
  else if (sec === 'view') body = `<section class="card">
      <div class="hint">Что главное при запуске. Через аккаунт Nyao едет на все устройства.</div>
      ${layoutChoiceHtml(layout(), 'data-action="set-layout"')}
      ${ON_MAC ? themePickerHtml() : ''}
      ${accentPickerHtml()}
      <div class="pref-row"><span><b>«Мне нравится» по сервисам</b><span class="hint">Отдельные плейлисты лайков Яндекса, YouTube Music и SoundCloud — плюс общий.</span></span>
        <button class="switch ${state.settings.splitLiked ? 'on' : ''}" role="switch" aria-checked="${!!state.settings.splitLiked}" aria-label="«Мне нравится» по сервисам" data-action="split-liked" data-v="${state.settings.splitLiked ? 0 : 1}"><span></span></button></div>
      ${layout() === 'player' ? `<div class="pref-row"><span><b>Вкладка «Моя волна» в меню</b><span class="hint">В режиме «Плеер» волна живёт плиткой на главной. Можно вернуть её отдельной вкладкой.</span></span>
        <button class="switch ${state.settings.waveTab ? 'on' : ''}" role="switch" aria-checked="${!!state.settings.waveTab}" aria-label="Вкладка «Моя волна» в меню" data-action="toggle-wavetab"><span></span></button></div>` : ''}
      <div class="pref-row"><span><b>Вкладка «Радио» в меню</b><span class="hint">Прямой эфир 300+ станций из Яндекс Радио. Вход не нужен</span></span>
        <button class="switch ${state.settings.radioTab !== false ? 'on' : ''}" role="switch" aria-checked="${state.settings.radioTab !== false}" aria-label="Вкладка «Радио» в меню" data-action="toggle-radiotab"><span></span></button></div>
      <div class="pref-row"><span><b>«Друзья» отдельной кнопкой</b><span class="hint">Друзья, профили и заявки — в боковой панели, а не внутри профиля</span></span>
        <button class="switch ${navFriends() ? 'on' : ''}" role="switch" aria-checked="${navFriends()}" aria-label="«Друзья» отдельной кнопкой" data-action="toggle-nav" data-k="navFriends"><span></span></button></div>
      <div class="pref-row"><span><b>«Настройки» отдельной кнопкой</b><span class="hint">В профиле остаются аккаунт, статистика и устройства, всё остальное — на своей странице</span></span>
        <button class="switch ${navPrefs() ? 'on' : ''}" role="switch" aria-checked="${navPrefs()}" aria-label="«Настройки» отдельной кнопкой" data-action="toggle-nav" data-k="navPrefs"><span></span></button></div>
    </section>`;
  else if (sec === 'svc:sp-go' && state.spotify?.go?.flag) body = `<div class="pref-row"><span><b>Spotify (go-librespot)</b><span class="hint">${state.spotify.loggedIn ? 'Запусти go-librespot с API на 127.0.0.1:3678 и войди в тот же аккаунт Spotify, что и в Nyao.' : 'Сначала подключи обычный Spotify в Nyao: он нужен для поиска и библиотеки.'}</span></span>${!state.spotify.loggedIn ? '<button class="btn" data-action="set-sec" data-sec="svc:sp">Открыть обычный Spotify</button>' : `<button class="btn" data-action="dev-go-use">${state.spotify.go.active ? 'Вернуться к обычному Spotify' : 'Использовать go-librespot'}</button>`}</div>`;
  else if (sec === 'svc:sp-native' && nativeVisible()) body = librespotCard(state.spotify.native, esc);
  else if (sec === 'svc:sp') body = spCard() + `<div class="pref-row"><span><b>Импорт истории Spotify</b><span class="hint">Добавлять прослушивания вне Nyao с этого устройства</span></span>
    <button class="switch ${state.settings.importSpotify !== false ? 'on' : ''}" role="switch" aria-label="Импорт истории Spotify" aria-checked="${state.settings.importSpotify !== false}" data-action="spotify-import"><span></span></button></div>`;
  else if (sec.startsWith('svc:')) body = svcCard(sec.slice(4));
  else if (sec === 'lastfm') body = `<section class="card" id="lastfm-card">${lastfmCardInner()}</section>`;
  else if (sec === 'discord') body = discordCardHtml();
  else if (sec === 'updates') body = updateCardHtml();
  else if (sec === 'about') body = `<section class="card">
      <div class="hint">Nyao Music ${esc(state.version || '0.2')} · оформление ${IS_MAC ? 'Liquid Glass' : 'Nyao'}. Сервисы подключены через неофициальные API, поэтому после их обновлений что-то может сломаться; тексты песен — из Яндекс Музыки, LRCLIB и YouTube Music.</div>
      <div><button class="btn" data-action="onboarding">Показать приветствие снова</button></div>
    </section>`;
  view.innerHTML = `<div class="scroll settings psec">
    <div class="psec-head"><button class="icon-btn" data-action="set-sec" data-sec="" aria-label="Назад"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg></button><h1 class="page">${esc(sectionTitle(sec))}</h1></div>
    ${body}
  </div>`;
  $$('input[data-input="share"], input[data-input="fresh"]', view).forEach(setRangeFill);
  if (sec === 'discord') refreshRpcStatus();
  if (sec === 'dev' && isDev() && !devState.info) loadDevInfo();
  if (sec === 'lastfm') refreshLastfm();
  if (sec === 'account' && ui2.on() && state.cloud.loggedIn && !state.cloud.devices && !state.cloud.accountError) loadCloudDevices();
}

function eqCardHtml() {
  const e = normalizeEq(state.settings.eq);
  return `<section class="card eq-card">
    <div class="pref-row"><span><b>Эквалайзер</b><span class="hint">Настраивает звук всех сервисов сразу. Выключен — звук без изменений.</span></span>
      <button class="switch ${e.on ? 'on' : ''}" role="switch" aria-checked="${e.on}" aria-label="Эквалайзер" data-action="eq-toggle"><span></span></button></div>
    <div class="eq-presets ${e.on ? '' : 'off'}">${EQ_PRESETS.map(([id, name]) => `<button class="chip ${e.preset === id ? 'on' : ''}" data-action="eq-preset" data-v="${id}">${name}</button>`).join('')}${e.preset === 'custom' ? '<button class="chip on" disabled>Свой</button>' : ''}</div>
    <div class="eq-bands ${e.on ? '' : 'off'}">${EQ_BANDS.map((hz, i) => `<label class="eq-band"><span class="eq-db" id="eq-db-${i}">${e.gains[i] > 0 ? '+' : ''}${e.gains[i]}</span><input type="range" min="-12" max="12" step="1" value="${e.gains[i]}" data-input="eq" data-i="${i}" aria-label="${bandLabel(hz)} Гц" ${e.on ? '' : 'disabled'}><span class="eq-hz">${bandLabel(hz)}</span></label>`).join('')}</div>
  </section>`;
}

// ---------- Управление: глобальные сочетания и трей ----------
function controlCardHtml() {
  const s = state.settings;
  const mod = ON_MAC ? '⌘⌥' : 'Ctrl+Alt+';
  return `<section class="card eq-card">
    <div class="pref-row"><span><b>Сочетания клавиш везде</b><span class="hint">Работают, даже когда окно свёрнуто: ${mod}Пробел — пауза, ${mod}→ / ${mod}← — следующий и предыдущий, ${mod}L — «Мне нравится». Медиаклавиши клавиатуры работают всегда.</span></span>
      <button class="switch ${s.globalKeys !== false ? 'on' : ''}" role="switch" aria-checked="${s.globalKeys !== false}" aria-label="Сочетания клавиш везде" data-action="toggle-globalkeys"><span></span></button></div>
    <div class="pref-row"><span><b>Пульт для Minecraft</b><span class="hint">Мод Nyao MinePlay показывает трек в игре и управляет плеером. Доступен только программам на этом компьютере, по ключу, который меняется при каждом запуске.</span></span>
      <button class="switch ${s.controlServer ? 'on' : ''}" role="switch" aria-checked="${!!s.controlServer}" aria-label="Пульт для Minecraft" data-action="toggle-control"><span></span></button></div>
    <div class="pref-row"><span><b>Сворачивать в трей при закрытии</b><span class="hint">Крестик прячет окно, музыка играет дальше. Иконка Nyao в трее — управление и выход.</span></span>
      <button class="switch ${s.closeToTray ? 'on' : ''}" role="switch" aria-checked="${!!s.closeToTray}" aria-label="Сворачивать в трей при закрытии" data-action="toggle-tray"><span></span></button></div>
    <div class="pref-row"><span><b>Прятать кнопки в полноэкранном режиме</b><span class="hint">Если мышь не двигается 3 секунды, кнопки исчезают и остаются обложка и текст</span></span>
      <button class="switch ${s.fsAutoHide ? 'on' : ''}" role="switch" aria-checked="${!!s.fsAutoHide}" aria-label="Прятать кнопки в полноэкранном режиме" data-action="toggle-fshide"><span></span></button></div>
    ${state.versionInfo && state.versionInfo.channel === 'nightly' ? `<div class="pref-row"><span><b>Видео в полном экране</b><span class="hint">У некоторых треков вместо обложки — ролик на весь экран, без звука и в такт песне. Только в Red.</span></span>
      <button class="switch ${s.fsVideo !== false ? 'on' : ''}" role="switch" aria-checked="${s.fsVideo !== false}" aria-label="Видео в полном экране" data-action="toggle-fsvideo"><span></span></button></div>` : ''}
  </section>`;
}

// ---------- Дополнения ----------
// Список слева, карточка справа. Права каждого дополнения видны до включения; сторонние включаются только после подтверждения.
const ADDON_GLYPHS = {
  scrobble: 'M12 3.5a8.5 8.5 0 1 0 8.5 8.5M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M15 5.5l2 2 3.5-4',
  overlay: 'M3.5 5.5h17v13h-17zM7 14.5h6M7 11.5h3',
  puzzle: RI.puzzle,
  music: 'M9 18V6l10-2v12M6.5 15.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M16.5 13.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5',
  globe: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  control: 'M8 6.5v11l9-5.5z',
  lyrics: RI.lyrics,
  history: 'M12 6a7 7 0 1 0 7 7M12 9.5V13l2.5 2M4 5v4h4',
  menu: 'M5 7h14M5 12h14M5 17h9',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'
};
const PERM_GLYPH = { track: 'music', control: 'control', lyrics: 'lyrics', history: 'history', 'ui.trackMenu': 'menu', 'ui.toast': 'bell', page: 'link' };
state.addons = { items: [], dev: false, loaded: false };
const addonsOn = () => state.addons.items.filter((a) => a.enabled && a.status !== 'error').length;
const addonGlyph = (name, size = 24) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ADDON_GLYPHS[name] || ADDON_GLYPHS.puzzle}"/></svg>`;
async function loadAddons() {
  if (!api.addons) return;
  try {
    const r = await api.addons.list();
    state.addons = { items: (r && r.items) || [], dev: !!(r && r.dev), loaded: true };
  } catch { /* нет дополнений — раздел просто пуст */ }
  if (state.route && state.params && (state.params.section === 'addons' || state.params.section === 'lastfm')) renderAddons(true);
  pushControl();
}
function addonStatusLine(a) {
  if (a.status === 'error') return a.error || 'не читается';
  if (a.status === 'crashed') return 'упало трижды — остановлено';
  if (a.status === 'slow') return 'не отвечает';
  if (a.status === 'needs-grant' || (a.enabled && a.needs.length)) return 'просит новый доступ';
  if (a.native === 'lastfm') return !lastfmState.configured ? 'в этой сборке выключено' : lastfmState.connected ? (a.enabled ? `скробблинг · ${lastfmState.name || ''}` : 'выключено') : 'аккаунт не подключён';
  return a.enabled ? 'включено' : (a.description || '').split(':')[0].split('.')[0];
}
function addonDetailHtml(a) {
  if (!a) return '<div class="ad-empty"><b>Дополнений нет</b><span class="hint">Встроенные появятся после перезапуска.</span></div>';
  if (a.status === 'error') return `<div class="ad-head"><span class="ad-eyebrow">СВОЁ · НЕ ЗАПУСТИТСЯ</span><h2>${esc(a.name)}</h2><p>${esc(a.error)}</p></div>
    <div class="row-actions"><button class="btn" data-action="addon-rescan">Проверить снова</button><button class="btn" data-action="addon-dev-open">Открыть папку</button></div>`;
  const bad = a.status === 'crashed' || a.status === 'slow';
  const needs = a.enabled && a.needs.length > 0;
  const local = a.permissions.filter((p) => !p.net);
  const net = a.permissions.filter((p) => p.net);
  const permRow = (p) => `<div class="ad-perm ${needs && a.needs.includes(p.key) ? 'new' : ''}">${addonGlyph(p.net ? 'globe' : PERM_GLYPH[p.key], 20)}<span class="ad-perm-t"><b>${esc(p.title)}</b><span>${esc(p.hint)}</span></span><span class="ad-pill ${p.net ? 'net' : 'local'}">${p.net ? 'уходит в сеть' : 'на устройстве'}</span></div>`;
  const setRow = (s) => s.type === 'toggle'
    ? `<div class="ad-set"><span>${esc(s.label)}</span><button class="switch ${a.values[s.key] ? 'on' : ''}" role="switch" aria-checked="${!!a.values[s.key]}" aria-label="${esc(s.label)}" data-action="addon-val" data-id="${esc(a.id)}" data-k="${esc(s.key)}" data-v="${a.values[s.key] ? '' : '1'}" data-t="toggle"><span></span></button></div>`
    : `<div class="ad-set col"><span>${esc(s.label)}</span><div class="chips">${s.options.map((o) => `<button class="chip ${a.values[s.key] === o.value ? 'on' : ''}" data-action="addon-val" data-id="${esc(a.id)}" data-k="${esc(s.key)}" data-v="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div></div>`;
  return `
    <div class="ad-cookie" style="--ad-c:${esc(a.color)}" aria-hidden="true"><span>${addonGlyph(a.icon, 120)}</span></div>
    <div class="ad-head">
      <span class="ad-eyebrow">${a.source === 'builtin' ? 'ОТ NYAO' : a.source === 'catalog' ? 'ИЗ КАТАЛОГА' : 'СВОЁ · ИЗ ПАПКИ'} · ВЕРСИЯ ${esc(a.version)}</span>
      <h2>${esc(a.name)}</h2>
      <p>${esc(a.description)}</p>
    </div>
    <button class="ad-power ${a.enabled ? 'on' : ''}" role="switch" aria-checked="${a.enabled}" data-action="addon-toggle" data-id="${esc(a.id)}">
      <span class="ad-power-t"><b>${a.enabled ? 'Включено' : 'Выключено'}</b><span>${esc(bad ? addonStatusLine(a) : needs ? 'Просит больше доступа, чем разрешено, — без него не запустится' : a.native === 'lastfm' ? (lastfmState.connected ? `Аккаунт ${lastfmState.name || 'Last.fm'} подключён` : 'Аккаунт Last.fm не подключён') : a.enabled ? 'Работает, пока открыт Nyao Music' : 'Ничего не делает и ничего не видит')}</span></span>
      <span class="ad-power-sw"><span></span></span>
    </button>
    ${bad ? `<div class="ad-note bad">${addonGlyph('bell', 20)}<span><b>${a.status === 'crashed' ? 'Дополнение остановлено' : 'Дополнение не отвечает'}</b><span>${a.status === 'crashed' ? 'Оно упало три раза за минуту. Плеер это не задело.' : 'Плеер работает как обычно. Можно подождать или перезапустить.'}</span></span><button class="btn" data-action="addon-restart" data-id="${esc(a.id)}">Перезапустить</button></div>` : ''}
    ${needs ? `<div class="ad-note">${addonGlyph('lock', 20)}<span><b>Нужен новый доступ</b><span>${esc(a.needs.map((k) => (a.permissions.find((p) => p.key === k) || { title: k }).title).join(', '))}</span></span><button class="btn primary" data-action="addon-grant" data-id="${esc(a.id)}">Разрешить</button></div>` : ''}
    ${a.native === 'lastfm' ? `<div class="ad-group"><div class="ad-fm" id="lastfm-card">${lastfmCardInner()}</div></div>` : ''}
    ${a.pageUrl ? `<div class="ad-group"><div class="ad-url"><span class="ad-url-t"><b>Адрес для OBS</b><code>${esc(a.pageUrl)}</code></span><button class="btn primary" data-action="addon-copy" data-v="${esc(a.pageUrl)}">Скопировать</button></div>
      <div class="ad-hint">В OBS: «Источники» → «+» → «Браузер», вставь адрес, размер 800×200. Фон прозрачный. Адрес открывается только с этого компьютера.</div></div>` : ''}
    ${a.settings.length ? `<div class="ad-group"><div class="ad-label">НАСТРОЙКИ</div><div class="ad-sets">${a.settings.map(setRow).join('')}</div></div>` : ''}
    <div class="ad-group"><div class="ad-label">ДОСТУП</div>
      <div class="ad-perms">${local.map(permRow).join('')}${net.map(permRow).join('')}
        <div class="ad-perm closed">${addonGlyph('lock', 20)}<span class="ad-perm-t"><b>Входы в сервисы</b><span>пароли, куки и ключи Яндекса, VK, Spotify и остальных</span></span><span class="ad-closed">закрыты для всех</span></div>
      </div>
    </div>
    ${state.addonLogs && state.addonLogs.id === a.id ? `<div class="ad-group"><div class="ad-label">ЖУРНАЛ</div><div class="ad-log">${state.addonLogs.lines.length ? state.addonLogs.lines.map((l) => `<div><time>${new Date(l.at).toLocaleTimeString('ru-RU')}</time>${esc(l.text)}</div>`).join('') : '<div>Пока пусто</div>'}</div></div>` : ''}
    ${a.native ? '' : `<div class="row-actions"><button class="btn" data-action="addon-logs" data-id="${esc(a.id)}">${state.addonLogs && state.addonLogs.id === a.id ? 'Скрыть журнал' : 'Журнал'}</button>${a.source === 'catalog' ? `<button class="btn" data-action="addon-uninstall" data-id="${esc(a.id)}">Удалить</button>` : ''}</div>`}`;
}

/** Каталог дополнений Nyao: проверенные модератором; ставятся в один клик, права — при включении */
function addonCatalogHtml() {
  const c = state.addonCatalog;
  const head = `<div class="ad-cookie" style="--ad-c:#C6B8FF" aria-hidden="true"><span>${addonGlyph('puzzle', 120)}</span></div>
    <div class="ad-head"><span class="ad-eyebrow">КАТАЛОГ NYAO</span><h2>Дополнения</h2><p>Каждое проходит проверку перед публикацией. Ставится в один клик, а доступ дополнение попросит, когда включишь. Входы в сервисы закрыты для всех.</p></div>`;
  if (!c || c.loading) return `${head}<div class="hint">Загружаю каталог…</div>`;
  if (c.error) return `${head}<div class="ad-note bad">${addonGlyph('bell', 20)}<span><b>Каталог не открылся</b><span>${esc(c.error)}</span></span><button class="btn" data-action="addon-catalog" data-force="1">Ещё раз</button></div>`;
  if (!c.items.length) return `${head}<div class="ad-empty"><b>Пока пусто</b><span class="hint">Первые дополнения появятся здесь после проверки.</span></div>`;
  const card = (x) => {
    const net = x.permissions.filter((p) => p.startsWith('net:')).map((p) => p.slice(4));
    const btn = x.installed
      ? x.installed !== x.version ? `<button class="btn primary" data-action="addon-install" data-id="${esc(x.id)}">Обновить до ${esc(x.version)}</button>` : `<button class="btn" data-action="addon-sel" data-id="${esc(x.id)}">Открыть</button>`
      : `<button class="btn primary" data-action="addon-install" data-id="${esc(x.id)}">Установить</button>`;
    return `<div class="ad-cat">
      <span class="ad-cat-t"><b>${esc(x.name)}${x.verified ? ' <span class="ad-pill local" title="Код прочитан командой Nyao">✓ проверено</span>' : ''}</b>
        <span class="hint">${esc(x.author || 'автор не указан')} · ${esc(x.version)} · ${x.installs} установок</span>
        <span>${esc(x.description || '')}</span>
        ${net.length ? `<span class="hint">Отправляет данные: ${net.map(esc).join(', ')}</span>` : '<span class="hint">В сеть не ходит</span>'}</span>
      ${btn}
    </div>`;
  };
  return `${head}<div class="ad-cats">${c.items.map(card).join('')}</div>`;
}
async function loadAddonCatalog(force = false) {
  if (!api.addons || !api.addons.catalog) return;
  state.addonCatalog = { loading: true, items: [] };
  renderAddons(true);
  try {
    const r = await api.addons.catalog(force);
    state.addonCatalog = { items: (r && r.items) || [] };
  } catch (e) {
    state.addonCatalog = { items: [], error: String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') };
  }
  if (state.addonSel === '__catalog') renderAddons(true);
}
function renderAddons(keepScroll = false) {
  const items = state.addons.items;
  const catalogOpen = state.addonSel === '__catalog';
  const sel = catalogOpen ? null : items.find((a) => a.id === state.addonSel) || items[0];
  if (!catalogOpen) state.addonSel = sel ? sel.id : null;
  const row = (a) => `<div class="ad-row ${sel && a.id === sel.id ? 'sel' : ''} ${a.enabled ? 'on' : ''}">
      <button class="ad-row-main" data-action="addon-sel" data-id="${esc(a.id)}">
        <span class="ad-ic" style="--ad-c:${esc(a.color || '#3A3A40')}">${addonGlyph(a.icon, 22)}</span>
        <span class="lib-row-meta"><b>${esc(a.name)}</b><span class="${a.status === 'error' || a.status === 'crashed' ? 'bad' : ''}">${esc(addonStatusLine(a))}</span></span>
      </button>
      ${a.status === 'error' ? '' : `<button class="switch ${a.enabled ? 'on' : ''}" role="switch" aria-checked="${a.enabled}" aria-label="${esc(a.name)}" data-action="addon-toggle" data-id="${esc(a.id)}"><span></span></button>`}
    </div>`;
  const own = items.filter((a) => a.source === 'builtin');
  const fromCatalog = items.filter((a) => a.source === 'catalog');
  const dev = items.filter((a) => a.source === 'dev');
  const old = keepScroll && $('.ad-main-scroll', view);
  const top = old ? old.scrollTop : 0;
  view.innerHTML = `<div class="lib addons">
    <aside class="lib-side">
      <div class="lib-side-head"><div class="ad-title"><button class="icon-btn" data-action="set-sec" data-sec="" aria-label="Назад"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg></button><h1 class="page">Дополнения</h1></div></div>
      <div class="lib-side-scroll">
        <div class="hint ad-count">Включено ${addonsOn()} из ${items.filter((a) => a.status !== 'error').length}</div>
        <div class="ad-label">ОТ NYAO</div>
        <div class="lib-list">${own.map(row).join('')}</div>
        ${fromCatalog.length ? `<div class="ad-label">ИЗ КАТАЛОГА</div><div class="lib-list">${fromCatalog.map(row).join('')}</div>` : ''}
        <div class="lib-list"><div class="ad-row ${catalogOpen ? 'sel' : ''}"><button class="ad-row-main" data-action="addon-catalog"><span class="ad-ic" style="--ad-c:#C6B8FF">${addonGlyph('puzzle', 22)}</span><span class="lib-row-meta"><b>Каталог дополнений</b><span>Проверенные дополнения от других авторов</span></span></button></div></div>
        ${state.addons.dev ? `<div class="ad-label">СВОИ · ТОЛЬКО В RED</div>
        <div class="lib-list">${dev.map(row).join('') || '<div class="hint ad-devhint">Положи папку с manifest.json и addon.js — дополнение появится здесь. Как писать: docs/addons.md в репозитории.</div>'}</div>
        <div class="row-actions ad-dev"><button class="btn" data-action="addon-dev-open">Открыть папку</button><button class="btn" data-action="addon-rescan">Перечитать</button></div>` : ''}
      </div>
    </aside>
    <section class="lib-main ad-main"><div class="lib-main-scroll ad-main-scroll"><div class="ad-body ${keepScroll ? '' : 'in'}">${catalogOpen ? addonCatalogHtml() : addonDetailHtml(sel)}</div></div></section>
  </div>`;
  if (top) $('.ad-main-scroll', view).scrollTop = top;
  if (sel && sel.native === 'lastfm') refreshLastfm();
}
async function addonToggle(id) {
  const a = state.addons.items.find((x) => x.id === id);
  if (!a) return;
  const on = !a.enabled;
  let grant = false;
  if (on && a.source !== 'builtin') {
    const list = a.permissions.map((p) => (p.net ? `отправлять данные на ${p.title}` : p.title.toLowerCase())).join(', ') || 'ничего особенного';
    if (!(await askConfirm(`Включить «${a.name}»? Оно сможет: ${list}. Входы в сервисы ему недоступны.`, 'Разрешить и включить'))) return;
    grant = true;
  }
  await api.addons.toggle(id, on, { grant });
  await loadAddons();
}

// ---------- Last.fm ----------
let lastfmState = { configured: true, connected: false, name: null, queued: 0, waiting: false };
function lastfmCardInner() {
  const s = lastfmState;
  const st = !s.configured ? 'В этой сборке Last.fm выключен'
    : s.waiting ? 'Подтверди доступ на странице Last.fm в браузере…'
    : s.connected ? `Подключено: ${esc(s.name)}${s.queued ? ` · ждут отправки: ${s.queued}` : ''}`
    : 'Записывает прослушанное из всех сервисов в твой профиль Last.fm';
  const btn = !s.configured ? '' : s.waiting ? '<button class="btn" data-action="lastfm-cancel">Отмена</button>'
    : s.connected ? '<button class="btn" data-action="lastfm-disconnect">Отключить</button>'
    : '<button class="btn primary" data-action="lastfm-connect">Подключить</button>';
  return `<div class="svc">
    <div class="logo" style="background:#D51007;color:#fff;font-weight:800;font-size:13px">fm</div>
    <div class="info"><div class="name">Last.fm</div><div class="st">${st}</div></div>
    ${btn}
  </div>`;
}
function renderLastfm() {
  const el = $('#lastfm-card');
  if (el) el.innerHTML = lastfmCardInner();
}
async function refreshLastfm() {
  try {
    lastfmState = { ...lastfmState, ...(await api.lastfm.status()) };
  } catch {
    // нет связи с главным процессом — оставим как есть
  }
  renderLastfm();
}

// ---------- Звук: выравнивание громкости и плавные переходы ----------
// Провайдеры текстов: порядок поиска, как порядок загрузки дисков; первый с таймингами побеждает
const LYRIC_PROVIDERS = {
  ya: { name: 'Яндекс Музыка', caps: 'с таймингами · нужен вход в Яндекс' },
  nyao: { name: 'Nyao LyricLabs', caps: 'с таймингами · по словам (караоке)' },
  lrclib: { name: 'LRCLIB', caps: 'с таймингами · открытая база' },
  ytm: { name: 'YouTube Music', caps: 'только текст · для треков YouTube' }
};
const LYRIC_DEFAULT = ['ya', 'nyao', 'lrclib', 'ytm'];
function lyricsOrder() {
  const saved = Array.isArray(state.settings.lyricsOrder) ? state.settings.lyricsOrder : [];
  const out = [];
  for (const x of saved) if (x && LYRIC_PROVIDERS[x.id] && !out.some((o) => o.id === x.id)) out.push({ id: x.id, on: x.on !== false });
  for (const id of LYRIC_DEFAULT) if (!out.some((o) => o.id === id)) out.push({ id, on: true });
  return out;
}
function lyricsCardHtml() {
  const order = lyricsOrder();
  const up = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>';
  const down = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
  const wordsFirst = state.settings.lyricsWordsFirst !== false;
  return `<section class="card">
    <div class="hint" style="margin-bottom:10px">Текст ищется сверху вниз: берётся первый с таймингами. Если таймингов нет нигде — первый найденный текст.</div>
    <div class="lyr-order">${order.map((p, i) => `<div class="lyr-row ${p.on ? '' : 'off'}">
      <span class="lyr-n">${i + 1}</span>
      <span class="lyr-t"><b>${LYRIC_PROVIDERS[p.id].name}</b><span class="hint">${LYRIC_PROVIDERS[p.id].caps}</span></span>
      <button class="lyr-mv" data-action="lyr-move" data-id="${p.id}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Выше">${up}</button>
      <button class="lyr-mv" data-action="lyr-move" data-id="${p.id}" data-d="1" ${i === order.length - 1 ? 'disabled' : ''} aria-label="Ниже">${down}</button>
      <button class="switch ${p.on ? 'on' : ''}" role="switch" aria-checked="${p.on}" aria-label="${LYRIC_PROVIDERS[p.id].name}" data-action="lyr-toggle" data-id="${p.id}"><span></span></button>
    </div>`).join('')}</div>
    <div class="pref-row"><span><b>Караоке LyricLabs важнее порядка</b><span class="hint">Если в Nyao LyricLabs у песни размечены слова — берётся он, даже когда источник выше нашёл текст по строкам</span></span>
      <button class="switch ${wordsFirst ? 'on' : ''}" role="switch" aria-checked="${wordsFirst}" aria-label="Караоке LyricLabs важнее порядка" data-action="lyr-words"><span></span></button></div>
    <button class="link-plain" data-action="lyr-reset" style="font-size:12px;color:var(--accent);margin-top:6px">Сбросить по умолчанию</button>
  </section>`;
}
/** Порядок поменяли — текст текущего трека ищем заново */
async function saveLyricsPrefs(patch) {
  state.settings = await api.settings.set(patch);
  state.lyrics = { id: null };
  if (fullscreen.open) fullscreen.reloadLyrics();
  renderSettings();
}

// ---------- Раздел «Разработчик»: виден, если сервер Nyao отметил аккаунт как разработчика (NYAO_DEV_IDS) ----------
const nativeVisible = () => !!(isDev() && state.spotify?.native?.permitted && state.spotify.native.flag);
const isDev = () => !!(state.cloud.loggedIn && state.cloud.user && state.cloud.user.dev && api.dev);
const devState = { info: null, probe: null, ping: null, offline: false, fps: false };
function playbackStats() {
  if (player.options.dashboard) return sourcePanel(state.status, svcStatus, navigator.onLine !== false) + performancePanel(player.performance, esc);
  return player.performance.lines().map(([k, v]) => `<div class="dev-kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('') ||
    '<div class="hint">Выбери трек, чтобы начать замер.</div>';
}
player.performance.onChange = () => {
  const panel = document.getElementById('playback-stats');
  if (panel && isDev()) panel.innerHTML = playbackStats();
};
function devCardHtml() {
  const i = devState.info;
  const hot = i && i.hot;
  const t = player.current;
  const btn = (action, label, extra = '') => `<button class="btn" data-action="${action}" ${extra}>${label}</button>`;
  const kv = (k, v) => `<div class="dev-kv"><span>${k}</span><b>${v}</b></div>`;
  const group = (title, body) => `<section class="card dev-card"><div class="dev-h">${title}</div>${body}</section>`;
  return [
    group('Сборка', i ? [
      kv('Версия', esc(i.version.label)),
      kv('Electron · Chromium · Node', `${esc(i.electron)} · ${esc(i.chrome)} · ${esc(i.node)}`),
      kv('Система', esc(i.platform)),
      kv('Память main', `${i.memory} МБ`),
      kv('Папка данных', esc(i.userData)),
      kv('Быстрые обновления', hot ? (hot.enabled ? `вкл · запущен ${hot.running != null ? `код ${hot.running}` : 'код установщика'} · установщик ${hot.bundled.build} · compat ${esc(hot.compat)}` : 'выключены (нет ключа или разработка)') : '—'),
      hot && hot.state.bad.length ? kv('Плохие версии', hot.state.bad.join(', ')) : '',
      `<div class="dev-btns">${btn('dev-open', 'Открыть папку данных', 'data-v="data"')}${hot && hot.state.bad.length ? btn('dev-hot-clear', 'Забыть плохие версии') : ''}${hot && hot.running != null ? btn('update-reset-hot', 'Вернуть код установщика') : ''}</div>`
    ].join('') : '<div class="hint">Загружаю…</div>'),
    group('Performance', `<div class="hint">До старта по данным плеера или Spotify, мс. График за 30 попыток, пунктир — цель. Отчёт за 200 попыток${player.options.persist ? ' · сохраняется на устройстве' : ' · в памяти окна'}.</div>
      <div id="playback-stats">${playbackStats()}</div>
      <div class="dev-btns">${btn('dev-performance-copy', 'Скопировать JSON')}${btn('dev-performance-clear', 'Очистить')}</div>`),
    group('Тексты песен', `<div class="hint">${t ? `Текущий трек: ${esc(t.artist)} — ${esc(t.title)}` : 'Включи трек, чтобы проверить источники'}</div>
      ${Array.isArray(devState.probe) ? `<div class="dev-table">${devState.probe.map((r) => `<div class="dev-row"><b>${esc(LYRIC_PROVIDERS[r.id].name)}</b><span>${r.ms} мс</span><span class="${r.found ? 'ok' : 'bad'}">${r.found ? `${r.synced ? (r.words ? 'по словам' : 'с таймингами') : 'без таймингов'} · ${r.lines} стр.` : r.skipped ? 'пропущен' : 'не нашёл'}</span><span class="hint">${esc(r.skipped || r.error || (r.found ? r.source : r.diag) || '')}</span></div>`).join('')}</div>` : ''}
      <div class="dev-btns">${btn('dev-probe', devState.probe === 'busy' ? 'Проверяю…' : 'Прогнать все источники', t ? '' : 'disabled')}${btn('dev-lyrics-reload', 'Искать текст заново')}</div>`),
    group('Воспроизведение', `<div class="hint">${t ? `Источник: ${esc(t.source)} · ${esc(String(player.audio.currentSrc || '').split('/').slice(0, 3).join('/') || '—')}` : 'Ничего не играет'}</div>
      <div class="dev-btns">${btn('dev-break-stream', 'Сломать поток (проверить восстановление)', t ? '' : 'disabled')}${btn('dev-seek-end', 'В конец трека', t ? '' : 'disabled')}${btn('dev-queue-1000', 'Очередь на 1000 треков', t ? '' : 'disabled')}</div>`),
    group('Сеть и сервер', `${Array.isArray(devState.ping) ? `<div class="dev-table">${devState.ping.map((r) => `<div class="dev-row"><b>${esc(r.name)}</b><span>${r.ms} мс</span><span class="${r.error || r.status >= 400 ? 'bad' : 'ok'}">${r.error ? esc(r.error) : `HTTP ${r.status}`}</span></div>`).join('')}</div>` : ''}
      <div class="pref-row"><span><b>Без сети</b><span class="hint">Запросы окна и Chromium перестают ходить — проверить экраны «нет интернета» и восстановление</span></span>
        <button class="switch ${devState.offline ? 'on' : ''}" role="switch" aria-checked="${devState.offline}" aria-label="Без сети" data-action="dev-offline"><span></span></button></div>
      <div class="dev-btns">${btn('dev-ping', devState.ping === 'busy' ? 'Пингую…' : 'Пинг серверов')}</div>`),
    group('Статус-экраны', `<div class="hint">Только у тебя, на сервере ничего не включается. Техработы ставят музыку на паузу, как настоящие; «Проверить снова» вернёт настоящий статус.</div>
      <div class="dev-btns">${btn('dev-mt', 'Техработы')}${btn('dev-outage', 'Сбой Яндекса и YouTube')}${btn('dev-status-real', 'Настоящий статус')}</div>`),
    group('Стабильность', `<div class="pref-row"><span><b>FPS и память поверх окна</b><span class="hint">Счётчик в правом нижнем углу</span></span>
        <button class="switch ${devState.fps ? 'on' : ''}" role="switch" aria-checked="${devState.fps}" aria-label="FPS и память" data-action="dev-fps"><span></span></button></div>
      <div class="dev-btns">${btn('dev-crash', 'Уронить окно', 'data-v="renderer"')}${btn('dev-crash', 'Уронить приложение', 'data-v="main"')}</div>`),
    group('Журналы', `<div class="dev-btns">${btn('dev-open', 'YouTube', 'data-v="yt"')}${btn('dev-open', 'VK', 'data-v="vk"')}${btn('dev-open', 'Тексты', 'data-v="lyrics"')}${btn('dev-diag', 'Скопировать диагностику')}</div>
      <div class="hint">Диагностика — версия, система, статус сервисов и настройки, без токенов.</div>`),
    group('Приколы', `<div class="hint">Ломают вид и поведение, но приложение остаётся рабочим. Только в этом окне: перезапуск, плашка «Сбросить приколы» или Ctrl+Shift+Backspace — и всё как было.</div>
      <div class="dev-btns">${PRANKS.map(([id, title, hint]) => `<button class="btn ${pranks.has(id) ? 'primary' : ''}" data-action="dev-prank" data-v="${id}" title="${esc(hint)}">${pranks.has(id) ? '✓ ' : ''}${esc(title)}</button>`).join('')}</div>
      ${pranks.active().length ? '<div class="dev-btns"><button class="btn" data-action="dev-prank-reset">Сбросить все приколы</button></div>' : ''}`),
    group('Итоги Nyao', `<div class="hint">Сторис за сезон (с 8 октября) по твоей истории. Видно только в этом разделе — для всех включим через nAutomator.</div>
      <div class="dev-btns">${btn('dev-recap', 'Открыть итоги')}</div>`),
    group('Флаги', `${playbackFlags(player.options)}<div class="pref-row"><span><b>Новый интерфейс</b><span class="hint">Пробный вид главной, исполнителя, альбома и настроек, плавающий плеер и новый вход (аккаунт или гость). Данные и плеер те же — выключил, и всё как было.</span></span><button class="switch ${ui2.on() ? 'on' : ''}" role="switch" aria-checked="${ui2.on()}" aria-label="Новый интерфейс" data-action="dev-ui2"><span></span></button></div>${ui2.on() ? '<div class="dev-btns"><button class="btn" data-action="dev-ui2-welcome">Показать новый вход</button></div>' : ''}<div class="pref-row"><span><b>Spotify (librespot)</b><span class="hint">Экспериментальный нативный плеер. Добавляет отдельную привязку Spotify в сервисах. Только nightly на ПК.</span></span><button class="switch ${state.spotify?.native?.flag ? 'on' : ''}" role="switch" aria-checked="${!!state.spotify?.native?.flag}" aria-label="Spotify (librespot)" data-action="dev-librespot-flag"><span></span></button></div>${state.spotify?.native?.flag ? '<button class="btn" data-action="set-sec" data-sec="svc:sp-native">Открыть Spotify (librespot)</button>' : ''}<div class="pref-row"><span><b>Spotify (go-librespot)</b><span class="hint">Эксперимент с отдельным локальным плеером. Только nightly на ПК.</span></span><button class="switch ${state.spotify?.go?.flag ? 'on' : ''}" role="switch" aria-checked="${!!state.spotify?.go?.flag}" aria-label="Spotify (go-librespot)" data-action="dev-go-flag"><span></span></button></div>${state.spotify?.go?.flag ? '<button class="btn" data-action="set-sec" data-sec="svc:sp-go">Открыть Spotify (go-librespot)</button>' : ''}`)
  ].join('');
}
async function loadDevInfo() {
  devState.info = await api.dev.info().catch(() => null);
  if (isSettingsRoute() && state.params && state.params.section === 'dev') renderSettings();
}
/** Счётчик FPS и памяти поверх окна */
let fpsRaf = 0;
function toggleFps(on) {
  devState.fps = on;
  let el = $('#dev-fps');
  cancelAnimationFrame(fpsRaf);
  if (!on) return el && el.remove();
  if (!el) {
    el = document.createElement('div');
    el.id = 'dev-fps';
    document.body.appendChild(el);
  }
  let frames = 0;
  let last = performance.now();
  const loop = (now) => {
    frames++;
    if (now - last >= 500) {
      const mem = performance.memory ? ` · ${Math.round(performance.memory.usedJSHeapSize / 1048576)} МБ` : '';
      el.textContent = `${Math.round((frames * 1000) / (now - last))} FPS${mem}`;
      frames = 0;
      last = now;
    }
    fpsRaf = requestAnimationFrame(loop);
  };
  fpsRaf = requestAnimationFrame(loop);
}

function soundCardHtml() {
  const s = state.settings;
  const fade = Number(s.fade) || 0;
  return `<section class="card eq-card">
    <div class="pref-row"><span><b>Выравнивать громкость</b><span class="hint">Треки из разных сервисов звучат одинаково громко — по данным Яндекса и YouTube о громкости трека. SoundCloud и VK такие данные не дают.</span></span>
      <button class="switch ${s.normalize ? 'on' : ''}" role="switch" aria-checked="${!!s.normalize}" aria-label="Выравнивать громкость" data-action="toggle-normalize"><span></span></button></div>
    <div class="pref-row"><span><b>Плавные переходы</b><span class="hint" id="fade-label">${fade ? `Трек затихает за ${fade} с до конца, следующий плавно нарастает` : 'Выключены — треки сменяются сразу'}</span></span>
      <input type="range" min="0" max="10" step="1" value="${fade}" data-input="fade" aria-label="Плавные переходы, секунд" style="width:180px"></div>
    <div class="pref-row"><span><b>Продолжать похожим</b><span class="hint">Плейлист или альбом доиграл — дальше без паузы идёт радио по последнему треку</span></span>
      <button class="switch ${s.continueSimilar !== false ? 'on' : ''}" role="switch" aria-checked="${s.continueSimilar !== false}" aria-label="Продолжать похожим" data-action="toggle-continue"><span></span></button></div>
    <div class="pref-row"><span><b>Громкость при запуске</b><span class="hint">Чтобы после перезапуска плеер не заорал на полную</span></span>
      <div class="pill-seg" role="radiogroup" aria-label="Громкость при запуске">${[['last', 'Как была'], ['0.3', '30%'], ['0.5', '50%']].map(([v, l]) => { const cur = String(s.startVolume ?? 'last'); return `<button role="radio" aria-checked="${cur === v}" class="${cur === v ? 'on' : ''}" data-action="start-volume" data-v="${v}">${l}</button>`; }).join('')}</div></div>
    <div class="pref-row"><span><b>Тише ночью</b><span class="hint">С 23:00 до 7:00 громкость не выше ${Math.round((Number(s.nightCapLevel) || 0.4) * 100)}%, даже если крутануть ползунок</span></span>
      <button class="switch ${s.nightCap ? 'on' : ''}" role="switch" aria-checked="${!!s.nightCap}" aria-label="Тише ночью" data-action="toggle-nightcap"><span></span></button></div>
    <div class="pref-row"><span><b>Помнить место в длинных треках</b><span class="hint">Подкасты, миксы и сеты длиннее 15 минут продолжаются с того места, где остановился</span></span>
      <button class="switch ${s.rememberLong !== false ? 'on' : ''}" role="switch" aria-checked="${s.rememberLong !== false}" aria-label="Помнить место в длинных треках" data-action="toggle-remember-long"><span></span></button></div>
    <div class="pref-row"><span><b>Трек из поиска</b><span class="hint">${(s.searchPlay || 'similar') === 'similar' ? 'Играет он, а дальше — похожее на него, как в Яндексе' : 'После него играют остальные найденные треки'}</span></span>
      <div class="pill-seg" role="radiogroup" aria-label="Что играть после трека из поиска">${[['similar', 'Дальше похожее'], ['list', 'Весь поиск']].map(([v, l]) => `<button role="radio" aria-checked="${(s.searchPlay || 'similar') === v}" class="${(s.searchPlay || 'similar') === v ? 'on' : ''}" data-action="search-play" data-v="${v}">${l}</button>`).join('')}</div></div>
  </section>`;
}

let normSeq = 0;
async function applyTrackSound() {
  const t = player.current;
  const s = state.settings || {};
  fadingOut = false;
  if (Number(s.fade) > 0) {
    eq.fade(0, 0.01);
    eq.fade(1, Math.min(2, Number(s.fade)));
  } else eq.unfade();
  const seq = ++normSeq;
  if (!t || !s.normalize) return eq.setTrackGain(0);
  const yt = t.source === 'yt' ? await api.loudness(t.id).catch(() => null) : null;
  if (seq === normSeq) eq.setTrackGain(normalizeGain(t, yt));
}

let fadingOut = false;
function checkFadeOut() {
  const fade = Number((state.settings || {}).fade) || 0;
  const a = player.audio;
  if (!fade || fadingOut || !Number.isFinite(a.duration) || player.repeat === 'one') return;
  const left = a.duration - a.currentTime;
  if (left > 0 && left <= fade) {
    fadingOut = true;
    eq.fade(0, Math.max(0.2, left - 0.1));
  }
}

let eqSaveTimer;
function saveEq(next, rerender = true) {
  state.settings = { ...state.settings, eq: next };
  eq.apply(next);
  clearTimeout(eqSaveTimer);
  eqSaveTimer = setTimeout(() => api.settings.set({ eq: next }).catch(() => {}), 300);
  if (rerender && isSettingsRoute()) renderSettings();
}

// ---------- Техработы и сбои сервисов (статус с сервера Nyao) ----------
const SVC_NAMES = { ya: 'Яндекс Музыка', yt: 'YouTube Music', sc: 'SoundCloud', vk: 'VK Музыка', sp: 'Spotify' };
let svcStatus = { maintenance: { active: false }, outages: [], blocked: [] };
const hiddenOutages = new Set();
let whitelistHidden = false;

/** Белые списки: интернет есть, но открыта только часть сервисов — что из подключённого работает, а что закрыто */
function injectWhitelist(box) {
  const blocked = svcStatus.blocked || [];
  const mine = ['ya', 'vk', 'yt', 'sc', 'sp'].filter((id) => state.status && state.status[id]);
  if (whitelistHidden || !blocked.length || !mine.some((id) => blocked.includes(id))) return;
  const works = mine.filter((id) => !blocked.includes(id));
  const chips = [...works, ...mine.filter((id) => blocked.includes(id))].map((id) => {
    const ok = !blocked.includes(id);
    return `<span class="wl-chip ${ok ? 'ok' : 'off'}">${badge(id)}<span><i></i>${ok ? 'работает' : 'закрыт'}</span></span>`;
  }).join('');
  box.insertAdjacentHTML('afterbegin', `<div class="outage wl" role="status">
    <span class="outage-txt"><b>Похоже, белые списки</b><span>${works.length ? 'Играем из того, что открывается. Остальное подключим сами, когда сеть станет обычной.' : 'Из твоих сервисов сейчас ничего не открывается — играет скачанное.'}</span><span class="wl-chips">${chips}</span></span>
    <button class="ic" data-action="whitelist-hide" aria-label="Скрыть"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
  </div>`);
}

function updateRecapCard() {
  const box = state.route === 'home' && $('.scroll', view);
  if (!box) return;
  const card = $('.recap-entry', box);
  if (state.flags?.recap_2026 !== true) { card?.remove(); return; }
  if (!card) box.insertAdjacentHTML('afterbegin', `<button class="recap-entry" data-action="recap-open">
    <strong>Итоги Nyao 2026</strong><span>Твой отпечаток года →</span></button>`);
}

function injectOutage() {
  updateRecapCard();
  const box = $('.scroll', view);
  if (!box) return;
  injectWhitelist(box);
  const list = svcStatus.outages.filter((id) => !hiddenOutages.has(id));
  if (!list.length) return;
  const names = list.map((id) => SVC_NAMES[id] || id);
  const one = names.length === 1;
  box.insertAdjacentHTML('afterbegin', `<div class="outage" role="status">
    <span class="outage-ic">${list.map((id) => badge(id)).join('')}</span>
    <span class="outage-txt"><b>${esc(names.join(', '))} ${one ? 'сейчас не отвечает' : 'сейчас не отвечают'}</b><span>${one ? 'Его треки' : 'Их треки'} в волне и поиске пока пропускаем, остальное работает. Вернётся — подключим сами.</span></span>
    <button class="ic" data-action="outage-hide" aria-label="Скрыть"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
  </div>`);
}

let maintenanceKey = '';
let maintenanceAccess = false;
let maintenanceBypass = false;
let maintenanceCheck = 0;

async function verifyMaintenanceAccess(open = false) {
  const request = ++maintenanceCheck;
  const key = maintenanceKey;
  const allowed = await Promise.resolve(api.status.maintenanceAdmin?.()).catch(() => false);
  if (request !== maintenanceCheck || key !== maintenanceKey || !key) return;
  maintenanceAccess = allowed === true;
  maintenanceBypass = maintenanceAccess && (open || maintenanceBypass);
  applyStatus(svcStatus, false);
}

function applyStatus(s, verify = true) {
  const was = svcStatus.maintenance && svcStatus.maintenance.active;
  const wasBlocked = (svcStatus.blocked || []).join();
  svcStatus = { maintenance: (s && s.maintenance) || { active: false }, outages: (s && s.outages) || [], blocked: (s && s.blocked) || [] };
  if (document.getElementById('playback-stats')) player.performance.onChange?.();
  if (wasBlocked !== svcStatus.blocked.join()) { $('.outage.wl', view)?.remove(); const box = $('.scroll', view); if (box) injectWhitelist(box); }
  const m = svcStatus.maintenance;
  const key = m.active ? JSON.stringify([m.title, m.text, m.until]) : '';
  if (key !== maintenanceKey) {
    maintenanceKey = key;
    maintenanceAccess = false;
    maintenanceBypass = false;
    maintenanceCheck++;
  }
  if (verify && key) verifyMaintenanceAccess();
  let notice = $('#mt-admin-notice');
  if (maintenanceBypass && !notice) {
    notice = document.createElement('div');
    notice.id = 'mt-admin-notice';
    notice.className = 'mt-admin-notice';
    notice.setAttribute('role', 'status');
    notice.textContent = 'Идут техработы · режим проверки';
    document.body.appendChild(notice);
  } else if (!maintenanceBypass) notice?.remove();
  let el = $('#mt');
  const hadOverlay = !!el;
  if (m.active && !maintenanceBypass) {
    if (!el) {
      el = document.createElement('div');
      el.id = 'mt';
      el.className = 'mt';
      document.body.appendChild(el);
    }
    el.innerHTML = `<div class="mt-brand"><img width="26" height="22" src="../assets/brand.svg" alt="">Nyao Music</div>
      <div class="mt-body">
        <img class="mt-waves" width="200" height="120" src="../assets/brand.svg" alt="">
        <h1>${esc(m.title || 'Скоро вернёмся')}</h1>
        <p>${esc(m.text || '')}</p>
        ${m.until ? `<div class="mt-eta"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>${esc(m.until)}</div>` : ''}
        <button class="btn primary mt-retry" data-mt="retry">Проверить снова</button>
      </div>
      <div class="mt-foot">Лайки, плейлисты и входы в сервисы в порядке · проверяем каждые 2 минуты сами${maintenanceAccess ? '<button class="mt-admin-open" data-mt="open">Открыть Nyao для проверки</button>' : ''}</div>`;
    el.querySelector('[data-mt="open"]')?.addEventListener('click', () => verifyMaintenanceAccess(true));
    el.querySelector('[data-mt="retry"]').onclick = async (e) => {
      e.currentTarget.disabled = true;
      applyStatus(await api.status.get(true).catch(() => svcStatus));
      if (svcStatus.maintenance.active) toast('Пока ещё чиним — загляни чуть позже');
    };
    if (!hadOverlay && player.playing) player.audio.pause();
  } else if (el) {
    el.remove();
    if (was && !m.active) toast('Nyao снова работает');
  }
  if (state.route === 'home') RENDER.home();
}

const RPC_STATUS = { off: 'выключено', 'no-id': 'выключено', connecting: 'жду Discord… (он должен быть запущен)', connected: 'подключено' };
function discordCardHtml() {
  const s = state.settings || {};
  return `<section class="card">
    <div class="svc">
      <div class="logo" style="background:#5865F2;color:#fff"><svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M19.3 5.3A16.6 16.6 0 0 0 15.2 4l-.5 1a15.4 15.4 0 0 0-5.4 0L8.8 4a16.6 16.6 0 0 0-4.1 1.3C2.1 9.2 1.4 13 1.7 16.7a16.7 16.7 0 0 0 5.1 2.6l1.1-1.7a10.8 10.8 0 0 1-1.7-.8l.4-.3a11.9 11.9 0 0 0 10.8 0l.4.3c-.5.3-1.1.6-1.7.8l1.1 1.7a16.6 16.6 0 0 0 5.1-2.6c.4-4.3-.7-8-2.9-11.4zM8.7 14.5c-1 0-1.9-1-1.9-2.1s.8-2.1 1.9-2.1 1.9 1 1.9 2.1-.8 2.1-1.9 2.1zm6.6 0c-1 0-1.9-1-1.9-2.1s.8-2.1 1.9-2.1 1.9 1 1.9 2.1-.8 2.1-1.9 2.1z"/></svg></div>
      <div class="info"><div class="name">Статус в Discord</div><div class="st"><span id="rpc-status">Статус: …</span> · в профиле видно «Слушает nyao.Music», трек и кнопку на него</div></div>
      <button class="btn ${s.discordRpc ? 'primary' : ''}" data-action="rpc-toggle" role="switch" aria-checked="${!!s.discordRpc}">${s.discordRpc ? 'Включено' : 'Выключено'}</button>
    </div>
  </section>`;
}
async function refreshRpcStatus() {
  const el = $('#rpc-status');
  if (!el) return;
  const st = await api.rpc.status().catch(() => 'off');
  el.textContent = 'Статус: ' + (RPC_STATUS[st] || st);
}
let rpcTimer;
function pushRpc() {
  if (!state.settings || !state.settings.discordRpc) return;
  clearTimeout(rpcTimer);
  rpcTimer = setTimeout(() => {
    const t = player.current;
    const a = player.audio;
    const info = t ? {
      track: { title: t.title, artist: t.artist, album: t.album, cover: t.cover, source: t.source, srcId: t.srcId, albumId: t.albumId, url: t.url },
      playing: player.playing,
      position: a.currentTime || 0,
      duration: Number.isFinite(spotifySync.duration()) ? spotifySync.duration() : t.duration || 0
    } : null;
    api.rpc.update(info).catch(() => {});
  }, 400);
}

// Состояние для пульта (мод Nyao MinePlay): главный процесс отдаёт его по 127.0.0.1, только когда пульт включён
let controlTimer;
function pushControl() {
  const toControl = !!(api.control && state.settings && state.settings.controlServer);
  const toAddons = !!(api.addons && state.addons.items.some((x) => x.enabled && !x.native));
  if (!toControl && !toAddons) return;
  clearTimeout(controlTimer);
  controlTimer = setTimeout(() => {
    const t = player.current;
    const a = player.audio;
    const slim = (x) => x && { id: x.id, title: x.title, artist: x.artist, album: x.album || '', source: x.source, srcId: x.srcId, albumId: x.albumId, duration: x.duration || 0, url: x.url, cover: x.cover && /^https?:/.test(x.cover) ? x.cover : null };
    const upcoming = player.live ? [] : player.queue.slice(player.index + 1, player.index + 6).map(slim);
    const st = {
      playing: player.playing,
      position: a.currentTime || 0,
      duration: Number.isFinite(spotifySync.duration()) ? spotifySync.duration() : (t && t.duration) || 0,
      live: !!player.live,
      liked: !!(t && player.liked.has(t.id)),
      volume: a.volume,
      shuffle: !!player.shuffle,
      repeat: player.repeat,
      mode: player.mode || '',
      track: slim(t),
      next: upcoming,
    };
    if (toControl) api.control.state(st).catch(() => {});
    if (toAddons) api.addons.state(st).catch(() => {});
  }, 150);
}
['track', 'state', 'like', 'queue', 'onair'].forEach((e) => player.addEventListener(e, pushControl));

// ---------- Движение в панели плеера: смена трека, пауза, лайк ----------
{
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const SPRING = 'cubic-bezier(.2, .9, .25, 1.25)';
  const pop = (el, scale, duration = 360) => el && !calm.matches && el.animate([{ transform: 'scale(1)' }, { transform: `scale(${scale})`, offset: 0.35 }, { transform: 'scale(1)' }], { duration, easing: SPRING });
  let lastTrack = null;
  let lastPlaying = false;
  let lastLiked = false;
  player.addEventListener('track', () => {
    const id = player.current ? player.current.id : null;
    if (id === lastTrack) return;
    const first = lastTrack === null;
    lastTrack = id;
    lastLiked = !!(id && player.liked.has(id));
    if (first || calm.matches) return;
    // обложка «вкатывается», название и исполнитель поднимаются следом
    $('#pb-cover').animate([{ transform: 'scale(.72) rotate(-14deg)', opacity: 0.3 }, { transform: 'none', opacity: 1 }], { duration: 560, easing: SPRING });
    [$('#pb-title'), $('#pb-sub')].forEach((el, i) => el.animate([{ transform: 'translateY(10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 400, delay: 60 + i * 60, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'backwards' }));
  });
  player.addEventListener('state', () => {
    if (player.playing === lastPlaying) return;
    lastPlaying = player.playing;
    pop($('#pb-play'), 0.88, 320);
  });
  player.addEventListener('like', () => {
    const liked = !!(player.current && player.liked.has(player.current.id));
    if (liked && !lastLiked) pop($('#pb-like'), 1.4, 460);
    lastLiked = liked;
  });
}
player.audio.addEventListener('seeked', pushControl);
player.audio.addEventListener('volumechange', pushControl);

// «Итоги Nyao» (вариант B) — пока только из раздела «Разработчик»
const recap = createRecap({
  api, esc, num, plural: pl,
  analyser: () => (player.audio && !player.audio.paused ? eq.tap() : null),
  nick: () => (state.cloud.user && (state.cloud.user.username ? '@' + state.cloud.user.username : state.cloud.user.name)) || ''
});
const friends = createFriends({
  api, state, esc, coverHtml, badge, toast, go, player, copyText, ago,
  get view() { return view; },
  joinRoom: (code) => { go('together'); joinRoom(code); },
  createRoom: async () => {
    state.room = await api.room.create();
    state.roomSync = { hostTrackId: null };
    roomPush(true);
    renderBar();
  },
  askText: (label, value, btn) => askText(label, value, btn),
  profileTabs: (a) => profileTabs(a),
  updateBadge: (n) => {
    friendsBadge = n;
    renderRail();
  }
});
const RENDER = { friends: () => friends.renderFriends(), user: () => friends.renderUser(), profile: () => friends.renderProfile(), home: renderHome, wave: renderWave, library: renderLibrary, search: renderSearch, settings: renderSettings, prefs: renderSettings, artist: renderArtist, album: renderAlbum, together: renderTogether, stats: renderStats, history: renderHistory, tracks: renderTrackList, radio: renderRadio };

// ---------- Загрузка данных ----------
/** Может ли Spotify играть сам; если нет — треки Spotify играют копиями из других сервисов */
function syncSpMode() {
  const previousNative = spMode.native, previousGo = spMode.go;
  spMode.go = !!state.spotify?.go?.active;
  const native = state.spotify?.native?.permitted && state.spotify.native.flag && state.spotify.native.active;
  spMode.native = !!native;
  const s = native ? state.spotify.native : state.spotify;
  const a = s && s.account;
  const was = spMode.fallback;
  spMode.reason = s?.regionBlocked ? 'region' : !s?.loggedIn ? 'account' : a?.premium === false ? 'premium' : 'unavailable';
  spMode.fallback = !(s && s.loggedIn && !s.regionBlocked && a && !a.error && a.premium !== false);
  // Spotify снова может играть сам — значки «SP → Я» и пометки о копиях больше не нужны
  if (!spMode.fallback) spMode.subs.clear();
  if (!spMode.fallback && (was || previousNative !== spMode.native || previousGo !== spMode.go)) spotifySync.prewarm();
  if ((was !== spMode.fallback || previousNative !== spMode.native || previousGo !== spMode.go) && player.current && player.current.source === 'sp') { spotifySync.resetBackend(); player.reload(); }
}
async function loadStatus() {
  state.status = await api.auth.status().catch(() => ({ ya: null, yt: null, sc: null, vk: null }));
  // Spotify — отдельно: вход со своим Client ID, свой экран в настройках
  if (api.spotify) {
    state.spotify = await api.spotify.status().catch(() => null);
    const selected = state.spotify?.native?.active ? state.spotify.native : state.spotify;
    state.status.sp = selected?.loggedIn ? selected.account || { name: 'Spotify' } : null;
  }
  syncSpMode();
  renderAccounts();
  player.performance.onChange?.();
}
function releasesHtml() {
  const r = state.releases;
  if (!r || !r.length) return '';
  return `<section><div class="sec-head"><h2 class="sec">Новые релизы любимых исполнителей</h2></div>
    <div class="recent-row releases-row">${r.map((al) => `<button class="rcard" data-action="open-album" data-ref="${esc(al.ref)}">${coverHtml(al, '', true)}<b>${esc(al.title)}</b><span>${esc(al.artist)}</span><span class="rel-when">${al.kind === 'single' ? 'Сингл' : 'Альбом'} · ${esc(releaseAgo(al.releaseDate))}</span></button>`).join('')}</div></section>`;
}
async function loadReleases() {
  if (!api.releases || !state.status.ya) return;
  try {
    state.releases = await api.releases();
  } catch {
    state.releases = [];
  }
  if (state.route === 'home') renderHome();
}

async function loadHome() {
  loadRecent();
  if (!state.releases) loadReleases();
  if (layout() === 'player' && !state.lib.lists) loadLibrary();
  if (!state.status.ya && !state.status.yt) return;
  try {
    state.home = await api.home();
  } catch (e) {
    toast(e.message, true);
    state.home = { yaPlaylists: [], ytHome: [], mixes: [] };
  }
  if (state.route === 'home') renderHome();
}
async function loadLibrary(force = false) {
  if (!state.lib.lists || force) {
    const [lists2] = await Promise.all([api.library.playlists().catch(() => []), loadLiked()]);
    state.lib.lists = lists2;
    renderRail();
    if (state.route === 'library') renderLibrary();
    else if (state.route === 'home' && layout() === 'player') renderHome(); // силуэты плиток → плитки
  }
  if (!state.lib.tracks && state.route === 'library') selectPlaylist(state.lib.selected);
}
// Keep results and in-flight reads scoped to this library instance (one login session).
function readLikedSource(source, retry = false) {
  const lib = state.lib;
  lib.likeRequests ??= {};
  lib.likePages ??= {};
  lib.likeErrors ??= {};
  if (lib.likeRequests[source]) return lib.likeRequests[source];
  if (!retry && (lib.likePages[source] || lib.likeErrors[source])) return Promise.resolve();
  const request = api.library.likedSource(source).then(tracks => {
    if (state.lib !== lib) return;
    for (const track of lib.likePages[source] || []) player.liked.delete(track.id);
    for (const track of tracks) player.liked.add(track.id);
    lib.likePages[source] = tracks;
    delete lib.likeErrors[source];
    lib.counts = { ...lib.counts, [source]: tracks.length };
    const pages = SERVICES.map(service => lib.likePages[service.id] || []);
    lib.liked = [];
    for (let i = 0; i < Math.max(...pages.map(page => page.length)); i++) {
      for (const page of pages) if (page[i]) lib.liked.push(page[i]);
    }
    if (lib.selected === 'liked') lib.tracks = lib.liked;
    else if (lib.selected === 'liked:' + source) lib.tracks = tracks;
  }).catch(error => { lib.likeErrors[source] = error.message; }).finally(() => {
    delete lib.likeRequests[source];
    if (state.lib !== lib) return;
    if (state.route === 'library') renderLibrary();
    else if (state.route === 'home') renderHome();
  });
  lib.likeRequests[source] = request;
  return request;
}
async function loadLiked() {
  const lib = state.lib;
  await Promise.all(SERVICES.map(service => readLikedSource(service.id)));
  return lib.liked || [];
}
async function selectPlaylist(id) {
  if (state.lib.selected !== id) {
    state.lib.trackQuery = '';
    state.lib.trackSearch = false;
  }
  const lib = state.lib;
  const request = lib.selectionRequest = {};
  lib.selected = id;
  lib.tracks = null;
  if (state.route === 'library') renderLibrary();
  try {
    const tracks = id === 'liked' ? await loadLiked() : id.startsWith('liked:') ? (await loadLiked()).filter((t) => t.source === id.slice(6)) : await api.library.tracks(id);
    if (state.lib !== lib || lib.selected !== id || lib.selectionRequest !== request) return;
    lib.tracks = tracks;
    if (Array.isArray(tracks) && state.route === 'library') player.hint(tracks);
  } catch (e) {
    if (state.lib !== lib || lib.selected !== id || lib.selectionRequest !== request) return;
    lib.tracks = [];
    toast(e.message, true);
  }
  if (state.route === 'library') renderLibrary();
}
/** Название выбранного в медиатеке списка — для подписи «играет из …» */
function libLabel() {
  const id = state.lib.selected;
  const l = likedEntries().find((x) => x.id === id) || (state.lib.lists || []).find((p) => p.id === id);
  return l ? l.title : 'Мне нравится';
}
function openPlaylist(id) {
  if (state.lib.selected !== id) {
    state.lib.trackQuery = '';
    state.lib.trackSearch = false;
  }
  state.lib.selected = id;
  state.lib.tracks = null;
  go('library');
}
async function fetchArtist(ref) {
  if (artistCache.has(ref)) return artistCache.get(ref);
  const p = api.catalog.artist(ref);
  artistCache.set(ref, p);
  p.catch(() => artistCache.delete(ref));
  return p;
}
async function loadArtist(ref) {
  if (state.artist.ref === ref && state.artist.data) return renderArtist();
  state.artist = { ref, data: null, error: null, kind: 'album' };
  renderArtist();
  try {
    const data = await fetchArtist(ref);
    if (state.artist.ref !== ref) return;
    state.artist.data = data;
  } catch (e) {
    if (state.artist.ref === ref) state.artist.error = e.message;
  }
  if (state.route === 'artist') renderArtist();
}
async function loadAlbum(ref) {
  if (state.album.ref === ref && state.album.data) return renderAlbum();
  state.album = { ref, data: null, error: null };
  renderAlbum();
  try {
    const data = await api.catalog.album(ref);
    if (state.album.ref !== ref) return;
    state.album.data = data;
  } catch (e) {
    if (state.album.ref === ref) state.album.error = e.message;
  }
  if (state.route === 'album') renderAlbum();
}
async function loadNpArtist() {
  const t = player.current;
  if (!t || !t.artistRef || state.npArtist.ref === t.artistRef) return;
  const ref = t.artistRef;
  state.npArtist = { ref, data: null };
  try {
    const data = await fetchArtist(ref);
    if (state.npArtist.ref !== ref) return;
    state.npArtist.data = data;
    if (state.drawer === 'info') renderDrawer();
  } catch {
    // карточка исполнителя просто останется без фото
  }
}

async function setWave(patch) {
  state.settings = await api.settings.set(patch);
  if (['home', 'wave', 'settings'].includes(state.route)) RENDER[state.route]();
  if (player.mode === 'wave') {
    toast('Перенастраиваю волну…');
    player.refreshWave().catch((e) => toast(e.message, true));
  }
}

// ---------- Любимые исполнители ----------
async function loadFavArtists() {
  if (!api.artists) return;
  try {
    state.favArtists = (await api.artists.list()) || [];
  } catch {
    return;
  }
  if (state.route === 'artist') renderArtist();
  if (state.route === 'library' && state.lib.filter === 'artists') renderLibrary();
}
function favOf(a) {
  if (!a) return null;
  const refs = a.refs || {};
  return (state.favArtists || []).find((x) => x.ref === state.artist.ref || (refs.ya && (x.ref === refs.ya || (x.refs && x.refs.ya === refs.ya))) || (refs.yt && (x.ref === refs.yt || (x.refs && x.refs.yt === refs.yt)))) || null;
}

// ---------- Меню «⋯» ----------
function openMenu(x, y, track, queueIndex = -1, { addOnly = false } = {}) {
  const menu = $('#menu');
  const mixes = (state.lib.lists || []).filter((p) => p.source === 'mix');
  const inQueue = queueIndex > -1 && queueIndex !== player.index;
  const waveReason = queueIndex > -1 && player.mode === 'wave' ? track.waveReason : '';
  menu.innerHTML = addOnly ? `
    <div class="lbl">Добавить «${esc(track.title)}»</div>
    ${mixes.map((m) => `<button data-m="mix" data-id="${esc(m.id)}">${esc(m.title)}</button>`).join('') || '<div class="lbl" style="text-transform:none;letter-spacing:0">Миксов пока нет</div>'}
    <button data-m="newmix">${ICONS.plus} Новый микс…</button>` : `
    ${waveReason ? '<button data-m="wave-reason">Почему этот трек?</button>' : ''}
    <button data-m="next">Играть следующим</button>
    <button data-m="last">В конец очереди</button>
    ${inQueue ? '<button data-m="remove">Убрать из очереди</button>' : ''}
    <button data-m="radio">Похожее · радио по треку</button>
    ${state.cloud.loggedIn ? '<button data-m="share">Отправить другу</button>' : ''}
    <button data-m="link">Скопировать ссылку</button>
    <button data-m="copy">Скопировать название</button>
    ${serviceUrl(track) ? `<button data-m="open">Открыть в ${esc(track.source === 'ya' ? 'Яндекс Музыке' : srcName(track.source))}</button>` : ''}
    <button data-m="like">${player.liked.has(track.id) ? 'Убрать из «Мне нравится»' : 'В «Мне нравится»'}</button>
    ${track.artistRef ? '<button data-m="artist">Открыть исполнителя</button>' : ''}
    ${track.albumRef ? '<button data-m="album">Открыть альбом</button>' : ''}
    ${state.addons.items.flatMap((a) => (a.menu || []).map((m) => `<button data-m="addon" data-a="${esc(a.id)}" data-i="${esc(m.id)}" class="menu-addon"><span>${esc(m.title)}</span><i>${esc(a.name)}</i></button>`)).join('')}
    <div class="lbl">Добавить в микс</div>
    ${mixes.map((m) => `<button data-m="mix" data-id="${esc(m.id)}">${esc(m.title)}</button>`).join('')}
    <button data-m="newmix">${ICONS.plus} Новый микс…</button>`;
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
  // из плеера меню раскрывается вверх, над кнопкой
  menu.style.top = `${Math.max(8, addOnly ? y - r.height : Math.min(y, innerHeight - r.height - 8))}px`;
  menu.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    menu.hidden = true;
    try {
      if (b.dataset.m === 'wave-reason') {
        toast(`${waveReason} · ${srcName(track.source)}`);
      } else if (b.dataset.m === 'next') {
        player.enqueueNext(track);
        toast('Будет играть следующим');
      } else if (b.dataset.m === 'last') {
        player.enqueueLast(track);
        toast('Добавлено в конец очереди');
      } else if (b.dataset.m === 'remove') {
        player.removeAt(queueIndex);
      } else if (b.dataset.m === 'radio') {
        await player.startRadio(track);
      } else if (b.dataset.m === 'share') {
        if (!state.social || !state.social.loaded) await friends.load();
        friends.sharePicker(track, x, y);
      } else if (b.dataset.m === 'link') {
        copyText(trackLink(track));
        toast('Ссылка скопирована — откроется в Nyao Music');
      } else if (b.dataset.m === 'copy') {
        copyText(`${track.artist} — ${track.title}`);
        toast('Название скопировано');
      } else if (b.dataset.m === 'open') {
        api.openExternal(serviceUrl(track));
      } else if (b.dataset.m === 'like') {
        await player.toggleLike(track);
      } else if (b.dataset.m === 'artist') {
        go('artist', { ref: track.artistRef });
      } else if (b.dataset.m === 'album') {
        go('album', { ref: track.albumRef });
      } else if (b.dataset.m === 'addon') {
        await api.addons.menuClick(b.dataset.a, b.dataset.i, track);
      } else if (b.dataset.m === 'mix') {
        await api.mix.add(b.dataset.id, track);
        state.lib.lists = null;
        toast('Добавлено в микс');
      } else if (b.dataset.m === 'newmix') {
        const title = await askText('Название микса', 'Новый микс');
        if (!title) return;
        const mix = await api.mix.create(title);
        await api.mix.add(mix.id, track);
        state.lib.lists = null;
        toast(`Создан микс «${mix.title}»`);
      }
    } catch (err) {
      toast(err.message, true);
    }
  };
  if (!state.lib.lists) api.library.playlists().then((l) => (state.lib.lists = l)).catch(() => {});
}
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('#menu')) $('#menu').hidden = true;
});

// Простое окно ввода (prompt() в Electron не работает)
/** Подтверждение: «Да» → true, «Отмена» или клик мимо → false */
function askConfirm(label, okLabel = 'Да') {
  return new Promise((resolve) => {
    const menu = $('#menu');
    menu.innerHTML = `<div style="padding:10px;display:flex;flex-direction:column;gap:10px;max-width:280px"><div style="white-space:normal">${esc(label)}</div>
      <div style="display:flex;gap:8px"><button class="btn primary" data-c="1" style="flex:1;justify-content:center">${esc(okLabel)}</button><button class="btn" data-c="0" style="flex:1;justify-content:center">Отмена</button></div></div>`;
    menu.hidden = false;
    menu.style.left = `${innerWidth / 2 - 140}px`;
    menu.style.top = `${innerHeight / 2 - 60}px`;
    menu.onclick = (e) => {
      const b = e.target.closest('[data-c]');
      if (!b) return;
      menu.hidden = true;
      resolve(b.dataset.c === '1');
    };
  });
}

/**
 * Ссылка снаружи (nyao://… или music.withnyao.app/share/…): приглашение, комната, профиль, трек.
 * Такую ссылку может прислать кто угодно — поэтому дружба и вход в комнату только после подтверждения.
 */
async function openDeepLink(link) {
  if (!link) return;
  try {
    if (link.kind === 'user') {
      friends.openUser(link.value);
    } else if (link.kind === 'add') {
      if (!state.cloud.loggedIn) return toast('Чтобы добавить друга, войди в аккаунт Nyao', true);
      if (await askConfirm('Принять приглашение в друзья по ссылке?', 'Принять')) await friends.useInvite(link.value);
    } else if (link.kind === 'join') {
      if (!state.cloud.loggedIn) return toast('Чтобы слушать вместе, войди в аккаунт Nyao', true);
      if (await askConfirm(`Войти в комнату «Слушать вместе» ${link.value}?`, 'Войти')) { go('together'); joinRoom(link.value); }
    } else if (link.kind === 'track') {
      const t = await api.matchPlayable(link.track).catch(() => null);
      if (!t) return toast(`Не нашёл «${link.track.title}» в подключённых сервисах`, true);
      player.playList([t], 0, 'По ссылке');
      if (t.source !== link.track.source) toast(`Играет из ${srcName(t.source, true)} — исходный сервис не подключён`);
    }
  } catch (e) {
    toast(e.message, true);
  }
}

function askText(label, value = '', btnLabel = 'Создать') {
  return new Promise((resolve) => {
    const menu = $('#menu');
    menu.innerHTML = `<form style="padding:8px;display:flex;flex-direction:column;gap:8px"><div class="lbl" style="padding:0">${esc(label)}</div>
      <input name="v" value="${esc(value)}" style="height:38px;border-radius:8px;border:1px solid var(--line2);background:var(--s2);color:var(--text);padding:0 10px;font:inherit">
      <button class="btn primary" style="height:38px;justify-content:center">${esc(btnLabel)}</button></form>`;
    menu.hidden = false;
    menu.style.left = `${innerWidth / 2 - 130}px`;
    menu.style.top = `${innerHeight / 2 - 80}px`;
    menu.onclick = null;
    const form = $('form', menu);
    const input = $('input', form);
    input.focus();
    input.select();
    form.onsubmit = (e) => {
      e.preventDefault();
      menu.hidden = true;
      resolve(input.value.trim());
    };
  });
}

// ---------- Nyao Connect: пульт для других устройств ----------
function devIcon(platform) {
  return platform === 'android'
    ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="6.5" y="2.5" width="11" height="19" rx="3"/><path d="M11 18.5h2"/></svg>'
    : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M8 20h8M12 16v4"/></svg>';
}
function connectCardHtml(d) {
  const t = d.track;
  const status = d.online ? (t ? (d.playing ? 'Играет' : 'На паузе') : 'В сети') : `Не в сети${d.lastSeen ? ' · ' + ago(new Date(d.lastSeen).getTime()) : ''}`;
  return `<div class="cx-dev ${d.online ? 'on' : ''}">
    <div class="cx-top"><span class="cx-ic">${devIcon(d.platform)}</span><div class="cx-name"><b>${esc(d.device)}</b><span>${esc(status)}</span></div><span class="cx-dot" aria-hidden="true"></span></div>
    ${t ? `<div class="cx-track">${coverHtml(t, 'sm')}<div class="cx-meta"><b>${esc(t.title)}</b><span>${esc(t.artist)}</span></div></div>` : ''}
    ${d.online ? `<div class="cx-ctl">
        <button class="ic" data-action="cx-cmd" data-cmd="prev" data-id="${esc(d.deviceId)}" aria-label="Предыдущий">${ICONS.prev}</button>
        <button class="play" data-action="cx-cmd" data-cmd="toggle" data-id="${esc(d.deviceId)}" aria-label="${d.playing ? 'Пауза' : 'Играть'}">${d.playing ? ICONS.pause : ICONS.play}</button>
        <button class="ic" data-action="cx-cmd" data-cmd="next" data-id="${esc(d.deviceId)}" aria-label="Следующий">${ICONS.next}</button>
        ${d.volume != null ? `<input type="range" class="cx-vol" min="0" max="100" value="${Math.round(d.volume * 100)}" data-cx-vol="${esc(d.deviceId)}" aria-label="Громкость на «${esc(d.device)}»">` : ''}
      </div>
      <div class="cx-acts">
        ${t ? `<button class="btn" data-action="cx-take" data-id="${esc(d.deviceId)}">Забрать сюда</button>` : ''}
        ${player.current ? `<button class="btn primary" data-action="cx-send" data-id="${esc(d.deviceId)}">Включить там</button>` : ''}
      </div>` : ''}
  </div>`;
}
function renderConnect() {
  const el = $('#connect');
  if (el.hidden) return;
  if (!state.cloud.loggedIn) {
    el.innerHTML = `<div class="cx-head"><b>Nyao Connect</b><span>Управляй музыкой на своих устройствах</span></div>
      <div class="hint">Войди в аккаунт Nyao на этом и другом устройстве — и сможешь переключать треки на телефоне с компьютера и наоборот.</div>
      <button class="btn primary" data-action="go" data-route="settings">Войти в аккаунт Nyao</button>`;
    return;
  }
  const devs = state.connect.devices;
  const others = (devs || []).filter((d) => !d.current).sort((a, b) => b.online - a.online);
  const t = player.current;
  el.innerHTML = `<div class="cx-head"><b>Nyao Connect</b><button class="icbtn" data-action="cx-refresh" aria-label="Обновить" title="Обновить"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg></button></div>
    <div class="cx-dev me on"><div class="cx-top"><span class="cx-ic">${devIcon(api.platform)}</span><div class="cx-name"><b>Это устройство</b><span>${t ? esc(t.title) + ' · ' + esc(t.artist) : 'Ничего не играет'}</span></div><span class="cx-dot"></span></div></div>
    ${state.connect.error ? `<div class="hint err">${esc(state.connect.error)}</div>` : ''}
    ${devs == null ? '<div class="skeleton" style="height:120px"></div>' : others.length ? others.map(connectCardHtml).join('') : '<div class="hint">Других устройств пока нет — войди в аккаунт Nyao на телефоне или другом компьютере.</div>'}
    <button class="btn cx-together" data-action="go" data-route="together">${NAV.find((n) => n[0] === 'together') ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="${NAV.find((n) => n[0] === 'together')[2]}"/></svg>` : ''}Слушать вместе с друзьями</button>`;
  $$('.cx-vol', el).forEach(setRangeFill);
}
async function loadConnect() {
  if (!state.cloud.loggedIn) return renderConnect();
  try {
    state.connect.devices = await api.connect.devices();
    state.connect.error = null;
  } catch (e) {
    state.connect.error = e.message;
  }
  renderConnect();
}
function toggleConnect() {
  const el = $('#connect');
  el.hidden = !el.hidden;
  if (!el.hidden) {
    renderConnect();
    loadConnect();
  }
}

/** Команда с другого устройства (Nyao Connect) */
function remoteCommand(e) {
  const a = e.args || {};
  const from = (e.from && e.from.device) || 'другое устройство';
  switch (e.cmd) {
    case 'toggle':
      player.toggle();
      break;
    case 'play':
      if (player.current && !player.playing) player.toggle();
      break;
    case 'pause':
      if (player.playing) player.audio.pause();
      break;
    case 'next':
      player.next(true);
      break;
    case 'prev':
      player.prev();
      break;
    case 'seek':
      player.seek(a.position);
      break;
    case 'volume':
      qol.setVolume(a.volume);
      volEl.value = Math.round(a.volume * 100);
      setRangeFill(volEl);
      api.settings.set({ volume: a.volume }).catch(() => {});
      break;
    case 'like':
      if (player.current) player.toggleLike().catch(() => {});
      break;
    case 'playTracks':
      if (!a.tracks || !a.tracks.length) break;
      if (state.room && !state.room.isHost) leaveRoom(true);
      playListAt(a.tracks, a.index || 0, a.title || `С «${from}»`, a.position || 0, a.play !== false);
      toast(`Музыка перенесена с «${from}»`);
      break;
  }
  setTimeout(() => pushNow(true), 400);
}
/** Включить список с нужного трека и места */
function playListAt(tracks, index, label, position = 0, play = true) {
  player.playList(tracks, index, label);
  const once = () => {
    player.audio.removeEventListener('loadedmetadata', once);
    if (position > 2) player.seek(position);
    if (!play) player.audio.pause();
  };
  player.audio.addEventListener('loadedmetadata', once);
}
function copyText(text) {
  try {
    navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

// ---------- «Слушать вместе» ----------
async function loadRoom() {
  if (state.cloud.loggedIn) {
    try {
      const r = await api.room.current();
      if (r && (!state.room || state.room.code !== r.code)) state.roomSync = { hostTrackId: null };
      state.room = r;
      if (r && !r.isHost) applyRoom(r.state);
    } catch {
      // нет связи — покажем, что есть
    }
  }
  if (state.route === 'together') renderTogether();
}
async function joinRoom(input) {
  const code = parseRoomCode(input);
  if (!code) return toast('Код комнаты — 6 букв и цифр', true);
  try {
    state.room = await api.room.join(code);
    state.roomSync = { hostTrackId: null };
    toast(state.room.isHost ? 'Это твоя комната' : `Ты слушаешь вместе с ${state.room.host.name}`);
    if (!state.room.isHost) applyRoom(state.room.state);
  } catch (e) {
    toast(e.message, true);
  }
  if (state.route === 'together') renderTogether();
  renderBar();
}
async function leaveRoom(silent = false) {
  const r = state.room;
  if (!r) return;
  state.room = null;
  state.roomSync = { hostTrackId: null };
  await api.room.leave(r.code).catch(() => {});
  if (!silent) toast(r.isHost ? 'Комната закрыта' : 'Ты вышел из комнаты');
  if (state.route === 'together') renderTogether();
  renderBar();
}
let roomTimer;
let roomLastBeat = 0;
/** Хост: сообщаем комнате, что играет (сразу при смене трека/паузе, иначе раз в 15 секунд) */
function roomPush(now = false) {
  if (!state.room || !state.room.isHost) return;
  clearTimeout(roomTimer);
  roomTimer = setTimeout(() => {
    roomLastBeat = Date.now();
    const t = player.current;
    api.room.state(state.room.code, { track: t, position: player.audio.currentTime || 0, playing: player.playing }).catch((e) => {
      if (/только тот|403/.test(e.message)) {
        state.room = null;
        if (state.route === 'together') renderTogether();
      }
    });
  }, now ? 0 : 300);
}
let roomBusy = false;
/** Гость: догоняем хоста — тот же трек (или найденный в своих сервисах), то же место */
async function applyRoom(st) {
  if (!state.room || state.room.isHost || roomBusy) return;
  const plan = roomSyncPlan({ hostTrackId: state.roomSync.hostTrackId, position: player.audio.currentTime || 0, playing: player.playing }, st);
  if (plan.load) {
    roomBusy = true;
    const started = Date.now();
    try {
      const t = await api.matchPlayable(st.track).catch(() => null);
      state.roomSync.hostTrackId = st.track.id;
      if (!t) {
        player.audio.pause();
        toast(`«${st.track.title}» нет в твоих сервисах — ждём следующий трек`, true);
        return;
      }
      const pos = (st.position || 0) + (st.playing ? (Date.now() - started) / 1000 : 0);
      playListAt([t], 0, `Вместе с ${state.room ? state.room.host.name : ''}`, pos, st.playing);
    } finally {
      roomBusy = false;
    }
    return;
  }
  if (plan.seek != null) player.seek(plan.seek);
  if (plan.play === true) player.audio.play().catch(() => {});
  if (plan.play === false) player.audio.pause();
}
function showReaction(emoji, name) {
  const layer = $('#react-layer') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'react-layer' }));
  const el = document.createElement('div');
  el.className = 'react-fly';
  el.style.left = `${10 + Math.random() * 80}%`;
  el.innerHTML = `<span class="e">${esc(emoji)}</span><span class="n">${esc(name || '')}</span>`;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}
function renderTogether() {
  const r = state.room;
  const head = profileTabs('together') + '<h1 class="page">Слушать вместе</h1>';
  if (!state.cloud.loggedIn) {
    view.innerHTML = `<div class="scroll together">${head}
      <div class="card"><div class="field"><label>Нужен аккаунт Nyao</label><div class="hint">Комнаты работают через аккаунт Nyao (вход через Telegram). Токены музыкальных сервисов остаются на устройстве.</div></div><div><button class="btn primary" data-action="go" data-route="settings">Войти</button></div></div></div>`;
    return;
  }
  if (!r) {
    view.innerHTML = `<div class="scroll together">${head}
      <p class="muted tg-lead">Одна музыка на всех: хост включает треки, а у остальных они играют одновременно — каждый слушает в своём сервисе. Если трека там нет, Nyao найдёт его в другом.</p>
      <div class="tg-start">
        <section class="tg-card create"><canvas id="tg-ribbon"></canvas>
          <span class="eyebrow">Ты ведёшь</span><h2>Создать комнату</h2><p>Получишь код и ссылку — отправь друзьям.</p>
          <button class="btn primary" data-action="room-create">Создать</button></section>
        <section class="tg-card"><span class="eyebrow">Тебя позвали</span><h2>Войти по коду</h2><p>Код из 6 знаков или ссылка-приглашение.</p>
          <form data-form="room-join" class="tg-join"><input name="code" maxlength="64" placeholder="Например, K7QM2X" aria-label="Код комнаты" autocomplete="off"><button class="btn primary">Войти</button></form></section>
      </div></div>`;
    new Ribbon($('#tg-ribbon'), { lines: 10, cy: 0.6, amp: 0.7, accent: accentColor() });
    return;
  }
  const st = r.state;
  const t = st && st.track;
  const people = [{ name: r.host.name, picture: r.host.picture, host: true }, ...r.members];
  view.innerHTML = `<div class="scroll together">${head}
    <section class="tg-room">
      <div class="tg-code-box">
        <span class="eyebrow">${r.isHost ? 'Твоя комната' : 'Комната ' + esc(r.host.name)}</span>
        <button class="tg-code" data-action="room-code" title="Скопировать код">${esc(r.code)}</button>
        <div class="tg-acts"><button class="btn" data-action="room-copy">Скопировать ссылку</button><button class="btn" data-action="room-leave">${r.isHost ? 'Закрыть комнату' : 'Выйти'}</button></div>
      </div>
      <div class="tg-now">
        ${t ? `${coverHtml(t)}<div class="tg-meta"><span class="eyebrow">${st.playing ? 'Сейчас играет у всех' : 'На паузе'}</span><b>${esc(t.title)}</b><span>${badge(t.source)}${esc(t.artist)}</span></div>`
          : `<div class="tg-meta"><span class="eyebrow">Тишина</span><b>${r.isHost ? 'Включи что-нибудь — все услышат' : 'Ждём, пока ' + esc(r.host.name) + ' включит музыку'}</b></div>`}
      </div>
    </section>
    <div class="tg-cols">
      <section class="card"><span class="eyebrow">В комнате · ${people.length}</span>
        <div class="tg-people">${people.map((p) => `<div class="tg-person">${p.picture ? `<img src="${esc(p.picture)}" alt="">` : `<span class="av">${esc((p.name || '?').slice(0, 1))}</span>`}<b>${esc(p.name)}</b>${p.host ? '<span class="tag">ведёт</span>' : ''}</div>`).join('')}</div>
        <span class="hint">${r.isHost ? 'Всё, что ты включаешь, ставишь на паузу или перематываешь, повторяется у всех.' : 'Музыку выбирает ' + esc(r.host.name) + '. Пауза у тебя — только у тебя: при следующем треке ты снова догонишь.'}</span>
      </section>
      <section class="card"><span class="eyebrow">Реакции</span>
        <div class="tg-reacts">${REACTIONS.map((e) => `<button data-action="room-react" data-e="${e}" aria-label="Реакция ${e}">${e}</button>`).join('')}</div>
        <span class="hint">Видны всем в комнате.</span>
      </section>
    </div>
  </div>`;
}
function onRoomEvent(e) {
  if (e.type === 'room-closed') {
    if (state.room && state.room.code === e.code) {
      state.room = null;
      toast('Хост закрыл комнату');
    }
  } else if (e.type === 'room') {
    if (!state.room || state.room.code !== e.room.code) return;
    state.room = { ...e.room, isHost: state.room.isHost };
    if (e.joined) toast(`${e.joined} в комнате`);
    if (e.left) toast(`${e.left} вышел`);
    if (!state.room.isHost) applyRoom(e.room.state);
  } else if (e.type === 'react') {
    showReaction(e.emoji, e.name);
    return;
  }
  if (state.route === 'together') renderTogether();
  renderBar();
}

// ---------- Итоги ----------
async function loadStats() {
  if (!state.cloud.loggedIn) return renderStats();
  const stats = state.stats;
  const period = stats.period;
  state.stats.loading = true;
  state.stats.error = null;
  if (state.route === 'stats') renderStats();
  try {
    await api.cloud.flush().catch(() => {});
    const data = await api.stats(period);
    if (state.stats !== stats || stats.period !== period) return;
    stats.data = data;
  } catch (e) {
    if (state.stats !== stats || stats.period !== period) return;
    stats.error = e.message;
  }
  state.stats.loading = false;
  if (state.route === 'stats') renderStats();
}
function statTrack(t) {
  const i = String(t.trackId).indexOf(':');
  return { id: t.trackId, source: t.source || t.trackId.slice(0, i), srcId: t.trackId.slice(i + 1), title: t.title, artist: t.artist, cover: t.cover, duration: t.duration || 0 };
}
function renderStats() {
  const s = state.stats.data;
  const seg = `<div class="pill-seg" role="radiogroup" aria-label="Период">${PERIODS.map(([v, l]) => `<button role="radio" aria-checked="${state.stats.period === v}" class="${state.stats.period === v ? 'on' : ''}" data-action="stats-period" data-v="${v}">${l}</button>`).join('')}</div>`;
  let body;
  if (!state.cloud.loggedIn) {
    body = `<div class="card"><div class="field"><label>Нужен аккаунт Nyao</label><div class="hint">Итоги собираются из истории прослушиваний со всех твоих устройств — она хранится в аккаунте Nyao.</div></div><div><button class="btn primary" data-action="go" data-route="settings">Войти</button></div></div>`;
  } else if (state.stats.error) {
    body = `<div class="card"><div class="hint err">${esc(state.stats.error)}</div></div>`;
  } else if (!s) {
    body = '<div class="skeleton" style="height:240px"></div><div class="skeleton" style="height:160px;margin-top:16px"></div>';
  } else if (!s.plays) {
    body = '<div class="empty">За этот период пока нечего подводить — послушай что-нибудь, и здесь появятся итоги.</div>';
  } else {
    const tracks = s.topTracks.map(statTrack);
    lists['stats-top'] = tracks;
    const maxH = Math.max(...s.hours, 1);
    const total = Object.values(s.sources).reduce((a, b) => a + b, 0) || 1;
    const days = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
    const maxD = Math.max(...s.weekdays, 1);
    const topA = s.topArtists[0];
    body = `<section class="st-hero"><canvas id="st-ribbon"></canvas>
        <button class="icbtn st-refresh" data-action="stats-refresh" aria-label="Обновить итоги" title="Обновить">${state.stats.loading ? '…' : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg>'}</button>
        <span class="eyebrow">${esc(periodTitle(s.period, s.from))}</span>
        <div class="st-big">${num(s.minutes)}</div>
        <div class="st-sub">${pl(s.minutes, 'минута', 'минуты', 'минут')} музыки · ${num(s.plays)} ${pl(s.plays, 'прослушивание', 'прослушивания', 'прослушиваний')}</div>
        ${topA ? `<div class="st-topa">${coverHtml({ cover: topA.cover }, 'sm')}<span>Главный исполнитель — <b>${esc(topA.name)}</b>, ${minutesText(topA.minutes)}</span></div>` : ''}
      </section>
      <div class="st-facts">${statFacts(s).map((f) => `<div class="st-fact"><b>${esc(f.big)}</b><span>${esc(f.label)}</span></div>`).join('')}</div>
      <div class="st-cols">
        <section class="card"><span class="eyebrow">Исполнители</span>
          <ol class="st-artists">${s.topArtists.map((a, i) => `<li><span class="n">${i + 1}</span>${coverHtml({ cover: a.cover }, 'sm')}<div><b>${esc(a.name)}</b><span>${minutesText(a.minutes)} · ${a.tracks} ${pl(a.tracks, 'трек', 'трека', 'треков')}</span></div></li>`).join('')}</ol></section>
        <section class="card"><div class="sec-head"><span class="eyebrow">Треки</span><button class="link" data-action="stats-play">Слушать все</button></div>
          ${tracksHtml(tracks, 'stats-top')}</section>
      </div>
      <div class="st-cols">
        <section class="card"><span class="eyebrow">Когда слушаешь</span>
          <div class="st-hours">${s.hours.map((m, h) => `<span style="height:${Math.max(3, (m / maxH) * 100)}%" title="${h}:00 — ${minutesText(m)}"></span>`).join('')}</div>
          <div class="st-axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
          <div class="st-week">${s.weekdays.map((m, i) => `<div><span style="opacity:${0.25 + (m / maxD) * 0.75}"></span><b>${days[i]}</b></div>`).join('')}</div></section>
        <section class="card"><span class="eyebrow">Сервисы</span>
          <div class="st-src">${Object.entries(s.sources).map(([k, m]) => `<div class="row"><span>${badge(k)}${esc(srcName(k) || 'Другое')}</span><b>${Math.round((m / total) * 100)}%</b><i style="width:${Math.max(2, (m / total) * 100)}%" class="b-${esc(k)}"></i></div>`).join('')}</div>
          ${s.first ? `<span class="hint">Первый трек периода: «${esc(s.first.title)}» — ${esc(s.first.artist)}</span>` : ''}</section>
      </div>`;
  }
  view.innerHTML = `<div class="scroll stats">${profileTabs('')}<div class="st-head"><h1 class="page">Статистика</h1>${seg}</div>${body}</div>`;
  if ($('#st-ribbon')) new Ribbon($('#st-ribbon'), { lines: 14, cy: 0.55, amp: 1, accent: accentColor() });
}

// ---------- Перенос плейлиста в другой сервис ----------
async function openTransfer(sel, tracks) {
  const targets = (await api.transfer.targets()).filter((t) => t.id !== sel.source || sel.id === 'liked');
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.id = 'xfer';
  const title = sel.id.startsWith('liked') ? 'Мне нравится' : sel.title;
  const first = (targets.find((t) => t.ok) || targets[0] || {}).id;
  wrap.innerHTML = `<div class="modal" role="dialog" aria-label="Перенос плейлиста">
    <h2>Перенести плейлист</h2>
    <span class="muted">«${esc(title)}» · ${tracks.length} ${pl(tracks.length, 'трек', 'трека', 'треков')}. Каждый трек найдём в выбранном сервисе, ненайденные покажем списком.</span>
    <div class="xf-targets">${targets.map((t) => `<label class="xf-t ${t.ok ? '' : 'off'}"><input type="radio" name="xf" value="${t.id}" ${t.id === first && t.ok ? 'checked' : ''} ${t.ok ? '' : 'disabled'}>
      <span class="xf-dot ${t.id}"></span><span><b>${esc(t.name)}</b><small>${t.id === 'mix' ? 'Плейлист внутри Nyao, синхронизируется между устройствами' : t.ok ? 'Создадим приватный плейлист' : 'Нужен вход в этот сервис'}</small></span></label>`).join('')}</div>
    <label class="field"><span class="lbl">Название</span><input class="xf-name" value="${esc(title)}" maxlength="80"></label>
    <div class="xf-progress" hidden><div class="xf-bar"><i></i></div><span class="muted xf-count"></span></div>
    <div class="xf-result" hidden></div>
    <div class="modal-foot"><button class="btn" data-x="close">Отмена</button><button class="btn primary" data-x="go" ${first ? '' : 'disabled'}>Перенести</button></div>
  </div>`;
  document.body.appendChild(wrap);
  let running = false;
  const close = () => {
    if (!running) wrap.remove();
  };
  wrap.addEventListener('mousedown', (e) => {
    if (e.target === wrap) close();
  });
  wrap.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    if (b.dataset.x === 'close') return close();
    if (b.dataset.x === 'open') {
      wrap.remove();
      await loadLibrary(true);
      if (b.dataset.id) selectPlaylist(b.dataset.id);
      go('library');
      return;
    }
    if (b.dataset.x !== 'go' || running) return;
    const target = ($('input[name="xf"]:checked', wrap) || {}).value;
    if (!target) return toast('Выбери, куда переносить', true);
    running = true;
    b.disabled = true;
    $('.xf-progress', wrap).hidden = false;
    $('.xf-count', wrap).textContent = 'Ищу треки…';
    try {
      const r = await api.transfer.start({ tracks, title: $('.xf-name', wrap).value.trim() || title, target });
      const res = $('.xf-result', wrap);
      res.hidden = false;
      res.innerHTML = `<b>${r.playlistId ? 'Готово' : 'Ничего не нашлось'}: перенесено ${r.found} из ${r.total}</b>
        ${r.missing.length ? `<details><summary>Не нашлись (${r.missing.length})</summary><ul>${r.missing.slice(0, 200).map((m) => `<li>${esc(m.artist)} — ${esc(m.title)}</li>`).join('')}</ul></details>` : ''}`;
      $('.modal-foot', wrap).innerHTML = `<button class="btn" data-x="close">Закрыть</button>${r.playlistId ? `<button class="btn primary" data-x="open" data-id="${esc(r.playlistId)}">Открыть</button>` : ''}`;
    } catch (err) {
      toast(err.message, true);
      b.disabled = false;
    } finally {
      running = false;
    }
  });
}
if (api.transfer) {
  api.transfer.onProgress((p) => {
    const w = $('#xfer');
    if (!w) return;
    $('.xf-bar i', w).style.width = `${Math.round((p.done / Math.max(1, p.total)) * 100)}%`;
    $('.xf-count', w).textContent = `Проверено ${p.done} из ${p.total} · найдено ${p.found}`;
  });
}

// ---------- Обработчики экрана ----------
async function handleAction(el, e) {
  const a = el.dataset.action;
  if (a && a.startsWith('fr-') && (await friends.action(el))) return;
  switch (a) {
    case 'set-sec':
      // с отдельной страницы «Настройки» разделы открываются на ней же
      go(state.route === 'prefs' && el.dataset.sec !== 'account' ? 'prefs' : 'settings', el.dataset.sec ? { section: el.dataset.sec } : {});
      break;
    case 'open-connect':
      toggleConnect();
      break;
    case 'go':
      $('#connect').hidden = true;
      go(el.dataset.route);
      break;
    case 'cx-cmd': {
      const d = (state.connect.devices || []).find((x) => x.deviceId === el.dataset.id);
      await api.connect.cmd(el.dataset.id, el.dataset.cmd);
      if (d && el.dataset.cmd === 'toggle') {
        d.position = livePosition(d);
        d.updatedAt = Date.now();
        d.playing = !d.playing;
        renderConnect();
      }
      break;
    }
    case 'cx-take': {
      // свежая запись с очередью (в живых событиях её нет)
      const fresh = (await api.connect.devices().catch(() => null)) || [];
      const d = fresh.find((x) => x.deviceId === el.dataset.id) || (state.connect.devices || []).find((x) => x.deviceId === el.dataset.id);
      if (!d || !d.track) break;
      playHandoff(d, `С «${d.device}»`);
      api.connect.cmd(d.deviceId, 'pause').catch(() => {});
      $('#connect').hidden = true;
      break;
    }
    case 'cx-send': {
      const d = (state.connect.devices || []).find((x) => x.deviceId === el.dataset.id);
      if (!d || !player.current) break;
      const q = queueForTransfer(player.queue, player.index);
      await api.connect.cmd(d.deviceId, 'playTracks', { ...q, position: player.audio.currentTime || 0, title: player.label || '' });
      player.audio.pause();
      toast(`Играет на «${d.device}»`);
      $('#connect').hidden = true;
      break;
    }
    case 'cx-refresh':
      await loadConnect();
      break;
    case 'room-create':
      state.room = await api.room.create();
      state.roomSync = { hostTrackId: null };
      roomPush(true);
      toast('Комната создана — поделись кодом');
      renderTogether();
      renderBar();
      break;
    case 'room-leave':
      await leaveRoom();
      break;
    case 'room-copy':
      copyText(JOIN_BASE + state.room.code);
      toast('Ссылка скопирована');
      break;
    case 'room-code':
      copyText(state.room.code);
      toast('Код скопирован');
      break;
    case 'room-react':
      if (state.room) api.room.react(state.room.code, el.dataset.e).catch((err) => toast(err.message, true));
      break;
    case 'spotify-import':
      state.settings = await api.settings.set({ importSpotify: state.settings.importSpotify === false });
      renderSettings();
      break;
    case 'history-source':
      state.history.source = el.dataset.id;
      renderHistory();
      break;
    case 'history-detail':
      showPlay(state.history.shown[Number(el.dataset.i)]);
      break;
    case 'stats-refresh':
      // сначала дошлём накопленные прослушивания, потом пересчитаем
      if (api.cloud && api.cloud.sync) await api.cloud.sync().catch(() => {});
      await loadStats();
      toast('Статистика обновлена');
      break;
    case 'stats-period':
      state.stats.period = el.dataset.v;
      state.stats.data = null;
      loadStats();
      break;
    case 'stats-play': {
      const tracks = lists['stats-top'] || [];
      if (tracks.length) player.playList(tracks, 0, 'Статистика: любимое');
      break;
    }
    case 'pl-transfer': {
      const all = [...likedEntries(), ...(state.lib.lists || [])];
      const sel = all.find((p) => p.id === state.lib.selected);
      if (sel && state.lib.tracks) openTransfer(sel, state.lib.tracks);
      break;
    }
    case 'back':
      back();
      break;
    case 'wave-toggle':
      if (player.mode === 'wave' && player.current) player.toggle();
      else await player.startWave();
      if (state.route === 'home' || state.route === 'wave') RENDER[state.route]();
      break;
    case 'wave-tune':
      closeDrawer();
      state.waveTune = true;
      $('.wave-tune-layer', view)?.classList.add('open');
      $('.wave-tune-btn', view)?.setAttribute('aria-expanded', 'true');
      break;
    case 'wave-tune-close':
      closeWaveTune();
      break;
    case 'wave-div':
      await setWave({ waveDiversity: el.dataset.v });
      break;
    case 'wave-nyao':
      await setWave({ waveNyao: !(state.settings.waveNyao !== false) });
      break;
    case 'wave-mood':
      await setWave({ waveMood: state.settings.waveMood === el.dataset.v ? null : el.dataset.v });
      break;
    case 'play-section':
      player.playList(lists['home-section'], 0, 'YouTube Music');
      break;
    case 'play-row': {
      const list = lists[el.dataset.list];
      const label = el.dataset.list === 'lib' ? libLabel() : el.dataset.list === 'search' ? 'Поиск' : el.dataset.list === 'home-recent' ? 'Недавно слушал' : el.dataset.list === 'home-top' ? 'Чаще всего' : '';
      if (el.dataset.list === 'search' && (state.settings.searchPlay || 'similar') === 'similar') {
        // трек из поиска: только он, а дальше — похожее на него
        player.playList([list[Number(el.dataset.i)]], 0, `Поиск: ${state.search.q}`);
        player.forceContinue = true;
      } else player.playList(list, Number(el.dataset.i), label);
      break;
    }
    case 'play-merged': {
      const label = el.dataset.list === 'album' ? state.album.data && state.album.data.title : state.artist.data && state.artist.data.name;
      playMerged(lists[el.dataset.list], Number(el.dataset.i), label);
      break;
    }
    case 'row-more': {
      e.stopPropagation();
      openMenu(e.clientX, e.clientY, lists[el.dataset.list][Number(el.dataset.i)], el.dataset.list === 'queue' ? Number(el.dataset.i) : -1);
      break;
    }
    case 'cur-more':
      if (player.current) openMenu(e.clientX, e.clientY, player.current, player.index);
      break;
    case 'fullscreen':
      fullscreen.show();
      break;
    case 'whitelist-hide':
      whitelistHidden = true;
      el.closest('.outage')?.remove();
      break;
    case 'outage-hide':
      svcStatus.outages.forEach((id) => hiddenOutages.add(id));
      el.closest('.outage')?.remove();
      break;
    case 'like-cur':
      await player.toggleLike();
      break;
    case 'q-play':
      player.playAt(Number(el.dataset.i));
      break;
    case 'open-pl':
      openPlaylist(el.dataset.id);
      break;
    case 'search-next':
    case 'search-last': {
      const list = (lists.search || []).filter((t) => t.available !== false);
      if (!list.length) break;
      if (!player.current) {
        player.playList(list, 0, `Поиск: ${state.search.q}`);
      } else if (a === 'search-next') {
        for (let i = list.length - 1; i >= 0; i--) if (list[i].id !== player.current.id) player.enqueueNext(list[i]);
      } else {
        for (const t of list) if (t.id !== player.current.id) player.enqueueLast(t);
      }
      toast(a === 'search-next' ? `${list.length} ${pl(list.length, 'трек', 'трека', 'треков')} — играют следующими` : `${list.length} ${pl(list.length, 'трек', 'трека', 'треков')} — в конце очереди`);
      break;
    }
    case 'artist-all': {
      const ad = state.artist.data;
      if (!ad) break;
      state.trackList = { title: ad.name, sub: 'Все треки', tracks: null, error: null };
      go('tracks', { artist: state.artist.ref });
      try {
        state.trackList.tracks = await api.catalog.artistTracks(ad.refs);
      } catch (err) {
        state.trackList.error = err.message;
      }
      if (state.route === 'tracks') renderTrackList();
      break;
    }
    case 'tl-play':
    case 'tl-shuffle': {
      const tl = state.trackList.tracks || [];
      if (!tl.length) break;
      const was = player.shuffle;
      player.shuffle = a === 'tl-shuffle';
      player.playList(tl, a === 'tl-shuffle' ? Math.floor(Math.random() * tl.length) : 0, `${state.trackList.title}: все треки`);
      player.shuffle = was;
      break;
    }
    case 'open-artist':
      e.stopPropagation();
      go('artist', { ref: el.dataset.ref });
      break;
    case 'open-album':
      e.stopPropagation();
      go('album', { ref: el.dataset.ref });
      break;
    case 'artist-like': {
      const a2 = state.artist.data;
      if (!a2) break;
      const on = !favOf(a2);
      const cover = a2.cover || null;
      state.favArtists = await api.artists.like({ ref: state.artist.ref, refs: a2.refs || {}, name: a2.name, cover }, on);
      toast(on ? `${a2.name} — в любимых: будет чаще в «Моей волне»` : 'Убрано из любимых исполнителей');
      renderArtist();
      break;
    }
    case 'artist-play':
    case 'artist-shuffle': {
      const rows = state.artist.data ? state.artist.data.popular : [];
      if (a === 'artist-shuffle') player.shuffle = true;
      playMerged(rows, player.shuffle ? Math.floor(Math.random() * rows.length) : 0, state.artist.data && state.artist.data.name);
      renderBar();
      break;
    }
    case 'album-play':
    case 'album-shuffle': {
      const rows = state.album.data ? state.album.data.tracks : [];
      if (a === 'album-shuffle') player.shuffle = true;
      playMerged(rows, player.shuffle ? Math.floor(Math.random() * rows.length) : 0, state.album.data && state.album.data.title);
      renderBar();
      break;
    }
    case 'artist-kind':
      state.artist.kind = el.dataset.v;
      renderArtist();
      break;
    case 'addon-sel':
      state.addonSel = el.dataset.id;
      state.addonLogs = null;
      renderAddons();
      break;
    case 'addon-toggle':
      await addonToggle(el.dataset.id);
      break;
    case 'addon-grant':
      await api.addons.toggle(el.dataset.id, true, { grant: true });
      await loadAddons();
      break;
    case 'addon-restart':
      await api.addons.toggle(el.dataset.id, true);
      await loadAddons();
      break;
    case 'addon-val':
      await api.addons.setValue(el.dataset.id, el.dataset.k, el.dataset.t === 'toggle' ? !!el.dataset.v : el.dataset.v);
      await loadAddons();
      break;
    case 'addon-copy':
      copyText(el.dataset.v);
      toast('Адрес скопирован — вставь его в OBS');
      break;
    case 'addon-logs':
      state.addonLogs = state.addonLogs && state.addonLogs.id === el.dataset.id ? null : { id: el.dataset.id, lines: (await api.addons.logs(el.dataset.id)).slice().reverse() };
      renderAddons(true);
      break;
    case 'addon-dev-open':
      await api.addons.openDev();
      break;
    case 'addon-catalog':
      state.addonSel = '__catalog';
      renderAddons();
      await loadAddonCatalog(!!el.dataset.force);
      break;
    case 'addon-install': {
      const x = (state.addonCatalog && state.addonCatalog.items.find((i) => i.id === el.dataset.id)) || null;
      el.disabled = true;
      try {
        await api.addons.install(el.dataset.id);
        await loadAddons();
        toast(`«${x ? x.name : el.dataset.id}» установлено — включи его, когда будешь готов`);
        await loadAddonCatalog();
      } catch (e) {
        el.disabled = false;
        toast(String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true);
      }
      break;
    }
    case 'addon-uninstall': {
      const a = state.addons.items.find((i) => i.id === el.dataset.id);
      if (!(await askConfirm(`Удалить «${a ? a.name : el.dataset.id}»? Его настройки останутся, если поставишь снова.`, 'Удалить'))) break;
      await api.addons.uninstall(el.dataset.id);
      state.addonSel = null;
      await loadAddons();
      toast('Удалено');
      break;
    }
    case 'addon-rescan':
      await api.addons.rescan();
      await loadAddons();
      toast('Папка перечитана');
      break;
    case 'lastfm-connect':
      lastfmState.waiting = true;
      renderLastfm();
      try {
        const r = await api.lastfm.connect();
        toast(`Last.fm подключён: ${r.name}`);
      } catch (err) {
        if (lastfmState.waiting) toast(err.message, true);
      }
      lastfmState.waiting = false;
      refreshLastfm();
      break;
    case 'lastfm-cancel':
      lastfmState.waiting = false;
      await api.lastfm.cancel().catch(() => {});
      renderLastfm();
      break;
    case 'lastfm-disconnect':
      await api.lastfm.disconnect();
      toast('Last.fm отключён');
      refreshLastfm();
      break;
    case 'toggle-control':
      state.settings = await api.settings.set({ controlServer: !state.settings.controlServer });
      renderSettings();
      pushControl();
      toast(state.settings.controlServer ? 'Пульт включён — запусти Minecraft с модом Nyao MinePlay' : 'Пульт выключен');
      break;
    case 'toggle-globalkeys':
      state.settings = await api.settings.set({ globalKeys: state.settings.globalKeys === false });
      renderSettings();
      break;
    case 'toggle-spotlight-share':
      state.settings = await api.settings.set({ spotlightShare: !state.settings.spotlightShare });
      fillWaveStats();
      break;
    case 'toggle-fsvideo':
      state.settings = await api.settings.set({ fsVideo: state.settings.fsVideo === false });
      fullscreen.refreshVideo();
      renderSettings();
      break;
    case 'toggle-fshide':
      state.settings = await api.settings.set({ fsAutoHide: !state.settings.fsAutoHide });
      renderSettings();
      break;
    case 'toggle-tray':
      state.settings = await api.settings.set({ closeToTray: !state.settings.closeToTray });
      renderSettings();
      break;
    case 'toggle-continue':
      state.settings = await api.settings.set({ continueSimilar: state.settings.continueSimilar === false });
      player.continueSimilar = state.settings.continueSimilar !== false;
      renderSettings();
      break;
    case 'search-play':
      state.settings = await api.settings.set({ searchPlay: el.dataset.v });
      renderSettings();
      break;
    case 'start-volume':
      state.settings = await api.settings.set({ startVolume: el.dataset.v === 'last' ? 'last' : Number(el.dataset.v) });
      renderSettings();
      break;
    case 'toggle-nightcap':
      state.settings = await api.settings.set({ nightCap: !state.settings.nightCap });
      qol.apply();
      renderSettings();
      break;
    case 'toggle-remember-long':
      state.settings = await api.settings.set({ rememberLong: state.settings.rememberLong === false });
      renderSettings();
      break;
    case 'toggle-normalize':
      state.settings = await api.settings.set({ normalize: !state.settings.normalize });
      applyTrackSound();
      renderSettings();
      break;
    case 'eq-toggle': {
      const e = normalizeEq(state.settings.eq);
      saveEq({ ...e, on: !e.on });
      break;
    }
    case 'eq-preset': {
      const p = EQ_PRESETS.find((x) => x[0] === el.dataset.v);
      if (p) saveEq({ ...normalizeEq(state.settings.eq), on: true, preset: p[0], gains: p[2].slice() });
      break;
    }
    case 'rpc-toggle':
      state.settings = await api.settings.set({ discordRpc: !state.settings.discordRpc });
      renderSettings();
      pushRpc();
      setTimeout(refreshRpcStatus, 1500);
      break;
    case 'na-retry':
      await loadCloudDevices();
      break;
    case 'na-expand': {
      state.cloud.showAllDevices = !state.cloud.showAllDevices;
      const scroll = $('.psec', view).scrollTop;
      renderSettings();
      $('.psec', view).scrollTop = scroll;
      break;
    }
    case 'na-telegram':
      accountDialog('Telegram', 'Основной способ входа в Nyao. Он останется доступен, даже если ты отвяжешь Google.');
      break;
    case 'na-google':
    case 'na-device':
    case 'na-logout': {
      const account = state.cloud;
      const run = action => () => {
        if (state.cloud !== account || !account.loggedIn) return;
        handleAction({ dataset: { action, id: el.dataset.id } }).catch(err => toast(err.message, true));
      };
      if (a === 'na-device') {
        const d = account.devices?.find(d => String(d.id) === el.dataset.id);
        if (!d) break;
        accountDialog(d.device || 'Устройство', [PLATFORM_NAME[d.platform], d.current ? 'Это устройство' : 'Последняя активность: ' + ago(d.lastSeen)].filter(Boolean).join(' · '),
          'Завершить сеанс', d.current ? null : run('cloud-device-remove'), true);
      } else if (a === 'na-logout') {
        accountDialog('Выйти из Nyao?', 'Синхронизация на этом устройстве приостановится.', 'Выйти', run('cloud-logout'), true);
      } else if (account.signIn?.google) {
        accountDialog('Google подключён', 'Если отвязать Google, вход через Telegram останется доступен.', 'Отвязать Google', run('na-unlink'), true);
      } else {
        accountDialog('Подключить Google?', 'Через Google можно будет войти в этот же профиль Nyao.', 'Привязать Google', run('cloud-google-link'));
      }
      break;
    }
    case 'na-unlink':
      await api.cloud.googleUnlink();
      if (state.cloud.signIn) state.cloud.signIn.google = false;
      await loadCloudDevices();
      break;
    case 'cloud-google-link':
      if (state.cloud.googleLinking) break;
      state.cloud.googleLinking = true;
      renderSettings();
      try {
        await api.cloud.googleLink();
        toast('Google привязан');
        await loadCloudDevices();
      } catch (e) { if (!/отмен/i.test(e.message)) toast(e.message, true); }
      finally { state.cloud.googleLinking = false; if (isSettingsRoute()) renderSettings(); }
      break;
    case 'cloud-google-unlink':
      if (await askConfirm('Убрать Google из способов входа? Вход через Telegram останется.', 'Отвязать')) {
        try { await api.cloud.googleUnlink(); await loadCloudDevices(); }
        catch (e) { toast(e.message, true); }
      }
      break;
    case 'cloud-login':
      openCloudSignIn();
      break;
    case 'cloud-cancel':
      api.cloud.cancel().catch(() => {});
      break;
    case 'cloud-logout':
      maintenanceCheck++; maintenanceAccess = false; maintenanceBypass = false;
      applyStatus(svcStatus, false);
      await api.cloud.logout();
      pullFlags(true);
      resetHistory();
      state.cloud = { loggedIn: false, user: null, logging: false, devices: null, others: [] };
      toast('Вышел из аккаунта Nyao');
      renderSettings();
      renderAccounts();
      openCloudSignIn();
      await loadStatus();
      break;
    case 'legacy-pair': {
      const code = await askText('Код с экрана Nyao Legacy', '', 'Подключить');
      if (!code) break;
      try {
        const name = await api.cloud.legacyPair(code);
        toast(`Подключено: ${name || 'устройство'}`);
        loadCloudDevices();
      } catch (e) {
        toast(e.message || 'Не получилось подключить');
      }
      break;
    }
    case 'cloud-device-remove':
      if (!state.cloud.devices?.some(d => !d.current && String(d.id) === el.dataset.id)) break;
      await api.cloud.removeDevice(el.dataset.id);
      toast('Устройство отключено');
      loadCloudDevices();
      break;
    case 'resume-device': {
      const d = state.cloud.others.find((x) => x.deviceId === el.dataset.id);
      if (d && d.track) {
        playHandoff(d, `С устройства «${d.device}»`);
        state.cloud.others = state.cloud.others.filter((x) => x !== d);
        if (state.route === 'home') renderHome();
      }
      break;
    }
    case 'resume-dismiss':
      state.cloud.others = state.cloud.others.filter((x) => x.deviceId !== el.dataset.id);
      if (state.route === 'home') renderHome();
      break;
    case 'open-url':
      if (/^https:\/\//.test(el.dataset.url)) api.openExternal(el.dataset.url);
      break;
    case 'update-check':
      await checkUpdates();
      break;
    case 'update-page':
      if (state.update.info && state.update.info.url) api.openExternal(state.update.info.url);
      break;
    case 'toggle-nav': {
      const k = el.dataset.k;
      state.settings = await api.settings.set({ [k]: !state.settings[k] });
      renderRail();
      RENDER[state.route]();
      break;
    }
    case 'recap-open':
      if (state.flags?.recap_2026 !== true) return;
      if (!state.cloud.loggedIn) { openCloudSignIn(); return; }
      recap.open();
      return;
    case 'dev-recap':
      recap.open();
      break;
    case 'dev-prank':
      pranks.toggle(el.dataset.v);
      break;
    case 'dev-prank-reset':
      pranks.resetAll();
      break;
      break;
    case 'dev-open':
      try {
        await api.dev.open(el.dataset.v);
      } catch (err) {
        toast(err.message, true);
      }
      break;
    case 'dev-hot-clear':
      await api.dev.hotClearBad();
      await loadDevInfo();
      break;
    case 'dev-probe': {
      const t = player.current;
      if (!t || devState.probe === 'busy') break;
      devState.probe = 'busy';
      renderSettings();
      devState.probe = await api.dev.lyricsProbe(t).catch((err) => {
        toast(err.message, true);
        return null;
      });
      renderSettings();
      break;
    }
    case 'dev-lyrics-reload':
      state.lyrics = { id: null };
      if (fullscreen.open) fullscreen.reloadLyrics();
      toast('Текст текущего трека будет найден заново');
      break;
    case 'dev-playback-option': {
      const key = el.dataset.v;
      if (!isDev() || !Object.hasOwn(experiments, key)) break;
      const next = { ...player.options, [key]: !player.options[key] };
      state.settings = await api.settings.set({ playbackOptions: next });
      player.options = next;
      if (key === 'persist') player.performance.history(next.persist);
      if (key === 'smart') player.prepareNext();
      renderSettings();
      break;
    }
    case 'dev-performance-copy':
      if (isDev()) {
        await navigator.clipboard.writeText(JSON.stringify(player.performance.report(), null, 2));
        toast('Отчёт скопирован');
      }
      break;
    case 'dev-performance-clear':
      if (isDev()) player.performance.clear();
      break;
    case 'dev-break-stream':
      // поток «обрывается» — плеер должен сам восстановиться (переподключиться или взять копию)
      player.audio.src = 'https://127.0.0.1:9/nyao-broken-stream';
      toast('Поток сломан — смотрим, как плеер восстановится');
      break;
    case 'dev-seek-end': {
      const d = spotifySync.duration();
      if (Number.isFinite(d) && d > 8) player.seek(d - 6);
      break;
    }
    case 'dev-queue-1000': {
      const q = (player.queue || []).filter(Boolean);
      if (!q.length) break;
      const big = Array.from({ length: 1000 }, (_, i) => q[i % q.length]);
      player.playList(big, Math.max(0, player.index), 'Тест: 1000 треков');
      toast('Очередь: 1000 треков');
      break;
    }
    case 'dev-ping':
      devState.ping = 'busy';
      renderSettings();
      devState.ping = await api.dev.ping().catch(() => null);
      renderSettings();
      break;
    case 'dev-offline':
      devState.offline = await api.dev.offline(!devState.offline);
      toast(devState.offline ? 'Сеть выключена (только Chromium)' : 'Сеть снова есть');
      renderSettings();
      break;
    case 'dev-mt':
      applyStatus({ maintenance: { active: true, title: 'Скоро вернёмся', text: 'Это предпросмотр экрана техработ из раздела «Разработчик».', until: 'Примерно через 15 минут' }, outages: [] });
      break;
    case 'dev-outage':
      applyStatus({ maintenance: { active: false }, outages: ['ya', 'yt'] });
      toast('Предпросмотр: сбой Яндекса и YouTube Music');
      break;
    case 'dev-status-real':
      applyStatus(await api.status.get(true).catch(() => null));
      break;
    case 'dev-fps':
      toggleFps(!devState.fps);
      renderSettings();
      break;
    case 'dev-crash':
      await api.dev.crash(el.dataset.v);
      break;
    case 'dev-diag':
      copyText(await api.dev.diag());
      break;
    case 'lyr-move': {
      const order = lyricsOrder();
      const i = order.findIndex((p) => p.id === el.dataset.id);
      const j = i + Number(el.dataset.d);
      if (i < 0 || j < 0 || j >= order.length) break;
      [order[i], order[j]] = [order[j], order[i]];
      await saveLyricsPrefs({ lyricsOrder: order });
      break;
    }
    case 'lyr-toggle': {
      const order = lyricsOrder().map((p) => (p.id === el.dataset.id ? { ...p, on: !p.on } : p));
      if (!order.some((p) => p.on)) {
        toast('Хотя бы один источник текста должен остаться', true);
        break;
      }
      await saveLyricsPrefs({ lyricsOrder: order });
      break;
    }
    case 'lyr-words':
      await saveLyricsPrefs({ lyricsWordsFirst: state.settings.lyricsWordsFirst === false });
      break;
    case 'lyr-reset':
      await saveLyricsPrefs({ lyricsOrder: null, lyricsWordsFirst: true });
      break;
    case 'update-channel': {
      state.settings = await api.settings.set({ updateChannel: el.dataset.v });
      state.update.info = null;
      state.update.hotReady = false;
      await checkUpdates();
      break;
    }
    case 'update-hot': {
      const pkg = state.update.info && state.update.info.hot;
      if (!pkg || state.update.hotBusy) break;
      state.update.hotBusy = true;
      state.update.error = null;
      renderSettings();
      try {
        await api.updates.hot(pkg);
        state.update.hotReady = true;
      } catch (err) {
        state.update.error = err.message;
      }
      state.update.hotBusy = false;
      if (isSettingsRoute()) renderSettings();
      break;
    }
    case 'update-relaunch':
    case 'update-reset-hot': {
      // приложение перезапустится: запоминаем трек, место и то, что музыка играла
      saveSession(true);
      try {
        if (player.playing) localStorage.setItem('nyao.resume', '1');
      } catch {
        // не запомнилось — просто не продолжим сами
      }
      if (a === 'update-relaunch') await api.updates.relaunch();
      else await api.updates.resetHot();
      break;
    }
    case 'update-install': {
      const asset = state.update.info && state.update.info.asset;
      if (!asset) break;
      state.update.progress = 0;
      renderSettings();
      try {
        await api.updates.download(asset);
        toast(ON_MAC ? 'Установщик открыт: перетащи Nyao Music в «Программы»' : 'Установщик запущен — после установки приложение перезапустится');
      } catch (err) {
        state.update.error = err.message;
      }
      state.update.progress = null;
      if (isSettingsRoute()) renderSettings();
      break;
    }
    case 'onboarding':
      openOnboarding();
      break;
    case 'set-pref':
      state.settings = await api.settings.set({ sourcePref: el.dataset.v });
      RENDER[state.route]();
      break;
    case 'lib-track-search':
      state.lib.trackSearch = !state.lib.trackSearch;
      if (!state.lib.trackSearch) state.lib.trackQuery = '';
      renderLibrary();
      $('[data-input="lib-track-q"]', view)?.focus();
      break;
    case 'lib-select':
      selectPlaylist(el.dataset.id);
      break;
    case 'retry-liked':
      await readLikedSource(el.dataset.v, true);
      break;
    case 'lib-filter':
      state.lib.filter = el.dataset.v;
      renderLibrary();
      break;
    case 'pl-play':
    case 'pl-shuffle': {
      if (a === 'pl-shuffle') player.shuffle = true;
      const start = player.shuffle ? Math.floor(Math.random() * state.lib.tracks.length) : 0;
      player.playList(state.lib.tracks, start, libLabel());
      renderBar();
      break;
    }
    case 'split-liked': {
      const on = el.dataset.v === '1';
      state.settings = await api.settings.set({ splitLiked: on });
      if (!on && state.lib.selected.startsWith('liked:')) state.lib.selected = 'liked';
      RENDER[state.route]();
      break;
    }
    case 'set-layout':
      await setLayout(el.dataset.v);
      break;
    case 'set-theme': {
      if ((el.dataset.v === 'glass') === IS_MAC || !api.theme) break;
      // окно перезагрузится: запоминаем трек, место и то, что музыка играла
      saveSession(true);
      try {
        if (player.playing) localStorage.setItem('nyao.resume', '1');
      } catch {
        // не запомнилось — просто не продолжим сами
      }
      await api.theme.set(el.dataset.v);
      break;
    }
    case 'set-accent':
      state.settings = await api.settings.set({ accent: el.dataset.v });
      refreshAccent();
      $$('.accent-sw').forEach((b) => {
        const on = b.dataset.v === el.dataset.v;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
      });
      break;
    case 'toggle-wavetab':
      state.settings = await api.settings.set({ waveTab: !state.settings.waveTab });
      renderRail();
      renderSettings();
      break;
    case 'toggle-radiotab':
      state.settings = await api.settings.set({ radioTab: state.settings.radioTab === false });
      renderRail();
      renderSettings();
      break;
    case 'radio-play': {
      const cur = player.live && player.current;
      if (cur && cur.station === el.dataset.slug) player.toggle();
      else playStation(el.dataset.slug);
      renderRadio();
      break;
    }
    case 'radio-genre':
      state.radio.genre = el.dataset.v;
      renderRadio();
      break;
    case 'radio-reload':
      loadRadio(true);
      break;
    case 'radio-fav': {
      const favs = radioFavs();
      const slug = el.dataset.slug;
      const on = !favs.includes(slug);
      state.settings = await api.settings.set({ radioFavs: on ? [slug, ...favs].slice(0, 50) : favs.filter((x) => x !== slug) });
      toast(on ? 'Станция в «Моих станциях»' : 'Убрал из «Моих станций»');
      if (state.route === 'radio') renderRadio();
      break;
    }
    case 'radio-stream':
      state.radio.recent = [];
      player.switchStream(el.dataset.v);
      break;
    case 'radio-like': {
      const x = el.dataset.i != null ? state.radio.recent[Number(el.dataset.i)] : player.onAir;
      if (!x || !x.yaId) break;
      await player.toggleLike({ id: `ya:${x.yaId}`, source: 'ya', srcId: x.yaId, title: x.title, artist: x.artist, cover: x.cover, duration: 0, available: true });
      refreshOnAirPanel();
      break;
    }
    case 'radio-full': {
      const t = player.onAirTrack();
      if (t) player.playList([t], 0, `Из эфира «${player.current ? player.current.title : 'радио'}»`);
      break;
    }
    case 'mix-builder':
      openMixBuilder();
      break;
    case 'new-mix': {
      const title = await askText('Название микса', 'Новый микс');
      if (!title) break;
      const mix = await api.mix.create(title);
      state.lib.selected = mix.id;
      state.lib.tracks = [];
      await loadLibrary(true);
      break;
    }
    case 'del-mix':
      await api.mix.delete(state.lib.selected);
      state.lib.selected = 'liked';
      state.lib.tracks = null;
      await loadLibrary(true);
      break;
    case 'search-filter':
      state.search.filter = el.dataset.v;
      renderSearch();
      break;
    case 'tab':
      if (el.dataset.v === 'lyrics') fullscreen.show();
      else openDrawer(el.dataset.v === 'queue' ? 'queue' : 'info');
      break;
    case 'drawer-close':
      closeDrawer();
      break;
    case 'drawer-queue':
      openDrawer('queue');
      break;
    case 'lyric-seek':
      player.seek(Number(el.dataset.t));
      break;
    case 'login': {
      const svc = el.dataset.svc;
      el.disabled = true;
      try {
        await api.auth.login(svc);
        toast(svc === 'ya' ? 'Яндекс Музыка подключена' : 'YouTube Music подключён');
      } catch (err) {
        toast(err.message, true);
      }
      await afterAuthChange();
      break;
    }
    case 'logout':
      await api.auth.logout(el.dataset.svc);
      await afterAuthChange();
      break;
    case 'vk-log':
      api.vkLog && api.vkLog();
      break;
    case 'dev-ui2':
      state.settings = await api.settings.set({ uiFable: !ui2.on() });
      ui2.apply();
      renderSettings();
      break;
    case 'dev-ui2-welcome':
      ui2.welcome(true);
      break;
    case 'dev-go-flag':
    case 'dev-go-use': {
      el.disabled = true;
      try {
        state.spotify = el.dataset.action === 'dev-go-flag'
          ? await api.dev.goLibrespotFlag(!state.spotify?.go?.flag)
          : await api.dev.goLibrespotUse(!state.spotify?.go?.active);
        syncSpMode();
        await afterAuthChange();
      } catch (error) { toast(error.message, true); await loadStatus(); renderSettings(); }
      break;
    }
    case 'dev-librespot-flag':
    case 'native-save-id':
    case 'native-login':
    case 'native-use':
    case 'native-logout': {
      el.disabled = true;
      try {
        if (el.dataset.action === 'dev-librespot-flag') state.spotify = await api.dev.librespotFlag(!state.spotify?.native?.flag);
        else if (el.dataset.action === 'native-save-id') {
          const id = ($('[data-native-client]')?.value || '').trim();
          state.spotify = await api.dev.librespotClientId(id);
        } else if (el.dataset.action === 'native-login') {
          toast('Открыл вход Spotify (librespot) в браузере');
          state.spotify = await api.dev.librespotLogin();
          toast('Spotify (librespot) подключён');
        } else if (el.dataset.action === 'native-use') state.spotify = await api.dev.librespotUse(!state.spotify?.native?.active);
        else state.spotify = await api.dev.librespotLogout();
        syncSpMode();
        await afterAuthChange();
      } catch (error) { toast(error.message, true); await loadStatus(); renderSettings(); }
      break;
    }
    case 'native-copy-redirect':
      copyText(state.spotify?.native?.redirect || ''); toast('Скопировано'); break;
    case 'native-debug': {
      const log = await api.dev.librespotDebug().catch(e => e.message);
      const pre = $('#native-log'); if (pre) pre.textContent = log;
      break;
    }
    case 'sp-save-id': {
      const v = ($('[data-sp-client]') || {}).value || '';
      if (!/^[0-9a-fA-F]{32}$/.test(v.trim())) {
        toast('Client ID — 32 символа из Spotify Developer Dashboard', true);
        break;
      }
      state.spotify = await api.spotify.setClientId(v.trim());
      toast('Client ID сохранён — теперь «Войти»');
      renderSettings();
      break;
    }
    case 'sp-copy-redirect':
      copyText((state.spotify && state.spotify.redirect) || '');
      toast('Скопировано');
      break;
    case 'sp-login':
      el.disabled = true;
      toast('Открыл вход Spotify в браузере — подтверди доступ');
      try {
        state.spotify = await api.spotify.login();
      syncSpMode();
        toast('Spotify подключён');
        api.spotify.prewarm().catch(() => {});
      } catch (err) {
        toast(err.message, true);
      }
      await afterAuthChange();
      break;
    case 'sp-logout':
      state.spotify = await api.spotify.logout();
      syncSpMode();
      await afterAuthChange();
      break;
    case 'sp-debug': {
      const log = await api.spotify.debug().catch((e) => e.message);
      const pre = $('#sp-log');
      if (pre) pre.textContent = log;
      break;
    }
    case 'yt-log':
      api.ytLog && api.ytLog();
      break;
    case 'manual-save': {
      const svc = el.dataset.svc;
      const input = $(`[data-manual="${svc}"]`, view);
      await api.auth.setManual(svc, input.value);
      toast('Сохранено');
      await afterAuthChange();
      break;
    }
  }
}

view.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || !view.contains(el)) return;
  try {
    await handleAction(el, e);
  } catch (err) {
    toast(err.message, true);
  }
});

$('#drawer').addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  try {
    await handleAction(el, e);
    // перешли к исполнителю или альбому — панель уступает место странице
    if (['open-artist', 'open-album'].includes(el.dataset.action)) closeDrawer();
  } catch (err) {
    toast(err.message, true);
  }
});

view.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  if (form.dataset.form === 'room-join') {
    joinRoom(new FormData(form).get('code').toString());
    return;
  }
  if (form.dataset.form === 'history-search') return; // ищет на лету, по вводу
  if (form.dataset.form.startsWith('fr-')) {
    try {
      await friends.submit(form);
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  const q = new FormData(form).get('q').toString().trim();
  if (!q) return;
  await searchTracks(q);
});

async function searchTracks(q) {
  state.search = { q, res: null, filter: 'all', loading: true };
  go('search');
  try {
    const res = await api.search(q);
    if (state.search.q !== q) return;
    state.search.res = res;
  } catch (err) {
    toast(err.message, true);
    state.search.res = { ya: [], yt: [], sc: [], vk: [] };
  }
  state.search.loading = false;
  if (state.route === 'search') renderSearch();
}

view.addEventListener('input', (e) => {
  if (e.target.dataset.input === 'lib-track-q') {
    state.lib.trackQuery = e.target.value;
    const rows = $('[data-lib-track-rows]', view);
    if (rows && state.lib.tracks) rows.innerHTML = libraryTrackRows(state.lib, 'Здесь пока пусто');
    return;
  }
  if (e.target.dataset.input === 'radio-q') {
    state.radio.q = e.target.value;
    clearTimeout(radioQTimer);
    // перерисовка с задержкой: иначе поле теряет курсор на каждой букве
    radioQTimer = setTimeout(() => {
      const pos = e.target.selectionStart;
      renderRadio();
      const inp = $('input[data-input="radio-q"]', view);
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
    }, 200);
    return;
  }
  if (e.target.dataset.input === 'fade') {
    const v = Number(e.target.value);
    state.settings = { ...state.settings, fade: v };
    const l = $('#fade-label', view);
    if (l) l.textContent = v ? `Трек затихает за ${v} с до конца, следующий плавно нарастает` : 'Выключены — треки сменяются сразу';
    clearTimeout(eqSaveTimer);
    eqSaveTimer = setTimeout(() => api.settings.set({ fade: v }).catch(() => {}), 300);
    if (!v) eq.unfade();
    return;
  }
  if (e.target.dataset.input === 'eq') {
    const i = Number(e.target.dataset.i);
    const cur = normalizeEq(state.settings.eq);
    const gains = cur.gains.slice();
    gains[i] = Number(e.target.value);
    const db = $(`#eq-db-${i}`, view);
    if (db) db.textContent = `${gains[i] > 0 ? '+' : ''}${gains[i]}`;
    const wasCustom = cur.preset === 'custom';
    saveEq({ ...cur, preset: 'custom', gains }, !wasCustom);
    return;
  }
  if (e.target.dataset.input === 'fresh') {
    setRangeFill(e.target);
    const l = $('#fresh-label');
    if (l) l.textContent = freshLabel(e.target.value);
    return;
  }
  if (e.target.dataset.input === 'share') {
    const v = Number(e.target.value);
    setRangeFill(e.target);
    const tr = $('#share-track', view);
    if (tr) tr.style.background = balanceTrack(v);
    const set = (id, txt) => {
      const n = $(id, view);
      if (n) n.textContent = txt;
    };
    set('#share-ya', `${100 - v}%`);
    set('#share-yt', `${v}%`);
    set('#share-label', shareLabel(v));
  }
});
view.addEventListener('change', (e) => {
  if (e.target.dataset.input === 'fresh') setWave({ waveFresh: Number(e.target.value) });
  if (e.target.dataset.input === 'share') setWave({ ytmShare: Number(e.target.value) });
});

async function afterAuthChange() {
  await loadStatus();
  state.home = null;
  state.lib = { lists: null, filter: 'all', selected: 'liked', tracks: null, counts: null };
  player.liked.clear();
  artistCache.clear();
  if (isSettingsRoute()) renderSettings();
  if (SERVICES.some(service => state.status[service.id])) {
    loadLiked();
    loadLibrary();
  }
}

// ---------- Нижний плеер ----------
function renderBar() {
  const t = player.current;
  $('#pb-cover').innerHTML = coverHtml(t, 'sm');
  const title = $('#pb-title');
  title.textContent = t ? t.title : 'Ничего не играет';
  title.title = t && t.albumRef ? 'Открыть альбом' : '';
  $('#pb-sub').innerHTML = t ? `${trackBadge(t)}${artistLink(t)}${player.label ? ' · ' + esc(player.label) : ''}` : 'Запусти «Мою волну»';
  const live = player.live;
  document.body.classList.toggle('live-mode', live);
  if (live && t) {
    // эфир: в заголовке — что звучит сейчас (если станция сообщает), ниже — станция
    const a = player.onAir;
    title.textContent = a ? a.title : t.title;
    $('#pb-sub').innerHTML = `<span class="live-dot"></span>${esc(a ? `${a.artist} · ${t.title}` : t.artist)}`;
  }
  $('#pb-play').innerHTML = player.playing ? ICONS.pause : ICONS.play;
  $('#pb-play').setAttribute('aria-label', player.playing ? 'Пауза' : 'Играть');
  const likeId = live ? (player.onAir && player.onAir.yaId ? `ya:${player.onAir.yaId}` : '') : t && t.id;
  const liked = likeId && player.liked.has(likeId);
  $('#pb-like').disabled = live && !likeId;
  $('#pb-play').innerHTML = live && player.playing ? ICONS.stop : $('#pb-play').innerHTML;
  $('#pb-like').innerHTML = liked ? ICONS.heartOn : ICONS.heart;
  $('#pb-like').classList.toggle('on', !!liked);
  const wave = player.mode === 'wave';
  // В волне «перемешать» и «повтор» не нужны: вместо них «не нравится» и настройка волны
  $('#pb-shuffle').innerHTML = wave ? ICONS.ban : ICONS.shuffle;
  $('#pb-shuffle').setAttribute('aria-label', wave ? 'Не нравится' : 'Перемешать');
  $('#pb-shuffle').classList.toggle('on', !wave && player.shuffle);
  // повтор: выкл → плейлист → трек (в волне — выкл ↔ трек); бейдж «1» — повтор одного трека
  const REP = { off: 'Повтор выключен', all: 'Повтор плейлиста', one: 'Повтор трека' };
  $('#pb-repeat').innerHTML = ICONS.repeat + (player.repeat === 'one' ? '<span class="rep1">1</span>' : '');
  $('#pb-repeat').setAttribute('aria-label', REP[player.repeat]);
  $('#pb-repeat').title = REP[player.repeat];
  $('#pb-repeat').classList.toggle('on', player.repeat !== 'off');
  document.body.classList.toggle('src-ya', !!t && t.source === 'ya');
  document.body.classList.toggle('src-yt', !!t && t.source === 'yt');
  document.body.classList.toggle('src-sp', !!t && t.source === 'sp');
  Ribbon.setPlaying(player.playing);
}
let seeking = false;
function updateTime() {
  const duration = spotifySync.duration();
  const dur = Number.isFinite(duration) ? duration : (player.current && player.current.duration) || 0;
  if (player.live) {
    $('#pb-cur').textContent = 'В эфире';
    const t = player.current;
    const sub = t && (t.streams || []).find((x) => x.slug === t.stream);
    $('#pb-dur').textContent = sub && sub.name ? sub.name : '';
    return;
  }
  const pos = spotifySync.displayPosition();
  $('#pb-cur').textContent = fmt(pos);
  $('#pb-dur').textContent = fmt(dur);
  if (!seeking) {
    const seek = $('#pb-seek');
    seek.value = dur ? Math.round((pos / dur) * 1000) : 0;
    setRangeFill(seek);
  }
}

$('#pb-play').onclick = () => (player.current ? player.toggle() : player.startWave().catch((e) => toast(e.message, true)));
$('#pb-next').onclick = () => player.next(true);
$('#pb-prev').onclick = () => player.prev();
$('#pb-shuffle').onclick = () => {
  if (player.mode === 'wave') return player.dislike();
  player.setShuffle(!player.shuffle);
  toast(player.shuffle ? 'Очередь перемешана' : 'Очередь снова по порядку');
  renderBar();
};
$('#pb-repeat').onclick = () => {
  const r = player.cycleRepeat();
  toast({ off: 'Повтор выключен', all: 'Повтор плейлиста', one: 'Повтор трека' }[r]);
  renderBar();
};
$('#pb-like').onclick = () => player.toggleLike();
$('#pb-coverbtn').onclick = () => (player.live ? go('radio') : fullscreen.show());
$('#pb-title').onclick = () => {
  const t = player.current;
  if (player.live) return go('radio');
  if (t && t.albumRef) go('album', { ref: t.albumRef });
  else fullscreen.show();
};
$('#pb-sub').addEventListener('click', (e) => {
  const el = e.target.closest('[data-action="open-artist"]');
  if (el) go('artist', { ref: el.dataset.ref });
});
$('#pb-panel').onclick = () => toggleDrawer('info');
$('#pb-queue').onclick = () => toggleDrawer('queue');
$('#pb-radio').onclick = () => startTrackRadio();
$('#pb-add').onclick = async (e) => {
  const t = player.current;
  if (!t) return toast('Сейчас ничего не играет');
  const r = e.currentTarget.getBoundingClientRect();
  if (!state.lib.lists) await loadLibrary().catch(() => {});
  openMenu(r.left, r.top - 8, t, -1, { addOnly: true });
};
$('#pb-more').onclick = (e) => openBarMore(e.currentTarget.getBoundingClientRect());
async function startTrackRadio() {
  const t = player.current;
  if (!t) return toast('Сейчас ничего не играет');
  try {
    await player.startRadio(t);
    toast(`Волна по треку «${t.title}»`);
  } catch (err) {
    toast(err.message, true);
  }
}
// Узкое окно: то, что не влезло в плеер, — в меню «⋯»
function openBarMore(r) {
  const menu = $('#menu');
  const rep = player.repeat || 'off';
  menu.innerHTML = `
    <button data-m="radio">Волна по треку</button>
    <button data-m="full">Полный экран</button>
    <button data-m="shuffle">${player.shuffle ? 'Не перемешивать' : 'Перемешать'}</button>
    <button data-m="repeat">Повтор: ${{ off: 'выключен', all: 'плейлист', one: 'трек' }[rep] || 'выключен'}</button>
    <button data-m="queue">Очередь</button>
    <button data-m="connect">Устройства и «Слушать вместе»</button>
    <button data-m="sleep">Таймер сна${qol.sleeping ? ': ' + esc(qol.sleepLabel()) : ''}</button>`;
  menu.hidden = false;
  const m = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(r.right - m.width, innerWidth - m.width - 8))}px`;
  menu.style.top = `${Math.max(8, r.top - m.height - 8)}px`;
  menu.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    menu.hidden = true;
    const k = b.dataset.m;
    if (k === 'radio') startTrackRadio();
    else if (k === 'full') fullscreen.show();
    else if (k === 'shuffle') $('#pb-shuffle').click();
    else if (k === 'repeat') $('#pb-repeat').click();
    else if (k === 'queue') toggleDrawer('queue');
    else if (k === 'connect') $('#pb-connect').click();
    else if (k === 'sleep') openSleepMenu(r);
  };
}
const seekEl = $('#pb-seek');
seekEl.addEventListener('input', () => {
  seeking = true;
  setRangeFill(seekEl);
});
seekEl.addEventListener('change', () => {
  const dur = spotifySync.duration();
  if (Number.isFinite(dur) && dur > 0) player.seek((seekEl.value / 1000) * dur);
  seeking = false;
});
const volEl = $('#pb-vol');
let volTimer;
volEl.addEventListener('input', () => {
  qol.setVolume(volEl.value / 100);
  setRangeFill(volEl);
  clearTimeout(volTimer);
  volTimer = setTimeout(() => api.settings.set({ volume: volEl.value / 100 }), 400);
});
// колёсико: над полоской — перемотка (5 с, с Shift — 15 с), над громкостью — по 5%
seekEl.addEventListener('wheel', (e) => {
  const a = player.audio;
  const duration = spotifySync.duration();
  if (!player.current || player.live || !Number.isFinite(duration) || duration <= 0) return;
  e.preventDefault();
  const step = (e.shiftKey ? 15 : 5) * (e.deltaY < 0 ? 1 : -1);
  player.seek(Math.max(0, Math.min(duration - 1, a.currentTime + step)));
}, { passive: false });
$('.vol').addEventListener('wheel', (e) => {
  e.preventDefault();
  volEl.value = Math.max(0, Math.min(100, Number(volEl.value) + (e.deltaY < 0 ? 5 : -5)));
  volEl.dispatchEvent(new Event('input'));
}, { passive: false });
ui2 = createUi2({
  api, state, player, view, lists, $, esc, fmt, ICONS, SERVICES, MOODS, DIVERSITY, RI, TG_ICON, ACCENTS, paletteFor, IS_MAC, Ribbon, normalizeEq,
  coverHtml, badge, artistLink, pick, sourcePref, favOf, greeting, homeName, continueHtml, releasesHtml, quickGridHtml, shelfSkeleton,
  injectOutage, accentColor, loadLiked, svcDot, nyaoAvatar, layout, addonsOn, isDev, srcName, mergedRowHtml, tracksHtml, profileTabs, openCloudSignIn, cloudLogin,
  lyricsName: () => LYRIC_PROVIDERS[(lyricsOrder().find((p) => p.on) || { id: 'ya' }).id].name,
  setSettings: async (patch) => { state.settings = await api.settings.set(patch); return state.settings; },
  loginSvc: async (svc) => {
    try { await api.auth.login(svc); toast(`${srcName(svc)}: вход выполнен`); } catch (err) { toast(err.message, true); }
    await afterAuthChange();
  },
  openSection: (sec) => go('settings', { section: sec }),
  rerender: () => { if (RENDER[state.route]) RENDER[state.route](); }
});
const qol = createQol({ player, settings: () => state.settings, applyVolume: (v) => player.setVolume(v), toast });
/** Таймер сна: меню у кнопки с луной */
function openSleepMenu(r) {
  const menu = $('#menu');
  const on = qol.sleeping;
  menu.innerHTML = `${on ? `<div class="menu-note">Пауза ${esc(qol.sleepLabel())}</div>` : ''}
    ${[15, 30, 45, 60, 90].map((m) => `<button data-sleep="${m}">Через ${m} мин</button>`).join('')}
    <button data-sleep="track">После этого трека</button>
    ${on ? '<button data-sleep="off">Выключить таймер</button>' : ''}`;
  menu.hidden = false;
  const m = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(r.right - m.width, innerWidth - m.width - 8))}px`;
  menu.style.top = `${Math.max(8, r.top - m.height - 8)}px`;
  menu.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    menu.hidden = true;
    const v = b.dataset.sleep;
    if (v === 'off') qol.stopSleep();
    else qol.startSleep(v === 'track' ? 'track' : Number(v));
    $('#pb-sleep').classList.toggle('on', qol.sleeping);
  };
}
$('#pb-sleep').onclick = (e) => openSleepMenu(e.currentTarget.getBoundingClientRect());

player.addEventListener('track', () => {
  renderBar();
  if (state.settings && state.settings.accent === 'cover') refreshAccent();
  if (state.drawer) {
    renderDrawer(state.drawer === 'queue');
    if (state.drawer === 'info') loadNpArtist();
  }
  if (state.route === 'home' || state.route === 'wave' || state.route === 'album' || state.route === 'artist') RENDER[state.route]();
  else $$('.trow.cur').forEach((r) => r.classList.remove('cur'));
});
player.addEventListener('onair', () => {
  renderBar();
  refreshOnAirPanel();
});
player.addEventListener('track', () => {
  if (player.live) pollOnAir();
  else clearTimeout(onAirTimer);
  if (state.route === 'radio') renderRadio();
});
player.addEventListener('queue', () => {
  if (state.drawer === 'queue') {
    const sc = $('#drawer .dr-scroll');
    const top = sc ? sc.scrollTop : 0;
    renderDrawer();
    const sc2 = $('#drawer .dr-scroll');
    if (sc2) sc2.scrollTop = top;
  } else if (state.drawer === 'info') renderDrawer();
  if (fullscreen.open) fullscreen.renderQueue(false, true);
});
player.addEventListener('state', () => {
  renderBar();
  const wp = $('.wave-play', view);
  if (wp && player.mode === 'wave') wp.innerHTML = player.playing ? ICONS.pauseBig : ICONS.playBig;
});
player.addEventListener('time', () => {
  updateTime();
});
const fullscreen = new FullScreen({
  player,
  api,
  isMac: IS_MAC,
  // «Караоке на всё» из приколов разработчика: слова поровну по строке
  ensureLyrics: (opts) => ensureLyrics(opts).then((d) => (pranks.has('karaoke') ? fakeWords(d) : d)),
  source: () => $('#pb-cover'), // обложка в плашке плеера: из неё разворачивается полный экран и в неё сворачивается
  autoHide: () => !!(state.settings && state.settings.fsAutoHide),
  // ролик к треку из Автоматора — пока только в Red и если не выключен в настройках
  video: (t, force) => {
    if (!api.fsvideo || !(state.versionInfo && state.versionInfo.channel === 'nightly') || (state.settings && state.settings.fsVideo === false)) return Promise.resolve(null);
    return api.fsvideo.get(t.artist || '', t.title || '', !!force).catch(() => null);
  },
  like: () => player.toggleLike(),
  toast: (m, err) => toast(m, err),
  trackLink: (t) => trackLink(t),
  menu: (x, y, track, i) => openMenu(x, y, track, i),
  icons: {
    play: ICONS.playBig, pause: ICONS.pauseBig, heart: ICONS.heart, heartOn: ICONS.heartOn,
    prev: '<svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h2v14H6zM20 5v14L9 12z"/></svg>',
    next: '<svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor"><path d="M16 5h2v14h-2zM4 5v14l11-7z"/></svg>'
  }
});
// «Приколы» раздела «Разработчик»: только в памяти окна, перезапуск возвращает всё как было
const pranks = createPranks({
  player,
  onChange: () => {
    if (isSettingsRoute() && state.params && state.params.section === 'dev') renderSettings();
  },
  onLyrics: (id) => {
    if (id === 'karaoke' && fullscreen.open) fullscreen.reloadLyrics();
  }
});
player.addEventListener('like', renderBar);
player.addEventListener('like', refreshOnAirPanel);
player.addEventListener('track', () => fullscreen.update());
player.addEventListener('track', applyTrackSound);
player.addEventListener('time', checkFadeOut);
player.addEventListener('state', () => fullscreen.update());
player.addEventListener('like', () => fullscreen.update());
player.addEventListener('time', () => fullscreen.tick());
// команды из трея и глобальных сочетаний
if (api.addons) {
  api.addons.onChanged(() => loadAddons());
  api.addons.onToast((t) => t && toast(`${t.name}: ${t.text}`));
  loadAddons();
}
api.onControl((msg) => {
  // строка — от трея и сочетаний клавиш; объект {cmd, value} — от пульта (мод Nyao MinePlay)
  const cmd = typeof msg === 'string' ? msg : msg && msg.cmd;
  const value = msg && typeof msg === 'object' ? msg.value : undefined;
  if (cmd === 'play' && !player.playing) return player.current ? player.toggle() : player.startWave().catch(() => {});
  if (cmd === 'pause' && player.playing) return player.toggle();
  if (cmd === 'seek' && player.current && !player.live) return player.seek(value);
  if (cmd === 'volume') {
    qol.setVolume(value);
    const v = $('#pb-vol');
    if (v) v.value = Math.round(value * 100);
    api.settings.set({ volume: value }).catch(() => {});
    return pushControl();
  }
  if (cmd === 'shuffle') return $('#pb-shuffle') && $('#pb-shuffle').click();
  if (cmd === 'repeat') return $('#pb-repeat') && $('#pb-repeat').click();
  if (cmd === 'wave') return player.startWave().catch((e) => toast(e.message, true));
  if (cmd === 'toggle' && !player.current) return player.startWave().catch(() => {});
  if (cmd === 'toggle') player.toggle();
  else if (cmd === 'next') player.next(true);
  else if (cmd === 'prev') player.prev();
  else if (cmd === 'like' && player.current) player.toggleLike().then(() => toast(player.liked.has(player.current.id) ? 'Добавлено в «Мне нравится»' : 'Убрано из «Мне нравится»')).catch(() => {});
});
if (api.onLive) {
  api.onLive((e) => {
    if (e.type === 'cmd') return remoteCommand(e);
    if (e.type === 'social') return friends.onEvent(e);
    if (e.type === 'now') {
      const list = state.connect.devices;
      if (list) {
        const i = list.findIndex((d) => d.deviceId === e.deviceId);
        const d = { ...(i > -1 ? list[i] : { deviceId: e.deviceId }), ...e, online: true };
        if (i > -1) list[i] = d;
        else list.push(d);
        renderConnect();
      }
      return;
    }
    onRoomEvent(e);
  });
}
if (api.onSocialOpen) api.onSocialOpen((p) => friends.onOpen(p));
$('#pb-connect').onclick = toggleConnect;
$('#connect').addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  try {
    await handleAction(el, e);
  } catch (err) {
    toast(err.message, true);
  }
});
let cxVolTimer;
$('#connect').addEventListener('input', (e) => {
  const id = e.target.dataset.cxVol;
  if (!id) return;
  setRangeFill(e.target);
  clearTimeout(cxVolTimer);
  cxVolTimer = setTimeout(() => api.connect.cmd(id, 'volume', { volume: e.target.value / 100 }).catch((err) => toast(err.message, true)), 250);
});
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('#connect') && !e.target.closest('#pb-connect')) $('#connect').hidden = true;
});
setInterval(() => {
  if (state.room && state.room.isHost && player.playing && Date.now() - roomLastBeat > 15_000) roomPush(true);
}, 5000);
player.audio.addEventListener('seeked', () => roomPush());
api.win.onFullscreen((on) => {
  if (!on) fullscreen.close();
  // подстраховка: окно вышло из полноэкранного режима — интерфейс плеера должен быть виден
  if (!on && !fullscreen.open) document.body.classList.remove('fs-on');
});
$('#pb-full').onclick = () => fullscreen.toggle();
// ---------- Запоминание сессии: трек, место и очередь переживают закрытие приложения ----------
const SESSION_KEY = 'nyao.session';
let sessionSavedAt = 0;
function saveSession(force = false) {
  if (!force && Date.now() - sessionSavedAt < 5000) return;
  sessionSavedAt = Date.now();
  try {
    const s = player.snapshot();
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    // хранилище недоступно — просто не запоминаем
  }
}
player.addEventListener('track', () => saveSession(true));
player.addEventListener('queue', () => saveSession(true));
player.addEventListener('state', () => saveSession(!player.playing));
player.addEventListener('time', () => saveSession());
window.addEventListener('beforeunload', () => saveSession(true));
player.addEventListener('track', pushRpc);
player.addEventListener('state', pushRpc);
player.addEventListener('track', pushNow);
player.addEventListener('state', pushNow);
setInterval(() => player.playing && pushNow(), 30_000);
player.audio.addEventListener('seeked', pushRpc);
player.audio.addEventListener('durationchange', pushRpc);
player.addEventListener('error', (e) => toast(e.detail, true));
player.addEventListener('alternative', ({ detail: t }) => {
  if (!t.title || navigator.onLine === false) return;
  const button = document.createElement('button');
  button.className = 'btn sm';
  button.textContent = 'Найти в других сервисах';
  button.onclick = () => {
    $('#toast').className = 'toast';
    searchTracks([t.artist, t.title].filter(Boolean).join(' '));
  };
  $('#toast').append(' ', button);
});
player.addEventListener('info', (e) => toast(e.detail));
if (api.sc) api.sc.onSent((r) => toast(`SoundCloud: отложенные лайки доставлены (${r.sent})`));
player.addEventListener('loading', (e) => {
  if (e.detail) toast('Собираю волну…');
});

// Битые обложки убираем — под ними остаётся заглушка с кольцами (inline onerror запрещён CSP)
document.addEventListener('error', (e) => {
  if (e.target.tagName === 'IMG') e.target.remove();
}, true);

// ---------- Окно ----------
$$('[data-win]').forEach((b) => (b.onclick = () => api.win[b.dataset.win]()));
$('#rail').addEventListener('click', (e) => {
  const nav = e.target.closest('[data-route]');
  if (nav) return go(nav.dataset.route);
  const pl = e.target.closest('[data-open-pl]');
  if (pl) return openPlaylist(pl.dataset.openPl);
  const acc = e.target.closest('[data-acc-menu]');
  if (acc) {
    e.stopPropagation();
    openAccountMenu(acc);
  }
});
$('#accounts').addEventListener('click', (e) => {
  const acc = e.target.closest('[data-acc-menu]');
  if (acc) {
    e.stopPropagation();
    openAccountMenu(acc);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input, textarea')) return;
  // полноэкранный режим: F11 — вкл/выкл, Esc — выход
  if (e.code === 'F11' || (e.code === 'KeyF' && (e.metaKey || e.ctrlKey) && e.shiftKey)) {
    e.preventDefault();
    fullscreen.toggle();
    return;
  }
  if (e.code === 'Escape') {
    if (!$('#menu').hidden) {
      $('#menu').hidden = true;
      return;
    }
    if (fullscreen.escape()) return;
    if (!$('#connect').hidden) {
      $('#connect').hidden = true;
      return;
    }
    if (closeWaveTune()) return;
    if (closeDrawer()) return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    player.toggle();
  } else if (e.code === 'ArrowRight' && (e.ctrlKey || e.metaKey)) player.next(true);
  else if (e.code === 'ArrowLeft' && (e.ctrlKey || e.metaKey)) player.prev();
  else if (e.code === 'BracketLeft' && (e.metaKey || e.altKey)) back();
});
document.addEventListener('mouseup', (e) => {
  if (e.button === 3) back(); // боковая кнопка мыши «назад»
});

// ---------- Приветствие ----------
function openOnboarding() {
  const ob = new Onboarding({
    api,
    isMac: IS_MAC,
    getStatus: () => state.status,
    getSettings: () => state.settings,
    setSettings: async (patch) => {
      state.settings = await api.settings.set(patch);
      if ('discordRpc' in patch) pushRpc();
      return state.settings;
    },
    login: async (svc) => {
      try {
        await api.auth.login(svc);
        toast(svc === 'ya' ? 'Яндекс Музыка подключена' : 'YouTube Music подключён');
      } catch (err) {
        toast(err.message, true);
      }
      await afterAuthChange();
    },
    startWave: async () => {
      await player.startWave();
      go('wave');
    },
    toast
  });
  ob.open().then(() => {}).catch(() => {});
  // после закрытия обновить текущий экран (настройки волны могли поменяться)
  const obs = new MutationObserver(() => {
    if (!ob.el.isConnected) {
      obs.disconnect();
      if (RENDER[state.route]) RENDER[state.route]();
    }
  });
  obs.observe(document.body, { childList: true });
}

// ---------- Вид приложения: выбор и окно после обновления ----------
async function setLayout(v) {
  state.settings = await api.settings.set({ layout: v === 'wave' ? 'wave' : 'player' });
  renderRail();
  RENDER[state.route]();
}
/** Обновился с 0.4, где вид ещё не выбирали — один раз спрашиваем */
function askLayout() {
  const el = document.createElement('div');
  el.className = 'modal-wrap';
  el.innerHTML = `<section class="modal" role="dialog" aria-label="Новый вид Nyao Music">
    <h2>Новый вид Nyao Music</h2>
    <p class="hint">Теперь можно выбрать, что главное: обычный плеер с твоей музыкой на первом плане или, как раньше, «Моя волна». Поменять можно в «Настройках».</p>
    ${layoutChoiceHtml('player', 'data-lay')}
    <div class="modal-foot"><button class="btn primary" data-lay-ok>Готово</button></div>
  </section>`;
  document.body.appendChild(el);
  let choice = 'player';
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-lay]');
    if (b) {
      choice = b.dataset.v;
      el.querySelectorAll('.layout-card').forEach((c) => {
        c.classList.toggle('on', c.dataset.v === choice);
        c.setAttribute('aria-checked', String(c.dataset.v === choice));
      });
    }
    if (e.target.closest('[data-lay-ok]')) {
      el.remove();
      await setLayout(choice);
      if (choice === 'wave' && IS_MAC) go('wave');
    }
  });
}

// ---------- Обязательное обновление ----------
function showOutdated(minBuild) {
  if ($('.outdated-wrap')) return;
  state.outdated = minBuild || 1;
  const el = document.createElement('div');
  el.className = 'modal-wrap outdated-wrap';
  el.innerHTML = `<section class="modal" role="alertdialog" aria-label="Нужно обновить Nyao Music">
    <h2>Нужно обновиться</h2>
    <p class="hint">Эта версия Nyao Music (${esc(state.version || '')}) больше не поддерживается. Скачай свежую — займёт минуту, входы в сервисы сохранятся.</p>
    <div class="update-bar" hidden><span style="width:0%"></span></div>
    <div class="modal-foot"><button class="btn" data-out-page>Страница релиза</button><button class="btn primary" data-out-install>Скачать и установить</button></div>
  </section>`;
  document.body.appendChild(el);
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-out-page]')) {
      const i = state.update.info;
      api.openExternal((i && i.url) || 'https://github.com/PersikPrime/nyao-music/releases/latest');
    }
    const btn = e.target.closest('[data-out-install]');
    if (btn) {
      btn.disabled = true;
      try {
        if (!state.update.info || !state.update.info.asset) state.update.info = await api.updates.check();
        if (!state.update.info.asset) throw new Error('В релизе нет файла для этой системы — открой страницу релиза');
        el.querySelector('.update-bar').hidden = false;
        await api.updates.download(state.update.info.asset);
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
      }
    }
  });
}

// ---------- Новый микс: из самого прослушиваемого, по исполнителям или пустой ----------
const MB = { mode: 'top', period: 30, src: { ya: true, yt: true, sc: true, vk: true }, count: 20, noSkip: true, data: null, artists: null, off: new Set(), name: '' };
function mbTracks() {
  if (MB.mode === 'empty' || !MB.data) return [];
  let rows = MB.data.filter((x) => MB.src[x.track.source] !== false);
  if (MB.mode === 'artists') {
    // лучшие исполнители по числу прослушиваний → их треки по очереди
    const byArtist = new Map();
    for (const x of rows) {
      const a = (x.track.artist || '').split(/,|×| feat\.? | & /i)[0].trim() || '—';
      if (!byArtist.has(a)) byArtist.set(a, { plays: 0, list: [] });
      const g = byArtist.get(a);
      g.plays += x.plays;
      g.list.push(x);
    }
    const groups = [...byArtist.values()].sort((a, b) => b.plays - a.plays).slice(0, 8);
    rows = [];
    for (let i = 0; rows.length < MB.count && groups.some((g) => g.list[i]); i++) for (const g of groups) if (g.list[i]) rows.push(g.list[i]);
  }
  return rows.slice(0, MB.count);
}
function mbDefaultName() {
  if (MB.mode === 'empty') return 'Новый микс';
  if (MB.mode === 'artists') return 'Любимые исполнители';
  return { 7: 'Топ недели', 30: 'Топ месяца', 365: 'Топ года' }[MB.period];
}
function renderMixBuilder(el) {
  const list = mbTracks();
  const pill = (on, attrs, label, dot) => `<button class="chip solid ${on ? 'on' : ''}" aria-pressed="${on}" ${attrs}>${dot ? `<span class="d" style="background:${dot}"></span>` : ''}${label}</button>`;
  const modes = [['top', 'Из самого прослушиваемого', 'Nyao соберёт то, что ты слушаешь чаще всего'], ['artists', 'По любимым исполнителям', 'Треки тех, кого ты слушаешь больше всех'], ['empty', 'Пустой микс', 'Добавишь треки сам через «⋯» → «В микс»']];
  const name = MB.name || mbDefaultName();
  el.innerHTML = `<section class="modal mix-builder" role="dialog" aria-label="Новый микс">
    <div class="mb-left">
      <div class="mb-head"><h2>Новый микс</h2><button class="icbtn sm" data-mb="close" aria-label="Закрыть">✕</button></div>
      <label class="mb-field"><span class="eyebrow">Название</span><input data-mb-name value="${esc(name)}"></label>
      <div class="mb-field"><span class="eyebrow">Как собрать</span>
        ${modes.map(([v, t, sub]) => `<button class="mb-mode ${MB.mode === v ? 'on' : ''}" role="radio" aria-checked="${MB.mode === v}" data-mb="mode" data-v="${v}"><span class="lc-radio"><span></span></span><span><b>${t}</b><span>${sub}</span></span></button>`).join('')}
      </div>
      ${MB.mode === 'empty' ? '' : `
      <div class="mb-field"><span class="eyebrow">За какое время</span><div class="chips">${[[7, 'Неделя'], [30, 'Месяц'], [365, 'Год']].map(([v, l]) => pill(MB.period === v, `data-mb="period" data-v="${v}"`, l)).join('')}</div></div>
      <div class="mb-field"><span class="eyebrow">Откуда</span><div class="chips">${SERVICES.map((x) => pill(MB.src[x.id] !== false, `data-mb="src" data-v="${x.id}"`, x.id === 'ya' ? 'Яндекс' : x.name, x.bg)).join('')}</div></div>
      <div class="mb-field"><span class="eyebrow">Сколько треков</span><div class="chips">${[20, 30, 50].map((v) => pill(MB.count === v, `data-mb="count" data-v="${v}"`, String(v))).join('')}</div></div>`}
    </div>
    <div class="mb-right">
      <div class="mb-head"><b>${MB.mode === 'empty' ? 'Пустой микс' : 'Что попадёт в микс'}</b><span class="muted">${MB.mode === 'empty' ? '' : MB.data ? `${list.filter((t) => !MB.off.has(t.track.id)).length} треков · можно снять галочки` : 'Считаю историю…'}</span></div>
      <div class="mb-list">${MB.mode === 'empty' ? '<div class="empty">Микс создастся пустым — добавляй треки из любого списка через «⋯».</div>' : !MB.data ? '<div class="skeleton" style="height:240px"></div>' : list.length ? list.map((x) => `<label class="mb-row"><input type="checkbox" data-mb-off="${esc(x.track.id)}" ${MB.off.has(x.track.id) ? '' : 'checked'}>${coverHtml(x.track, 'xs')}<span class="meta"><b>${esc(x.track.title)}</b><span>${esc(x.track.artist)}</span></span>${badge(x.track.source)}<span class="muted">${x.plays} ×</span></label>`).join('') : '<div class="empty">Пока мало истории. Послушай что-нибудь — Nyao запоминает треки на всех устройствах с аккаунтом Nyao.</div>'}</div>
      <div class="modal-foot"><button class="btn" data-mb="close">Отмена</button><button class="btn primary" data-mb="create" ${MB.mode !== 'empty' && !list.length ? 'disabled' : ''}>${MB.mode === 'empty' ? 'Создать' : `Собрать ${list.filter((t) => !MB.off.has(t.track.id)).length} треков`}</button></div>
    </div>
  </section>`;
}
async function mbLoad(el) {
  MB.data = null;
  renderMixBuilder(el);
  try {
    MB.data = await api.cloud.top({ days: MB.period });
  } catch {
    MB.data = [];
  }
  if (el.isConnected) renderMixBuilder(el);
}
function openMixBuilder() {
  const el = document.createElement('div');
  el.className = 'modal-wrap';
  document.body.appendChild(el);
  Object.assign(MB, { mode: 'top', off: new Set(), name: '' });
  mbLoad(el);
  el.addEventListener('input', (e) => {
    if ('mbName' in e.target.dataset) MB.name = e.target.value;
  });
  el.addEventListener('change', (e) => {
    const id = e.target.dataset.mbOff;
    if (id === undefined) return;
    if (e.target.checked) MB.off.delete(id);
    else MB.off.add(id);
    renderMixBuilder(el);
  });
  el.addEventListener('click', async (e) => {
    if (e.target === el) return el.remove();
    const b = e.target.closest('[data-mb]');
    if (!b) return;
    const v = b.dataset.v;
    switch (b.dataset.mb) {
      case 'close':
        return el.remove();
      case 'mode':
        MB.mode = v;
        MB.name = '';
        return renderMixBuilder(el);
      case 'period':
        MB.period = Number(v);
        MB.name = '';
        return mbLoad(el);
      case 'src':
        MB.src[v] = MB.src[v] === false;
        return renderMixBuilder(el);
      case 'count':
        MB.count = Number(v);
        return renderMixBuilder(el);
      case 'create': {
        b.disabled = true;
        try {
          const title = (MB.name || mbDefaultName()).trim() || 'Новый микс';
          const tracks = mbTracks().filter((x) => !MB.off.has(x.track.id)).map((x) => x.track);
          const mix = await api.mix.create(title);
          if (tracks.length) await api.mix.addMany(mix.id, tracks);
          el.remove();
          toast(`Создан микс «${title}»${tracks.length ? ` · ${tracks.length} треков` : ''}`);
          state.lib.selected = mix.id;
          state.lib.tracks = null;
          await loadLibrary(true);
          go('library');
        } catch (err) {
          toast(err.message, true);
          b.disabled = false;
        }
      }
    }
  });
}

// ---------- Старт ----------
let flagsRequest = 0;
async function pullFlags(force) {
  if (!api.flags) return;
  const request = ++flagsRequest;
  const f = await api.flags.get(force).catch(() => ({}));
  if (request !== flagsRequest) return;
  const was = ui2.on();
  state.flags = f && typeof f === 'object' ? f : {};
  if (ui2.on() !== was) { ui2.apply(); if (state.route) go(state.route, state.params || {}, false); }
  updateRecapCard();
}

(async function init() {
  state.settings = await api.settings.get();
  player.options = options(state.settings.playbackOptions);
  player.performance.history(player.options.persist);
  ui2.apply();
  // флаги функций из Автоматора: пришли позже — перерисуем, если поменялся вид
  pullFlags(false);
  setInterval(() => pullFlags(false), 30 * 60_000);
  refreshAccent();
  if (IS_MAC) bgRibbon = new Ribbon($('#bg-ribbon'), { lines: 20, cy: 0.58, amp: 1, width: 1.7, accent: accentColor(), alpha: 0.9 });
  eq.apply(state.settings.eq);
  api.status.get().then(applyStatus).catch(() => {});
  api.status.onChange(applyStatus);
  // громкость при запуске: как была или заданная в настройках (чтобы после перезапуска не орало)
  const startVol = startupVolume(state.settings);
  qol.setVolume(startVol);
  player.continueSimilar = state.settings.continueSimilar !== false;
  volEl.value = Math.round(startVol * 100);
  setRangeFill(volEl);
  renderBar();
  // кто вошёл — известно сразу (входы лежат на компьютере); точные имена догрузит loadStatus
  if (api.auth.quick) state.status = await api.auth.quick().catch(() => state.status);
  // Стартовый экран: в виде «Моя волна» на Mac — волна (как в макете Liquid Glass), иначе — главная
  const start = IS_MAC && layout() === 'wave' ? 'wave' : 'home';
  go(start, {}, false);
  await loadStatus();
  RENDER[state.route]();
  loadHome();
  if (SERVICES.some(service => state.status[service.id])) {
    loadLiked();
    loadLibrary();
  }
  loadCloud();
  loadFavArtists();
  if (api.cloud) {
    api.cloud.onChanged(async (keys) => {
      if (keys.includes('artists')) loadFavArtists();
      // другое устройство поменяло миксы или настройки волны
      if (keys.includes('wave') || keys.includes('prefs')) state.settings = await api.settings.get();
      if (keys.includes('prefs')) {
        renderRail();
        refreshAccent();
      }
      if (keys.includes('mixes')) {
        loadHome();
        loadLibrary();
      }
      if (['settings', 'wave', 'home', 'library'].includes(state.route)) RENDER[state.route]();
    });
    // вернулся к окну — вдруг на телефоне что-то играло
    window.addEventListener('focus', () => loadOthers());
  }
  if (api.updates) {
    api.updates.onProgress((p) => {
      state.update.progress = p;
      const btn = $('[data-action="update-install"]');
      if (btn) btn.textContent = `Скачиваю… ${Math.round(p * 100)}%`;
      const bar = $('.update-bar span');
      if (bar) bar.style.width = `${Math.round(p * 100)}%`;
    });
    setTimeout(() => checkUpdates(true), 4000);
  }
  api.version().then((v) => {
    state.version = v.label;
    state.versionInfo = v;
    // канал nightly — Nyao Music Red: имя в заголовке окна и в шапке
    if (v.channel === 'nightly') {
      document.title = 'Nyao Music Red';
      const brand = document.querySelector('.titlebar .brand span');
      if (brand) brand.innerHTML = 'Nyao Music <b class="brand-red">Red</b>';
    }
    if (isSettingsRoute()) renderSettings();
  }).catch(() => {});
  if (api.onOutdated) api.onOutdated((min) => showOutdated(min));
  // трек Spotify заиграл копией из другого сервиса — показываем «SP → Я»
  if (api.spotify && api.spotify.onSubstitute) {
    api.spotify.onSubstitute(({ id, track, attempt } = {}) => {
      if (!id || !track || player.current?.id !== id || attempt !== String(player.streamAttempt)) return;
      player.substitute = { track, reason: spMode.reason };
      player.performance.lastCopy = { source: track.source, reason: spMode.reason };
      spMode.subs.set(id, track);
      // сервер отдал копию сам (например, Spotify не пускает из региона) — значит, Spotify сейчас не играет
      spMode.fallback = true;
      renderBar();
      if (state.drawer === 'queue') renderDrawer();
      if (state.route === 'wave') RENDER.wave();
    });
  }
  // ссылки, которыми открыли Nyao (и пришедшие, пока окно грузилось)
  if (api.deepLinks) {
    api.deepLinks.on((link) => openDeepLink(link));
    api.deepLinks.take().then((link) => link && openDeepLink(link)).catch(() => {});
  }
  // прошлый трек и очередь — на месте, на паузе
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (saved) player.restore(saved);
    // окно перезагрузили (смена оформления), а музыка играла — продолжаем
    if (localStorage.getItem('nyao.resume') === '1') {
      localStorage.removeItem('nyao.resume');
      if (saved && !player.playing) player.toggle();
    }
  } catch {
    // нет сохранённого — ничего страшного
  }
  // интерфейс поднялся — по этому знаку горячее обновление считается рабочим (main.js, watchHotStart)
  window.__nyaoReady = true;
  // обновился с версии, где вида ещё не было: один раз предлагаем выбрать
  if (state.settings.onboarded && !state.settings.layout) askLayout();
  // новый интерфейс: вместо старого приветствия — выбор «аккаунт или гость», пока человек не выбрал
  if (ui2.on() && !state.settings.guest) {
    // статус аккаунта Nyao приходит не сразу — без него вход показался бы и тем, кто уже вошёл
    const st = api.cloud ? await api.cloud.status().catch(() => null) : null;
    if (st && !st.loggedIn && !state.cloud.loggedIn) ui2.welcome();
  } else if (!state.settings.onboarded) {
    // Кто уже входил в аккаунты в прошлых сборках — тому приветствие не показываем
    if (state.status.ya || state.status.yt) state.settings = await api.settings.set({ onboarded: true });
    else openOnboarding();
  }
})();

// Очередь: перетаскивание строк мышью
let dragFrom = -1;
document.addEventListener('dragstart', (e) => {
  const row = e.target.closest && e.target.closest('#qlist .trow');
  if (!row) return;
  dragFrom = Number(row.dataset.i);
  row.classList.add('dragging');
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
});
document.addEventListener('dragover', (e) => {
  const row = e.target.closest && e.target.closest('#qlist .trow');
  if (!row || dragFrom < 0) return;
  e.preventDefault();
  $$('#qlist .trow.drop').forEach((r) => r.classList.remove('drop'));
  row.classList.add('drop');
});
document.addEventListener('drop', (e) => {
  const row = e.target.closest && e.target.closest('#qlist .trow');
  if (!row || dragFrom < 0) return;
  e.preventDefault();
  player.move(dragFrom, Number(row.dataset.i));
  dragFrom = -1;
});
document.addEventListener('dragend', () => {
  dragFrom = -1;
  $$('#qlist .trow.dragging, #qlist .trow.drop').forEach((r) => r.classList.remove('dragging', 'drop'));
});

view.addEventListener('dblclick', (e) => {
  if (e.target.closest('[data-dbl="fullscreen"]')) fullscreen.show();
});
