// Связка плеера Nyao ↔ устройство Spotify на ПК (тот же принцип, что SpotifySync.kt на Android).
// В <audio> трек Spotify — тишина той же длины: очередь, переходы, перемотка, медиаклавиши и трей
// работают как у остальных сервисов, а здесь всё повторяется на устройстве Spotify,
// и позиция <audio> подстраивается под настоящую позицию Spotify.

import { spMode } from './sp-mode.js';

// трек Spotify, который играет сам Spotify (а не копия из другого сервиса)
// (копии существуют только пока fallback включён — app.js держит это правило)
const isSp = (t) => !!t && t.source === 'sp' && !spMode.fallback;

export class SpotifySync {
  constructor(player, api, { onMessage, onBackendChange } = {}) {
    this.player = player;
    this.api = api;
    this.msg = onMessage || (() => {});
    this.onBackendChange = onBackendChange || (() => {});
    this.loaded = null; // id трека, который Spotify должен играть
    this.confirmed = false; // Spotify сообщил, что играет наш трек
    this.lastCommand = 0;
    this.spList = []; // треки, отданные Spotify одним списком (он подгружает следующие заранее)
    this.startPos = 0; // откуда начинать: пока Spotify грузит, ползунок стоит здесь
    this.autoWaitUntil = 0;
    this.snap = null;
    this.status = { state: 'idle' };
    this.modesSet = false;
    this.starting = 0;
    this.pendingSince = 0;
    this.disruption = null;
    this.internalSeek = null;
    this.pendingSeek = null;
    this.startProbe = null;
    this.recovering = false;
    this.pausedAt = 0;
    this.durationTrack = null;
    this.ending = null;
  }

  start() {
    if (!this.api) return;
    const p = this.player;
    p.addEventListener('track', () => this.onTrack());
    p.addEventListener('repeat', () => {
      // Changing mode does not reload the HTML audio element.
      if (p.repeat !== 'one' || !isSp(p.current) || this.loaded !== p.current.srcId ||
          this.spList.length < 2 || this.audio.paused) return;
      this.restartCurrent(this.displayPosition() * 1000);
    });
    p.audio.addEventListener('play', () => this.reconcile());
    p.audio.addEventListener('pause', () => {
      if (this.audio.paused) this.pausedAt = Date.now();
      this.reconcile();
    });
    p.audio.addEventListener('ended', () => {
      // Player rewinds its silent clock. Restart the actual URI too.
      if (isSp(p.current) && p.repeat === 'one') this.restartCurrent(0);
    });
    p.audio.addEventListener('seeked', () => this.onSeeked());
    p.audio.addEventListener('volumechange', () => {
      if (this.loaded) this.api.volume(p.audio.muted ? 0 : p.audio.volume).catch(() => {});
    });
    this.api.onState((st) => {
      if (st.status) p.spotifyReady = st.status.state === 'ready';
      if (st.switchedToSdk) {
        this.resetBackend();
        this.audio.pause();
        this.msg(st.message);
        Promise.resolve().then(() => this.onBackendChange()).catch(() => {});
        return;
      }
      if (st.status) this.status = st.status;
      if ('snapshot' in st) this.snap = st.snapshot;
      if (st.snapshot && isSp(p.current) && !this.audio.paused && this.loaded === p.current.srcId) {
        p.performance?.spotify(this.loaded, st.snapshot);
        if (!this.confirmed && !st.snapshot.loading && !st.snapshot.paused &&
            this.isTrack(st.snapshot, this.loaded) && st.snapshot.at >= this.pendingSince) this.tick();
      }
      if (st.snapshot && !st.snapshot.paused && !isSp(p.current) && !this.muting) {
        this.muting = true;
        Promise.resolve().then(() => !isSp(p.current) && this.api.pause())
          .catch(() => {}).finally(() => { this.muting = false; });
      }
      if (st.error && isSp(p.current)) {
        const kind = st.error.kind;
        if (kind === 'auth' || kind === 'playback') {
          if (!this.loaded || this.audio.paused || this.loaded !== p.current.srcId) return;
          if (!this.recovering) {
            this.recovering = true;
            this.restartCurrent(this.confirmed ? this.audio.currentTime * 1000 : this.startPos);
            return;
          }
        }
        p.performance?.finish('error');
        // нет Premium или плеер не запустился — дальше треки Spotify играют копиями из других сервисов
        if (st.error.kind === 'account' || st.error.kind === 'init') {
          this.toCopy(st.error.kind === 'account' ? 'Spotify без Premium — играю те же треки из других сервисов' : 'Плеер Spotify не запустился — играю те же треки из других сервисов', st.error.kind);
          return;
        }
        this.msg(st.error.message);
        if (['auth', 'engine', 'playback'].includes(kind)) this.stopSp();
      }
    });
    setInterval(() => {
      try {
        this.tick();
      } catch {
        // сверка не критична
      }
    }, 500);
    // плеер Spotify запускаем заранее — первый трек не ждёт загрузки SDK
    this.prewarm(false);
  }

