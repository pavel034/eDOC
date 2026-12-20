import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addBranch, login, makeUser, setupTestEnv, type TestEnv } from './helpers';

describe('users, groups and rights', () => {
  let env: TestEnv;
  let admin: string;
  let dhanmondi: number;
  let gulshan: number;

  before(async () => {
    env = await setupTestEnv();
    dhanmondi = await addBranch(env.knex, 'DHN', 'Dhanmondi');
    gulshan = await addBranch(env.knex, 'GUL', 'Gulshan');
    await makeUser(env.knex, 'sysadmin', ['SYSADMIN']);
    admin = await login(env, 'sysadmin');
  });
  after(async () => env.close());

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('refuses screens the user has no right to', async () => {
    await makeUser(env.knex, 'rm', ['BRANCH_RM']);
    const t = await login(env, 'rm');
    assert.equal((await env.http().get('/api/users').set(auth(t))).status, 403);
    assert.equal((await env.http().get('/api/audit').set(auth(t))).status, 403);
    assert.equal((await env.http().get('/api/setup/document-titles').set(auth(t))).status, 200);
    assert.equal((await env.http().post('/api/setup/document-titles').set(auth(t)).send({ code: 'X', name: 'X', category: 'general' })).status, 403);
  });

  it('creates a user, emails a set-password link and audits it', async () => {
    const res = await env.http().post('/api/users').set(auth(admin)).send({
      username: 'new.rm', full_name: 'New RM', email: 'new.rm@example.com', home_branch_id: dhanmondi,
      auth_source: 'local', group_ids: [(await env.knex('user_group').where({ code: 'BRANCH_RM' }).first()).id],
      designation: 'Officer', division: 'Credit', location: 'Dhaka',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.groups[0].code, 'BRANCH_RM');
    assert.equal(res.body.password_hash, undefined);
    const mail = await env.knex('notification').where({ recipients: 'new.rm@example.com' }).first();
    assert.match(mail.body, /reset-password\?token=/);
    const dup = await env.http().post('/api/users').set(auth(admin)).send({
      username: 'NEW.RM', full_name: 'Dup', email: 'd@example.com', home_branch_id: dhanmondi, auth_source: 'local',
    });
    assert.equal(dup.status, 409, 'user IDs are unique regardless of case');
    const audit = await env.knex('audit_log').where({ entity: 'app_user', action: 'create', entity_id: String(res.body.id) }).first();
    assert.ok(audit);
  });

  it('applies per-user exceptions on top of group rights', async () => {
    const id = await makeUser(env.knex, 'rm.extra', ['BRANCH_RM']);
    const res = await env.http().put(`/api/users/${id}/rights`).set(auth(admin))
      .send({ overrides: [{ code: 'audit.view', grant: true }, { code: 'dashboard.view', grant: false }] });
    assert.equal(res.status, 200);
    const t = await login(env, 'rm.extra');
    const me = await env.http().get('/api/auth/me').set(auth(t));
    assert.ok(me.body.permissions.includes('audit.view'));
    assert.ok(!me.body.permissions.includes('dashboard.view'));
  });

  it('keeps a branch administrator to the users of their own branches', async () => {
    // A branch-level admin group without all-branch access.
    const g = await env.http().post('/api/groups').set(auth(admin))
      .send({ code: 'BRANCH_ADMIN', name: 'Branch admin', permissions: ['users.view', 'users.edit', 'users.create'] });
    assert.equal(g.status, 201, JSON.stringify(g.body));
    await makeUser(env.knex, 'dhn.admin', ['BRANCH_ADMIN'], { branchCode: 'DHN' });
    await makeUser(env.knex, 'gul.user', ['BRANCH_RM'], { branchCode: 'GUL' });
    const t = await login(env, 'dhn.admin');

    const list = await env.http().get('/api/users').set(auth(t));
    assert.equal(list.status, 200);
    const names = list.body.map((u: { username: string }) => u.username);
    assert.ok(names.includes('dhn.admin'));
    assert.ok(!names.includes('gul.user'));

    const gulId = (await env.knex('app_user').where({ username: 'gul.user' }).first()).id;
    assert.equal((await env.http().get(`/api/users/${gulId}`).set(auth(t))).status, 404);
    const intoGulshan = await env.http().post('/api/users').set(auth(t)).send({
      username: 'sneaky', full_name: 'S', home_branch_id: gulshan, auth_source: 'local', temporary_password: 'Temp#12345',
    });
    assert.equal(intoGulshan.status, 403);
  });

  it('stops users from raising their own rights', async () => {
    const meId = (await env.knex('app_user').where({ username: 'sysadmin' }).first()).id;
    const own = await env.http().put(`/api/users/${meId}/groups`).set(auth(admin)).send({ ids: [] });
    assert.equal(own.status, 403);
    const sysGroup = await env.knex('user_group').where({ code: 'SYSADMIN' }).first();
    const ownGroup = await env.http().put(`/api/groups/${sysGroup.id}`).set(auth(admin)).send({ permissions: ['dashboard.view'] });
    assert.equal(ownGroup.status, 400);
  });

  it('will not delete seeded groups or groups with members', async () => {
    const rm = await env.knex('user_group').where({ code: 'BRANCH_RM' }).first();
    assert.equal((await env.http().delete(`/api/groups/${rm.id}`).set(auth(admin))).status, 400);
    const g = await env.http().post('/api/groups').set(auth(admin)).send({ code: 'TEMP', name: 'Temp' });
    assert.equal((await env.http().delete(`/api/groups/${g.body.id}`).set(auth(admin))).status, 200);
  });

  it('sets a temporary password that must be changed', async () => {
    const id = await makeUser(env.knex, 'forgetful', ['BRANCH_RM']);
    const res = await env.http().post(`/api/users/${id}/reset-password`).set(auth(admin)).send({ temporary_password: 'Temp#2026b' });
    assert.equal(res.status, 201);
    const l = await env.http().post('/api/auth/login').send({ username: 'forgetful', password: 'Temp#2026b' });
    assert.equal(l.body.mustChangePassword, true);
  });
});
