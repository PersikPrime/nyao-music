import { GoogleOIDC } from './google.js';
// Точка входа сервера. Настройки — из переменных окружения (их кладёт деплой из секретов GitHub).
import http from 'node:http';
import { createPool, migrate } from './db.js';
import { TelegramOIDC } from './telegram.js';
import { ReleaseMirror } from './mirror.js';
import { createApp } from './app.js';
import { YaCatalog } from './catalog-ya.js';
import { StatusFile } from './status.js';
import { FcmPush, parseServiceAccount } from './push.js';
import { LogBuffer } from './logbuf.js';
import { GitHub } from './github.js';
import { parseAdminIds } from './admin.js';
import tls from 'node:tls';
import { imageProxy, proxied, proxyable } from './img-proxy.js';
import { waveMixer } from './wave-mix.js';
import { moodTagger } from './wave-mood.js';

// Провайдер в РФ режет исходящий TLS с постквантовым обменом ключами (X25519MLKEM768), который OpenSSL 3.5
// включает по умолчанию: соединение с ретранслятором Telegram на Cloudflare просто висит. Обычные кривые проходят.
// Входящие соединения обслуживает Caddy — его это не касается. Свой список — TLS_CURVES.
tls.DEFAULT_ECDH_CURVE = process.env.TLS_CURVES || 'X25519:prime256v1:secp384r1';

// последние строки лога — для Nyao Automator (GET /admin/logs)
const logs = new LogBuffer(5000).hook(console);

const env = process.env;
// PUBLIC_URL — адрес, на который Telegram возвращает после входа и откуда раздаются файлы обновлений
const PUBLIC_URL = env.PUBLIC_URL || 'https://api.nmusic.bixtl.cc';
// WEB_URL — сайт и ссылки «Поделиться» (music.withnyao.app/share/…)
const WEB_URL = (env.WEB_URL || 'https://music.withnyao.app').replace(/\/$/, '');
const WEB_HOSTS = String(env.WEB_HOSTS || new URL(WEB_URL).host).split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
// отпечатки SHA-256 ключа подписи APK — для Android App Links (ссылки открывают приложение сразу)
const ANDROID_CERTS = String(env.ANDROID_CERT_SHA256 || '').split(',').map((h) => h.trim().toUpperCase()).filter((h) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(h));

// тексты песен: сайт и публичный API (у API свой домен), админы — Telegram ID через запятую
const hosts = (v, d) => String(v || d).split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
const LYRICS_HOSTS = hosts(env.LYRICS_HOSTS, 'lyrics.withnyao.app');
const LYRICS_API_HOSTS = hosts(env.LYRICS_API_HOSTS, 'api.corrode5-15.withnyao.app');
// Telegram ID разработчиков: раздел «Разработчик» в приложениях
const DEV_IDS = String(env.DEV_IDS || '').split(',').map((x) => x.trim()).filter((x) => /^\d{3,20}$/.test(x));
// Nyao Automator: роли «tgId:роль» через запятую (ADMIN_IDS); без них владельцы — DEV_IDS
const ADMIN_IDS = parseAdminIds(env.ADMIN_IDS, String(env.DEV_IDS || '').split(',').map((x) => x.trim()));
const LYRICS_ADMINS = String(env.LYRICS_ADMINS || '').split(',').map((x) => x.trim()).filter((x) => /^\d{3,20}$/.test(x));