  prewarm(fast = this.player.options?.fast) {
    if (!this.api?.prewarm || this.warming) return;
    this.warming = this.api.prewarm(fast).catch(() => {}).finally(() => { this.warming = null; });
  }

  get audio() {
    return this.player.audio;
  }

  isTrack(snap, id) {
    return !!snap && (snap.uri === `spotify:track:${id}` || snap.linked === `spotify:track:${id}`);
  }

  duration() {
    const cur = this.player.current;
    if (isSp(cur)) {
      if (cur === this.durationTrack) return this.sdkDuration;
      if (!cur.duration) return 0;
    }
    return this.audio.duration;
  }

  displayPosition() {
    const cur = this.player.current;
    if (isSp(cur) && cur.srcId === this.loaded && !this.confirmed) return this.startPos / 1000;
    if (isSp(cur) && cur.srcId === this.loaded && this.disruption) return this.disruption.position;
    return this.audio.currentTime || 0;
  }

  alignAudio(ms) {
    this.internalSeek = { token: this.starting, ms };
    this.audio.currentTime = ms / 1000;
  }

  posNow(snap) {
    if (!snap) return 0;
    if (snap.paused) return snap.position;
    const p = snap.position + (Date.now() - snap.at);
    return snap.duration > 0 ? Math.min(p, snap.duration) : p;
  }

  /** Текущий трек и идущие за ним подряд треки Spotify, до 20 */
  upcoming() {
    if (spMode.go || this.player.repeat === 'one') return [this.player.current.srcId];
    const q = this.player.queue;
    const out = [];
    for (let i = this.player.index; i >= 0 && i < q.length && out.length < 20; i++) {
      if (!isSp(q[i])) break;
      out.push(q[i].srcId);
    }
    return out;
  }

  command(fn) {
    this.lastCommand = Date.now();
    const token = this.starting;
    Promise.resolve().then(() => {
      if (token === this.starting) return fn();
    }).catch(() => {});
  }

  resetBackend() {
    this.player.confirmedSpotify = null;
    this.resumeAt = { id: this.player.current?.srcId, position: this.audio.currentTime * 1000 };
    this.loaded = null; this.confirmed = false; this.starting++;
    this.disruption = null; this.pendingSeek = null; this.internalSeek = null;
    this.snap = null; this.spList = []; this.modesSet = false; this.autoWaitUntil = 0;
  }

  restartCurrent(position) {
    const modesSet = this.modesSet;
    this.resetBackend();
    this.modesSet = modesSet && this.status.state === 'ready';
    this.resumeAt.position = position;
    this.reconcile();
  }

  onTrack() {
    this.ending = null;
    this.durationTrack = null;
    this.pausedAt = 0;
    this.recovering = false;
    const cur = this.player.current;
    // тот же трек заново (повтор, дважды подряд) — включаем в Spotify с начала
    if (isSp(cur) && this.loaded === cur.srcId) this.loaded = null;
    this.reconcile(true);
  }

