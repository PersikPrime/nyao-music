import test from 'node:test';
import assert from 'node:assert/strict';
import { GoLibrespotEngine } from '../src/main/spotify/go-librespot-engine.js';
import { SpotifyExperiment } from '../src/main/spotify/experiment.js';

const uri = 'spotify:track:' + 'A'.repeat(22);
function fixture(uid = 'test') {
  const calls = [], events = [];
  let track = null, username = 'test';
  const engine = new GoLibrespotEngine({
    allowed: () => true,
    account: async () => ({ uid }),
    onChange: event => events.push(event),
    fetchFn: async (url, opts) => {
      assert.equal(new URL(url).origin, 'http://127.0.0.1:3678');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.headers?.Authorization, undefined);
      const path = new URL(url).pathname;
      const body = opts.body && JSON.parse(opts.body);
      calls.push({ path, body });
      if (path === '/status') return Response.json({ username, device_id: 'test-device', volume_steps: 64, track });
      if (path === '/player/play') track = { uri: body.uri, position: body.position, duration: 150_000 };
      return new Response(null);
    },
  });
  return { engine, calls, events, switchAccount: () => { username = 'other'; } };
}

test('Go mode plays one track, reports position, and pauses the same track when detached', async t => {
  const { engine, calls, events } = fixture();
  t.after(() => engine.release());
  await engine.playUris([uri, 'spotify:track:' + 'B'.repeat(22)], 32000);
  await engine.tick();
  assert.deepEqual(calls.find(c => c.path === '/player/play').body, { uri, position: 32000 });
  assert.equal(events.at(-1).snapshot.position, 32000);
  await engine.setVolume(0.5);
  assert.deepEqual(calls.at(-1).body, { volume: 32 });
  engine.release();
  await engine.serial;
  assert.equal(calls.at(-1).path, '/player/pause');
});

test('Go mode refuses commands after an account mismatch', async () => {
  const rejected = fixture('wrong');
  await assert.rejects(rejected.engine.awaitReady(), /одинаковые аккаунты/);
  const { engine, calls, switchAccount } = fixture();
  await engine.playUris([uri]);
  switchAccount();
  await assert.rejects(engine.seek(10), /Сессия/);
  engine.release();
  await engine.serial;
  assert.ok(calls.every(c => !['/player/seek', '/player/pause'].includes(c.path)));
});

test('Go playback is developer gated and does not change the library account', () => {
  let allowed = true;
  const config = { experimentalGoLibrespot: true, experimentalLibrespot: true };
  const engine = name => ({ name, available: true, release() {} });
  const standardApi = { loggedIn: true, account: 'standard' };
  const exp = new SpotifyExperiment({
    standardApi, standardEngine: engine('sdk'), nativeApi: { loggedIn: true },
    nativeEngine: engine('native'), goEngine: engine('go'), allowed: () => allowed,
    settings: { get: () => config, set: v => Object.assign(config, v) },
  });
  assert.equal(exp.engine.name, 'sdk');
  exp.selectGo(true);
  assert.equal(exp.engine.name, 'go');
  assert.equal(exp.api.account, 'standard');
  allowed = false;
  assert.equal(exp.engine.name, 'sdk');
  allowed = true;
  exp.select(true);
  assert.equal(exp.engine.name, 'native');
  assert.equal(config.goLibrespotActive, false);
});

test('Go settings IPC reaches the initialized engine and only enables after readiness', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  const start = source.indexOf("  handle('dev:goLibrespotUse',");
  const end = source.indexOf("\n  handle(", start + 1);
  let enable;
  const calls = [];
  const exp = {
    goVisible: true, standardApi: { loggedIn: true },
    goEngine: { async awaitReady() { calls.push('ready'); }, release() { calls.push('release'); } },
    selectGo(on) { calls.push(on); },
  };
  new Function('handle', 'requireNativeDeveloper', 'spExperiment', 'spStatus', source.slice(start, end))(
    (_name, fn) => { enable = fn; }, async () => { calls.push('authorized'); }, exp, () => 'status',
  );
  exp.standardApi.loggedIn = false;
  await assert.rejects(enable(true), /Войди в обычный Spotify/);
  assert.deepEqual(calls.splice(0), ['authorized']);
  exp.standardApi.loggedIn = true;
  assert.equal(await enable(true), 'status');
  assert.deepEqual(calls, ['authorized', 'ready', true]);
  exp.goEngine.awaitReady = async () => { exp.standardApi.loggedIn = false; };
  await assert.rejects(enable(true), /отменено/);
  assert.deepEqual(calls.slice(3), ['authorized', 'release']);
});
