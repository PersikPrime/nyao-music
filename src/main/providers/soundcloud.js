// SoundCloud через внутреннее API сайта (api-v2.soundcloud.com) — им пользуется сам soundcloud.com.
// client_id достаём из скриптов сайта (он публичный и иногда меняется), вход — OAuth-токен из cookie oauth_token.
// Звук: progressive mp3 (прямая ссылка) или HLS (список кусков), см. streamUrl.

import { failureKind, retryDelay } from '../playback-policy.js';
import { recencyPick } from '../freshness.js';

const API = 'https://api-v2.soundcloud.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

export function bigArtwork(url) {
  return url ? url.replace(/-(large|t\d+x\d+|small|tiny|badge|crop)\./, '-t500x500.') : null;
}

export function mapTrack(t) {
  if (!t || t.id == null || t.kind && t.kind !== 'track') return null;
  const user = t.user || {};
  return {
    id: `sc:${t.id}`,
    source: 'sc',
    srcId: String(t.id),
    albumId: null,
    albumRef: null,
    artistRef: null,
    title: t.title || 'Без названия',
    artist: (t.publisher_metadata && t.publisher_metadata.artist) || user.username || 'SoundCloud',
    album: '',
    duration: Math.round((t.full_duration || t.duration || 0) / 1000),
    cover: bigArtwork(t.artwork_url || user.avatar_url),
    // BLOCK — недоступен в стране; SNIP — только 30-секундный отрывок (нужен Go+)
    url: t.permalink_url || null, // страница трека — для кнопки в Discord
    available: t.policy !== 'BLOCK' && t.streamable !== false,
    preview: t.policy === 'SNIP'
  };
}

/** SoundCloud прислал капчу DataDome вместо ответа: в err.captcha — ссылка на неё */
export class CaptchaError extends Error {
  constructor(url) {
    super('SoundCloud просит пройти проверку (капчу)');
    this.captcha = url;
  }
}

export class SoundCloudProvider {
  constructor({ token = null, fetch = globalThis.fetch, writeFetch = null, oauth = null, onAccount = () => {} } = {}) {
    this.oauth = oauth;
    this.token = token;
    this.fetch = fetch;
    // Запросы на запись (лайки) идут через сессию браузера, где ты входил: там cookie защиты DataDome
    // и отпечаток настоящего Chromium. Без них SoundCloud отвечает 403 и капчей.
    this.writeFetch = writeFetch;
    this.onAccount = onAccount;
    this.clientId = null;
    this.account = null;
    this.raw = new Map(); // id → исходный объект трека (нужен для потока)
  }

  get loggedIn() {
    return !!(this.oauth?.tokens || this.token);
  }

  setToken(token) {
    if (token !== this.token) this.raw.clear();
    this.token = token;
    this.account = null;
  }

  /** client_id из JS-бандлов soundcloud.com */
  async getClientId(force = false) {
    if (this.clientId && !force) return this.clientId;
    if (!this.clientRequest) {
      this.clientRequest = this.loadClientId().finally(() => { this.clientRequest = null; });
    }
    return this.clientRequest;
  }