  onSeeked() {
    const cur = this.player.current;
    if (!isSp(cur)) return;
    if (this.audio.paused && this.resumeAt?.id === cur.srcId) {
      this.resumeAt.position = this.audio.currentTime * 1000;
    }
    if (cur.srcId !== this.loaded) return;
    const ms = this.audio.currentTime * 1000;
    const alignment = this.internalSeek;
    this.internalSeek = null;
    if (alignment?.token === this.starting && Math.abs(alignment.ms - ms) < 100) return;
    if (!this.confirmed) {
      this.pendingSeek = ms;
      // перемотали, пока Spotify грузится — начнём с нового места
      this.startPos = ms;
      return;
    }
    // свою подстройку под позицию Spotify обратно в Spotify не шлём

    this.command(() => this.api.seek(ms));
  }

  reconcile(fromTrack = false) {
    const cur = this.player.current;
    const auto = fromTrack && this.player.lastAuto;
    if (fromTrack) this.player.lastAuto = false;
    if (!isSp(cur)) {
      this.resumeAt = null;
      if (this.loaded) {
        this.loaded = null;
        this.starting++;
        this.command(() => this.api.pause());
      }
      return;
    }
    const id = cur.srcId;
    const wantPlay = !this.audio.paused;
    if (!wantPlay) {
      // на паузе: глушим Spotify; если трек сменили на паузе — включим его, когда нажмут «играть»
      if (this.loaded) {
        if (!this.confirmed || this.loaded !== id) {
          const position = this.startPos;
          const same = this.loaded === id;
          this.resetBackend();
          this.resumeAt = same ? { id, position } : null;
          if (same) this.alignAudio(position);
        }
        this.command(() => this.api.pause());
      }
      return;
    }
    const stale = this.pausedAt && Date.now() - this.pausedAt >= 60_000;
    this.pausedAt = 0;
    if (this.loaded === id && (stale || (this.player.repeat === 'one' && this.spList.length > 1))) {
      this.resetBackend();
      this.recovering = false;
    }
    if (this.loaded === id) {
      if (this.confirmed) {
        const owner = this.starting;
        const position = this.audio.currentTime * 1000;
        this.command(async () => {
          if (this.audio.paused || !isSp(this.player.current)) return;
          try { await this.api.resume(); }
          catch {
            if (owner === this.starting && !this.audio.paused && this.loaded === id) {
              this.restartCurrent(position);
            }
          }
        });
      }
      return;
    }
    this.player.performance?.mark('command');
    const prev = this.loaded;
    const snap = this.snap;
    // Spotify сам уже перешёл на этот трек по общему списку
    if (this.player.repeat !== 'one' && prev && this.spList.includes(id) && this.isTrack(snap, id) && !snap.paused) {
      this.loaded = id;
      this.confirmed = true;
      this.player.confirmedSpotify = id;
      this.starting++;
      this.disruption = null;
      this.alignAudio(this.posNow(snap));
      return;
    }
    // следующий по списку: Spotify его уже подгрузил
    const pi = prev ? this.spList.indexOf(prev) : -1;
    if (this.player.repeat !== 'one' && prev && this.confirmed && pi >= 0 && this.spList[pi + 1] === id && this.audio.currentTime < 1.5) {
      this.loaded = id;
      this.confirmed = false;
      this.pendingSeek = null;
      this.disruption = null;
      this.starting++;
      this.pendingSince = Date.now();
      this.startPos = 0;
      if (auto) this.autoWaitUntil = Date.now() + 3000; // доиграл сам — Spotify перейдёт без команды
      else this.command(() => this.api.next());
      return;
    }
    this.autoWaitUntil = 0;
    this.pendingSeek = null;
    this.disruption = null;
    this.loaded = id;
    this.confirmed = false;
    this.pendingSince = Date.now();
    this.startPos = this.resumeAt?.id === id ? this.resumeAt.position : this.audio.currentTime * 1000;
    this.resumeAt = null;
    this.spList = this.upcoming();
    if (!this.spList.length) this.spList = [id];
    const uris = this.spList.map((x) => `spotify:track:${x}`);
    const token = ++this.starting;
    this.lastCommand = Date.now();
    const seq = this.player.performance?.seq;
    this.api.play(uris, this.startPos).then(result => {
      if (token === this.starting) this.player.performance?.network(seq, { api: result?.apiMs });
      if (this.player.options?.fast && token === this.starting && !this.confirmed && !spMode.native && !spMode.go) {
        setTimeout(() => {
          if (token === this.starting && !this.confirmed && !this.audio.paused && this.loaded === id) this.probeStartup(id, true);
        }, 240);
      }
      // пока шёл запрос, трек успели пропустить — Spotify не должен заиграть поверх
      if (token !== this.starting || this.loaded !== id) {
        // A stale play completion must not pause a newer Spotify request.
        if (!isSp(this.player.current) || this.audio.paused) this.api.pause().catch(() => {});
      }
      else if (this.audio.paused) this.api.pause().catch(() => {});
      else this.api.volume(this.audio.muted ? 0 : this.audio.volume).catch(() => {});
    }).catch((e) => {
      if (token !== this.starting || this.loaded !== id) return;
      this.player.performance?.finish('error');
      this.loaded = null;
      this.msg(e.message || 'Spotify не включил трек');
      this.stopSp();
    });
  }

