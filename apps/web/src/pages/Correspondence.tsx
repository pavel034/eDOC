import { useState } from 'react';
import { App, Button, Card, Col, DatePicker, Descriptions, Empty, Form, Input, Modal, Row, Select, Space, Spin, Table, Tag, Timeline, Typography, Upload } from 'antd';
import { CloudUploadOutlined, DownloadOutlined, EditOutlined, InboxOutlined, MailOutlined, PaperClipOutlined, SendOutlined, UserSwitchOutlined } from '@ant-design/icons';
import type { UploadFile } from 'antd/es/upload/interface';
import dayjs from 'dayjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, openFile, postForm, type Letter, type LetterRow } from '../api';
import { useAuth } from '../auth';
import { ConfidentialityTag, useEdmsLookups } from '../components/EdmsTags';
import { WorkflowPanel } from '../components/WorkflowPanel';

type Dir = 'in' | 'out';
export const LETTER_STATUS: Record<string, [string, string]> = {
  received: ['Received', 'blue'], assigned: ['Assigned', 'geekblue'], in_progress: ['In progress', 'gold'], awaiting_response: ['Awaiting response', 'orange'],
  responded: ['Responded', 'green'], closed: ['Closed', 'default'],
  draft: ['Draft', 'default'], pending_approval: ['Pending approval', 'gold'], approved: ['Approved', 'green'], rejected: ['Rejected', 'red'], dispatched: ['Dispatched', 'cyan'], cancelled: ['Cancelled', 'default'],
};
const PRIORITY: Record<string, string> = { low: 'default', normal: 'blue', high: 'orange', urgent: 'red' };
const MODES = ['courier', 'post', 'email', 'hand', 'fax', 'portal'];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1).replace('_', ' ');
export const LetterStatus = ({ s }: { s: string }) => <Tag color={LETTER_STATUS[s]?.[1]}>{LETTER_STATUS[s]?.[0] ?? s}</Tag>;

