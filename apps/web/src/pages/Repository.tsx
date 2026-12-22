import { useMemo, useState } from 'react';
import { App, Button, Card, Col, DatePicker, Dropdown, Empty, Form, Input, List, Modal, Row, Select, Space, Table, Tag, Typography, Upload } from 'antd';
import { CloudUploadOutlined, DeleteOutlined, FilterOutlined, InboxOutlined, SaveOutlined, StarOutlined } from '@ant-design/icons';
import type { UploadFile } from 'antd/es/upload/interface';
import dayjs from 'dayjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, postForm, type ApiError, type EdmsRow, type SavedSearch } from '../api';
import { useAuth } from '../auth';
import { ConfidentialityTag, DocStatusTag, fileSize, useEdmsLookups, DOC_STATUS_LABELS } from '../components/EdmsTags';

export type RepositoryMode = 'all' | 'archive' | 'department' | 'branch' | 'circulars' | 'mine';
const TITLES: Record<RepositoryMode, string> = {
  all: 'Document Repository', archive: 'Archive Management', department: 'Departmental Documents', branch: 'Branch Documents',
  circulars: 'Circulars & Notifications', mine: 'My documents',
};
const FILTER_KEYS = ['q', 'category_id', 'department_id', 'branch_id', 'status', 'confidentiality', 'tag', 'from', 'to', 'sort'] as const;

export function UploadModal({ open, onClose, defaults }: { open: boolean; onClose: () => void; defaults?: Record<string, unknown> }) {
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const lookups = useEdmsLookups();
  const [form] = Form.useForm();
  const [files, setFiles] = useState<UploadFile[]>([]);
  const send = useMutation({
    mutationFn: async (allowDuplicates: boolean) => {
      const v = await form.validateFields();
      const fd = new FormData();
      for (const f of files) fd.append('files', f.originFileObj as File, f.name);
      for (const [k, val] of Object.entries(v)) {
        if (val === undefined || val === null || val === '') continue;
        if (k === 'tags') fd.append('tags', JSON.stringify(val));
        else if (dayjs.isDayjs(val)) fd.append(k, val.format('YYYY-MM-DD'));
        else fd.append(k, String(val));
      }
      if (allowDuplicates) fd.append('allow_duplicates', '1');
      return postForm<{ created: Array<{ id: number; doc_no: string; title: string }> }>('/edms/documents', fd);
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['edms'] });
      message.success(r.created.length === 1 ? `Saved as ${r.created[0].doc_no}` : `${r.created.length} documents saved (${r.created[0].doc_no} to ${r.created[r.created.length - 1].doc_no})`);
      setFiles([]);
      form.resetFields();
      onClose();
      if (r.created.length === 1) navigate(`/repository/${r.created[0].id}`);
    },
    onError: (e: ApiError & { data?: { duplicates?: Array<{ file: string; doc_no: string; title: string }> } }) => {
      if (e.status === 409 && e.data?.duplicates) {
        modal.confirm({
          title: 'Some files are already in the repository',
          content: <ul style={{ paddingLeft: 18 }}>{e.data.duplicates.map((d) => <li key={d.file}><b>{d.file}</b> is the same file as {d.doc_no} ({d.title})</li>)}</ul>,
          okText: 'Upload anyway', cancelText: 'Go back',
          onOk: () => send.mutate(true),
        });
      } else if (e.message) message.error(e.message);
    },
  });
  const category = Form.useWatch('category_id', form);
  const cat = lookups.data?.categories.find((c) => c.id === category);
  return (
    <Modal
      open={open} onCancel={onClose} title="Upload documents" width={760} destroyOnHidden
      okText={files.length > 1 ? `Upload ${files.length} documents` : 'Upload'} okButtonProps={{ disabled: !files.length, loading: send.isPending, icon: <CloudUploadOutlined /> }}
      onOk={() => send.mutate(false)}
    >
      <Upload.Dragger
        multiple fileList={files} beforeUpload={() => false} onChange={(i) => setFiles(i.fileList)}
        accept={(lookups.data?.allowed_types ?? []).map((t) => `.${t}`).join(',') || undefined}
      >
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p className="ant-upload-text">Drop files here or click to choose</p>
        <p className="ant-upload-hint">Each file becomes its own numbered document with the details below. Text in PDF, Word, Excel and PowerPoint files is indexed for search.</p>
      </Upload.Dragger>
      <Form form={form} layout="vertical" style={{ marginTop: 16 }} initialValues={defaults} requiredMark="optional">
        <Row gutter={12}>
          {files.length <= 1 && <Col span={24}><Form.Item name="title" label="Title" tooltip="Left blank, the file name is used"><Input maxLength={500} /></Form.Item></Col>}
          <Col xs={24} md={12}>
            <Form.Item name="category_id" label="Category" rules={[{ required: true, message: 'Choose a category' }]}>
              <Select showSearch optionFilterProp="label" options={lookups.data?.categories.map((c) => ({ value: c.id, label: c.name }))} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="confidentiality" label="Confidentiality" tooltip={cat ? `Default for ${cat.name}: ${cat.default_confidentiality}` : undefined}>
              <Select allowClear placeholder={cat ? `Category default (${cat.default_confidentiality})` : 'Category default'} options={['public', 'internal', 'confidential', 'restricted'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}><Form.Item name="department_id" label="Department"><Select allowClear showSearch optionFilterProp="label" options={lookups.data?.departments.map((d) => ({ value: d.id, label: d.name }))} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="branch_id" label="Branch" tooltip="Left blank, your home branch"><Select allowClear showSearch optionFilterProp="label" options={lookups.data?.branches.map((b) => ({ value: b.id, label: b.name }))} /></Form.Item></Col>
          <Col span={24}><Form.Item name="subject" label="Subject"><Input maxLength={1000} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="reference_no" label="Reference number"><Input maxLength={200} placeholder="e.g. BRPD Circular No. 14" /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="document_date" label="Document date"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="responsible_user_id" label="Responsible officer"><Select allowClear showSearch optionFilterProp="label" options={lookups.data?.users.map((u) => ({ value: u.id, label: u.full_name }))} /></Form.Item></Col>
          <Col xs={24} md={12}><Form.Item name="expiry_date" label="Expiry date" tooltip="For documents that lapse, such as licences or insurance"><DatePicker style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={24}><Form.Item name="tags" label="Tags"><Select mode="tags" tokenSeparators={[',']} placeholder="Type and press Enter" /></Form.Item></Col>
          <Col span={24}><Form.Item name="description" label="Description"><Input.TextArea rows={2} /></Form.Item></Col>
        </Row>
      </Form>
    </Modal>
  );
}

