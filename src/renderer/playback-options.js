export const experiments = {
  smart: ['Smart Preloading', 'Готовить ссылки SoundCloud для очереди и открытого плейлиста.'],
  hlsJs: ['SoundCloud · hls.js', 'Эксперимент для следующих треков. Если формат не подходит, включится обычный плеер.'],
  streaming: ['SoundCloud Streaming v2', 'Начинать с первого сегмента HLS, если известны точные границы.'],
  adaptive: ['Adaptive Buffering', 'Подстраивать число сегментов в работе под скорость загрузки.'],
  fast: ['Spotify Fast Start', 'Заранее подключаться к Spotify и проверять запуск по состоянию SDK.'],
  dashboard: ['Playback Diagnostics v2', 'Графики, протокол потока и время сетевых запросов.'],
  persist: ['Запоминать замеры', 'Локально хранить до 200 попыток между запусками Red.']
};

export function options(saved = {}) {
  return Object.fromEntries(Object.keys(experiments).map(k => [k, saved?.[k] ?? (k !== 'persist' && k !== 'hlsJs')]));
}

export function ahead(tracks, connection, smart) {
  if (connection?.saveData || connection?.type === 'cellular' || /2g/.test(connection?.effectiveType || '')) return [];
  const count = smart ? (connection?.effectiveType === '3g' ? 1 : 3) : 1;
  return [...new Set(tracks.slice(0, count).filter(t => t?.source === 'sc' && t.available !== false).map(t => t.id))];
}
