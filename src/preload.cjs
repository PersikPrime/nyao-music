// Мост между окном и главным процессом: окно видит только эти функции.
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => ipcRenderer.on(channel, (_e, payload) => cb(payload));

async function call(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res || !res.ok) throw new Error((res && res.error) || 'Неизвестная ошибка');
  return res.data;
}

contextBridge.exposeInMainWorld('nyao', {
  platform: process.platform,
  win: {
    minimize: () => call('win:minimize'),
    maximize: () => call('win:maximize'),
    close: () => call('win:close'),
    onState: (cb) => ipcRenderer.on('win:state', (_e, s) => cb(s)),
    fullscreen: (on) => call('win:fullscreen', on),
    onFullscreen: (cb) => ipcRenderer.on('win:fullscreen', (_e, on) => cb(on))
  },
  coverColor: (url) => call('cover:color', url),
  dev: {
    info: () => call('dev:info'),
    goLibrespotFlag: (on) => call('dev:goLibrespotFlag', on),
    goLibrespotUse: (on) => call('dev:goLibrespotUse', on),
    librespotFlag: (on) => call('dev:librespotFlag', on),
    librespotClientId: (id) => call('dev:librespotClientId', id),
    librespotLogin: () => call('dev:librespotLogin'),
    librespotUse: (on) => call('dev:librespotUse', on),
    librespotLogout: () => call('dev:librespotLogout'),
    librespotDebug: () => call('dev:librespotDebug'),
    hotClearBad: () => call('dev:hotClearBad'),
    open: (what) => call('dev:open', what),
    ping: () => call('dev:ping'),
    offline: (on) => call('dev:offline', on),
    crash: (what) => call('dev:crash', what),
    diag: () => call('dev:diag'),
    lyricsProbe: (track) => call('dev:lyricsProbe', track)
  },
  card: {
    cover: (url) => call('card:cover', url),
    copy: (dataUrl) => call('card:copy', dataUrl),
    save: (dataUrl, name) => call('card:save', dataUrl, name)
  },
  trackDetails: (track) => call('track:details', track),
  onControl: (cb) => ipcRenderer.on('control', (_e, cmd) => cb(cmd)),
  control: { state: (s) => call('control:state', s), info: () => call('control:info') },
  addons: {
    list: () => call('addons:list'),
    toggle: (id, on, opts) => call('addons:toggle', id, on, opts),
    setValue: (id, key, value) => call('addons:setValue', id, key, value),
    logs: (id) => call('addons:logs', id),
    state: (s) => call('addons:state', s),
    menuClick: (id, itemId, track) => call('addons:menuClick', id, itemId, track),
    rescan: () => call('addons:rescan'),
    catalog: (force) => call('addons:catalog', force),
    install: (id) => call('addons:install', id),
    uninstall: (id) => call('addons:uninstall', id),
    openDev: () => call('addons:openDev'),
    onChanged: (cb) => ipcRenderer.on('addons:changed', () => cb()),
    onToast: (cb) => on('addons:toast', cb)
  },
  onair: {
    stations: () => call('onair:stations'),
    genres: () => call('onair:genres'),
    recent: (station, stream) => call('onair:recent', station, stream),
    error: () => call('onair:error')
  },
  radio: {
    start: (track) => call('radio:start', track),
    more: (ids) => call('radio:more', ids),
    feedback: (type, track, played) => call('radio:feedback', type, track, played)
  },
  lastfm: {
    status: () => call('lastfm:status'),
    connect: () => call('lastfm:connect'),
    cancel: () => call('lastfm:cancel'),
    disconnect: () => call('lastfm:disconnect')
  },
  status: {
    get: (force) => call('status:get', force),
    maintenanceAdmin: () => call('status:maintenanceAdmin'),
    onChange: (cb) => ipcRenderer.on('status', (_e, s) => cb(s))
  },
  fsvideo: { get: (artist, title, force) => call('fsvideo:get', artist, title, force) },
  flags: { get: (force) => call('flags:get', force) },
  openExternal: (url) => call('open:external', url),
  vkLog: () => call('vk:openLog'),
  // ссылки nyao:// и music.withnyao.app/share/…: приглашение, комната, профиль, трек
  deepLinks: {
    take: () => call('deeplink:take'),
    on: (fn) => on('deeplink', fn)
  },
  // Spotify: вход со своим Client ID, плеер — Web Playback SDK в скрытом окне главного процесса
  spotify: {
    status: () => call('spotify:status'),
    setClientId: (id) => call('spotify:setClientId', id),
    login: () => call('spotify:login'),
    logout: () => call('spotify:logout'),
    prewarm: (fast) => call('spotify:prewarm', !!fast),
    play: (uris, positionMs) => call('spotify:play', uris, positionMs),
    pause: () => call('spotify:pause'),
    resume: () => call('spotify:resume'),
    seek: (ms) => call('spotify:seek', ms),
    next: () => call('spotify:next'),
    volume: (v) => call('spotify:volume', v),
    modes: () => call('spotify:modes'),
    snapshot: (refresh) => call('spotify:snapshot', refresh === true),
    debug: () => call('spotify:debug'),
    onState: (fn) => on('spotify:state', fn),
    // трек Spotify играет копией из другого сервиса (нет Premium): { id, track }
    onSubstitute: (fn) => on('stream:substitute', fn)
  },
  ytLog: () => call('yt:openLog'),
  version: () => call('app:version'),
  onOutdated: (cb) => ipcRenderer.on('app:outdated', (_e, min) => cb(min)),
  updates: {
    check: () => call('update:check'),
    download: (asset) => call('update:download', asset),
    hot: (pkg) => call('update:hot', pkg),
    relaunch: () => call('update:relaunch'),
    resetHot: () => call('update:resetHot'),
    onProgress: (cb) => ipcRenderer.on('update:progress', (_e, p) => cb(p))
  },
  theme: {
    set: (v) => call('theme:set', v)
  },
  settings: {
    get: () => call('settings:get'),
    set: (patch) => call('settings:set', patch)
  },
  auth: {
    status: () => call('auth:status'),
    quick: () => call('auth:quick'),
    login: (service) => call('auth:login', service),
    setManual: (service, value) => call('auth:setManual', service, value),
    logout: (service) => call('auth:logout', service)
  },
  home: () => call('home'),
  releases: (force) => call('home:releases', !!force),
  connect: {
    devices: () => call('connect:devices'),
    cmd: (deviceId, cmd, args) => call('connect:cmd', deviceId, cmd, args)
  },
  room: {
    current: () => call('room:current'),
    create: () => call('room:create'),
    join: (code) => call('room:join', code),
    leave: (code) => call('room:leave', code),
    state: (code, st) => call('room:state', code, st),
    react: (code, emoji) => call('room:react', code, emoji)
  },
  stats: (period, year) => call('stats', period, year),
  matchPlayable: (track) => call('match:playable', track),
  transfer: {
    targets: () => call('transfer:targets'),
    start: (job) => call('transfer:start', job),
    onProgress: (fn) => on('transfer:progress', fn)
  },
  onLive: (fn) => on('live:event', fn),
  social: (method, path, body) => call('social:api', method, path, body),
  artists: { list: () => call('artists:list'), like: (a, on) => call('artists:like', a, on) },
  onSocialOpen: (fn) => on('social:open', fn),
  library: {
    playlists: () => call('library:playlists'),
    liked: () => call('library:liked'),
    likedSource: source => call('library:likedSource', source),
    tracks: (id) => call('library:tracks', id)
  },
  mix: {
    create: (title) => call('mix:create', title),
    add: (mixId, track) => call('mix:add', mixId, track),
    addMany: (mixId, tracks) => call('mix:addMany', mixId, tracks),
    remove: (mixId, trackId) => call('mix:remove', mixId, trackId),
    delete: (mixId) => call('mix:delete', mixId)
  },
  search: (q) => call('search', q),
  catalog: {
    artist: (ref) => call('catalog:artist', ref),
    album: (ref) => call('catalog:album', ref),
    artistTracks: (refs) => call('catalog:artistTracks', refs)
  },
  wave: {
    start: () => call('wave:start'),
    more: (ids) => call('wave:more', ids),
    feedback: (type, track, played) => call('wave:feedback', type, track, played),
    retune: (ids) => call('wave:retune', ids),
    stats: () => call('wave:stats')
  },
  vod: {
    module: () => call('vod:module'),
    open: (key, id) => call('vod:open', key, id),
    segment: (key, index) => call('vod:segment', key, index),
    close: key => call('vod:close', key)
  },
  plan: ids => call('stream:plan', ids),
  onStreamTiming: fn => on('stream:timing', fn),
  onPlaybackWake: fn => on('playback:wake', fn),
  prepare: (id) => call('stream:prepare', id),
  loudness: (id) => call('stream:loudness', id),
  streamError: (id) => call('stream:error', id),
  lyrics: (track, opts) => call('lyrics', track, opts),
  like: (track, on) => call('like', track, on),
  sc: {
    pending: () => call('sc:pending'),
    flush: () => call('sc:flush'),
    onSent: (cb) => ipcRenderer.on('sc:pending', (_e, r) => cb(r))
  },
  cloud: {
    status: () => call('cloud:status'),
    login: (provider) => call('cloud:login', provider),
    providers: () => call('cloud:providers'),
    googleLink: () => call('cloud:googleLink'),
    googleUnlink: () => call('cloud:googleUnlink'),
    cancel: () => call('cloud:cancel'),
    logout: () => call('cloud:logout'),
    me: () => call('cloud:me'),
    removeDevice: (id) => call('cloud:removeDevice', id),
    legacyPair: (code) => call('cloud:legacyPair', code),
    play: (p) => call('cloud:play', p),
    now: (info) => call('cloud:now', info),
    others: () => call('cloud:others'),
    history: () => call('cloud:history'),
    flush: () => call('cloud:flush'),
    removePlay: p => call('cloud:removePlay', p),
    historyAll: () => call('cloud:historyAll'),
    top: (opts) => call('cloud:top', opts),
    sync: () => call('cloud:sync'),
    onChanged: (cb) => ipcRenderer.on('cloud:changed', (_e, keys) => cb(keys))
  },
  rpc: {
    update: (info) => call('rpc:update', info),
    status: () => call('rpc:status')
  }
});