  tick() {
    const cur = this.player.current;
    const snap = this.snap;
    const now = Date.now();
    const id = this.loaded;
    if (!isSp(cur) || !id || cur.srcId !== id) {
      // в Nyao сейчас не трек Spotify, а Spotify играет (догрузился уже пропущенный) — глушим
      if (snap && !snap.paused && now - this.lastCommand > 800 && this.status.state === 'ready') this.command(() => this.api.pause());
      return;
    }
    const playing = !this.audio.paused;
    if (!this.confirmed && playing && now - this.pendingSince > 45_000) {
      this.msg('Spotify не подтвердил запуск — нажми «играть», чтобы повторить');
      this.stopSp();
      return;
    }
    const matches = this.isTrack(snap, id);
    if (matches && !snap.loading && snap.duration > 0 && snap.at >= this.pendingSince) {
      this.durationTrack = cur;
      this.sdkDuration = snap.duration / 1000;
    }
    // A missing catalog duration gives the silent WAV a 600s fallback.
    if (playing && this.confirmed && !cur.duration && this.durationTrack === cur &&
        this.sdkDuration < this.audio.duration && this.audio.currentTime >= this.sdkDuration) {
      if (this.player.repeat === 'one') {
        this.player.reportLeave?.(false);
        this.player.startedAt = now;
        this.player.playOwner = this.player.historyOwner?.();
        this.restartCurrent(0);
        this.alignAudio(0);
      } else if (this.ending !== cur) {
        this.ending = cur;
        this.player.next(false);
      }
      return;
    }
    if (matches && !snap.loading && !snap.paused && (this.confirmed || snap.at >= this.pendingSince)) {
      if (playing) this.player.performance?.spotify(id, snap);
      this.disruption = null;
      // A late state for the old play can arrive between two errors.
      if (now - this.pendingSince > 5000) this.recovering = false;
      if (!this.confirmed) {
        this.confirmed = true;
        this.player.confirmedSpotify = id;
        const target = this.pendingSeek;
        this.pendingSeek = null;
        this.alignAudio(target ?? this.posNow(snap));
        if (target != null) this.command(() => this.api.seek(target));
        if (!this.modesSet) {
          this.modesSet = true;
          this.api.modes().catch(() => {});
        }
      }
      if (!playing) {
        if (now - this.lastCommand > 1000) this.command(() => this.api.pause());
      } else {
        // только по свежему состоянию: после перемотки Spotify сообщает новое место не сразу
        if (snap.at > this.lastCommand) {
          const d = this.posNow(snap) - this.audio.currentTime * 1000;
          if (Math.abs(d) > 1500) this.alignAudio(this.posNow(snap));
        }
      }
    } else if (!this.confirmed) {
      this.holdStart();
      if (playing && now - this.pendingSince > 1800) this.probeStartup(id);
      if (this.autoWaitUntil && now > this.autoWaitUntil) {
        this.autoWaitUntil = 0;
        this.loaded = null;
        this.reconcile();
      }
    } else if (playing && now - this.lastCommand > 2500) {
      // SDK may briefly emit null, paused or an old URI while buffering.
      const next = this.spList[this.spList.indexOf(id) + 1];
      if (this.player.repeat === 'one' && snap && !matches && !snap.paused && !snap.loading) {
        this.checkDisruption(id, true);
        return;
      }
      if ((next && this.isTrack(snap, next)) ||
          (matches && snap.duration > 0 && snap.duration - snap.position < 1500)) return;
      this.checkDisruption(id);
    }
  }