  async loadClientId() {
    const page = await (await this.fetch('https://soundcloud.com/', { headers: { 'User-Agent': UA } })).text();
    const scripts = [...page.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1]).reverse();
    for (const src of scripts) {
      try {
        const js = await (await this.fetch(src, { headers: { 'User-Agent': UA } })).text();
        const m = js.match(/client_id\s*[:=]\s*"([A-Za-z0-9]{32})"/) || js.match(/client_id=([A-Za-z0-9]{32})/);
        if (m) {
          this.clientId = m[1];
          return this.clientId;
        }
      } catch {
        // следующий скрипт
      }
    }
    throw new Error('SoundCloud: не удалось получить client_id (сайт поменялся?)');
  }

  async request(method, path, { query = {}, retry = true, signal } = {}) {
    const token = this.token;
    const clientId = await this.getClientId();
    if (token !== this.token) throw new Error('Аккаунт SoundCloud изменился — повтори запрос');
    const url = new URL(path.startsWith('http') ? path : API + path);
    url.searchParams.set('client_id', clientId);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
    const write = method !== 'GET' && this.writeFetch;
    const headers = { Accept: 'application/json', Origin: 'https://soundcloud.com', Referer: 'https://soundcloud.com/' };
    if (!write) headers['User-Agent'] = UA; // в сессии браузера свой User-Agent — не подменяем его
    if (this.token) headers.Authorization = `OAuth ${this.token}`;
    const res = await (write ? this.writeFetch : this.fetch)(url.toString(), { method, headers, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000) });
    // Drain the response before retry so the shared fetch pool can reuse the connection.
    const text = await res.text();
    if (token !== this.token) throw new Error('Аккаунт SoundCloud изменился — повтори запрос');
    if ((res.status === 401 || res.status === 403) && retry && !this.token) {
      // client_id протух — берём свежий и повторяем
      if (clientId === this.clientId) await this.getClientId(true);
      if (token !== this.token) throw new Error('Аккаунт SoundCloud изменился — повтори запрос');
      return this.request(method, path, { query, retry: false, signal });
    }
    if (res.status === 403) {
      const m = text.match(/https:\/\/[a-z.]*captcha-delivery\.com\/[^"\s]+/);
      if (m) throw new CaptchaError(m[0].replace(/\\u0026/g, '&'));
    }
    if (!res.ok) throw Object.assign(new Error(`SoundCloud ${method}: HTTP ${res.status}`), { status: res.status, retryAfter: res.headers?.get?.('retry-after') });
    return text ? JSON.parse(text) : null;
  }

  remember(list) {
    for (const t of list) if (t && t.id != null) this.raw.set(String(t.id), t);
    return list.map(mapTrack).filter(Boolean);
  }

  async getAccount() {
    if (this.oauth?.tokens) return this.oauth.tokens.account;
    if (this.account) return this.account;
    const token = this.token;
    const me = await this.request('GET', '/me');
    if (token !== this.token) throw new Error('Аккаунт SoundCloud изменился — повтори запрос');
    this.account = { uid: me.id, name: me.username || me.full_name || 'SoundCloud', plus: /go/i.test((me.creator_subscriptions || []).map((s) => s.product && s.product.id).join(',')) };
    this.onAccount(me.id);
    return this.account;
  }

  /** Добирает полные данные треков, у которых пришёл только id */
  async fullTracks(items) {
    const missing = items.filter((t) => t && !t.title).map((t) => t.id);
    const full = new Map(items.filter((t) => t && t.title).map((t) => [String(t.id), t]));
    for (let i = 0; i < missing.length; i += 50) {
      const chunk = await this.request('GET', '/tracks', { query: { ids: missing.slice(i, i + 50).join(',') } });
      for (const t of chunk || []) full.set(String(t.id), t);
    }
    return items.map((t) => t && full.get(String(t.id))).filter(Boolean);
  }

  async officialPages(path, limit) {
    const items = [];
    let next = path;
    const seen = new Set();
    const account = this.oauth.tokens.account;
    while (next && !seen.has(next) && items.length < limit) {
      seen.add(next);
      const page = await this.oauth.api(next);
      if (account !== this.oauth.tokens?.account) throw new Error('Сменился аккаунт SoundCloud');
      items.push(...(Array.isArray(page) ? page : page.collection || []));
      next = page.next_href;
    }
    return items.slice(0, limit);
  }

  async likedTracks(limit = 5000) {
    if (this.oauth?.tokens) {
      const tracks = await this.officialPages('/me/likes/tracks?linked_partitioning=true&limit=200', limit);
      return this.remember(tracks.map(track => ({ ...track, id: track.id ?? track.urn?.split(':').pop() })));
    }
    const { uid } = await this.getAccount();
    let res = await this.request('GET', `/users/${uid}/track_likes`, { query: { limit: 200 } });
    const out = [];
    for (let page = 0; res && page < 30; page++) {
      out.push(...(res.collection || []).filter(x => x.track).map(x => ({ ...x.track, nyaoLikedAt: Date.parse(x.created_at || '') || 0 })));
      if (out.length >= limit || !res.next_href) break;
      res = await this.request('GET', res.next_href);
    }
    const dates = new Map(out.map(t => [String(t.id), t.nyaoLikedAt || 0]));
    return this.remember(out.slice(0, limit)).map(t => ({ ...t, likedAt: dates.get(String(t.srcId)) || 0 }));
  }

  async playlists() {
    if (this.oauth?.tokens) {
      const lists = await this.officialPages('/me/playlists?linked_partitioning=true&limit=50', 500);
      return lists.map(p => ({ id: 'sc:' + (p.id ?? p.urn.split(':').pop()), source: 'sc', title: p.title, count: p.track_count, cover: bigArtwork(p.artwork_url) }));
    }
    const { uid } = await this.getAccount();
    const res = await this.request('GET', `/users/${uid}/playlists`, { query: { limit: 50 } });
    return (res.collection || []).map((p) => ({
      id: `sc:${p.id}`,
      source: 'sc',
      title: p.title,
      count: p.track_count || 0,
      cover: bigArtwork(p.artwork_url || (p.tracks && p.tracks[0] && p.tracks[0].artwork_url))
    }));
  }

  async playlistTracks(playlistId) {
    const id = playlistId.replace(/^sc:/, '');
    if (this.oauth?.tokens) {
      const tracks = await this.officialPages('/playlists/' + encodeURIComponent('soundcloud:playlists:' + id) + '/tracks?linked_partitioning=true&limit=200', 5000);
      return this.remember(tracks.map(track => ({ ...track, id: track.id ?? track.urn?.split(':').pop() })));
    }
    const p = await this.request('GET', `/playlists/${id}`);
    return this.remember(await this.fullTracks(p.tracks || []));
  }

  async search(q) {
    const res = await this.request('GET', '/search/tracks', { query: { q, limit: 30 } });
    return this.remember(res.collection || []);
  }

  /** Подробности трека: жанр, год загрузки, лейбл, прослушивания */
  async trackDetails(srcId) {
    let t = this.raw.get(String(srcId));
    if (!t || !t.created_at) {
      t = ((await this.request('GET', '/tracks', { query: { ids: srcId } })) || [])[0] || t;
      if (t) this.raw.set(String(srcId), t);
    }
    if (!t) return {};
    const pm = t.publisher_metadata || {};
    return {
      year: t.release_date ? Number(String(t.release_date).slice(0, 4)) : t.created_at ? Number(String(t.created_at).slice(0, 4)) : null,
      genre: t.genre || null,
      label: t.label_name || pm.publisher || null,
      plays: Number.isFinite(t.playback_count) ? t.playback_count : null,
      explicit: pm.explicit === true
    };
  }

  async related(srcId) {
    const res = await this.request('GET', `/tracks/${srcId}/related`, { query: { limit: 30 } });
    return this.remember(res.collection || []);
  }

  async like(track, on = true) {
    if (this.oauth?.tokens) {
      const urn = 'soundcloud:tracks:' + track.srcId;
      return this.oauth.api('/likes/tracks/' + encodeURIComponent(urn), on ? 'POST' : 'DELETE');
    }
    const token = this.token;
    const { uid } = await this.getAccount();
    if (token !== this.token) throw new Error('Аккаунт SoundCloud изменился — повтори запрос');
    await this.request(on ? 'PUT' : 'DELETE', `/users/${uid}/track_likes/${track.srcId}`);
  }

  /** Пул для «Моей волны»: «похожие» на случайные лайки */
  async wavePool({ diversity = 'favorite', exclude = new Set(), size = 20, fresh = 60 } = {}) {
    let liked = [];
    try {
      liked = await this.likedTracks(200);
    } catch {
      liked = [];
    }
    const likedIds = new Set(liked.map((t) => t.id));
    const seeds = recencyPick(liked, 3, fresh);
    const pool = new Map();
    for (const s of seeds) {
      try {
        for (const t of await this.related(s.srcId)) {
          if (!t.available || t.preview || exclude.has(t.id)) continue;
          if (diversity === 'discover' && likedIds.has(t.id)) continue;
          pool.set(t.id, t);
        }
      } catch {
        // следующий сид
      }
      if (pool.size >= size) break;
    }
    if (diversity === 'favorite') {
      for (const t of recencyPick(liked.filter((x) => !exclude.has(x.id) && !x.preview), Math.ceil(size / 3), fresh)) pool.set(t.id, t);
    }
    return [...pool.values()].sort(() => Math.random() - 0.5).slice(0, size);
  }

  /**
   * Ссылка на звук. Предпочтение: progressive mp3 → HLS mp3 → HLS AAC. Зашифрованный HLS (Go+) не поддерживаем.
   * Возвращает { url, hls, mime, ttl }.
   */
  async streamUrl(srcId, { signal } = {}) {
    // SoundCloud иногда отвечает 404 на рабочие треки (протухший track_authorization, сбой CDN):
    // берём трек заново, пробуем другие форматы, потом свежий client_id
    const token = this.token;
    let last = new Error('SoundCloud не отдал ссылку');
    for (let round = 0; round < 4; round++) {
      signal?.throwIfAborted();
      if (round > 0) {
        this.raw.delete(String(srcId));
        const delay = retryDelay(round - 1, last.retryAfter);
        if (delay > 5000) throw last;
        await new Promise((r) => setTimeout(r, delay));
      }
      if (round === 2) await this.getClientId(true).catch(() => {});
      if (token !== this.token) throw new Error('Аккаунт SoundCloud изменился — повтори запрос');
      let t = this.raw.get(String(srcId));
      if (!t || !t.media) {
        try {
          t = (await this.request('GET', '/tracks', { signal, query: { ids: srcId } }))[0];
        } catch (e) {
          last = e;
          if (e instanceof CaptchaError || (e.status && failureKind(e.status) === 'other')) throw e;
          continue;
        }
        if (t) this.raw.set(String(srcId), t);
      }
      if (!t) throw new Error('SoundCloud не нашёл трек');
      const list = ((t.media && t.media.transcodings) || []).filter((x) => x.format && !/encrypted/.test(x.format.protocol) && !x.snipped);
      const score = (x) => (x.format.protocol === 'progressive' ? 3 : /mpeg/.test(x.format.mime_type) ? 2 : 1);
      list.sort((a, b) => score(b) - score(a));
      if (!list.length) throw new Error(t.policy === 'SNIP' ? 'Трек доступен только с подпиской SoundCloud Go+' : 'У трека нет доступного потока');
      for (const best of list) {
        try {
          const res = await this.request('GET', best.url, { signal, query: t.track_authorization ? { track_authorization: t.track_authorization } : {} });
          if (!res || !res.url) continue;
          const hls = best.format.protocol !== 'progressive';
          return { url: res.url, hls, mime: hls ? (/mpeg/.test(best.format.mime_type) ? 'audio/mpeg' : 'audio/mp4') : 'audio/mpeg', headers: { 'User-Agent': UA }, ttl: 20 * 60_000 };
        } catch (e) {
          last = e;
          // по коду ответа (текст ошибки менялся — проверка по нему уже ломалась)
          const st = e.status || Number((/\b(?:HTTP |: )(\d{3})\b/.exec(e.message || '') || [])[1]) || 0;
          if (e instanceof CaptchaError || failureKind(st) === 'other') throw e;
          if (st === 429) break;
        }
      }
    }
    throw last;
  }

}
