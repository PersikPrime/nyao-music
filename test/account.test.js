import test from 'node:test';
import assert from 'node:assert/strict';
import { accountPage } from '../src/renderer/account.js';

const render = (state) => accountPage(state, {
  esc: s => String(s).replaceAll('<', '&lt;'), ago: () => 'вчера', avatar: () => '',
  icon: () => '', icons: {}, telegram: '', platforms: { android: 'Android' }
});

test('Аккаунт: текущий сеанс виден первым даже в длинном списке, остальные раскрываются без перестановки исходных данных', () => {
  const devices = Array.from({length: 7}, (_, id) => ({id, device: 'device-' + id, current: id === 6}));
  const html = render({devices});
  assert.equal(html.match(/data-action="na-device"/g).length, 3);
  assert.ok(html.indexOf('device-6') < html.indexOf('device-0'));
  assert.ok(!html.includes('device-2'));
  assert.equal(devices[0].id, 0);
  assert.equal(render({devices, showAllDevices:true}).match(/data-action="na-device"/g).length, 7);
});

test('Аккаунт: недоступный Google не выдаётся за отвязанный, ожидание можно отменить', () => {
  assert.doesNotMatch(render({accountError:true}), /Привязать/);
  assert.match(render({accountError:true}), /na-retry/);
  assert.match(render({signIn:{google:false}}), /Привязать/);
  assert.match(render({signIn:{google:false},googleLinking:true}), /cloud-cancel/);
  assert.doesNotMatch(render({signIn:{google:true}}), /Привязать/);
});
