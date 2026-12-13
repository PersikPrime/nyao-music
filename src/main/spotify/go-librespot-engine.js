// Attach to a user-managed daemon. Never request its token or forward its logs.
const TRACK = /^spotify:track:[A-Za-z0-9]{22}$/;
const ORIGIN = 'http://127.0.0.1:3678';
const ms = value => Math.max(0, Math.min(172800000, Math.round(Number(value) || 0)));

export class GoLibrespotEngine {
  constructor({ allowed, account, onChange, fetchFn = fetch }) {
    Object.assign(this, { allowed, account, onChange, fetchFn });
    this.status = { state: 'idle' };
    this.snapshot = null;
    this.serial = Promise.resolve();
    this.epoch = 0;
    this.uri = null;
    this.username = null;
  }

  get started() { return !!this.timer; }

  async request(path, body) {
    let response;
    try {
      response = await this.fetchFn(ORIGIN + path, {
        method: body === undefined ? 'GET' : 'POST',
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
        redirect: 'error', signal: AbortSignal.timeout(3500),
      });
    } catch { throw new Error('Запусти go-librespot с локальным API на порту 3678'); }
    if (!response.ok) throw new Error('go-librespot отклонил команду (HTTP ' + response.status + ')');
    if (path !== '/status' || response.status === 204) return null;
    try { return await response.json(); }
    catch { throw new Error('Локальный API go-librespot вернул неизвестный ответ'); }
  }

  async awaitReady() {
    const epoch = this.epoch;
    if (!this.allowed()) throw new Error('Подключение go-librespot сейчас недоступно');
    if (this.started) return 'go-librespot';
    const [state, account] = await Promise.all([this.request('/status'), this.account()]);
    if (epoch !== this.epoch || !this.allowed()) throw new Error('Подключение go-librespot отменено');
    if (!state?.username || !state.device_id) throw new Error('Сначала войди в Spotify в go-librespot');
    if (!account?.uid || state.username !== account.uid) throw new Error('В go-librespot и Nyao нужны одинаковые аккаунты Spotify');
    if (!this.started) {
      this.username = state.username;
      this.volumeSteps = Math.max(1, Number(state.volume_steps) || 100);
      this.status = { state: 'ready', deviceId: 'go-librespot' };
      this.timer = setInterval(() => this.tick(), 650);
      this.timer.unref();
      this.publish();
    }
    return 'go-librespot';
  }

  publish(extra = {}) { this.onChange({ status: this.status, snapshot: this.snapshot, ...extra }); }

  enqueue(action) {
    const epoch = this.epoch;
    const run = this.serial.then(() => {
      if (epoch !== this.epoch || !this.allowed()) throw new Error('Команда go-librespot отменена');
      return action();
    });
    this.serial = run.catch(() => {});
    return run;
  }

  async current() {
    const state = await this.request('/status');
    if (state?.username !== this.username) throw new Error('Сессия go-librespot изменилась — подключись заново');
    return state;
  }

  async tick() {
    if (!this.allowed() || !this.uri || this.polling) return;
    const epoch = this.epoch, uri = this.uri;
    this.polling = true;
    try {
      const state = await this.current();
      if (epoch !== this.epoch || uri !== this.uri) return;
      const t = state.track;
      if (state.stopped && this.snapshot?.uri === uri && this.snapshot.duration - this.snapshot.position < 2000) {
        // Let Nyao's own audio clock finish this queue item.
        return;
      }
      this.snapshot = t && TRACK.test(t.uri) && !state.stopped
        ? { uri: t.uri, paused: !!(state.paused || state.buffering), position: ms(t.position), duration: ms(t.duration), at: Date.now() }
        : null;
      this.publish();
    } catch (error) {
      if (epoch !== this.epoch || uri !== this.uri) return;
      this.release();
      this.status = { state: 'failed' };
      this.publish({ error: { kind: 'engine', message: error.message } });
    } finally { this.polling = false; }
  }

  async playUris(uris, position = 0) {
    const uri = Array.isArray(uris) ? uris[0] : null;
    if (!TRACK.test(uri)) throw new Error('Неверная ссылка на трек Spotify');
    await this.awaitReady();
    const epoch = this.epoch;
    return this.enqueue(async () => {
      await this.current();
      if (epoch !== this.epoch || !this.allowed() || !this.started) throw new Error('Команда go-librespot отменена');
      this.uri = uri; this.snapshot = null;
      await this.request('/player/play', { uri, position: ms(position) });
    });
  }

  control(path, body = {}) {
    if (!this.started || !this.uri) return Promise.resolve();
    const epoch = this.epoch;
    return this.enqueue(async () => {
      const state = await this.current();
      if (epoch === this.epoch && this.allowed() && this.started && state.track?.uri === this.uri) await this.request(path, body);
    });
  }
  pause() { return this.control('/player/pause'); }
  resume() { return this.control('/player/resume'); }
  seek(position) { return this.control('/player/seek', { position: ms(position) }); }
  setVolume(v) { return this.control('/player/volume', { volume: Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * this.volumeSteps) }); }
  nextTrack() { return Promise.resolve(); } // Nyao owns the queue and starts each URI.
  ensureModes() { return Promise.resolve(); } // Dedicated daemon; configure disable_autoplay.
  debugText() { return 'go-librespot · ' + this.status.state; }

  release() {
    clearInterval(this.timer);
    this.timer = null;
    this.epoch++;
    const uri = this.uri, username = this.username;
    this.uri = null; this.username = null;
    if (uri) this.serial = this.serial.then(async () => {
      const state = await this.request('/status');
      if (state?.username === username && state.track?.uri === uri) await this.request('/player/pause', {});
    }).catch(() => {});
    this.snapshot = null;
    this.status = { state: 'idle' };
  }
}
