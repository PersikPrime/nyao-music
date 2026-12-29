import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFriends } from '../src/renderer/friends.js';
import { allowedSocialRequest } from '../src/main/social-request.js';

function setup(social) {
  const view = { innerHTML: '' };
  const state = { route: 'profile', cloud: { loggedIn: true, user: { id: '1' } }, settings: { socialLab: false } };
  const friends = createFriends({
    state, view, api: { social }, toast() {}, async createRoom() { state.room = { code: 'room' }; }
  });
  return { friends, state, view };
}

test('Stable: профиль и друзья не зависят от прежнего флага разработчика', () => {
  for (const file of ['app', 'friends']) {
    const source = readFileSync(new URL('../src/renderer/' + file + '.js', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /socialLab|dev-social-lab/);
  }
});

test('Stable: приглашение доступно только для друга из списка', async () => {
  const calls = [];
  const { friends, state } = setup((...args) => calls.push(args));
  state.social.friends = [{ id: '2', name: 'Друг' }];
  const invite = id => friends.action({ dataset: { action: 'fr-live-room', id } });
  await invite('3');
  assert.equal(state.room, undefined);
  await invite('2');
  assert.deepEqual(calls, [['POST', '/friends/2/invite', undefined]]);
});

test('Ошибка сохранения приватности возвращает переключатель в исходное состояние', async () => {
  const { friends } = setup(async () => { throw new Error('offline'); });
  const el = { dataset: { action: 'fr-toggle', k: 'invisible' }, checked: true };
  await assert.rejects(friends.action(el), /offline/);
  assert.equal(el.checked, false);
  assert.equal(el.disabled, false);
});

test('Запоздалый ответ профиля не заменяет открытый экран', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { friends, state, view } = setup(() => promise);
  friends.renderProfile();
  state.route = 'home';
  view.innerHTML = 'home';
  resolve({ nick: 'test' });
  await promise;
  assert.equal(view.innerHTML, 'home');
  assert.equal(state.social.profile, null);
});

test('Клиент разрешает загрузку баннера только по точному адресу и методом POST', () => {
  assert.ok(allowedSocialRequest('POST', '/profile/banner'));
  assert.ok(allowedSocialRequest('PUT', '/profile'));
  assert.ok(allowedSocialRequest('GET', '/friends'));
  assert.ok(allowedSocialRequest('POST', '/friends/2/invite'));
  assert.equal(allowedSocialRequest('DELETE', '/profile/banner'), false);
  assert.equal(allowedSocialRequest('POST', '/profile/banner/other'), false);
  assert.equal(allowedSocialRequest('POST', '/profile/banner?other=1'), false);
});