  probeStartup(id, early = false) {
    const token = this.starting;
    if (this.startProbe?.token === token) return;
    this.startProbe = { token };
    Promise.resolve().then(() => this.api.snapshot?.(true)).then(result => {
      if (token !== this.starting || this.confirmed || this.loaded !== id || this.audio.paused) return;
      const snap = result?.verified && result.snapshot;
      if (this.isTrack(snap, id) && !snap.paused && !snap.loading && snap.at >= this.pendingSince && snap.position > 0) {
        this.snap = snap;
        this.tick();
      }
    }).catch(() => {}).finally(() => {
      // An inconclusive fast check must not suppress the normal delayed recovery probe.
      if (early && this.startProbe?.token === token) this.startProbe = null;
    });
  }

  checkDisruption(id, immediate = false) {
    if (!this.disruption) this.disruption = { token: this.starting, at: Date.now(), position: this.audio.currentTime || 0 };
    const check = this.disruption;
    if (check.pending || (!immediate && Date.now() - check.at < 1800)) return;
    check.pending = true;
    const command = this.lastCommand;
    // Confirm with a fresh SDK query; the event that triggered this check can be stale.
    Promise.resolve().then(() => this.api.snapshot?.(true)).then(result => {
      if (this.disruption !== check || check.token !== this.starting || this.loaded !== id ||
          this.lastCommand !== command || this.audio.paused) return;
      if (!result?.verified) return;
      const snap = result.snapshot;
      if (snap?.loading) return;
      this.snap = snap;
      if (this.isTrack(snap, id) && !snap.paused) {
        this.disruption = null;
        this.alignAudio(this.posNow(snap));
        return;
      }

      if (!snap || !this.isTrack(snap, id)) {
        if (snap && !snap.paused && this.player.repeat === 'one') {
          this.restartCurrent(0);
          return;
        }
        const next = this.spList[this.spList.indexOf(id) + 1];
        if (next && this.isTrack(snap, next)) { this.disruption = null; return; }
        // Keep the queue and position; don't pause another track/device.
        this.loaded = null;
        this.confirmed = false;
        this.disruption = null;
        this.snap = null;
        this.alignAudio(check.position * 1000);
        this.audio.pause();
        this.msg('Spotify перестал отдавать звук — нажми «Играть», чтобы продолжить');
      } else if (!(snap.duration > 0 && snap.duration - snap.position < 1500)) {
        this.alignAudio(snap.position);
        this.audio.pause();
      }
    }).catch(() => {}).finally(() => { check.pending = false; check.at = Date.now(); });
  }

  /** Keep the silent clock from consuming the queue during a long startup. */
  holdStart() {
    const duration = this.audio.duration;
    if (!this.audio.paused && Number.isFinite(duration) && this.audio.currentTime > duration - 1 &&
        this.audio.currentTime * 1000 > this.startPos + 800) this.alignAudio(this.startPos);
  }

  /** Переключить текущий трек Spotify на копию из другого сервиса, с того же места */
  toCopy(note, kind) {
    spMode.reason = kind === 'account' ? 'premium' : 'unavailable';
    spMode.fallback = true;
    this.loaded = null;
    this.confirmed = false;
    this.starting++;
    this.command(() => this.api.pause());
    if (note) this.msg(note);
    if (this.player.current) this.player.reload();
  }

  stopSp() {
    this.loaded = null;
    this.confirmed = false;
    this.recovering = false;
    this.starting++;
    this.audio.pause();
    this.command(() => this.api.pause());
  }
}