function SavedSearches({ current, onApply }: { current: Record<string, string>; onApply: (q: Record<string, string>) => void }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const { data = [] } = useQuery({ queryKey: ['edms', 'saved'], queryFn: () => api<SavedSearch[]>('/edms/saved-searches') });
  const [name, setName] = useState('');
  const [open, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: () => api('/edms/saved-searches', { body: { name, query: current } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['edms', 'saved'] }); setOpen(false); setName(''); message.success('Search saved'); },
    onError: (e: Error) => message.error(e.message),
  });
  const del = useMutation({ mutationFn: (id: number) => api(`/edms/saved-searches/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['edms', 'saved'] }) });
  return (
    <>
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'save', icon: <SaveOutlined />, label: 'Save this search', disabled: !Object.keys(current).length },
            ...(data.length ? [{ type: 'divider' as const }] : []),
            ...data.map((s) => ({
              key: String(s.id),
              label: <Space style={{ width: '100%', justifyContent: 'space-between' }}>{s.name}<DeleteOutlined onClick={(e) => { e.stopPropagation(); del.mutate(s.id); }} /></Space>,
            })),
          ],
          onClick: (e) => (e.key === 'save' ? setOpen(true) : onApply(data.find((s) => String(s.id) === e.key)!.query)),
        }}
      >
        <Button icon={<StarOutlined />}>Saved searches</Button>
      </Dropdown>
      <Modal open={open} title="Save this search" onCancel={() => setOpen(false)} onOk={() => save.mutate()} okButtonProps={{ disabled: !name.trim(), loading: save.isPending }}>
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. BB circulars this year" onPressEnter={() => name.trim() && save.mutate()} />
      </Modal>
    </>
  );
}

function RecentCard() {
  const { data = [] } = useQuery({ queryKey: ['edms', 'recent'], queryFn: () => api<Array<{ id: number; doc_no: string; title: string; category: string; last_at: string }>>('/edms/recent') });
  return (
    <Card size="small" title="Recently opened">
      {data.length ? (
        <List size="small" dataSource={data.slice(0, 8)} renderItem={(r) => (
          <List.Item style={{ paddingInline: 0 }}>
            <Link to={`/repository/${r.id}`} style={{ display: 'block', minWidth: 0 }}>
              <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.doc_no} · {dayjs(r.last_at).format('D MMM, HH:mm')}</Typography.Text>
            </Link>
          </List.Item>
        )} />
      ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing opened yet" />}
    </Card>
  );
}

function GroupPicker({ mode, value, onChange }: { mode: 'department' | 'branch'; value?: string; onChange: (v?: string) => void }) {
  const lookups = useEdmsLookups();
  const rows = mode === 'department' ? lookups.data?.departments ?? [] : lookups.data?.branches ?? [];
  return (
    <Card size="small" title={mode === 'department' ? 'Departments' : 'Branches'} styles={{ body: { padding: 4, maxHeight: 420, overflow: 'auto' } }}>
      <List size="small" dataSource={[{ id: 0, name: mode === 'department' ? 'All departments' : 'All branches' }, ...rows]} renderItem={(r) => {
        const active = (value ?? '0') === String(r.id);
        return (
          <List.Item onClick={() => onChange(r.id ? String(r.id) : undefined)} style={{ cursor: 'pointer', paddingInline: 10, borderRadius: 4, background: active ? '#e3efe9' : undefined, fontWeight: active ? 600 : undefined }}>
            {r.name}
          </List.Item>
        );
      }} />
    </Card>
  );
}

export function RepositoryPage({ mode = 'all' }: { mode?: RepositoryMode }) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const lookups = useEdmsLookups();
  const [showFilters, setShowFilters] = useState(false);
  const page = Number(params.get('page') ?? 1);
  const filters = useMemo(() => Object.fromEntries(FILTER_KEYS.filter((k) => params.get(k)).map((k) => [k, params.get(k)!])), [params]);
  const circularId = lookups.data?.categories.find((c) => c.code === 'CIRCULAR')?.id;

  const query = new URLSearchParams({ ...filters, page: String(page), pageSize: '25' });
  if (mode === 'archive') query.set('archived', 'only');
  if (mode === 'mine') query.set('mine', '1');
  if (mode === 'circulars' && circularId && !filters.category_id) query.set('category_id', String(circularId));
  const ready = mode !== 'circulars' || !!circularId;
  const { data, isLoading } = useQuery({
    queryKey: ['edms', 'list', query.toString()],
    queryFn: () => api<{ total: number; rows: EdmsRow[] }>(`/edms/documents?${query}`),
    enabled: ready,
  });

  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };
  const uploadOpen = params.get('upload') === '1';
  const uploadDefaults: Record<string, unknown> = {};
  if (mode === 'circulars' && circularId) uploadDefaults.category_id = circularId;
  if (mode === 'department' && filters.department_id) uploadDefaults.department_id = Number(filters.department_id);
  if (mode === 'branch' && filters.branch_id) uploadDefaults.branch_id = Number(filters.branch_id);

  const filterBar = (
    <Space wrap style={{ marginBottom: 12 }}>
      <Input.Search
        key={filters.q ?? ''} defaultValue={filters.q} allowClear placeholder="Search titles, numbers, tags and text inside files" style={{ width: 360 }}
        onSearch={(v) => set({ q: v.trim() || undefined })}
      />
      {mode !== 'circulars' && (
        <Select allowClear placeholder="Category" style={{ width: 220 }} value={filters.category_id ? Number(filters.category_id) : undefined} showSearch optionFilterProp="label"
          options={lookups.data?.categories.map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => set({ category_id: v ? String(v) : undefined })} />
      )}
      <Select allowClear placeholder="Status" style={{ width: 160 }} value={filters.status} options={Object.entries(DOC_STATUS_LABELS).map(([value, label]) => ({ value, label }))} onChange={(v) => set({ status: v })} />
      <Button icon={<FilterOutlined />} onClick={() => setShowFilters(!showFilters)}>More filters</Button>
      <SavedSearches current={filters} onApply={(q) => setParams(new URLSearchParams(q), { replace: true })} />
      {Object.keys(filters).length > 0 && <Button type="link" onClick={() => setParams(new URLSearchParams(), { replace: true })}>Clear</Button>}
    </Space>
  );
  const moreFilters = showFilters && (
    <Space wrap style={{ marginBottom: 12 }}>
      {mode !== 'department' && <Select allowClear placeholder="Department" style={{ width: 220 }} value={filters.department_id ? Number(filters.department_id) : undefined} showSearch optionFilterProp="label" options={lookups.data?.departments.map((d) => ({ value: d.id, label: d.name }))} onChange={(v) => set({ department_id: v ? String(v) : undefined })} />}
      {mode !== 'branch' && <Select allowClear placeholder="Branch" style={{ width: 200 }} value={filters.branch_id ? Number(filters.branch_id) : undefined} showSearch optionFilterProp="label" options={lookups.data?.branches.map((d) => ({ value: d.id, label: d.name }))} onChange={(v) => set({ branch_id: v ? String(v) : undefined })} />}
      <Select allowClear placeholder="Confidentiality" style={{ width: 160 }} value={filters.confidentiality} options={['public', 'internal', 'confidential', 'restricted'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))} onChange={(v) => set({ confidentiality: v })} />
      <Input placeholder="Tag" style={{ width: 140 }} defaultValue={filters.tag} onPressEnter={(e) => set({ tag: (e.target as HTMLInputElement).value.trim() || undefined })} />
      <DatePicker.RangePicker
        value={filters.from ? [dayjs(filters.from), filters.to ? dayjs(filters.to) : null] : null}
        onChange={(r) => set({ from: r?.[0]?.format('YYYY-MM-DD'), to: r?.[1]?.format('YYYY-MM-DD') })}
        placeholder={['Uploaded from', 'to']}
      />
      <Select placeholder="Sort" style={{ width: 160 }} value={filters.sort} allowClear onChange={(v) => set({ sort: v })}
        options={[{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'updated', label: 'Recently changed' }, { value: 'title', label: 'Title A to Z' }]} />
    </Space>
  );

  const table = (
    <Table<EdmsRow>
      rowKey="id" size="middle" loading={isLoading} dataSource={data?.rows ?? []}
      pagination={{ current: page, pageSize: 25, total: data?.total ?? 0, onChange: (p) => set({ page: String(p) }), showSizeChanger: false, showTotal: (t) => `${t} document${t === 1 ? "" : "s"}` }}
      onRow={(r) => ({ onClick: () => navigate(`/repository/${r.id}`), style: { cursor: 'pointer' } })}
      locale={{ emptyText: <Empty description={filters.q ? 'No documents match' : 'No documents yet'} /> }}
      scroll={{ x: 900 }}
      columns={[
        {
          title: 'Document', render: (_, r) => (
            <div style={{ maxWidth: 520 }}>
              <div style={{ fontWeight: 500 }}>{r.title}</div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.doc_no}{r.reference_no ? ` · ${r.reference_no}` : ''}{r.file ? ` · ${r.file.file_name} (${fileSize(r.file.size_bytes)})` : ''}{r.current_version > 1 ? ` · v${r.current_version}` : ''}</Typography.Text>
              {r.snippet && <div className="edms-snippet" dangerouslySetInnerHTML={{ __html: highlight(r.snippet) }} />}
              {r.tags?.length > 0 && <div style={{ marginTop: 4 }}>{r.tags.map((t) => <Tag key={t} style={{ fontSize: 11 }} onClick={(e) => { e.stopPropagation(); set({ tag: t }); }}>{t}</Tag>)}</div>}
            </div>
          ),
        },
        { title: 'Category', dataIndex: 'category', width: 180 },
        { title: mode === 'branch' ? 'Branch' : 'Department', width: 170, render: (_, r) => (mode === 'branch' ? r.branch : r.department ?? r.branch) },
        { title: 'Status', width: 170, render: (_, r) => <Space size={4} wrap><DocStatusTag status={r.status} /><ConfidentialityTag value={r.confidentiality} /></Space> },
        { title: mode === 'archive' ? 'Archived' : 'Uploaded', width: 120, render: (_, r) => dayjs(mode === 'archive' ? r.archived_at : r.created_at).format('D MMM YYYY') },
      ]}
    />
  );

  const groupMode = mode === 'department' || mode === 'branch' ? mode : null;
  return (
    <>
      <Row gutter={16}>
        {groupMode && (
          <Col xs={24} lg={5} style={{ marginBottom: 16 }}>
            <GroupPicker mode={groupMode} value={groupMode === 'department' ? filters.department_id : filters.branch_id} onChange={(v) => set(groupMode === 'department' ? { department_id: v } : { branch_id: v })} />
          </Col>
        )}
        <Col xs={24} lg={groupMode ? 14 : 18}>
          <Card
            title={TITLES[mode]}
            extra={can('edms.upload') && mode !== 'archive' && <Button type="primary" icon={<CloudUploadOutlined />} onClick={() => set({ upload: '1' })}>Upload</Button>}
          >
            {mode === 'archive' && <p style={{ marginTop: 0, color: '#6b7b83' }}>Documents taken out of daily use. They stay searchable here and can be restored by anyone with the archive right.</p>}
            {filterBar}
            {moreFilters}
            {table}
          </Card>
        </Col>
        <Col xs={24} lg={groupMode ? 5 : 6}>
          <RecentCard />
        </Col>
      </Row>
      <UploadModal open={uploadOpen} onClose={() => set({ upload: undefined })} defaults={uploadDefaults} />
    </>
  );
}

/** The server marks matches with « »; escape everything else before turning them into <mark>. */
function highlight(s: string) {
  const esc = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return esc.replace(/«/g, '<mark>').replace(/»/g, '</mark>');
}
