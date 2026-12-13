import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { GoogleOIDC } from '../src/google.js';
import { setupAdmin } from './helpers-admin.js';

test('Google verifies the issuer, audience and nonce and uses only the signed subject', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });
  const google = new GoogleOIDC({ clientId: 'n', clientSecret: 's', redirectUri: 'https://api.example/callback', keys,
    fetchFn: async (_url, req) => {
      assert.equal(req.body.get('code_verifier'), 'verifier');
      const id_token = await new SignJWT({ nonce: 'browser-nonce' })
        .setProtectedHeader({ alg: 'RS256' }).setIssuer('https://accounts.google.com')
        .setAudience(req.body.get('code') === 'wrong-aud' ? 'other' : 'n')
        .setSubject('google-subject').setIssuedAt().setExpirationTime('5m').sign(privateKey);
      return Response.json({ id_token });
    } });
  assert.equal(await google.exchange('ok', 'verifier', 'browser-nonce'), 'google-subject');
  await assert.rejects(google.exchange('ok', 'verifier', 'other-nonce'));
  await assert.rejects(google.exchange('wrong-aud', 'verifier', 'browser-nonce'));
});

test('Google link and login preserve Telegram sessions and admin rights, reject conflict and replay', async t => {
  const { server, call, login } = await setupAdmin({ google: {
    configured: true,
    authUrl: ({ state }) => 'https://accounts.google.com/?state=' + state,
    exchange: async () => 'same-google-subject',
  } });
  t.after(() => server.close());
  const owner = await login(777), other = await login(778);
  const post = (route, body, token) => call('POST', '/auth/google/' + route, { body, token });
  async function flow(route, token) {
    const start = await post(route, {}, token);
    assert.equal(start.status, 200);
    const state = new URL(start.json.url).searchParams.get('state');
    assert.notEqual(start.json.id, state);
    const cb = await call('GET', '/auth/google/callback?code=ok&state=' + state);
    assert.match(cb.text, /Google подтвердил аккаунт/);
    const replay = await call('GET', '/auth/google/callback?code=ok&state=' + state);
    assert.match(replay.text, /Ссылка устарела/);
    return { id: start.json.id, state };
  }
  assert.equal((await post('poll', await flow('start'))).status, 403);
  const link = await flow('link', owner.token);
  assert.equal((await post('link/poll', link, other.token)).status, 410);
  assert.equal((await post('link/poll', link, owner.token)).json.status, 'done');
  assert.equal((await post('link/poll', await flow('link', other.token), other.token)).status, 409);
  const signIn = await flow('start');
  assert.equal((await post('poll', { id: signIn.state })).status, 410);
  const entered = await post('poll', signIn);
  assert.equal(entered.status, 200, entered.text);
  assert.equal(entered.json.user.id, owner.user.id);
  const admin = await call('GET', '/admin/me', { token: entered.json.token });
  assert.equal(admin.json.role, 'owner');
  assert.equal((await post('poll', signIn)).status, 410);
  assert.equal((await call('GET', '/me', { token: owner.token })).json.signIn.google, true);
  assert.equal((await call('DELETE', '/auth/google/link', { token: owner.token })).status, 200);
  assert.equal((await post('poll', await flow('start'))).status, 403);
  assert.equal((await call('GET', '/me', { token: owner.token })).status, 200);
});