const pool = createPool(env.DATABASE_URL);
for (let i = 0; ; i++) {
  try {
    await migrate(pool);
    break;
  } catch (e) {
    // Postgres в соседнем контейнере может стартовать дольше нас
    if (i > 30) throw e;
    console.log(`[db] жду базу: ${e.message}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

const google = new GoogleOIDC({
  clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET,
  redirectUri: 'https://api.music.withnyao.app/auth/google/callback',
});
const tg = new TelegramOIDC({ clientId: env.TG_CLIENT_ID, clientSecret: env.TG_CLIENT_SECRET, redirectUri: `${PUBLIC_URL}/auth/telegram/callback`, relay: env.TG_RELAY, relayIps: String(env.TG_RELAY_IPS || '').split(',').map((x) => x.trim()).filter(Boolean) });
if (env.TG_RELAY) console.log(`[auth] Telegram через ретранслятор ${env.TG_RELAY}`);
// прогрев: находим рабочий адрес ретранслятора и ключи Telegram заранее, чтобы первый вход не ждал перебора
if (env.TG_RELAY) {
  const warm = () => tg.jwks().then(() => console.log(`[auth] ретранслятор отвечает${tg.goodIp ? ` через ${tg.goodIp}` : ''}`)).catch((e) => console.log(`[auth] ретранслятор: ${e.message}`));
  warm();
  setInterval(warm, 50 * 60_000).unref();
}
if (!tg.configured) console.warn('[auth] TG_CLIENT_ID / TG_CLIENT_SECRET не заданы — вход через Telegram выключен');

const mirror = new ReleaseMirror({ repo: env.GITHUB_REPO || 'PersikPrime/nyao-music', dir: env.MIRROR_DIR || '/data/releases', publicUrl: PUBLIC_URL });
mirror.sync();
setInterval(() => mirror.sync(), 3 * 60_000);

// MIN_BUILD — минимальная разрешённая сборка (задаётся переменной репозитория NYAO_MIN_BUILD)
const minBuild = Number(env.MIN_BUILD) || 0;
if (minBuild) console.log(`[nyao] минимальная сборка: ${minBuild}`);
const status = new StatusFile(env.STATUS_FILE || '/data/status/status.json');
const fcm = parseServiceAccount(env.FCM_SERVICE_ACCOUNT);
const push = fcm ? new FcmPush(fcm) : null;
console.log(push ? `[push] Firebase: ${fcm.project_id}` : '[push] FCM_SERVICE_ACCOUNT не задан — push выключены');
// GitHub от имени сервера: сборки, заметки к релизам, операции и релизы Automator. Токен — только здесь
const github = new GitHub({ token: env.GH_ADMIN_TOKEN || '', repo: env.GITHUB_REPO || 'PersikPrime/nyao-music', automatorRepo: env.AUTOMATOR_REPO || 'PersikPrime/automator', log: console.log });
console.log(github.configured ? '[admin] GitHub настроен' : '[admin] GH_ADMIN_TOKEN не задан — сборки и заметки из Automator недоступны');
console.log(`[admin] админов Automator: ${ADMIN_IDS.size}`);
// картинки через сервер (в РФ без VPN многие CDN не открываются): ретранслятор, потом напрямую, кэш на диске
const images = imageProxy({ dataDir: env.DATA_DIR || '/data', relay: env.TG_RELAY || '', log: console.log });
// аватарки Telegram, сохранённые раньше прямыми ссылками, — тоже через сервер
try {
  const { rows } = await pool.query("SELECT id, picture FROM users WHERE picture LIKE 'https://%' AND picture NOT LIKE $1", [`${PUBLIC_URL}/img?%`]);
  let n = 0;
  for (const r of rows) {
    if (!proxyable(r.picture)) continue;
    await pool.query('UPDATE users SET picture = $2 WHERE id = $1', [r.id, proxied(PUBLIC_URL, r.picture)]);
    n++;
  }
  if (n) console.log(`[img] аватарок через сервер: ${n}`);
} catch (e) {
  console.log(`[img] аватарки: ${e.message}`);
}
const app = createApp({ db: pool, tg, google, mirror, minBuild, status, push, publicUrl: PUBLIC_URL, webUrl: WEB_URL, webHosts: WEB_HOSTS, androidCerts: ANDROID_CERTS, lyricsHosts: LYRICS_HOSTS, lyricsApiHosts: LYRICS_API_HOSTS, lyricsAdmins: LYRICS_ADMINS, devIds: DEV_IDS, yaCatalog: new YaCatalog({ log: console.log }), adminIds: ADMIN_IDS, github, logs, dataDir: env.DATA_DIR || '/data', images, waveMix: waveMixer({ lastfmKey: env.LASTFM_KEY || '', log: console.log }), waveMood: moodTagger({ lastfmKey: env.LASTFM_KEY || '', log: console.log }) });
await app.admin.init();
setInterval(() => app.admin.tick(), 30_000).unref();
const server = http.createServer(app);
server.listen(Number(env.PORT) || 8080, () => console.log(`[nyao] сервер слушает :${server.address().port}`));

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close();
    pool.end().finally(() => process.exit(0));
  });
}
