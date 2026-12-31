import { experiments } from './playback-options.js';
import { hlsReasons } from './playback-performance.js';

const names = { sp: 'Spotify', sc: 'SoundCloud', ya: 'Яндекс Музыка', yt: 'YouTube Music', vk: 'VK' };
const origins = { auto: 'авто', input: 'нажатие', load: 'загрузка' };
const formats = { 'hls-js': 'HLS · hls.js', progressive: 'Progressive', 'hls-buffer': 'HLS · целиком', 'hls-segments': 'HLS · сегменты' };
const caches = { hit: 'ссылка в кэше', pending: 'запрос уже шёл', miss: 'новая ссылка' };
const audioCaches = { hit: 'аудио из памяти', pending: 'аудио уже загружалось', miss: 'загрузка аудио' };
const cdns = { playback: 'Playback', classic: 'Sndcdn', mixed: 'несколько CDN' };
const retryReasons = { denied: 'отказ сервера', playlist: 'плейлист', segments: 'сегменты' };
const parts = { dns: 'DNS', tcp: 'TCP', resolve: 'До ссылки', deniedAt: 'До отказа', refresh: 'До новой ссылки', playlist: 'До плейлиста',
  headers: 'До заголовков', init: 'До инициализации', firstChunk: 'До данных', api: 'Ответ API' };

export function playbackFlags(opts) {
  return Object.entries(experiments).map(([key, [title, hint]]) =>
    `<div class="pref-row"><span><b>${title}</b><span class="hint">${hint}</span></span>
    <button class="switch ${opts[key] ? 'on' : ''}" role="switch" aria-checked="${!!opts[key]}" aria-label="${title}"
    data-action="dev-playback-option" data-v="${key}"><span></span></button></div>`).join('');
}

function timeline(rows, limit) {
  const last = rows.slice(-30);
  const ceiling = Math.max(1, limit || 0, ...last.map(r => r.ms));
  const bars = last.map(r => {
    const failed = ['error', 'timeout'].includes(r.result);
    const label = failed ? 'Ошибка' : r.ms + ' мс';
    const color = failed ? 'bad' : limit && r.ms > limit ? 'over' : '';
    return `<i class="${color}" title="${label}" style="height:${Math.max(6, Math.round(100 * r.ms / ceiling))}%"></i>`;
  });
  return `<div class="perf-bars" role="img" aria-label="Последние запуски, мс: ${last.map(r => r.ms).join(', ')}">
    ${bars.join('')}${limit ? `<span style="bottom:${100 * limit / ceiling}%"></span>` : ''}</div>`;
}

const failures = { resolve: 'нет ссылки', network: 'ошибка сети', http: 'ошибка HTTP', retry: 'повторы исчерпаны' };

export function sourcePanel(accounts, status, online) {
  return Object.entries(names).map(([id, name]) => {
    const acc = accounts?.[id];
    const auth = !acc ? 'без входа' : acc.error ? 'ошибка аккаунта' : acc.cached ? 'сохранённый вход' : 'вход выполнен';
    const network = !online ? 'нет сети' : status?.blocked?.includes(id) ? 'сеть недоступна' :
      status?.outages?.includes(id) ? 'сбой сервиса' : 'нет известных сбоев';
    return `<div class="dev-kv"><span>${name}</span><b>${auth} · ${network}</b></div>`;
  }).join('');
}

