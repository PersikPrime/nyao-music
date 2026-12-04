// «Итоги Nyao» (вариант B): полноэкранные сторис по истории прослушиваний за сезон.
// Пока открываются только из раздела «Разработчик»; запуск для всех — через nAutomator.
// Анимации — CSS keyframes на классах слайда: их не отменяет код перелёта полного экрана
// и не выключает системное «уменьшить движение» — итоги без движения теряют смысл.

const SLIDE_MS = 7000;
const SEASON_FROM = '2026-10-08';
const SRC = { ya: 'Яндекс Музыка', yt: 'YouTube Music', sc: 'SoundCloud', sp: 'Spotify', vk: 'VK Музыка', live: 'Яндекс Радио', mix: 'Мой микс' };
const SRC_COLOR = { ya: '#ffd54a', yt: '#ff6b6b', sc: '#ff9a3c', sp: '#1ed760', vk: '#6ea8ff', live: '#f3a6d0', mix: '#c6b8ff' };
const MONTHS = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WAVE = 'M0 40c36-40 72-40 108 0s72 40 108 0 72-40 108 0 72 40 108 0';

/** Кто ты по часу, когда музыки больше всего */
export function listenerType(hour) {
  if (hour == null) return null;
  if (hour >= 5 && hour < 11) return { title: 'ранняя пташка', note: 'Музыка у тебя начинается с утра' };
  if (hour >= 11 && hour < 17) return { title: 'дневной слушатель', note: 'Больше всего музыки — посреди дня' };
  if (hour >= 17 && hour < 22) return { title: 'вечерний слушатель', note: 'Главное время для музыки — вечер' };
  return { title: 'ночная сова', note: 'Самая громкая музыка — после 22:00' };
}

/** Данные /stats за год → слайды. Пустой сезон — один честный слайд вместо нулей */
export function recapSlides(d) {
  if (!d || !d.minutes) return ['empty'];
  const s = ['intro', 'minutes'];
  if (d.topArtists && d.topArtists.length) s.push('artist');
  if (d.topTracks && d.topTracks.length) s.push('tracks');
  if (d.topHour != null) s.push('hours');
  if (d.sources && Object.keys(d.sources).length) s.push('sources');
  s.push('share');
  return s;
}