function LetterForm({ dir, open, onClose, related }: { dir: Dir; open: boolean; onClose: () => void; related?: { id: number; organization: string | null; subject: string; ref_no: string } }) {
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const lookups = useEdmsLookups();
  const [form] = Form.useForm();
  const [files, setFiles] = useState<UploadFile[]>([]);
  const save = useMutation({
    mutationFn: async (allow: boolean) => {
      const v = await form.validateFields();
      const fd = new FormData();
      for (const f of files) fd.append('files', f.originFileObj as File, f.name);
      for (const [k, val] of Object.entries(v)) {
        if (val === undefined || val === null || val === '') continue;
        fd.append(k, dayjs.isDayjs(val) ? val.format('YYYY-MM-DD') : String(val));
      }
      if (related) fd.append('related_id', String(related.id));
      if (allow) fd.append('allow_duplicates', '1');
      return postForm<Letter>(`/correspondence/${dir}`, fd);
    },
    onSuccess: (l) => { qc.invalidateQueries({ queryKey: ['letters'] }); message.success(`Registered as ${l.ref_no}`); setFiles([]); form.resetFields(); onClose(); navigate(`/correspondence/${dir}/${l.id}`); },
    onError: (e: Error & { status?: number }) => {
      if (e.status === 409) modal.confirm({ title: 'A file is already in the repository', content: e.message, okText: 'Save anyway', onOk: () => save.mutate(true) });
      else message.error(e.message);
    },
  });
  const opts = (rows?: Array<{ id: number; name?: string; full_name?: string }>) => rows?.map((r) => ({ value: r.id, label: r.name ?? r.full_name }));
  return (
    <Modal open={open} onCancel={onClose} onOk={() => save.mutate(false)} confirmLoading={save.isPending} width={780} destroyOnHidden
      title={dir === 'in' ? 'Register an incoming letter' : related ? `Reply to ${related.ref_no}` : 'Draft an outgoing letter'} okText={dir === 'in' ? 'Register' : 'Save draft'}>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={related ? { organization: related.organization, subject: `Reply: ${related.subject}` } : { priority: 'normal' }}>
        <Row gutter={12}>
          <Col span={24}><Form.Item name="subject" label="Subject" rules={[{ required: true }]}><Input maxLength={1000} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="organization" label={dir === 'in' ? 'Sender organization' : 'Recipient organization'} rules={[{ required: true }]}><Input maxLength={300} placeholder="e.g. Bangladesh Bank, BRPD" /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="person" label={dir === 'in' ? 'Sender name' : 'Recipient name'}><Input maxLength={200} /></Form.Item></Col>
          {dir === 'in' && <Col xs={24} md={12}><Form.Item name="external_ref" label="Their reference number"><Input maxLength={200} /></Form.Item></Col>}
          <Col xs={12} md={6}><Form.Item name="letter_date" label="Letter date"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          {dir === 'in' && <Col xs={12} md={6}><Form.Item name="received_on" label="Received on" tooltip="Left blank, today"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>}
          <Col xs={12} md={6}><Form.Item name="mode" label={dir === 'in' ? 'Received by' : 'Send by'}><Select allowClear options={MODES.map((m) => ({ value: m, label: cap(m) }))} /></Form.Item></Col>
          <Col xs={12} md={6}><Form.Item name="priority" label="Priority"><Select options={Object.keys(PRIORITY).map((m) => ({ value: m, label: cap(m) }))} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="department_id" label={dir === 'in' ? 'Assign to department' : 'Department'}><Select allowClear showSearch optionFilterProp="label" options={opts(lookups.data?.departments)} /></Form.Item></Col>
          {dir === 'in' && <Col xs={24} md={12}><Form.Item name="responsible_user_id" label="Responsible officer"><Select allowClear showSearch optionFilterProp="label" options={opts(lookups.data?.users)} /></Form.Item></Col>}
          {dir === 'in' && <Col xs={12} md={6}><Form.Item name="due_date" label="Reply by"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>}
          <Col xs={12} md={6}><Form.Item name="confidentiality" label="Confidentiality"><Select allowClear placeholder="Internal" options={['public', 'internal', 'confidential', 'restricted'].map((v) => ({ value: v, label: cap(v) }))} /></Form.Item></Col>
          {dir === 'out' && <Col span={24}><Form.Item name="address" label="Address"><Input.TextArea rows={2} maxLength={1000} /></Form.Item></Col>}
          {dir === 'out' && <Col span={24}><Form.Item name="body" label="Letter text" tooltip="Or attach the signed letter below"><Input.TextArea rows={5} /></Form.Item></Col>}
          <Col span={24}><Form.Item name="remarks" label="Remarks"><Input.TextArea rows={2} /></Form.Item></Col>
        </Row>
      </Form>
      <Upload.Dragger multiple fileList={files} beforeUpload={() => false} onChange={(i) => setFiles(i.fileList)}>
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p className="ant-upload-text">{dir === 'in' ? 'Drop the scanned letter and its enclosures' : 'Drop the letter and enclosures'}</p>
        <p className="ant-upload-hint">Files are filed in the document repository under {dir === 'in' ? 'Incoming' : 'Outgoing'} Correspondence.</p>
      </Upload.Dragger>
    </Modal>
  );
}

