const google = `<svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true">
  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5 5 0 0 1-2.2 3.32v2.76h3.57c2.09-1.92 3.27-4.75 3.27-8.09z"/>
  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"/>
  <path fill="#FBBC05" d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9z"/>
  <path fill="#EA4335" d="M12 5.36c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.55 10.55 0 0 0 12 1a11 11 0 0 0-9.82 6.05l3.66 2.84C6.71 7.29 9.14 5.36 12 5.36z"/>
</svg>`;
const waves = Array.from({length: 25}, (_, i) =>
  `<path d="M240 ${125+i*2} C420 ${-70+i*5},540 ${300-i*5},680 ${90+i*1.6} S850 ${-75+i*5},990 ${90+i*2}" stroke="${i<8?'#ffd66c':i<17?'#d8b8ff':'#fa7988'}" opacity="${i%8===0?.85:.22}"/>`
).join('');

export function accountPage(c, { esc, ago, avatar, telegram, icons, icon, platforms }) {
  const user = c.user || {};
  const devices = [...(c.devices || [])].sort((a,b) => Number(b.current)-Number(a.current));
  const row = (action, logo, label, sub, extra = '', tone = '', attrs = '') =>
    `<button class="na-row" data-action="${action}" ${attrs}><span class="na-icon ${tone}">${logo}</span>
      <span class="na-copy"><b>${esc(label)}</b><small>${esc(sub)}</small></span>${extra}${icon(icons.chevron)}</button>`;
  const device = d => row('na-device', icon(d.platform === 'android' ? 'M6 2h12v20H6zM11 19h2' : icons.devices),
    d.device || platforms[d.platform] || 'Устройство',
    [platforms[d.platform], d.current ? 'Это устройство' : ago(d.lastSeen)].filter(Boolean).join(' · '),
    '', d.current ? 'na-current' : '', `data-id="${esc(d.id)}"`);
  const linked = c.signIn?.google;
  const gStatus = c.googleLinking ? 'Жду подтверждения…' : linked ? '✓ Подключён' : 'Не подключён';
  return `<div class="na-page">
    <div class="na-hero">
      <svg viewBox="0 0 900 180" preserveAspectRatio="none" fill="none" aria-hidden="true">${waves}</svg>
      ${avatar('na-avatar')}
      <div class="na-copy"><strong>${esc(user.name || 'Аккаунт Nyao')}</strong>
        ${user.username ? `<small>@${esc(user.username)}</small>` : ''}
        <span class="na-sync">● Синхронизация включена</span></div>
      <button class="btn" data-action="go" data-route="profile">${icon(icons.person)}Мой профиль</button>
    </div>
    <div class="na-grid"><div>
      <h2>Способы входа</h2>
      <div class="na-panel">
        ${row('na-telegram', telegram, 'Telegram', '✓ Подключён', '<span class="na-tag">Основной</span>', 'na-tg na-linked')}
        ${c.signIn ? row(c.googleLinking ? 'cloud-cancel' : 'na-google', google, 'Google', gStatus,
          c.googleLinking ? 'Отмена' : linked ? '' : '<span class="na-tag">Привязать</span>', linked ? 'na-google na-linked' : 'na-google') : ''}
      </div>
      <p>Все способы входа ведут в один профиль Nyao.</p>
      <h2>Подключение</h2>
      <div class="na-panel">${row('legacy-pair', icon(icons.dev), 'Подключить по коду', 'Nyao Legacy на Android 4')}</div>
    </div><div>
      <h2>Устройства и сеансы ${c.devices ? `<span class="na-tag">${devices.length}</span>` : ''}</h2>
      <div class="na-panel">
        ${c.devices ? devices.slice(0, c.showAllDevices ? undefined : 3).map(device).join('') :
          c.accountError ? '<button class="na-all" data-action="na-retry">Не удалось загрузить. Повторить</button>' : '<div class="skeleton" style="height:68px"></div>'}
        ${devices.length > 3 ? `<button class="na-all" data-action="na-expand" aria-expanded="${!!c.showAllDevices}">${c.showAllDevices ? 'Свернуть ↑' : 'Все устройства (' + devices.length + ') ↓'}</button>` : ''}
      </div>
      <p>Выбери устройство, чтобы посмотреть подробности или завершить сеанс.</p>
    </div></div>
    <p class="na-privacy">${icon('M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3')}Данные входа в музыкальные сервисы остаются на твоих устройствах.</p>
    <button class="na-exit" data-action="na-logout">${icon('M10 4H3v16h7M9 12h12m-5-5 5 5-5 5')}Выйти из аккаунта</button>
  </div>`;
}

export function accountDialog(title, description, label, action, danger = false) {
  const dialog = document.createElement('dialog');
  dialog.className = 'modal na-dialog';
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `<h2></h2><div class="hint"></div><div class="modal-foot">
    <button class="btn" autofocus>${action ? 'Отмена' : 'Понятно'}</button>
    ${action ? '<button class="btn ' + (danger ? 'danger' : 'primary') + '"></button>' : ''}</div>`;
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('.hint').textContent = description;
  const [cancel, ok] = dialog.querySelectorAll('button');
  cancel.onclick = () => dialog.close();
  if (ok) {
    ok.textContent = label;
    ok.onclick = () => { dialog.close(); action(); };
  }
  dialog.onkeydown = e => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.appendChild(dialog);
  dialog.showModal();
}
