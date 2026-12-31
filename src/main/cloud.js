// Аккаунт Nyao и синхронизация через свой сервер (api.music.withnyao.app; прежний адрес api.nmusic.bixtl.cc тоже работает).
// Важно: токены Яндекса и YouTube остаются только на этом компьютере — на сервер уходят
// лишь история прослушиваний, «сейчас играет», миксы и настройки волны.
import fs from 'node:fs';
import path from 'node:path';

export const API_BASE = 'https://api.music.withnyao.app';
/** Прежний адрес сервера — запасной, пока новый домен где-то не открывается */
export const LEGACY_API_BASE = 'https://api.nmusic.bixtl.cc';
const HISTORY_MAX = 1500;
const OUTBOX_MAX = 2000;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(file, value) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

/** Минимум полей трека, который нужен другому устройству, чтобы включить его */
export function slimTrack(t) {
  if (!t || !t.id) return null;
  return {
    id: t.id, source: t.source, srcId: t.srcId, title: t.title, artist: t.artist, album: t.album || '',
    albumId: t.albumId || null, duration: t.duration || 0, cover: t.cover || null,
    ...(t.albumRef ? { albumRef: t.albumRef } : {}), ...(t.artistRef ? { artistRef: t.artistRef } : {}), ...(t.url ? { url: t.url } : {})
  };
}

/** Запись истории → трек, который можно включить (id вида «ya:123» содержит и сервис, и id в нём) */
export function playToTrack(p) {
  const id = String(p.trackId);
  const i = id.indexOf(':');
  return { id, source: p.source || id.slice(0, i), srcId: id.slice(i + 1), title: p.title || '', artist: p.artist || '', album: '', duration: p.duration || 0, cover: p.cover || null };
}

export class NyaoCloud {
  /**
   * @param dir      папка userData
   * @param getToken / setToken — хранение токена Nyao (в зашифрованных секретах)
   * @param openUrl  открыть ссылку в браузере пользователя
   */
  constructor({ dir, getToken, setToken, openUrl, fetch = globalThis.fetch, base = API_BASE, device = 'ПК', platform = process.platform, build = 0, log = () => {}, onOutdated = () => {} }) {
    this.dir = dir;
    this.getToken = getToken;
    this.setToken = setToken;
    this.openUrl = openUrl;
    this.fetch = fetch;
    this.base = base;
    this.device = device;
    this.platform = platform;
    this.log = log;
    this.build = build;
    this.onOutdated = onOutdated;
    this.user = readJson(this.file('cloud-user.json'), null);
    this.loginAbort = null;
    this.lastNow = 0;
    this.lastNowKey = '';
    this.remoteRecent = { at: 0, ids: new Set() };
  }

  file(name) {
    return path.join(this.dir, name);
  }

  get loggedIn() {
    return !!this.getToken();
  }