export function createRecap({ api, esc, num, plural, nick }) {
  let el = null;
  let data = null;
  let slides = [];
  let i = 0;
  let timer = 0;
  let started = 0;
  let left = SLIDE_MS;
  let paused = false;
  let counters = [];
  let downAt = 0;

  const pl = (n, a, b, c) => plural(Math.round(n), a, b, c);
  const img = (url, cls) => url ? `<img class="${cls}" src="${esc(url)}" alt="" referrerpolicy="no-referrer">` : `<div class="${cls} rc-noimg" aria-hidden="true"></div>`;
  const count = (n) => `<span class="rc-count" data-to="${Math.round(n) || 0}">0</span>`;
  const waves = (colors) => `<svg class="rc-waves" viewBox="0 0 430 220" fill="none" stroke-linecap="round" aria-hidden="true">${colors.map((c, k) => `<g transform="translate(0 ${10 + k * 60})"><path d="${WAVE}" stroke="${c}" stroke-width="22" pathLength="1" style="animation-delay:${0.25 + k * 0.18}s, ${1.4 + k * 0.3}s"/></g>`).join('')}</svg>`;
  const firstDate = (iso) => { const t = new Date(iso); return `${t.getDate()} ${MONTHS_GEN[t.getMonth()]}`; };

  const render = {
    empty: () => `<section class="rc-slide rc-lav"><p class="rc-kicker rc-in">Итоги Nyao</p><h1 class="rc-mega rc-in" style="--d:.1s">ПОКА<br>ТИХО</h1><p class="rc-lead rc-in" style="--d:.25s">За сезон ещё мало музыки. Включи что-нибудь любимое — итоги соберутся сами.</p></section>`,
    intro: () => `<section class="rc-slide rc-lav">
      <p class="rc-kicker rc-in">Nyao Music</p>
      <h1 class="rc-mega rc-in" style="--d:.08s">ИТО<br>ГИ<br>${new Date().getFullYear()}</h1>
      ${waves(['#120d24', '#f3a6d0', '#ffffff'])}
      <p class="rc-lead rc-in rc-bottom" style="--d:.6s">Первый сезон Nyao — с 8 октября.<br>Посмотрим, что ты успел.</p></section>`,
    minutes: () => {
      const ms = (data.months || []).filter((m) => m.month >= SEASON_FROM.slice(0, 7));
      const max = Math.max(1, ...ms.map((m) => m.minutes));
      const peak = ms.reduce((a, b) => (b.minutes > (a ? a.minutes : -1) ? b : a), null);
      const daysFull = data.minutes / 1440;
      return `<section class="rc-slide rc-sun">
      <p class="rc-kicker rc-in">Ты слушал</p>
      <h1 class="rc-huge rc-in" style="--d:.08s">${count(data.minutes)}</h1>
      <p class="rc-sub rc-in" style="--d:.16s">${pl(data.minutes, 'минуту', 'минуты', 'минут')} музыки</p>
      <p class="rc-lead rc-in" style="--d:.28s">${daysFull >= 1 ? `Это ${num(Math.floor(daysFull))} ${pl(Math.floor(daysFull), 'сутки', 'суток', 'суток')} без пауз. ` : ''}${num(data.plays)} ${pl(data.plays, 'трек', 'трека', 'треков')}, ${num(data.tracksUnique)} — разных.</p>
      ${ms.length > 1 ? `<div class="rc-bars rc-in" style="--d:.4s">${ms.map((m, k) => `<div class="rc-bar"><i style="--h:${Math.max(6, Math.round((m.minutes / max) * 100))}%;--d:${0.5 + k * 0.12}s"${m === peak ? ' class="on"' : ''}></i><span>${MONTHS[Number(m.month.slice(5)) - 1]}</span></div>`).join('')}</div>` : ''}
      ${data.first ? `<div class="rc-first rc-in" style="--d:.8s">${img(data.first.cover, 'rc-cov-s')}<span><small>С этого всё началось · ${firstDate(data.first.at)}</small><b>${esc(data.first.title)} — ${esc(data.first.artist)}</b></span></div>` : ''}
      </section>`;
    },
    artist: () => {
      const [a, ...rest] = data.topArtists;
      return `<section class="rc-slide rc-pink">
      <p class="rc-kicker rc-in">Чаще всех у тебя играл</p>
      <h1 class="rc-name rc-in" style="--d:.08s">${esc(a.name)}</h1>
      <div class="rc-arch rc-pop" style="--d:.2s">${img(a.cover, 'rc-arch-img')}<div class="rc-sticker rc-stamp" style="--d:.75s"><b>${count(a.minutes)}</b><span>${pl(a.minutes, 'минута', 'минуты', 'минут')} вместе</span></div></div>
      <ol class="rc-list">${rest.slice(0, 4).map((x, k) => `<li class="rc-in" style="--d:${0.9 + k * 0.1}s"><em>${k + 2}</em>${esc(x.name)}</li>`).join('')}</ol>
      </section>`;
    },
    tracks: () => {
      const [t, ...rest] = data.topTracks;
      return `<section class="rc-slide rc-mint">
      <p class="rc-kicker rc-in">Трек сезона</p>
      <div class="rc-hero rc-in" style="--d:.08s">${img(t.cover, 'rc-cov-l rc-spin')}<div><h1 class="rc-title">${esc(t.title)}</h1><p class="rc-sub2">${esc(t.artist)}</p><p class="rc-chip">${count(t.plays)} ${pl(t.plays, 'раз', 'раза', 'раз')}</p></div></div>
      <div class="rc-rows">${rest.slice(0, 4).map((x, k) => `<div class="rc-row rc-slidein" style="--d:${0.35 + k * 0.1}s"><em>${k + 2}</em>${img(x.cover, 'rc-cov-s')}<span><b>${esc(x.title)}</b><small>${esc(x.artist)}</small></span><i>${num(x.plays)}</i></div>`).join('')}</div>
      </section>`;
    },
    hours: () => {
      const type = listenerType(data.topHour);
      const max = Math.max(1, ...(data.hours || []));
      const span = `${String(data.topHour).padStart(2, '0')}:00–${String((data.topHour + 1) % 24).padStart(2, '0')}:00`;
      return `<section class="rc-slide rc-night">
      <p class="rc-kicker rc-in">Как ты слушаешь</p>
      <h1 class="rc-name rc-in" style="--d:.08s">Ты — ${type.title}</h1>
      <p class="rc-lead rc-in" style="--d:.2s">${type.note}. Пик — в ${span}.</p>
      <div class="rc-clock rc-in" style="--d:.3s">${(data.hours || []).map((m, h) => `<i class="${h === data.topHour ? 'on' : ''}" style="--h:${Math.max(4, Math.round((m / max) * 100))}%;--d:${0.4 + h * 0.03}s"></i>`).join('')}</div>
      <div class="rc-clock-l rc-in" style="--d:.3s"><span>0:00</span><span>6:00</span><span>12:00</span><span>18:00</span><span>23:00</span></div>
      <div class="rc-tiles"><div class="rc-tile rc-pop" style="--d:1.2s"><b>${count(data.longestStreak)}</b><span>${pl(data.longestStreak, 'день', 'дня', 'дней')} подряд — самая длинная серия</span></div><div class="rc-tile rc-pop" style="--d:1.35s"><b>${count(data.activeDays)}</b><span>${pl(data.activeDays, 'день', 'дня', 'дней')} с музыкой</span></div></div>
      </section>`;
    },
    sources: () => {
      const entries = Object.entries(data.sources).filter(([, m]) => m > 0);
      const total = entries.reduce((a, [, m]) => a + m, 0) || 1;
      return `<section class="rc-slide rc-paper">
      <p class="rc-kicker rc-in">Откуда музыка</p>
      <h1 class="rc-name rc-in" style="--d:.08s">${esc(SRC[entries[0][0]] || 'Nyao')}<br>впереди</h1>
      <div class="rc-stack rc-in" style="--d:.25s">${entries.map(([k, m], n) => `<i style="--w:${(m / total) * 100}%;--c:${SRC_COLOR[k] || '#c6b8ff'};--d:${0.35 + n * 0.12}s"></i>`).join('')}</div>
      <ul class="rc-legend">${entries.map(([k, m], n) => `<li class="rc-in" style="--d:${0.5 + n * 0.08}s"><i style="--c:${SRC_COLOR[k] || '#c6b8ff'}"></i>${esc(SRC[k] || k)}<b>${Math.round((m / total) * 100)}%</b></li>`).join('')}</ul>
      <div class="rc-tiles"><div class="rc-tile rc-pop" style="--d:1s"><b>${count(data.artistsUnique)}</b><span>${pl(data.artistsUnique, 'исполнитель', 'исполнителя', 'исполнителей')} за сезон</span></div><div class="rc-tile rc-pop" style="--d:1.15s"><b>${count(data.tracksUnique)}</b><span>${pl(data.tracksUnique, 'трек', 'трека', 'треков')} без повторов</span></div></div>
      </section>`;
    },
    share: () => {
      const a = data.topArtists && data.topArtists[0];
      const t = data.topTracks && data.topTracks[0];
      const type = listenerType(data.topHour);
      return `<section class="rc-slide rc-ink">
      <div class="rc-card">
        <div class="rc-band rc-lav-b rc-drop" style="--d:.05s"><small>${esc(nick() || 'Ты')} · Итоги Nyao ${new Date().getFullYear()}</small><b>${count(data.minutes)}</b><span>минут музыки</span></div>
        ${a ? `<div class="rc-band rc-pink-b rc-drop" style="--d:.2s"><small>Исполнитель сезона</small><em>${esc(a.name)}</em></div>` : ''}
        ${t ? `<div class="rc-band rc-sun-b rc-drop" style="--d:.35s"><small>Трек сезона</small><em class="sm">${esc(t.title)} — ${esc(t.artist)}</em></div>` : ''}
        <div class="rc-band rc-mint-b rc-drop rc-row2" style="--d:.5s"><span><small>Ты</small><em class="sm">${type ? type.title : '—'}</em></span><small>music.withnyao.app</small></div>
      </div>
      <div class="rc-actions rc-in" style="--d:.8s"><button class="rc-btn" data-rc="again">Посмотреть ещё раз</button><button class="rc-btn ghost" data-rc="close">Закрыть</button></div>
      </section>`;
    }
  };

  function runCounters(root) {
    counters.forEach(cancelAnimationFrame);
    counters = [];
    root.querySelectorAll('.rc-count').forEach((node, k) => {
      const to = Number(node.dataset.to) || 0;
      const t0 = performance.now() + 150 + k * 120;
      const dur = 1100;
      const step = (now) => {
        const p = Math.min(1, Math.max(0, (now - t0) / dur));
        node.textContent = num(Math.round(to * (1 - Math.pow(1 - p, 3))));
        if (p < 1) counters.push(requestAnimationFrame(step));
      };
      counters.push(requestAnimationFrame(step));
    });
  }

  function show(n) {
    i = Math.max(0, Math.min(slides.length - 1, n));
    const stage = el.querySelector('.rc-stage');
    stage.innerHTML = render[slides[i]]();
    // перезапуск анимаций: новый узел — keyframes начинаются заново
    runCounters(stage);
    el.querySelector('.rc-progress').innerHTML = slides.map((_, k) => `<i class="${k < i ? 'done' : k === i ? 'now' : ''}"><b></b></i>`).join('');
    left = SLIDE_MS;
    paused = false;
    el.classList.remove('paused');
    arm();
  }
  function arm() {
    clearTimeout(timer);
    if (slides[i] === 'share' || slides[i] === 'empty') { el.querySelector('.rc-progress .now')?.classList.add('done'); return; }
    started = performance.now();
    timer = setTimeout(() => show(i + 1), left);
  }
  function pause(on) {
    if (on === paused || !el) return;
    paused = on;
    el.classList.toggle('paused', on);
    if (on) { clearTimeout(timer); left -= performance.now() - started; } else arm();
  }
  function onKey(e) {
    if (!el) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); show(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); show(i - 1); }
    else if (e.key === ' ') { e.preventDefault(); pause(!paused); }
  }
  function onClick(e) {
    const act = e.target.closest('[data-rc]');
    if (act) {
      if (act.dataset.rc === 'close') return close();
      if (act.dataset.rc === 'again') return show(0);
      if (act.dataset.rc === 'pause') return pause(!paused);
      return;
    }
    if (!e.target.closest('.rc-stage')) return;
    // долгое нажатие — это пауза, а не переход
    if (performance.now() - downAt > 300) return;
    const r = el.querySelector('.rc-phone').getBoundingClientRect();
    show(e.clientX - r.left < r.width / 3 ? i - 1 : i + 1);
  }

  async function open() {
    if (el) return;
    el = document.createElement('div');
    el.className = 'rc-overlay';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Итоги Nyao');
    el.innerHTML = `<div class="rc-phone"><div class="rc-progress"></div><button class="rc-x" data-rc="close" aria-label="Закрыть"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button><div class="rc-stage"><section class="rc-slide rc-lav"><p class="rc-kicker">Итоги Nyao</p><div class="rc-loading" aria-label="Собираю итоги"><i></i><i></i><i></i></div></section></div></div><p class="rc-help">← → листать · пробел — пауза · Esc — закрыть</p>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el && el.classList.add('open'));
    el.addEventListener('click', onClick);
    el.addEventListener('pointerdown', (e) => { downAt = performance.now(); if (e.target.closest('.rc-stage')) pause(true); });
    el.addEventListener('pointerup', () => pause(false));
    document.addEventListener('keydown', onKey, true);
    try {
      data = await api.stats('year');
    } catch (e) {
      data = null;
      if (!el) return;
      el.querySelector('.rc-stage').innerHTML = `<section class="rc-slide rc-lav"><p class="rc-kicker">Итоги Nyao</p><h1 class="rc-name">Не получилось собрать итоги</h1><p class="rc-lead">${esc(e.message || String(e))}</p><div class="rc-actions"><button class="rc-btn" data-rc="close">Закрыть</button></div></section>`;
      return;
    }
    if (!el) return;
    slides = recapSlides(data);
    show(0);
  }
  function close() {
    if (!el) return;
    clearTimeout(timer);
    counters.forEach(cancelAnimationFrame);
    document.removeEventListener('keydown', onKey, true);
    const node = el;
    el = null;
    node.classList.remove('open');
    setTimeout(() => node.remove(), 320);
  }
  return { open, close, get isOpen() { return !!el; } };
}
