import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { login, makeUser, setupTestEnv, type TestEnv } from './helpers';

describe('approval workflow and correspondence', () => {
  let env: TestEnv;
  const t: Record<string, string> = {};
  const id: Record<string, number> = {};
  let cats: Record<string, number>;
  let depts: Record<string, number>;
  let tpl: Record<string, number>;
  const auth = (u: string) => ({ Authorization: `Bearer ${t[u]}` });

  async function upload(user: string, name: string, category = 'POLICY', dept = 'CAD') {
    const r = await env.http().post('/api/edms/documents').set(auth(user)).field('category_id', String(cats[category])).field('department_id', String(depts[dept]))
      .attach('files', Buffer.from(`${name} ${Math.random()}`), `${name}.txt`);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.created[0].id as number;
  }
  const start = (user: string, docId: number, template: string) => env.http().post(`/api/workflow/documents/${docId}/start`).set(auth(user)).send({ template_id: tpl[template] });
  const pending = (inst: any) => inst.tasks.filter((k: any) => k.status === 'pending');
  const act = (user: string, taskId: number, action: string, body: Record<string, unknown> = {}) => env.http().post(`/api/workflow/tasks/${taskId}/${action}`).set(auth(user)).send(body);

  before(async () => {
    env = await setupTestEnv();
    const people: Array<[string, string[]]> = [
      ['maker', ['CAD_MAKER']], ['checker1', ['CAD_CHECKER']], ['checker2', ['CAD_CHECKER']], ['head', ['BRANCH_MANAGER']], ['dm', ['DM']],
      ['crm', ['BRANCH_MANAGER']], ['icc', ['BRANCH_MANAGER']], ['sup', ['BRANCH_MANAGER']], ['sysadm', ['SYSADMIN']],
    ];
    for (const [u, g] of people) id[u] = await makeUser(env.knex, u, g);
    for (const [u] of people) t[u] = await login(env, u);
    cats = Object.fromEntries((await env.knex('document_category')).map((c) => [c.code, c.id]));
    depts = Object.fromEntries((await env.knex('department')).map((d) => [d.code, d.id]));
    tpl = Object.fromEntries((await env.knex('workflow_template')).map((x) => [x.code, x.id]));
    const org = (path: string, body: object) => env.http().put(`/api/workflow/organisation/${path}`).set(auth('sysadm')).send(body);
    assert.equal((await org(`departments/${depts.CAD}`, { head_user_id: id.head })).status, 200);
    for (const [u, d] of [['maker', 'CAD'], ['checker1', 'CAD'], ['checker2', 'CAD'], ['crm', 'CRM'], ['icc', 'ICC']] as const) await org(`users/${id[u]}`, { department_id: depts[d] });
    await org(`users/${id.maker}`, { supervisor_id: id.sup });
  });
  after(() => env.close());

  it('runs a document through review, department head and final authorization', async () => {
    const doc = await upload('maker', 'credit-policy');
    const s = await start('maker', doc, 'DOC_STANDARD');
    assert.equal(s.status, 201, JSON.stringify(s.body));
    assert.equal((await env.http().get(`/api/edms/documents/${doc}`).set(auth('maker'))).body.status, 'pending_approval');
    // The status follows the approval, and the file cannot change under it.
    assert.equal((await env.http().put(`/api/edms/documents/${doc}`).set(auth('checker1')).send({ status: 'approved' })).status, 409);
    assert.equal((await env.http().post(`/api/edms/documents/${doc}/versions`).set(auth('maker')).attach('file', Buffer.from('sneaky'), 'x.txt')).status, 409);

    const mine = await env.http().get('/api/workflow/tasks').set(auth('checker2'));
    assert.ok(mine.body.some((k: any) => k.instance_id === s.body.id && k.can_act));
    let inst = s.body;
    assert.equal((await act('maker', pending(inst)[0].id, 'approve')).status, 403);
    inst = (await act('checker1', pending(inst)[0].id, 'approve')).body;
    assert.equal(inst.current_step, 1);
    assert.equal(pending(inst)[0].assignee, 'head');
    // checker2 was skipped: the step needed any one checker.
    assert.equal(inst.tasks.filter((k: any) => k.step_no === 0).length, 1);
    inst = (await act('head', pending(inst)[0].id, 'approve', { comment: 'In line with policy' })).body;
    const last = await act('dm', pending(inst)[0].id, 'approve');
    assert.equal(last.status, 201, JSON.stringify(last.body));
    assert.equal(last.body.status, 'approved');
    assert.equal((await env.http().get(`/api/edms/documents/${doc}`).set(auth('maker'))).body.status, 'approved');
    assert.deepEqual(last.body.history.map((h: any) => h.action), ['submit', 'approve', 'approve', 'approve', 'complete']);
    const note = await env.http().get('/api/notifications').set(auth('maker'));
    assert.ok(note.body.rows.some((n: any) => n.title.startsWith('Approved:')));
    // The approval record cannot be changed or deleted, and the document cannot be deleted while it exists.
    await assert.rejects(env.knex('workflow_history').where({ instance_id: s.body.id }).update({ comment: 'edited' }), /append-only/);
    await assert.rejects(env.knex('workflow_history').where({ instance_id: s.body.id }).delete(), /append-only/);
  });

  it('never lets the uploader decide, directly, by forwarding or through a delegate', async () => {
    const doc = await upload('checker1', 'office-order');
    const inst = (await start('checker1', doc, 'DOC_STANDARD')).body;
    const task = pending(inst)[0];
    const r = await act('checker1', task.id, 'approve');
    assert.equal(r.status, 403);
    assert.match(r.body.message, /someone else must decide/);
    assert.equal((await act('checker2', task.id, 'forward', { to_user_id: id.checker1 })).status, 400);
    // A delegate acting for the uploader is refused too.
    await env.http().post('/api/workflow/delegations').set(auth('checker1')).send({ to_user_id: id.sup, starts_on: '2000-01-01', ends_on: '2999-12-31' });
    assert.equal((await act('sup', task.id, 'approve')).status, 403);
    assert.equal((await act('checker2', task.id, 'approve')).status, 201);
    // Whoever uploaded the current version is blocked as well, even if someone else created the document.
    const doc2 = await upload('maker', 'tariff');
    await env.http().post(`/api/edms/documents/${doc2}/versions`).set(auth('checker2')).attach('file', Buffer.from('tariff v2'), 'tariff2.txt');
    const i2 = (await start('maker', doc2, 'DOC_STANDARD')).body;
    assert.equal((await act('checker2', pending(i2)[0].id, 'approve')).status, 403);
    assert.equal((await act('checker1', pending(i2)[0].id, 'approve')).status, 201);
  });

  it('returns with a comment, and the document can go round again', async () => {
    const doc = await upload('maker', 'sop');
    const inst = (await start('maker', doc, 'DOC_STANDARD')).body;
    assert.equal((await act('checker1', pending(inst)[0].id, 'return')).status, 400);
    const r = await act('checker1', pending(inst)[0].id, 'return', { comment: 'Attach the annexure' });
    assert.equal(r.body.status, 'returned');
    assert.equal((await env.http().get(`/api/edms/documents/${doc}`).set(auth('maker'))).body.status, 'draft');
    const again = await start('maker', doc, 'DOC_STANDARD');
    assert.equal(again.status, 201);
    const rej = await act('checker2', pending(again.body)[0].id, 'reject', { comment: 'Not needed' });
    assert.equal(rej.body.status, 'rejected');
    assert.equal((await env.http().get(`/api/edms/documents/${doc}`).set(auth('maker'))).body.status, 'rejected');
    const all = await env.http().get(`/api/workflow/documents/${doc}`).set(auth('maker'));
    assert.equal(all.body.earlier.length, 1);
  });

  it('needs every parallel reviewer when the step says all', async () => {
    const doc = await upload('maker', 'board-paper', 'BOARD');
    let inst = (await start('maker', doc, 'BOARD_PAPER')).body;
    assert.equal(pending(inst).length, 2);
    const crmTask = pending(inst).find((k: any) => k.assignee === 'Credit Risk Management');
    inst = (await act('crm', crmTask.id, 'approve')).body;
    assert.equal(inst.current_step, 0);
    assert.equal(pending(inst).length, 1);
    // The CRM reviewer cannot also take the ICC task.
    assert.equal((await act('crm', pending(inst)[0].id, 'approve')).status, 403);
    inst = (await act('icc', pending(inst)[0].id, 'approve')).body;
    assert.equal(inst.current_step, 1);
  });

  it('lets a delegate act for the assignee and records it', async () => {
    const doc = await upload('maker', 'delegated');
    let inst = (await start('maker', doc, 'DOC_STANDARD')).body;
    inst = (await act('checker1', pending(inst)[0].id, 'approve')).body;
    const d = await env.http().post('/api/workflow/delegations').set(auth('head')).send({ to_user_id: id.icc, starts_on: '2000-01-01', ends_on: '2999-12-31', reason: 'Leave' });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    const r = await act('icc', pending(inst)[0].id, 'approve');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const h = r.body.history.at(-1);
    assert.equal(h.user, 'icc');
    assert.equal(h.on_behalf_of_name, 'head');
    await env.http().delete(`/api/workflow/delegations/${d.body.id}`).set(auth('head'));
  });

  it('escalates overdue steps once', async () => {
    const doc = await upload('maker', 'late');
    const inst = (await start('maker', doc, 'DOC_STANDARD')).body;
    await env.knex('workflow_task').where({ id: pending(inst)[0].id }).update({ due_at: env.knex.raw(`now() - interval '1 hour'`) });
    const e = await env.http().post('/api/workflow/escalate').set(auth('dm'));
    assert.ok(e.body.escalated >= 1);
    assert.equal((await env.http().post('/api/workflow/escalate').set(auth('dm'))).body.escalated, 0);
    const n = await env.http().get('/api/notifications').set(auth('checker2'));
    assert.ok(n.body.rows.some((x: any) => x.title.startsWith('Overdue approval')));
    const c = await env.http().get('/api/workflow/counts').set(auth('checker2'));
    assert.ok(c.body.my_overdue >= 1);
  });

  it('registers, assigns and answers an incoming letter with an approved, dispatched reply', async () => {
    const inc = await env.http().post('/api/correspondence/in').set(auth('maker'))
      .field('subject', 'Explanation for late CIB reporting').field('organization', 'Bangladesh Bank, DOS').field('external_ref', 'BB/DOS/CIB/2026/552')
      .field('mode', 'courier').field('priority', 'high').field('letter_date', '2026-12-18')
      .attach('files', Buffer.from('Please explain the delay in CIB reporting within seven working days'), 'bb-letter.txt');
    assert.equal(inc.status, 201, JSON.stringify(inc.body));
    assert.match(inc.body.ref_no, /^IN-\d{4}-\d{6}$/);
    assert.equal(inc.body.status, 'received');
    assert.equal(inc.body.documents.length, 1);
    const a = await env.http().post(`/api/correspondence/in/${inc.body.id}/assign`).set(auth('checker1')).send({ department_id: depts.CAD, responsible_user_id: id.maker, due_date: '2020-01-01', note: 'Draft a reply' });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal(a.body.status, 'assigned');
    assert.equal(a.body.overdue, true);
    assert.ok((await env.http().get('/api/notifications').set(auth('maker'))).body.rows.some((n: any) => n.title.includes(inc.body.ref_no)));
    assert.equal((await env.http().get('/api/correspondence/in').query({ overdue: '1' }).set(auth('maker'))).body.total, 1);

    const out = await env.http().post('/api/correspondence/out').set(auth('maker')).send({ subject: 'Reply: late CIB reporting', organization: 'Bangladesh Bank, DOS', related_id: inc.body.id, body: 'The delay was due to a system migration.' });
    assert.equal(out.status, 201, JSON.stringify(out.body));
    assert.equal(out.body.status, 'draft');
    const att = await env.http().post(`/api/correspondence/out/${out.body.id}/files`).set(auth('maker')).attach('files', Buffer.from('signed reply v1'), 'reply.txt');
    assert.equal(att.status, 201, JSON.stringify(att.body));
    const replyDoc = att.body.documents[0].id;
    assert.equal((await env.http().post(`/api/correspondence/out/${out.body.id}/dispatch`).set(auth('maker')).send({ mode: 'email' })).status, 409);
    const sub = await env.http().post(`/api/correspondence/out/${out.body.id}/submit`).set(auth('maker')).send({ template_id: tpl.OUTGOING_LETTER });
    assert.equal(sub.status, 201, JSON.stringify(sub.body));
    assert.equal(sub.body.status, 'pending_approval');
    let inst = sub.body.workflow.current;
    assert.equal(pending(inst)[0].assignee, 'sup');
    assert.equal((await env.http().put(`/api/correspondence/out/${out.body.id}`).set(auth('maker')).send({ subject: 'changed' })).status, 409);
    inst = (await act('sup', pending(inst)[0].id, 'approve')).body;
    inst = (await act('head', pending(inst)[0].id, 'approve')).body;
    inst = (await act('dm', pending(inst)[0].id, 'approve')).body;
    assert.equal(inst.status, 'approved');
    const approved = await env.http().get(`/api/correspondence/out/${out.body.id}`).set(auth('maker'));
    assert.equal(approved.body.status, 'approved');
    assert.equal(approved.body.approved_by_user.full_name, 'dm');
    // The approved letter's file is frozen.
    const swap = await env.http().post(`/api/edms/documents/${replyDoc}/versions`).set(auth('maker')).attach('file', Buffer.from('different text'), 'reply2.txt');
    assert.equal(swap.status, 409);
    const sent = await env.http().post(`/api/correspondence/out/${out.body.id}/dispatch`).set(auth('maker')).send({ mode: 'email', dispatch_ref: 'msg-1' });
    assert.equal(sent.body.status, 'dispatched');
    const after = await env.http().get(`/api/correspondence/in/${inc.body.id}`).set(auth('maker'));
    assert.equal(after.body.status, 'responded');
    assert.equal(after.body.related[0].ref_no, out.body.ref_no);
    const closed = await env.http().post(`/api/correspondence/in/${inc.body.id}/status`).set(auth('maker')).send({ status: 'closed' });
    assert.equal(closed.body.status, 'closed');
    const stats = await env.http().get('/api/correspondence/stats').set(auth('dm'));
    assert.equal(stats.status, 200);
  });
});