export function CorrespondenceListPage({ dir }: { dir: Dir }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const lookups = useEdmsLookups();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? undefined;
  const set = (k: string, v?: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); if (k !== 'page') n.delete('page'); setParams(n, { replace: true }); };
  const query = new URLSearchParams(params); query.delete('new');
  const { data, isLoading } = useQuery({ queryKey: ['letters', dir, query.toString()], queryFn: () => api<{ total: number; rows: LetterRow[] }>(`/correspondence/${dir}?${query}`) });
  const statuses = dir === 'in' ? ['open', 'received', 'assigned', 'in_progress', 'awaiting_response', 'responded', 'closed'] : ['draft', 'pending_approval', 'approved', 'rejected', 'dispatched'];
  return (
    <Card title={dir === 'in' ? 'Incoming Correspondence' : 'Outgoing Correspondence'}
      extra={can('correspondence.register') && <Button type="primary" icon={dir === 'in' ? <MailOutlined /> : <SendOutlined />} onClick={() => set('new', '1')}>{dir === 'in' ? 'Register letter' : 'New letter'}</Button>}>
      <Space wrap style={{ marginBottom: 12 }}>
        <Input.Search allowClear placeholder="Reference, subject, organization" defaultValue={get('q')} onSearch={(v) => set('q', v.trim() || undefined)} style={{ width: 300 }} />
        <Select allowClear placeholder="Status" style={{ width: 190 }} value={get('status')} onChange={(v) => set('status', v)} options={statuses.map((s) => ({ value: s, label: s === 'open' ? 'All open' : LETTER_STATUS[s][0] }))} />
        <Select allowClear placeholder="Department" style={{ width: 220 }} value={get('department_id') ? Number(get('department_id')) : undefined} showSearch optionFilterProp="label"
          options={lookups.data?.departments.map((d) => ({ value: d.id, label: d.name }))} onChange={(v) => set('department_id', v ? String(v) : undefined)} />
        <Select allowClear placeholder="Priority" style={{ width: 130 }} value={get('priority')} onChange={(v) => set('priority', v)} options={Object.keys(PRIORITY).map((p) => ({ value: p, label: cap(p) }))} />
        {dir === 'in' && <Button type={get('overdue') ? 'primary' : 'default'} danger={!!get('overdue')} onClick={() => set('overdue', get('overdue') ? undefined : '1')}>Overdue</Button>}
        <Button type={get('mine') ? 'primary' : 'default'} onClick={() => set('mine', get('mine') ? undefined : '1')}>Mine</Button>
      </Space>
      <Table<LetterRow> rowKey="id" size="middle" loading={isLoading} dataSource={data?.rows ?? []} scroll={{ x: 900 }}
        pagination={{ current: Number(get('page') ?? 1), pageSize: 25, total: data?.total ?? 0, onChange: (p) => set('page', String(p)), showTotal: (t) => `${t} letter${t === 1 ? '' : 's'}` }}
        onRow={(r) => ({ onClick: () => navigate(`/correspondence/${dir}/${r.id}`), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Reference', width: 170, render: (_, r) => <span><b>{r.ref_no}</b>{r.external_ref && <><br /><small style={{ color: '#888' }}>{r.external_ref}</small></>}</span> },
          { title: 'Subject', render: (_, r) => <span>{r.subject}{r.attachments > 0 && <PaperClipOutlined style={{ marginLeft: 6, color: '#888' }} />}<br /><small style={{ color: '#888' }}>{dir === 'in' ? 'From' : 'To'} {r.organization}{r.person ? `, ${r.person}` : ''}{r.related_ref ? ` · re ${r.related_ref}` : ''}</small></span> },
          { title: dir === 'in' ? 'Received' : 'Sent', width: 110, render: (_, r) => { const d = dir === 'in' ? r.received_on : r.sent_on; return d ? dayjs(d).format('D MMM YYYY') : '-'; } },
          { title: dir === 'in' ? 'With' : 'Prepared by', width: 200, render: (_, r) => (dir === 'in' ? <span>{r.department ?? '-'}{r.responsible && <><br /><small style={{ color: '#888' }}>{r.responsible}</small></>}</span> : r.prepared_by_name) },
          ...(dir === 'in' ? [{ title: 'Reply by', width: 120, render: (_: unknown, r: LetterRow) => (r.due_date ? <span style={{ color: r.overdue ? '#FF5A33' : undefined, fontWeight: r.overdue ? 600 : undefined }}>{dayjs(r.due_date).format('D MMM YYYY')}</span> : '-') }] : []),
          { title: 'Status', width: 170, render: (_, r) => <Space size={4} wrap><LetterStatus s={r.status} />{r.priority !== 'normal' && <Tag color={PRIORITY[r.priority]}>{cap(r.priority)}</Tag>}</Space> },
        ]} />
      <LetterForm dir={dir} open={get('new') === '1'} onClose={() => set('new')} />
    </Card>
  );
}

