import { useEffect, useState } from 'react';
import { App, Button, Card, Checkbox, Col, DatePicker, Descriptions, Empty, Form, Input, Modal, Popconfirm, Row, Select, Space, Spin, Table, Tabs, Tag, Timeline, Typography, Upload } from 'antd';
import { ContainerOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, ExportOutlined, HistoryOutlined, LockOutlined, RollbackOutlined, UploadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, blobUrl, openFile, postForm, type EdmsDocument, type EdmsVersion, type WfInstance } from '../api';
import { WorkflowPanel } from '../components/WorkflowPanel';
import { ConfidentialityTag, DocStatusTag, DOC_STATUS_LABELS, fileSize, useEdmsLookups } from '../components/EdmsTags';

const PREVIEWABLE = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/plain)$/;
const ACTIONS: Record<string, string> = {
  upload: 'Uploaded', version: 'New version', update: 'Details changed', view: 'Viewed', preview: 'Previewed', download: 'Downloaded',
  archive: 'Archived', restore: 'Restored', access: 'Access changed', workflow: 'Approval',
};

function Preview({ version }: { version: EdmsVersion }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ok = PREVIEWABLE.test(version.mime_type);
  useEffect(() => {
    if (!ok) return;
    let u: string | null = null;
    let live = true;
    blobUrl(`/edms/versions/${version.id}/file?inline=1`).then((x) => { u = x; if (live) setUrl(x); }).catch((e: Error) => live && setError(e.message));
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [version.id, ok]);
  if (!ok) return <Empty description={`No preview for ${version.file_name}. Download it to open.`} />;
  if (error) return <Empty description={error} />;
  if (!url) return <div style={{ textAlign: 'center', padding: 48 }}><Spin /></div>;
  if (version.mime_type.startsWith('image/')) return <img src={url} alt={version.file_name} style={{ maxWidth: '100%', border: '1px solid #e4eaec' }} />;
  return <iframe title="preview" src={url} style={{ width: '100%', height: '75vh', border: '1px solid #e4eaec', borderRadius: 4, background: '#fff' }} />;
}

function EditModal({ doc, open, onClose }: { doc: EdmsDocument; open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const lookups = useEdmsLookups();
  const [form] = Form.useForm();
  const save = useMutation({
    mutationFn: async () => {
      const v = await form.validateFields();
      const body: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v)) body[k] = dayjs.isDayjs(val) ? val.format('YYYY-MM-DD') : val ?? null;
      return api<EdmsDocument>(`/edms/documents/${doc.id}`, { method: 'PUT', body });
    },
    onSuccess: (d) => { qc.setQueryData(['edms', 'doc', doc.id], d); qc.invalidateQueries({ queryKey: ['edms', 'list'] }); message.success('Saved'); onClose(); },
    onError: (e: Error) => message.error(e.message),
  });
  const d = (s: string | null) => (s ? dayjs(s) : null);
  return (
    <Modal open={open} onCancel={onClose} onOk={() => save.mutate()} okButtonProps={{ loading: save.isPending }} title={`Edit ${doc.doc_no}`} width={760} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{
        title: doc.title, subject: doc.subject, description: doc.description, category_id: doc.category_id, department_id: doc.department_id, branch_id: doc.branch_id,
        responsible_user_id: doc.responsible_user_id, reference_no: doc.reference_no, status: doc.status === 'archived' ? undefined : doc.status, confidentiality: doc.confidentiality,
        tags: doc.tags, document_date: d(doc.document_date), expiry_date: d(doc.expiry_date), retention_until: d(doc.retention_until),
      }}>
        <Row gutter={12}>
          <Col span={24}><Form.Item name="title" label="Title" rules={[{ required: true }]}><Input maxLength={500} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="category_id" label="Category" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={lookups.data?.categories.map((c) => ({ value: c.id, label: c.name }))} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="confidentiality" label="Confidentiality"><Select options={['public', 'internal', 'confidential', 'restricted'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="status" label="Status"><Select options={Object.entries(DOC_STATUS_LABELS).filter(([k]) => k !== 'archived' && (doc.can.approve || k === doc.status || !['approved', 'rejected'].includes(k))).map(([value, label]) => ({ value, label }))} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="department_id" label="Department"><Select allowClear showSearch optionFilterProp="label" options={lookups.data?.departments.map((x) => ({ value: x.id, label: x.name }))} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="branch_id" label="Branch"><Select allowClear showSearch optionFilterProp="label" options={lookups.data?.branches.map((x) => ({ value: x.id, label: x.name }))} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="responsible_user_id" label="Responsible officer"><Select allowClear showSearch optionFilterProp="label" options={lookups.data?.users.map((u) => ({ value: u.id, label: u.full_name }))} /></Form.Item></Col>
          <Col span={24}><Form.Item name="subject" label="Subject"><Input maxLength={1000} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="reference_no" label="Reference number"><Input maxLength={200} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="document_date" label="Document date"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="expiry_date" label="Expiry date"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="retention_until" label="Keep until"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={24}><Form.Item name="tags" label="Tags"><Select mode="tags" tokenSeparators={[',']} /></Form.Item></Col>
          <Col span={24}><Form.Item name="description" label="Description"><Input.TextArea rows={3} /></Form.Item></Col>
        </Row>
      </Form>
    </Modal>
  );
}

function AccessModal({ doc, open, onClose }: { doc: EdmsDocument; open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const lookups = useEdmsLookups();
  const [rows, setRows] = useState(doc.access.map((a) => ({ principal_type: a.principal_type, principal_id: a.principal_id, can_download: a.can_download })));
  const [pick, setPick] = useState<string | undefined>();
  const save = useMutation({
    mutationFn: () => api<EdmsDocument>(`/edms/documents/${doc.id}/access`, { method: 'PUT', body: { grants: rows } }),
    onSuccess: (d) => { qc.setQueryData(['edms', 'doc', doc.id], d); message.success('Access saved'); onClose(); },
    onError: (e: Error) => message.error(e.message),
  });
  const name = (t: string, id: number) => (t === 'user' ? lookups.data?.users.find((u) => u.id === id)?.full_name : t === 'group' ? lookups.data?.groups.find((g) => g.id === id)?.name : lookups.data?.departments.find((x) => x.id === id)?.name) ?? `#${id}`;
  const options = [
    { label: 'Departments', options: (lookups.data?.departments ?? []).map((x) => ({ value: `department:${x.id}`, label: x.name })) },
    { label: 'Roles', options: (lookups.data?.groups ?? []).map((x) => ({ value: `group:${x.id}`, label: x.name })) },
    { label: 'People', options: (lookups.data?.users ?? []).map((x) => ({ value: `user:${x.id}`, label: `${x.full_name} (${x.username})` })) },
  ];
  return (
    <Modal open={open} onCancel={onClose} onOk={() => save.mutate()} okButtonProps={{ loading: save.isPending }} title="Who can see this document" width={640}>
      <p style={{ marginTop: 0, color: '#6b7b83' }}>
        Public and internal documents are open to everyone with repository access. Confidential and restricted documents are seen only by the owner,
        the responsible officer, auditors, and those listed here. For restricted documents, untick "may download" to let someone read the details without opening the file.
      </p>
      <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
        <Select showSearch optionFilterProp="label" placeholder="Add a department, role or person" style={{ width: '100%' }} value={pick} onChange={setPick} options={options} />
        <Button type="primary" disabled={!pick} onClick={() => {
          const [t, id] = pick!.split(':');
          if (!rows.some((r) => r.principal_type === t && r.principal_id === Number(id))) setRows([...rows, { principal_type: t as 'user', principal_id: Number(id), can_download: true }]);
          setPick(undefined);
        }}>Add</Button>
      </Space.Compact>
      <Table size="small" rowKey={(r) => `${r.principal_type}:${r.principal_id}`} dataSource={rows} pagination={false} locale={{ emptyText: 'No one else has been given access' }} columns={[
        { title: 'Who', render: (_, r) => <span><Tag>{r.principal_type === 'group' ? 'role' : r.principal_type}</Tag>{name(r.principal_type, r.principal_id)}</span> },
        { title: 'May download', width: 130, render: (_, r, i) => <Checkbox checked={r.can_download} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, can_download: e.target.checked } : x)))} /> },
        { width: 50, render: (_, __, i) => <Button type="text" danger icon={<DeleteOutlined />} onClick={() => setRows(rows.filter((_, j) => j !== i))} /> },
      ]} />
    </Modal>
  );
}