export function performancePanel(stats, esc) {
  const { samples, summary } = stats.report();
  const copy = stats.lastCopy;
  const why = { region: 'региональное ограничение', account: 'нет входа', premium: 'нет Premium' };
  const change = copy ? '<div class="perf-latest">Последняя замена · Spotify → ' +
    esc(names[copy.source] || 'другой сервис') + ' · ' + esc(why[copy.reason] || 'Spotify недоступен') + '</div>' : '';
  if (!samples.length) return change + '<div class="hint">Включи трек, чтобы увидеть время запуска.</div>';
  const last = samples.at(-1);
  const net = last.network || {};
  const data = [];
  if (net.failure) data.push(failures[net.failure]);
  const fallback = last.hlsFallback;
  if (fallback && fallback.reason !== 'buffered') {
    const part = { init: 'начальный фрагмент', media: 'аудиофрагмент' }[fallback.urlPart];
    data.push('hls.js → ' + hlsReasons[fallback.reason] + ' за ' + fallback.ms + ' мс', part, caches[fallback.cache]);
  }
  data.push(formats[net.format], cdns[net.cdn || fallback?.cdn], audioCaches[net.audioCache],
    fallback?.cache ? null : caches[net.cache]);
  const linkAge = fallback?.linkAge ?? net.linkAge;
  if (linkAge != null && (fallback?.cache || net.cache) === 'hit') data.push('Возраст ссылки ' + Math.floor(linkAge / 1000) + ' с');
  if (fallback?.retries) data.push('Повтор hls.js после отказа');
  if (net.retries) data.push('Повторов ' + net.retries, retryReasons[net.retryReason]);
  for (const [k, label] of Object.entries(parts)) {
    if (net[k] != null) data.push(label + ' ' + net[k] + ' мс');
  }
  if (net.kbps) data.push('Первый сегмент · ' + (net.kbps / 1000).toFixed(2) + ' Мбит/с');
  const [name, stages] = stats.lines()[0];
  const cards = summary.map(g => {
    const rows = samples.filter(r => r.source === g.source && r.warm === g.warm && r.origin === g.origin);
    const cache = rows.filter(r => r.hlsFallback?.cache || r.network?.cache);
    const hits = cache.filter(r => (r.hlsFallback?.cache || r.network?.cache) === 'hit' &&
      r.hlsFallback?.reason !== 'denied' && !r.hlsFallback?.retries && !r.network?.retries).length;
    const rates = rows.map(r => r.network?.kbps).filter(Boolean);
    const detail = [];
    if (cache.length) detail.push('Ссылка из кэша ' + hits + '/' + cache.length);
    const buffered = rows.filter(r => r.network?.audioCache);
    if (buffered.length) detail.push('Аудио из памяти ' + buffered.filter(r => r.network.audioCache === 'hit').length + '/' + buffered.length);
    const played = rows.filter(r => r.network?.format === 'hls-js' && r.result === 'playing').length;
    const fallbacks = rows.filter(r => r.hlsFallback && r.hlsFallback.reason !== 'buffered');
    if (played || fallbacks.length) detail.push('hls.js ' + played + '/' + (played + fallbacks.length));
    const recovered = rows.filter(r => r.network?.format === 'hls-js' && r.network.retryReason === 'denied' && r.result === 'playing');
    if (recovered.length) detail.push('После обновления ссылки ' + recovered.length);
    if (fallbacks.length) {
      const { reason, ms } = fallbacks.at(-1).hlsFallback;
      detail.push('Последний переход на обычный плеер — ' + esc(hlsReasons[reason]) + ', ' + ms + ' мс');
    }
    if (rates.length) detail.push('Средняя скорость сегмента ' + (rates.reduce((a,b) => a+b, 0) / rates.length / 1000).toFixed(2) + ' Мбит/с');
    const met = g.within == null ? '' : `<b class="${g.over ? 'warn' : 'pass'}">${g.within}% ≤ ${g.limit} мс</b>`;
    return `<section class="perf-tile">
      <div class="perf-head"><strong>${names[g.source]}</strong>${met}</div>
      <div class="hint">${g.warm ? 'Тёплый' : 'Холодный'} · ${origins[g.origin]} · запусков ${g.count} · ошибок ${g.failures}</div>
      ${timeline(rows, g.limit)}
      <div class="perf-numbers">${[['P50', g.p50], ['P95', g.p95], ['Макс.', g.max]].map(([label, value]) =>
        `<div><span>${label}</span><b>${value ?? '—'}</b></div>`).join('')}</div>
      ${detail.length ? `<div class="hint">${detail.join(' · ')}</div>` : ''}
    </section>`;
  });
  return change + `<div class="perf-latest"><b>${esc(name)}</b> · ${esc(stages)}<div class="hint">${esc(data.filter(Boolean).join(' · '))}</div></div>
    <div class="perf-grid">${cards.join('')}</div>`;
}