  async request(method, p, body) {
    const token = this.getToken();
    const opts = {
      method,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'NyaoMusic', ...(this.build ? { 'X-Nyao-Build': String(this.build) } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    };
    let res;
    try {
      res = await this.fetch(this.base + p, opts);
    } catch (e) {
      // новый домен не открывается (сеть, DNS) — дальше через прежний адрес
      if (this.base !== API_BASE) throw e;
      this.base = LEGACY_API_BASE;
      res = await this.fetch(this.base + p, opts);
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // не JSON — значит, что-то посередине (прокси, страница ошибки)
    }
    if (res.status === 426) this.onOutdated((json && json.minBuild) || 0);
    if (res.status === 401 && token) {
      // сессию удалили с другого устройства — выходим тихо
      this.forget();
    }
    if (!res.ok) {
      const err = new Error((json && json.error) || `Сервер Nyao ответил ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return json;
  }

  status() {
    return { loggedIn: this.loggedIn, user: this.loggedIn ? this.user : null };
  }

  forget() {
    this.setToken(null);
    this.user = null;
    try {
      fs.unlinkSync(this.file('cloud-user.json'));
    } catch {
      // уже нет
    }
  }

  /** Вход: открываем Telegram в браузере и ждём, пока сервер скажет «готово» */
  async login({ provider = 'telegram', link = false, timeoutMs = 10 * 60_000, interval = 2000 } = {}) {
    this.cancelLogin();
    const ctrl = { aborted: false };
    this.loginAbort = ctrl;
    const google = provider === 'google';
    const originalToken = this.getToken();
    if (link && (!google || !originalToken)) throw new Error('Сначала войди в аккаунт Nyao');
    if (google && !link && originalToken) throw new Error('Google можно привязать в настройках аккаунта');
    const endpoint = google ? '/auth/google/' + (link ? 'link' : 'start') : '/auth/start';
    const start = await this.request('POST', endpoint, { device: this.device, platform: this.platform });
    if (ctrl.aborted || this.getToken() !== originalToken) throw new Error('Вход отменён');
    if (google && new URL(start.url).origin !== 'https://accounts.google.com') throw new Error('Неверный адрес входа Google');
    await this.openUrl(start.url);
    const until = Date.now() + Math.min(timeoutMs, (start.expiresIn || 600) * 1000);
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, interval));
      if (ctrl.aborted || this.getToken() !== originalToken) throw new Error('Вход отменён');
      let r;
      try {
        r = google ? await this.request('POST', link ? '/auth/google/link/poll' : '/auth/google/poll', { id: start.id })
          : await this.request('GET', `/auth/poll?id=${encodeURIComponent(start.id)}`);
      } catch (e) {
        if ([400, 401, 403, 409, 410, 426].includes(e.status)) throw e;
        continue; // сеть моргнула — пробуем дальше
      }
      if (r && r.status === 'done') {
        if (ctrl.aborted || this.getToken() !== originalToken) throw new Error('Вход отменён');
        this.loginAbort = null;
        if (link) return true;
        this.setToken(r.token);
        this.user = r.user;
        writeJson(this.file('cloud-user.json'), r.user);
        this.loginAbort = null;
        return r.user;
      }
    }
    throw new Error('Время входа вышло — попробуй ещё раз');
  }

  cancelLogin() {
    if (this.loginAbort) this.loginAbort.aborted = true;
    this.loginAbort = null;
  }

  async logout() {
    this.cancelLogin();
    try {
      if (this.loggedIn) await this.request('POST', '/auth/logout');
    } catch {
      // всё равно выходим локально
    }
    this.forget();
  }

  async me() {
    const r = await this.request('GET', '/me');
    this.user = r.user;
    writeJson(this.file('cloud-user.json'), r.user);
    return r;
  }

  removeDevice(id) {
    return this.request('DELETE', `/devices/${encodeURIComponent(id)}`);
  }

  // ---------- История: локально всегда, на сервер — когда вошёл ----------
  // Legacy files have no owner. Never assign them to whichever user logs in next.
  get historyOwner() {
    return this.loggedIn && /^\d+$/.test(this.user?.id) ? String(this.user.id) : 'guest';
  }

  historyFile(kind, owner = this.historyOwner) {
    return this.file(kind + '-' + owner + '.json');
  }

  pruneHistory(keys, owner) {
    if (!keys.length) return;
    const removed = new Set(keys.map(([id, at]) => id + '@' + at));
    for (const kind of ['history', 'cloud-outbox']) {
      const file = this.historyFile(kind, owner);
      const old = readJson(file, []);
      const keep = old.filter(p => !removed.has(p.trackId + '@' + p.playedAt));
      if (keep.length !== old.length) writeJson(file, keep);
    }
    this.remoteRecent.at = 0;
  }

  async removePlay({ trackId, playedAt, owner }) {
    if (owner !== this.historyOwner || typeof trackId !== 'string' || !Number.isSafeInteger(playedAt)) throw new Error('Обнови историю');
    if (owner !== 'guest') await this.request('POST', '/history/remove', { trackId, playedAt, owner });
    this.pruneHistory([[trackId, playedAt]], owner);
  }

  history() {
    return readJson(this.historyFile('history'), []);
  }

  /**
   * История для экрана «История прослушиваний»: своя (с этого компьютера) + с сервера (все устройства, 90 дней),
   * одно и то же прослушивание не дублируем (тот же трек и точное время)
   */
  async historyAll() {
    const owner = this.historyOwner;
    let remote = [];
    if (this.loggedIn) {
      try {
        const r = await this.request('GET', '/history?days=90&limit=2000&sync=1');
        this.pruneHistory(r.removed || [], owner);
        remote = (r.plays || []).map((p) => ({ ...p, playedAt: new Date(p.playedAt).getTime() }));
      } catch { /* нет сети — только своё */ }
    }
    if (owner !== this.historyOwner) return [];
    const all = [...remote, ...this.history()].filter((p) => p && p.trackId && Number.isFinite(p.playedAt)).sort((a, b) => b.playedAt - a.playedAt);
    const out = [], seen = new Set();
    for (const p of all) {
      const key = p.trackId + '@' + p.playedAt;
      if (!seen.has(key)) out.push({ ...p, owner });
      seen.add(key);
    }
    return out.slice(0, 3000);
  }

  recordPlay({ owner, track, actual, reason, repeatOne, listened = 0, skipped = false, at = Date.now() }) {
    if (owner != null && owner !== this.historyOwner) return;
    const t = slimTrack(track);
    if (!t) return;
    const play = { repeatOne, ...(actual && track.source === 'sp' ? {
      actualId: actual.id, actualTitle: actual.title, actualArtist: actual.artist, reason
    } : {}), trackId: t.id, source: t.source, title: t.title, artist: t.artist, cover: t.cover, duration: t.duration, listened: Math.round(listened), skipped: !!skipped, playedAt: at };
    const hist = this.history();
    hist.unshift(play);
    writeJson(this.historyFile('history'), hist.slice(0, HISTORY_MAX));
    if (this.historyOwner !== 'guest') {
      const out = readJson(this.historyFile('cloud-outbox'), []);
      out.push(play);
      writeJson(this.historyFile('cloud-outbox'), out.slice(-OUTBOX_MAX));
      if (out.length >= 10) this.flush().catch(() => {});
    }
  }

  /**
   * Прослушивания из истории самого сервиса (Spotify «недавно прослушанное») — сразу на сервер,
   * для итогов. Сервер не дублирует то, что уже записал Nyao или прислало другое устройство
   */
  async importPlays(plays, owner = this.historyOwner) {
    if (owner === 'guest' || owner !== this.historyOwner) return 0;
    if (!this.loggedIn || !plays.length) return 0;
    const out = plays.map(({ track, at }) => {
      const t = slimTrack(track);
      return t && { trackId: t.id, source: t.source, title: t.title, artist: t.artist, cover: t.cover, duration: t.duration, listened: t.duration || 0, skipped: false, playedAt: at, imported: true };
    }).filter(Boolean);
    for (let i = 0; i < out.length; i += 200) await this.request('POST', '/history', { owner, plays: out.slice(i, i + 200) });
    return out.length;
  }

  async flush() {
    if (!this.loggedIn || this.flushing) return this.flushing;
    const owner = this.historyOwner;
    if (owner === 'guest') return;
    this.flushing = this.sendPlays(owner);
    try { await this.flushing; } finally { this.flushing = null; }
  }

  async sendPlays(owner) {
    const file = this.historyFile('cloud-outbox', owner);
    const out = readJson(file, []);
    if (!out.length) return;
    for (let i = 0; i < out.length; i += 200) {
      if (this.historyOwner !== owner) return;
      await this.request('POST', '/history', { owner, plays: out.slice(i, i + 200) });
    }
    // За время отправки события могли добавиться или исчезнуть.
    const sent = new Set(out.map(p => p.trackId + '@' + p.playedAt));
    writeJson(file, readJson(file, []).filter(p => !sent.has(p.trackId + '@' + p.playedAt)));
  }

  /**
   * Что недавно звучало (для волны без повторов): своя история + история всех устройств с сервера.
   * Пропущенные треки помним дольше — раз скипнул, не надо их снова подсовывать.
   */
  async recentIds({ days = 14, skippedDays = 30 } = {}) {
    const now = Date.now();
    const owner = this.historyOwner;
    const ids = new Set();
    for (const p of this.history()) {
      const age = now - p.playedAt;
      if (age < days * 86_400_000 || (p.skipped && age < skippedDays * 86_400_000)) ids.add(p.trackId);
    }
    if (this.loggedIn) {
      if (this.remoteRecent.owner !== this.historyOwner || now - this.remoteRecent.at > 5 * 60_000) {
        try {
          const r = await this.request('GET', `/history?days=${skippedDays}&limit=2000`);
          const set = new Set();
          for (const p of r.plays || []) {
            const age = now - new Date(p.playedAt).getTime();
            if (age < days * 86_400_000 || p.skipped) set.add(p.trackId);
          }
          this.remoteRecent = { owner, at: now, ids: set };
        } catch {
          // без сервера — только своя история
        }
      }
      if (owner !== this.historyOwner) return new Set();
      if (this.remoteRecent.owner === owner) for (const id of this.remoteRecent.ids) ids.add(id);
    }
    return ids;
  }

  /**
   * Самое прослушиваемое за days дней: своя история + история всех устройств с сервера.
   * Пропущенные прослушивания не считаются. → [{ track, plays, artist }] по убыванию
   */
  async top({ days = 30 } = {}) {
    const since = Date.now() - days * 86_400_000;
    const owner = this.historyOwner;
    let plays = this.history().filter((p) => p.playedAt >= since);
    if (this.loggedIn) {
      try {
        const r = await this.request('GET', `/history?days=${Math.min(365, days)}&limit=2000`);
        // на сервере уже есть всё отправленное со всех устройств; своё неотправленное (очередь) добавляем сверху
        const unsent = readJson(this.historyFile('cloud-outbox'), []).filter((p) => p.playedAt >= since);
        plays = [...(r.plays || []).map((p) => ({ ...p, playedAt: new Date(p.playedAt).getTime() })), ...unsent];
      } catch {
        // без сервера — только своя история
      }
    }
    if (owner !== this.historyOwner) return [];
    const byId = new Map();
    for (const p of plays) {
      if (p.skipped || !p.trackId) continue;
      const cur = byId.get(p.trackId) || { plays: 0, last: 0, p };
      cur.plays++;
      if (p.playedAt > cur.last) cur.last = p.playedAt;
      byId.set(p.trackId, cur);
    }
    return [...byId.values()]
      .sort((a, b) => b.plays - a.plays || b.last - a.last)
      .map(({ plays: n, p }) => ({ plays: n, track: playToTrack(p) }));
  }

  // ---------- «Сейчас играет» ----------
  /** Шлём не чаще раза в 20 секунд, но смену трека и паузу — сразу */
  async setNow({ track, position = 0, playing = false, context = '', volume = null, force = false, queue = null }) {
    if (!this.loggedIn) return;
    const t = slimTrack(track);
    const key = `${t ? t.id : '-'}|${playing}`;
    const now = Date.now();
    if (!force && !queue && key === this.lastNowKey && now - this.lastNow < 20_000) return;
    this.lastNowKey = key;
    this.lastNow = now;
    const q = queue && Array.isArray(queue.tracks) ? { ...queue, tracks: queue.tracks.map(slimTrack).filter(Boolean).slice(0, 100) } : null;
    await this.request('PUT', '/now', { track: t, position, playing, context, ...(volume != null ? { volume } : {}), ...(q ? { queue: q } : {}) });
  }

  async others() {
    if (!this.loggedIn) return [];
    const r = await this.request('GET', '/now');
    return r.devices || [];
  }

  // ---------- Синхронизируемые данные ----------
  meta() {
    return readJson(this.file('cloud-meta.json'), {});
  }
  touch(key, at = Date.now()) {
    const m = this.meta();
    m[key] = at;
    writeJson(this.file('cloud-meta.json'), m);
  }

  async pushState(key, data) {
    const at = Date.now();
    this.touch(key, at);
    if (!this.loggedIn) return;
    await this.request('PUT', `/state/${key}`, { data, updatedAt: at });
  }

  /**
   * Сверка с сервером. Для каждого ключа: где свежее, оттуда и берём.
   * handlers: { key: { get: () => локальные данные, set: (data) => записать локально } }
   */
  async syncState(handlers) {
    if (!this.loggedIn) return [];
    const remote = await this.request('GET', '/state');
    const meta = this.meta();
    const changed = [];
    for (const [key, h] of Object.entries(handlers)) {
      const r = remote[key];
      const localAt = meta[key] || 0;
      if (r && !localAt && h.merge) {
        // первый вход с этого устройства, а на сервере уже что-то есть — объединяем, ничего не теряя
        const data = h.merge(h.get(), r.data);
        h.set(data);
        const at = Date.now();
        this.touch(key, at);
        await this.request('PUT', `/state/${key}`, { data, updatedAt: at });
        changed.push(key);
      } else if (r && r.updatedAt > localAt) {
        h.set(r.data);
        this.touch(key, r.updatedAt);
        changed.push(key);
      } else if (localAt && (!r || localAt > r.updatedAt)) {
        await this.request('PUT', `/state/${key}`, { data: h.get(), updatedAt: localAt });
      } else if (!r && !localAt) {
        // первый вход с этого устройства: отдаём то, что есть
        const at = Date.now();
        this.touch(key, at);
        await this.request('PUT', `/state/${key}`, { data: h.get(), updatedAt: at });
      }
    }
    return changed;
  }
}
