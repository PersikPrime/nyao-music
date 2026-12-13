// Настройки (обычный JSON) и секреты (токен Яндекса, cookies Google),
// зашифрованные через safeStorage — на Windows это DPAPI текущего пользователя.
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_SETTINGS = {
  volume: 0.8,
  experimentalLibrespot: false,
  experimentalGoLibrespot: false,
  goLibrespotActive: false,
  librespotActive: false,
  ytmShare: 30,          // доля треков YouTube Music в «Моей волне», %
  waveFresh: 60,         // свежесть волны: 0 — всё время одинаково, 100 — почти только недавние лайки
  waveDiversity: 'any', // any | favorite | discover | popular
  waveMood: null,        // null | active | fun | calm | sad
  waveNyao: true,        // своя волна Nyao (бета, nightly): похожее с сервера для всех сервисов
  autoplay: true,
  quality: 'high',
  sourcePref: 'auto',
  discordRpc: true,      // статус в Discord включён сразу — приложение nyao.Music встроено
  onboarded: false,
  layout: null,          // 'player' | 'wave'; null — ещё не выбран (предложим выбрать при запуске)
  splitLiked: false,     // «Мне нравится» отдельно по сервисам
  waveTab: false,        // вкладка «Моя волна» в меню в режиме «Плеер»
  radioTab: true,        // вкладка «Радио» (эфир Яндекс Радио) в меню
  radioFavs: [],         // «Мои станции»: slug станций Яндекс Радио
  eq: null,              // эквалайзер { on, preset, gains[10] }; null — выключен
  normalize: false,      // выравнивать громкость треков (по данным Яндекса и YouTube)
  fade: 0,               // плавные переходы между треками, секунд (0 — выкл)
  fsAutoHide: false,
  spotlightShare: false, // Red: отправлять счётчики теневого Spotlight (без треков) — только по согласию
  fsVideo: true,         // «Видео в полном экране» (пока только Red): ролик из Автоматора вместо обложки
  accent: 'lavender',     // акцентный цвет: lavender | coral | mint | sun | cover     // полноэкранный режим: прятать кнопки, если мышь не двигается
  startVolume: 'last', // громкость при запуске: 'last' или 0..1
  nightCap: false, nightCapLevel: 0.4, // с 23 до 7 не громче
  rememberLong: true, // место в треках длиннее 15 минут
  continueSimilar: true, // список доиграл — продолжать похожим (радио по последнему треку)
  searchPlay: 'similar', // трек из поиска: 'similar' — дальше похожее, 'list' — остальные результаты
  controlServer: false, // пульт для других программ на этом ПК (мод Nyao MinePlay)
  globalKeys: true,      // сочетания Ctrl+Alt+… работают, даже когда окно свёрнуто
  closeToTray: false     // крестик прячет окно в трей, музыка играет дальше
};

function dataPath(name) {
  return path.join(app.getPath('userData'), name);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export const settings = {
  get() {
    const saved = readJson(dataPath('settings.json'), {});
    // 0.4: раньше статус Discord был выключен, пока не впишешь свой Application ID. Теперь ID встроен —
    // включаем один раз всем, дальше уважаем выбор пользователя.
    if (!saved.rpcBuiltin) {
      saved.discordRpc = true;
      saved.rpcBuiltin = true;
      delete saved.discordClientId;
      writeJson(dataPath('settings.json'), saved);
    }
    return { ...DEFAULT_SETTINGS, ...saved };
  },
  set(patch) {
    const next = { ...this.get(), ...patch };
    writeJson(dataPath('settings.json'), next);
    return next;
  }
};

const SECRETS_FILE = 'secrets.bin';

function readSecrets() {
  const file = dataPath(SECRETS_FILE);
  if (!fs.existsSync(file)) return {};
  try {
    const buf = fs.readFileSync(file);
    const text = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function writeSecrets(obj) {
  const text = JSON.stringify(obj);
  const buf = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : Buffer.from(text, 'utf8');
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(dataPath(SECRETS_FILE), buf);
}

export const secrets = {
  get(key) {
    return readSecrets()[key];
  },
  set(key, value) {
    const all = readSecrets();
    if (value === undefined || value === null) delete all[key];
    else all[key] = value;
    writeSecrets(all);
  }
};
