import { createRecap } from './recap.js';

function plural(n, one, few, many) {
  return n % 100 >= 11 && n % 100 <= 14 ? many : n % 10 === 1 ? one : n % 10 >= 2 && n % 10 <= 4 ? few : many;
}
function esc(value) {
  const node = document.createElement('span');
  node.textContent = String(value ?? '');
  return node.innerHTML;
}
async function start() {
  const { nick, stats } = await (await fetch('stats.json', { cache: 'no-store' })).json();
  const recap = createRecap({ mobile: true, api: { stats: async () => stats }, nick: () => nick,
    esc, plural, num: n => (Number(n) || 0).toLocaleString('ru-RU') });
  window.posterPNG = () => recap.poster().toDataURL('image/png').split(',')[1];
  document.addEventListener('click', event => {
    const action = event.target.closest('[data-rw]')?.dataset.rw;
    if (action === 'save' || action === 'close') {
      event.stopPropagation();
      recapHost.postMessage(action);
    }
  }, true);
  const ready = recap.open();
  const root = document.querySelector('.rw');
  root.querySelector('.rw-help').textContent = 'Тап · удержание · перемотка пальцем';
  function resize() {
    // Короткое окно и альбомный режим: оставляем место под списки и кнопки.
    const tall = innerWidth / innerHeight < 1.24;
    const scale = Math.min(1, innerHeight / (tall ? 740 : 600), innerWidth / (tall ? 360 : 850));
    root.style.setProperty('--touch', Math.min(64, 44 / scale) + 'px');
    root.style.width = innerWidth / scale + 'px';
    root.style.height = innerHeight / scale + 'px';
    root.style.transform = 'scale(' + scale + ')';
  }
  resize();
  window.addEventListener('resize', resize);
  await ready;
}
start().catch(() => recapHost.postMessage('error'));
