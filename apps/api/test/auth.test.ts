import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { login, makeUser, PASSWORD, setupTestEnv, type TestEnv } from './helpers';

describe('sign-in', () => {
  let env: TestEnv;
  before(async () => {
    env = await setupTestEnv();
  });
  after(async () => env.close());

  it('makes the seeded admin change the password before anything else', async () => {
    const res = await env.http().post('/api/auth/login').send({ username: 'admin', password: 'ChangeMe#123' });
    assert.equal(res.status, 200);
    assert.equal(res.body.mustChangePassword, true);
    const limited = res.body.token;

    const blocked = await env.http().get('/api/users').set('Authorization', `Bearer ${limited}`);
    assert.equal(blocked.status, 403);

    const me = await env.http().get('/api/auth/me').set('Authorization', `Bearer ${limited}`);
    assert.equal(me.status, 200);
    assert.equal(me.body.mustChangePassword, true);

    const weak = await env.http().post('/api/auth/change-password').set('Authorization', `Bearer ${limited}`)
      .send({ currentPassword: 'ChangeMe#123', newPassword: 'short' });
    assert.equal(weak.status, 400);

    const changed = await env.http().post('/api/auth/change-password').set('Authorization', `Bearer ${limited}`)
      .send({ currentPassword: 'ChangeMe#123', newPassword: 'Admin#2026x' });
    assert.equal(changed.status, 200);
    const users = await env.http().get('/api/users').set('Authorization', `Bearer ${changed.body.token}`);
    assert.equal(users.status, 200);
    assert.ok(users.body.some((u: { username: string }) => u.username === 'admin'));
  });

  it('locks a user after 3 wrong passwords and lets an admin unlock', async () => {
    const id = await makeUser(env.knex, 'rm1', ['BRANCH_RM']);
    for (let i = 0; i < 2; i++) {
      const r = await env.http().post('/api/auth/login').send({ username: 'rm1', password: 'wrong' });
      assert.equal(r.status, 401);
    }
    const third = await env.http().post('/api/auth/login').send({ username: 'rm1', password: 'wrong' });
    assert.equal(third.status, 401);
    assert.match(third.body.message, /locked/);

    const right = await env.http().post('/api/auth/login').send({ username: 'rm1', password: PASSWORD });
    assert.equal(right.status, 401, 'a locked user cannot sign in even with the right password');

    await makeUser(env.knex, 'sysadmin1', ['SYSADMIN']);
    const adminToken = await login(env, 'sysadmin1');
    const unlock = await env.http().post(`/api/users/${id}/unlock`).set('Authorization', `Bearer ${adminToken}`);
    assert.equal(unlock.status, 201);
    assert.equal(unlock.body.locked_at, null);
    await login(env, 'rm1');

    const log = await env.knex('audit_log').where({ entity: 'app_user', entity_id: String(id) }).pluck('action');
    assert.ok(log.includes('locked'));
    assert.ok(log.includes('unlock'));
    assert.ok(log.includes('login'));
  });

  it('ends the session of a deactivated user at once', async () => {
    const id = await makeUser(env.knex, 'rm2', ['BRANCH_RM']);
    const token = await login(env, 'rm2');
    await env.knex('app_user').where({ id }).update({ is_active: false });
    const res = await env.http().get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    assert.equal(res.status, 401);
  });

  it('emails a one-time reset link instead of the password', async () => {
    await makeUser(env.knex, 'rm3', ['BRANCH_RM'], { email: 'rm3@example.com' });
    const res = await env.http().post('/api/auth/forgot-password').send({ identifier: 'rm3' });
    assert.equal(res.status, 200);
    const unknown = await env.http().post('/api/auth/forgot-password').send({ identifier: 'nobody' });
    assert.equal(unknown.status, 200, 'does not reveal whether a user exists');

    const mail = await env.knex('notification').where({ recipients: 'rm3@example.com' }).orderBy('id', 'desc').first();
    assert.ok(mail, 'email recorded');
    assert.ok(!mail.body.includes(PASSWORD));
    const token = /token=([A-Za-z0-9_-]+)/.exec(mail.body)![1];

    const reset = await env.http().post('/api/auth/reset-password').send({ token, newPassword: 'Fresh#2026a' });
    assert.equal(reset.status, 200);
    await login(env, 'rm3', 'Fresh#2026a');
    const again = await env.http().post('/api/auth/reset-password').send({ token, newPassword: 'Other#2026a' });
    assert.equal(again.status, 400, 'link works only once');
  });

  it('forces a change when the password is older than the expiry setting', async () => {
    const id = await makeUser(env.knex, 'rm4', ['BRANCH_RM']);
    await env.knex('app_user').where({ id }).update({ password_changed_at: new Date(Date.now() - 100 * 86_400_000) });
    const res = await env.http().post('/api/auth/login').send({ username: 'rm4', password: PASSWORD });
    assert.equal(res.body.mustChangePassword, true);
  });

  it('refuses AD sign-in while AD is turned off', async () => {
    await env.knex('app_user').insert({ username: 'aduser', full_name: 'AD user', auth_source: 'ad', must_change_password: false });
    const res = await env.http().post('/api/auth/login').send({ username: 'aduser', password: 'anything' });
    assert.equal(res.status, 401);
  });
});