export function EdmsDocumentPage() {
  const { id } = useParams();
  const docId = Number(id);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { message } = App.useApp();
  const [editing, setEditing] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [versionOpen, setVersionOpen] = useState(false);
  const [vFile, setVFile] = useState<File | null>(null);
  const [vNote, setVNote] = useState('');
  const [shown, setShown] = useState<number | null>(null);
  const { data: doc, isLoading, error } = useQuery({ queryKey: ['edms', 'doc', docId], queryFn: () => api<EdmsDocument>(`/edms/documents/${docId}`) });
  const { data: wf } = useQuery({ queryKey: ['edms', 'wf', docId], queryFn: () => api<{ current: WfInstance | null }>(`/workflow/documents/${docId}`), enabled: !!doc });
  const refresh = (d: EdmsDocument) => { qc.setQueryData(['edms', 'doc', docId], d); qc.invalidateQueries({ queryKey: ['edms', 'list'] }); };
  const act = useMutation({
    mutationFn: (a: 'archive' | 'restore') => api<EdmsDocument>(`/edms/documents/${docId}/${a}`, { method: 'POST' }),
    onSuccess: (d) => { refresh(d); message.success(d.archived_at ? 'Moved to the archive' : 'Restored from the archive'); },
    onError: (e: Error) => message.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => api(`/edms/documents/${docId}`, { method: 'DELETE' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['edms'] }); message.success('Deleted'); navigate('/repository'); },
    onError: (e: Error) => message.error(e.message),
  });
  const newVersion = useMutation({
    mutationFn: () => { const fd = new FormData(); fd.append('file', vFile!); if (vNote) fd.append('note', vNote); return postForm<EdmsDocument>(`/edms/documents/${docId}/versions`, fd); },
    onSuccess: (d) => { refresh(d); setVersionOpen(false); setVFile(null); setVNote(''); setShown(null); message.success(`Version ${d.current_version} saved`); },
    onError: (e: Error) => message.error(e.message),
  });

  if (isLoading) return <Spin />;
  if (error || !doc) return <Card><Empty description={(error as Error)?.message ?? 'Not found'}><Link to="/repository">Back to the repository</Link></Empty></Card>;
  const current = doc.versions.find((v) => v.id === shown) ?? doc.versions[0];
  const download = (v: EdmsVersion) => openFile(`/edms/versions/${v.id}/file`, v.file_name).then(() => qc.invalidateQueries({ queryKey: ['edms', 'doc', docId] })).catch((e: Error) => message.error(e.message));

  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0 }}>
            <Typography.Text type="secondary"><Link to="/repository">Document Repository</Link> / {doc.category?.name}</Typography.Text>
            <Typography.Title level={3} style={{ margin: '4px 0' }}>{doc.title}</Typography.Title>
            <Space wrap size={6}>
              <Typography.Text strong copyable>{doc.doc_no}</Typography.Text>
              <DocStatusTag status={doc.status} />
              <ConfidentialityTag value={doc.confidentiality} />
              <Tag>v{doc.current_version}</Tag>
              {doc.tags.map((t) => <Tag key={t} color="green" style={{ cursor: 'pointer' }} onClick={() => navigate(`/repository?tag=${encodeURIComponent(t)}`)}>{t}</Tag>)}
            </Space>
          </div>
          <Space wrap>
            {doc.can.download && current && <Button icon={<DownloadOutlined />} onClick={() => download(current)}>Download</Button>}
            {doc.can.download && current && PREVIEWABLE.test(current.mime_type) && <Button icon={<ExportOutlined />} onClick={() => openFile(`/edms/versions/${current.id}/file?inline=1`, current.file_name, true).catch((e: Error) => message.error(e.message))}>Open in new tab</Button>}
            {doc.can.upload && !doc.archived_at && <Button icon={<UploadOutlined />} onClick={() => setVersionOpen(true)}>New version</Button>}
            {doc.can.edit && <Button icon={<EditOutlined />} onClick={() => setEditing(true)}>Edit</Button>}
            {doc.can.manage_access && <Button icon={<LockOutlined />} onClick={() => setAccessOpen(true)}>Access</Button>}
            {doc.can.archive && (doc.archived_at
              ? <Button icon={<RollbackOutlined />} loading={act.isPending} onClick={() => act.mutate('restore')}>Restore</Button>
              : <Popconfirm title="Move this document to the archive?" onConfirm={() => act.mutate('archive')}><Button icon={<ContainerOutlined />} loading={act.isPending}>Archive</Button></Popconfirm>)}
            {doc.can.delete && <Popconfirm title="Delete this document and all its versions for good?" okButtonProps={{ danger: true }} onConfirm={() => remove.mutate()}><Button danger icon={<DeleteOutlined />}>Delete</Button></Popconfirm>}
          </Space>
        </div>
      </Card>

      <Row gutter={16}>
        <Col xs={24} xl={15} style={{ marginBottom: 16 }}>
          <Card title={current ? `${current.file_name} · v${current.version_no}` : 'File'} size="small">
            {current && doc.can.download ? <Preview key={current.id} version={current} /> : <Empty description={current ? 'You may read the details of this document but not open its file.' : 'No file'} />}
          </Card>
        </Col>
        <Col xs={24} xl={9}>
          <WorkflowPanel queryKey={['edms', 'wf', docId]} current={wf?.current ?? null} module="document" canSubmit={!doc.archived_at && (doc.can.edit || doc.can.upload)}
            startPath={`/workflow/documents/${docId}/start`} onChange={() => qc.invalidateQueries({ queryKey: ['edms', 'doc', docId] })} />
          <Card size="small" style={{ marginTop: 16 }}>
            <Tabs items={[
              {
                key: 'details', label: 'Details', children: (
                  <Descriptions column={1} size="small" styles={{ label: { width: 150, color: '#6b7b83' } }}>
                    <Descriptions.Item label="Subject">{doc.subject ?? '-'}</Descriptions.Item>
                    <Descriptions.Item label="Reference">{doc.reference_no ?? '-'}</Descriptions.Item>
                    <Descriptions.Item label="Category">{doc.category?.name}</Descriptions.Item>
                    <Descriptions.Item label="Department">{doc.department?.name ?? '-'}</Descriptions.Item>
                    <Descriptions.Item label="Branch">{doc.branch?.name ?? '-'}</Descriptions.Item>
                    <Descriptions.Item label="Owner">{doc.owner?.full_name}</Descriptions.Item>
                    <Descriptions.Item label="Responsible officer">{doc.responsible?.full_name ?? '-'}</Descriptions.Item>
                    <Descriptions.Item label="Document date">{doc.document_date ? dayjs(doc.document_date).format('D MMM YYYY') : '-'}</Descriptions.Item>
                    <Descriptions.Item label="Expiry date">{doc.expiry_date ? dayjs(doc.expiry_date).format('D MMM YYYY') : '-'}</Descriptions.Item>
                    <Descriptions.Item label="Keep until">{doc.retention_until ? dayjs(doc.retention_until).format('D MMM YYYY') : '-'}</Descriptions.Item>
                    <Descriptions.Item label="Uploaded">{dayjs(doc.created_at).format('D MMM YYYY, HH:mm')} by {doc.created_by_user?.full_name}</Descriptions.Item>
                    {doc.archived_at && <Descriptions.Item label="Archived">{dayjs(doc.archived_at).format('D MMM YYYY, HH:mm')}</Descriptions.Item>}
                    {doc.description && <Descriptions.Item label="Description"><span style={{ whiteSpace: 'pre-wrap' }}>{doc.description}</span></Descriptions.Item>}
                  </Descriptions>
                ),
              },
              {
                key: 'versions', label: `Versions (${doc.versions.length})`, children: (
                  <Table<EdmsVersion> size="small" rowKey="id" dataSource={doc.versions} pagination={false}
                    rowClassName={(v) => (v.id === current?.id ? 'ant-table-row-selected' : '')}
                    onRow={(v) => ({ onClick: () => setShown(v.id), style: { cursor: 'pointer' } })}
                    columns={[
                      { title: 'v', dataIndex: 'version_no', width: 40 },
                      { title: 'File', render: (_, v) => <span>{v.file_name}<br /><small style={{ color: '#888' }}>{fileSize(v.size_bytes)} · {dayjs(v.uploaded_at).format('D MMM YYYY')} · {v.uploaded_by}{v.note ? ` · ${v.note}` : ''}</small><br /><small style={{ color: '#888' }}>{v.text_status === 'done' ? `Text indexed (${v.text_length.toLocaleString()} characters)` : v.text_status === 'ocr_pending' ? 'Scanned: waiting for text recognition' : 'No text to index'}</small></span> },
                      { width: 40, render: (_, v) => doc.can.download && <Button size="small" type="text" icon={<DownloadOutlined />} onClick={(e) => { e.stopPropagation(); download(v); }} /> },
                    ]} />
                ),
              },
              {
                key: 'access', label: 'Access', children: (
                  <>
                    <p style={{ marginTop: 0 }}><ConfidentialityTag value={doc.confidentiality} /> {doc.confidentiality === 'public' || doc.confidentiality === 'internal' ? 'Everyone with repository access can see this document.' : 'Only the owner, the responsible officer, auditors and the people below can see this document.'}</p>
                    {doc.access.length ? doc.access.map((a) => <div key={a.id} style={{ marginBottom: 4 }}><Tag>{a.principal_type === 'group' ? 'role' : a.principal_type}</Tag>{a.principal_name}{!a.can_download && <Typography.Text type="secondary"> (details only)</Typography.Text>}</div>) : <Typography.Text type="secondary">No one else has been given access.</Typography.Text>}
                  </>
                ),
              },
              {
                key: 'activity', label: <span><HistoryOutlined /> Activity</span>, children: (
                  <Timeline items={doc.activity.slice(0, 40).map((a) => ({
                    color: ['download', 'preview', 'view'].includes(a.action) ? 'gray' : a.action === 'archive' ? 'purple' : 'green',
                    content: <span><b>{ACTIONS[a.action] ?? a.action}</b> by {a.user ?? 'system'}<br /><small style={{ color: '#888' }}>{dayjs(a.at).format('D MMM YYYY, HH:mm')}{a.detail ? ` · ${a.detail}` : ''}</small></span>,
                  }))} />
                ),
              },
            ]} />
          </Card>
        </Col>
      </Row>

      {editing && <EditModal doc={doc} open={editing} onClose={() => setEditing(false)} />}
      {accessOpen && <AccessModal doc={doc} open={accessOpen} onClose={() => setAccessOpen(false)} />}
      <Modal open={versionOpen} title="Upload a new version" onCancel={() => setVersionOpen(false)} onOk={() => newVersion.mutate()} okButtonProps={{ disabled: !vFile, loading: newVersion.isPending }}>
        <Upload.Dragger maxCount={1} beforeUpload={(f) => { setVFile(f); return false; }} onRemove={() => setVFile(null)} fileList={vFile ? [{ uid: '1', name: vFile.name, status: 'done' }] : []}>
          <p className="ant-upload-text">Drop the new file here or click to choose</p>
        </Upload.Dragger>
        <Input.TextArea style={{ marginTop: 12 }} rows={2} placeholder="What changed (optional)" value={vNote} onChange={(e) => setVNote(e.target.value)} maxLength={1000} />
      </Modal>
    </Space>
  );
}
