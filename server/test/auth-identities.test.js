import test from 'node:test';
import assert from 'node:assert/strict';
import { SCHEMA, migrate } from '../src/db.js';
import { newDb } from 'pg-mem';
import { setupAdmin } from './helpers-admin.js';

test('migration backfills Telegram without replacing a session, profile or admin role', async t => {
  const { server, call, login, pool } = await setupAdmin({
    mem: newDb({ noAstCoverageCheck: true }),
    initialize: async db => {
      // Old schema, with an existing user and session issued by the old server.
      for (const sql of SCHEMA.filter(sql => !sql.includes('auth_identities'))) await db.query(sql);
      const { createHash } = await import('node:crypto');
      const hash = createHash('sha256').update('legacy_session_token_fixture_777').digest('hex');
      await db.query("INSERT INTO users (tg_id, name) VALUES ('777', 'Старый профиль')");
      await db.query("INSERT INTO sessions (user_id, token_hash) VALUES (1, $1)", [hash]);
    },
  });
  t.after(() => server.close());
  const owner = { token: 'legacy_session_token_fixture_777', user: { id: '1' } };
  const old = await call('GET', '/me', { token: owner.token });
  assert.equal(old.status, 200);
  assert.equal(old.json.devices.length, 1);
  await migrate(pool);
  await migrate(pool);
  const linked = await pool.query('SELECT provider, subject, user_id FROM auth_identities');
  assert.deepEqual(linked.rows.map(row => [row.provider, row.subject, String(row.user_id)]),
    [['telegram', '777', owner.user.id]]);
  const restored = await call('GET', '/me', { token: owner.token });
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.json.user, old.json.user);
  assert.equal(restored.json.devices[0].id, old.json.devices[0].id);
  const admin = await call('GET', '/admin/me', { token: owner.token });
  assert.equal(admin.status, 200);
  assert.equal(admin.json.role, 'owner');
  const again = await login(777);
  assert.equal(again.user.id, owner.user.id);
  const newcomer = await login(778);
  const newLink = await pool.query("SELECT user_id FROM auth_identities WHERE provider = 'telegram' AND subject = '778'");
  assert.equal(String(newLink.rows[0].user_id), newcomer.user.id);
});