export function CorrespondenceDetailPage({ dir }: { dir: Dir }) {
  const { id } = useParams();
  const letterId = Number(id);
  const qc = useQueryClient();
  const { message } = App.useApp();
  const lookups = useEdmsLookups();
  const key = ['letters', dir, 'one', letterId];
  const { data: l, isLoading, error } = useQuery({ queryKey: key, queryFn: () => api<Letter>(`/correspondence/${dir}/${letterId}`) });
  const [modal, setModal] = useState<null | 'assign' | 'status' | 'dispatch' | 'edit' | 'reply' | 'attach'>(null);
  const [form] = Form.useForm();
  const [files, setFiles] = useState<UploadFile[]>([]);
  const done = (msg: string) => (x: Letter) => { qc.setQueryData(key, x); qc.invalidateQueries({ queryKey: ['letters', dir] }); message.success(msg); setModal(null); form.resetFields(); setFiles([]); };
  const fail = (e: Error) => message.error(e.message);
  const dates = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dayjs.isDayjs(x) ? x.format('YYYY-MM-DD') : x ?? null]));
  const run = useMutation({
    mutationFn: async () => {
      if (modal === 'attach') { const fd = new FormData(); files.forEach((f) => fd.append('files', f.originFileObj as File, f.name)); fd.append('allow_duplicates', '1'); return postForm<Letter>(`/correspondence/${dir}/${letterId}/files`, fd); }
      const v = dates(await form.validateFields());
      if (modal === 'assign') return api<Letter>(`/correspondence/in/${letterId}/assign`, { body: v });
      if (modal === 'status') return api<Letter>(`/correspondence/in/${letterId}/status`, { body: v });
      if (modal === 'dispatch') return api<Letter>(`/correspondence/out/${letterId}/dispatch`, { body: v });
      return api<Letter>(`/correspondence/${dir}/${letterId}`, { method: 'PUT', body: v });
    },
    onSuccess: (x) => done({ assign: 'Assigned', status: 'Updated', dispatch: 'Recorded as dispatched', edit: 'Saved', attach: 'Files added', reply: '' }[modal!] ?? 'Saved')(x),
    onError: fail,
  });

  if (isLoading) return <Spin />;
  if (error || !l) return <Card><Empty description={(error as Error)?.message ?? 'Not found'} /></Card>;
  const users = lookups.data?.users.map((u) => ({ value: u.id, label: u.full_name }));
  const depts = lookups.data?.departments.map((u) => ({ value: u.id, label: u.name }));
  const open = (m: typeof modal) => {
    form.resetFields();
    if (m === 'assign') form.setFieldsValue({ department_id: l.department_id, responsible_user_id: l.responsible_user_id, due_date: l.due_date ? dayjs(l.due_date) : null });
    if (m === 'edit') form.setFieldsValue({ subject: l.subject, organization: l.organization, person: l.person, external_ref: l.external_ref, priority: l.priority, remarks: l.remarks, body: l.body, address: l.address, mode: l.mode });
    if (m === 'dispatch') form.setFieldsValue({ sent_on: dayjs(), mode: l.mode ?? 'courier' });
    setModal(m);
  };
  const d = (x: string | null) => (x ? dayjs(x).format('D MMM YYYY') : '-');

  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <Card>
        <Typography.Text type="secondary"><Link to={`/correspondence/${dir}`}>{dir === 'in' ? 'Incoming' : 'Outgoing'} Correspondence</Link></Typography.Text>
        <Typography.Title level={3} style={{ margin: '4px 0' }}>{l.subject}</Typography.Title>
        <Space wrap size={6} style={{ marginBottom: 12 }}>
          <Typography.Text strong copyable>{l.ref_no}</Typography.Text><LetterStatus s={l.status} />
          {l.priority !== 'normal' && <Tag color={PRIORITY[l.priority]}>{cap(l.priority)} priority</Tag>}
          <ConfidentialityTag value={l.confidentiality} />
          {l.overdue && <Tag color="red">Reply overdue</Tag>}
        </Space>
        <div>
          <Space wrap>
            {l.can?.assign && <Button icon={<UserSwitchOutlined />} onClick={() => open('assign')}>Assign</Button>}
            {l.can?.progress && <Button onClick={() => open('status')}>Update status</Button>}
            {l.can?.reply && <Button type="primary" icon={<SendOutlined />} onClick={() => setModal('reply')}>Draft reply</Button>}
            {l.can?.dispatch && <Button type="primary" icon={<SendOutlined />} onClick={() => open('dispatch')}>Record as dispatched</Button>}
            {l.can?.attach && <Button icon={<CloudUploadOutlined />} onClick={() => setModal('attach')}>Add files</Button>}
            {l.can?.edit && <Button icon={<EditOutlined />} onClick={() => open('edit')}>Edit</Button>}
          </Space>
        </div>
      </Card>
      <Row gutter={16}>
        <Col xs={24} xl={14}>
          <Space orientation="vertical" size={16} style={{ width: '100%' }}>
            <Card size="small" title="Details">
              <Descriptions column={{ xs: 1, md: 2 }} size="small" styles={{ label: { color: '#6b7b83' } }}>
                <Descriptions.Item label={dir === 'in' ? 'From' : 'To'}>{l.organization}{l.person ? `, ${l.person}` : ''}</Descriptions.Item>
                {dir === 'in' && <Descriptions.Item label="Their reference">{l.external_ref ?? '-'}</Descriptions.Item>}
                <Descriptions.Item label="Letter date">{d(l.letter_date)}</Descriptions.Item>
                <Descriptions.Item label={dir === 'in' ? 'Received on' : 'Sent on'}>{d(dir === 'in' ? l.received_on : l.sent_on)}</Descriptions.Item>
                <Descriptions.Item label={dir === 'in' ? 'Received by' : 'Sent by'}>{l.mode ? cap(l.mode) : '-'}{l.dispatch_ref ? ` · ${l.dispatch_ref}` : ''}</Descriptions.Item>
                <Descriptions.Item label="Department">{l.department?.name ?? '-'}</Descriptions.Item>
                {dir === 'in' && <Descriptions.Item label="Responsible officer">{l.responsible?.full_name ?? '-'}</Descriptions.Item>}
                {dir === 'in' && <Descriptions.Item label="Reply by">{d(l.due_date)}</Descriptions.Item>}
                {dir === 'out' && <Descriptions.Item label="Prepared by">{l.prepared_by_user?.full_name ?? '-'}</Descriptions.Item>}
                {dir === 'out' && <Descriptions.Item label="Approved by">{l.approved_by_user?.full_name ?? '-'}</Descriptions.Item>}
                <Descriptions.Item label="Registered by">{l.created_by_user?.full_name} · {dayjs(l.created_at).format('D MMM YYYY, HH:mm')}</Descriptions.Item>
                {l.address && <Descriptions.Item label="Address" span={2}><span style={{ whiteSpace: 'pre-wrap' }}>{l.address}</span></Descriptions.Item>}
                {l.remarks && <Descriptions.Item label="Remarks" span={2}><span style={{ whiteSpace: 'pre-wrap' }}>{l.remarks}</span></Descriptions.Item>}
              </Descriptions>
              {l.body && <><Typography.Text strong>Letter text</Typography.Text><div style={{ whiteSpace: 'pre-wrap', background: '#fafbfb', border: '1px solid #e4eaec', padding: 12, borderRadius: 4, marginTop: 6 }}>{l.body}</div></>}
            </Card>
            <Card size="small" title="Attachments">
              {l.documents?.length ? l.documents.map((doc) => (
                <div key={doc.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f0f0f0' }}>
                  {doc.hidden ? <Typography.Text type="secondary">A document you do not have access to</Typography.Text> : <Link to={`/repository/${doc.id}`}><PaperClipOutlined /> {doc.title} <Typography.Text type="secondary">({doc.doc_no})</Typography.Text></Link>}
                  {doc.can_download && doc.version && <Button size="small" type="text" icon={<DownloadOutlined />} onClick={() => openFile(`/edms/versions/${doc.version!.id}/file`, doc.version!.file_name).catch(fail)} />}
                </div>
              )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No files" />}
            </Card>
            {(l.related?.length ?? 0) > 0 && (
              <Card size="small" title="Related letters">
                {l.related!.map((r) => <div key={r.id} style={{ padding: '4px 0' }}><Link to={`/correspondence/${r.direction}/${r.id}`}>{r.ref_no}</Link> · {r.subject} <LetterStatus s={r.status} /></div>)}
              </Card>
            )}
          </Space>
        </Col>
        <Col xs={24} xl={10}>
          <Space orientation="vertical" size={16} style={{ width: '100%' }}>
            {dir === 'out' && <WorkflowPanel queryKey={key} current={l.workflow?.current ?? null} module="outgoing" canSubmit={!!l.can?.submit} startPath={`/correspondence/out/${letterId}/submit`} />}
            <Card size="small" title="Movement">
              <Timeline items={(l.log ?? []).map((x) => ({ content: <span><b>{cap(x.action)}</b>{x.user ? ` by ${x.user}` : ''}{x.detail ? ` · ${x.detail}` : ''}<br /><small style={{ color: '#888' }}>{dayjs(x.at).format('D MMM YYYY, HH:mm')}</small></span> }))} />
            </Card>
          </Space>
        </Col>
      </Row>

      <LetterForm dir="out" open={modal === 'reply'} onClose={() => setModal(null)} related={{ id: l.id, organization: l.organization, subject: l.subject, ref_no: l.ref_no }} />
      <Modal open={!!modal && modal !== 'reply'} onCancel={() => setModal(null)} onOk={() => run.mutate()} confirmLoading={run.isPending} destroyOnHidden
        title={modal && { assign: 'Assign the letter', status: 'Update status', dispatch: 'Record as dispatched', edit: 'Edit the letter', attach: 'Add files', reply: '' }[modal]}
        okButtonProps={{ disabled: modal === 'attach' && !files.length }}>
        {modal === 'attach' ? (
          <Upload.Dragger multiple fileList={files} beforeUpload={() => false} onChange={(i) => setFiles(i.fileList)}><p className="ant-upload-text">Drop files here or click to choose</p></Upload.Dragger>
        ) : (
          <Form form={form} layout="vertical">
            {modal === 'assign' && <>
              <Form.Item name="department_id" label="Department"><Select allowClear showSearch optionFilterProp="label" options={depts} /></Form.Item>
              <Form.Item name="responsible_user_id" label="Responsible officer"><Select allowClear showSearch optionFilterProp="label" options={users} /></Form.Item>
              <Form.Item name="due_date" label="Reply by"><DatePicker style={{ width: '100%' }} /></Form.Item>
              <Form.Item name="note" label="Instruction"><Input.TextArea rows={2} /></Form.Item>
            </>}
            {modal === 'status' && <>
              <Form.Item name="status" label="Status" rules={[{ required: true }]}><Select options={['in_progress', 'awaiting_response', 'closed'].map((s) => ({ value: s, label: LETTER_STATUS[s][0] }))} /></Form.Item>
              <Form.Item name="note" label="Note" tooltip="Required to close a letter that has no reply"><Input.TextArea rows={2} /></Form.Item>
            </>}
            {modal === 'dispatch' && <>
              <Form.Item name="sent_on" label="Sent on" rules={[{ required: true }]}><DatePicker style={{ width: '100%' }} /></Form.Item>
              <Form.Item name="mode" label="Sent by" rules={[{ required: true }]}><Select options={MODES.map((m) => ({ value: m, label: cap(m) }))} /></Form.Item>
              <Form.Item name="dispatch_ref" label="Tracking or email reference"><Input maxLength={200} /></Form.Item>
            </>}
            {modal === 'edit' && <>
              <Form.Item name="subject" label="Subject" rules={[{ required: true }]}><Input /></Form.Item>
              <Form.Item name="organization" label="Organization"><Input /></Form.Item>
              <Form.Item name="person" label="Name"><Input /></Form.Item>
              {dir === 'in' && <Form.Item name="external_ref" label="Their reference"><Input /></Form.Item>}
              <Form.Item name="priority" label="Priority"><Select options={Object.keys(PRIORITY).map((p) => ({ value: p, label: cap(p) }))} /></Form.Item>
              <Form.Item name="mode" label="Mode"><Select allowClear options={MODES.map((m) => ({ value: m, label: cap(m) }))} /></Form.Item>
              {dir === 'out' && <Form.Item name="address" label="Address"><Input.TextArea rows={2} /></Form.Item>}
              {dir === 'out' && <Form.Item name="body" label="Letter text"><Input.TextArea rows={5} /></Form.Item>}
              <Form.Item name="remarks" label="Remarks"><Input.TextArea rows={2} /></Form.Item>
            </>}
          </Form>
        )}
      </Modal>
    </Space>
  );
}
