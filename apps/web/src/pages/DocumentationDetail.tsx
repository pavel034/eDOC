import { useEffect, useMemo, useState } from 'react';
import {
  Alert, App, Badge, Button, Card, Checkbox, Col, Descriptions, Empty, Form, Input, Modal, Popconfirm, Progress, Row, Segmented, Select, Space, Table, Tabs, Tag, Tooltip, Typography, Upload,
} from 'antd';
import { DeleteOutlined, FilePdfOutlined, MinusCircleOutlined, PaperClipOutlined, PlusOutlined, RollbackOutlined, UploadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  api, openFile, uploadFile, type DocAggregate, type DocFile, type DocItem, type DocSection, type DocStatus, type Documentation, type SetupRecord,
} from '../api';
import { useAuth } from '../auth';
import { SanctionStatusTag } from '../components/SanctionTags';
import { DOC_STATUS, DocStatusTag, SscTag } from '../components/DocTags';
import { DocumentationVaultTab } from './Vault';

const DateInput = (props: Record<string, unknown>) => <Input type="date" {...props} />;
const newKey = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const today = () => new Date().toISOString().slice(0, 10);
const STATUS_OPTIONS = (Object.keys(DOC_STATUS) as DocStatus[]).map((s) => ({ value: s, label: DOC_STATUS[s].label }));

function clean(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' || x === undefined ? null : clean(x)]));
  return v;
}

const SECTION_ORDER: Record<DocSection, number> = { general: 0, borrower: 1, facility: 2, security: 3 };
const partOf = (i: Partial<DocItem>) => (i.section === 'facility' || i.section === 'security' ? `${i.section}:${i.section_ref ?? ''}` : i.section ?? 'general');

/** Orders lines the way the CRM policy groups them: general, borrower type, each facility, each collateral. */
function grouped<T extends Partial<DocItem>>(items: T[], doc: Pick<Documentation, 'facilities' | 'securities'>): T[] {
  const refIdx = (i: T) => i.section === 'facility' ? doc.facilities.findIndex((f) => f.key === i.section_ref)
    : i.section === 'security' ? doc.securities.findIndex((x) => x.key === i.section_ref) : 0;
  return items.map((x, n) => ({ x, n }))
    .sort((a, b) => SECTION_ORDER[a.x.section ?? 'general'] - SECTION_ORDER[b.x.section ?? 'general'] || refIdx(a.x) - refIdx(b.x) || a.n - b.n)
    .map(({ x }) => x);
}

function kb(n: number) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** Same roll-up the server applies: a line with sub-items is obtained only when every sub-item is. */
function rolled(subs: Array<{ status?: DocStatus; mandatory?: boolean }>): DocStatus {
  const need = subs.filter((s) => s.mandatory !== false);
  const list = need.length ? need : subs;
  if (list.every((s) => s.status === 'obtained' || s.status === 'waived')) return list.some((s) => s.status === 'obtained') ? 'obtained' : 'waived';
  if (list.some((s) => s.status === 'inadequate')) return 'inadequate';
  if (list.every((s) => s.status === 'deferred' || s.status === 'obtained' || s.status === 'waived')) return 'deferred';
  return 'pending';
}

function FileList({ files, itemKey, canUpload, saved, docId, onChange }: {
  files: DocFile[]; itemKey: string; canUpload: boolean; saved: boolean; docId: number; onChange: () => void;
}) {
  const { message } = App.useApp();
  const mine = files.filter((f) => f.item_key === itemKey);
  const remove = async (f: DocFile) => {
    try {
      await api(`/documentation/files/${f.id}`, { method: 'DELETE' });
      onChange();
    } catch (e) {
      message.error((e as Error).message);
    }
  };
  return (
    <Space size={[8, 4]} wrap>
      {mine.map((f) => (
        <Tag key={f.id} icon={<PaperClipOutlined />} color={f.is_verified ? undefined : 'blue'} style={{ cursor: 'pointer' }}
          closable={canUpload && !f.is_verified} onClose={(e) => { e.preventDefault(); remove(f); }}
          onClick={() => openFile(`/documentation/files/${f.id}`, f.file_name, /pdf|image/.test(f.mime_type)).catch((e) => message.error(e.message))}>
          <Tooltip title={`${kb(f.size_bytes)} · ${f.uploaded_by_name ?? ''} · ${new Date(f.uploaded_at).toLocaleString()}${f.is_verified ? '' : ' · not verified yet'}`}>{f.file_name}</Tooltip>
        </Tag>
      ))}
      {canUpload && (saved ? (
        <Upload showUploadList={false} multiple customRequest={async ({ file, onSuccess, onError }) => {
          try {
            const r = await uploadFile(`/documentation/${docId}/files`, { item_key: itemKey }, file as File);
            onSuccess?.(r);
            message.success(`${(file as File).name} uploaded`);
            onChange();
          } catch (e) {
            onError?.(e as Error);
            message.error((e as Error).message);
          }
        }}>
          <Button size="small" type="dashed" icon={<UploadOutlined />}>Attach</Button>
        </Upload>
      ) : <Typography.Text type="secondary" style={{ fontSize: 12 }}>Save to attach files</Typography.Text>)}
    </Space>
  );
}

export function DocumentationDetailPage() {
  const id = Number(useParams().id);
  const { can, me } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [editing, setEditing] = useState(false);
  const [showing, setShowing] = useState<'live' | 'pending'>('pending');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestReason, setRequestReason] = useState('');
  const [carryOpen, setCarryOpen] = useState(false);
  const [carryPick, setCarryPick] = useState<number[]>([]);
  const [sscOpen, setSscOpen] = useState<'clean' | 'conditional' | null>(null);
  const [sscDate, setSscDate] = useState(today());
  const [sscReject, setSscReject] = useState<number | null>(null);
  const [tab, setTab] = useState('checklist');

  const { data: doc } = useQuery({ queryKey: ['documentation', id], queryFn: () => api<Documentation>(`/documentation/${id}`) });
  const { data: titles = [] } = useQuery({ queryKey: ['setup', 'document-titles', 'live'], queryFn: () => api<SetupRecord[]>('/setup/document-titles?live=true') });
  const { data: history = [] } = useQuery({
    queryKey: ['documentation', id, 'history', doc?.version], enabled: !!doc,
    queryFn: () => api<Array<Record<string, string | null>>>(`/documentation/${id}/history`),
  });
  const { data: carryOptions = [] } = useQuery({
    queryKey: ['carry-forward', doc?.sanction_id], enabled: !!doc && carryOpen,
    queryFn: () => api<Array<{ id: number; sanction_no: string; sanction_ref: string; sanction_date: string; items: Array<DocItem & { id: number; title: string; file_count: number }> }>>(`/documentation/carry-forward/${doc!.sanction_id}`),
  });

  const hasPending = !!doc?.pending;
  const shown: DocAggregate | undefined = doc ? (hasPending && showing === 'pending' ? doc.pending! : doc.live) : undefined;
  const working = doc ? doc.pending ?? doc.live : undefined;
  const savedKeys = useMemo(() => new Set((working?.items ?? []).flatMap((i) => [i.key, ...i.sub_items.map((s) => s.key)])), [working]);
  const resetKey = `${doc?.version}-${showing}-${editing}`;
  useEffect(() => {
    if (shown) form.setFieldsValue({ remarks: shown.remarks, items: grouped(shown.items, doc!) });
    // reset only when the record version or the view changes, so uploads do not wipe unsaved edits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const titleById = useMemo(() => new Map(titles.map((t) => [t.id as number, t])), [titles]);
  const partOptions = [
    { value: 'general', label: 'General' },
    { value: 'borrower', label: 'Borrower type' },
    ...(doc?.facilities ?? []).map((f, i) => ({ value: `facility:${f.key}`, label: `Facility ${i + 1}. ${f.type_name}` })),
    ...(doc?.securities ?? []).map((x) => ({ value: `security:${x.key}`, label: `Collateral: ${x.type_name}${x.description ? ` (${x.description})` : ''}` })),
  ];
  const partLabel = (p: string) => {
    if (p === 'general') return 'General documents';
    if (p === 'borrower') return 'Borrower type documents';
    const [kind, ref] = p.split(':');
    if (kind === 'facility') {
      const n = (doc?.facilities ?? []).findIndex((f) => f.key === ref);
      return n < 0 ? 'Facility (no longer on the sanction)' : `Facility ${n + 1}: ${doc!.facilities[n].type_name}${doc!.facilities[n].is_inner ? ' (inner)' : ''}`;
    }
    const sec = (doc?.securities ?? []).find((x) => x.key === ref);
    return sec ? `Collateral: ${sec.type_name}${sec.description ? ` · ${sec.description}` : ''}` : 'Collateral (no longer on the sanction)';
  };
  const facilityOptions = (doc?.facilities ?? []).map((f, i) => ({ value: f.key, label: `${i + 1}. ${f.type_name}${f.is_inner ? ' (inner)' : ''}` }));
  const watched = (Form.useWatch('items', { form, preserve: true }) ?? []) as Array<Partial<DocItem>>;

  const onError = (e: Error) => message.error(e.message);
  const refresh = () => qc.invalidateQueries({ queryKey: ['documentation', id] });
  const after = (d: Documentation) => {
    qc.setQueryData(['documentation', id], d);
    qc.invalidateQueries({ queryKey: ['documentation'] });
  };
  const save = useMutation({
    mutationFn: (v: { remarks?: string; items: DocItem[] }) => api<Documentation>(`/documentation/${id}`, { method: 'PUT', body: { ...(clean(v) as object), version: doc!.version } }),
    onSuccess: (d) => { message.success('Checklist saved. Submit it when it is complete.'); after(d); setEditing(false); setShowing('pending'); },
    onError,
  });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: Record<string, unknown> }) => api<Documentation>(`/documentation/${id}/${action}`, { body: { version: doc!.version, ...body } }),
    onSuccess: (d, v) => {
      message.success({ submit: 'Sent to a checker', verify: 'Verified', reject: 'Rejected and returned to the maker', withdraw: 'Taken back to draft', discard: 'Change discarded', 'edit-requests': 'Edit request sent to a DM' }[v.action] ?? 'Done');
      after(d);
      setRejectOpen(false);
      setRequestOpen(false);
    },
    onError,
  });
  const decide = useMutation({
    mutationFn: ({ rid, action, note }: { rid: number; action: 'approve' | 'decline' | 'cancel'; note?: string }) => api<Documentation>(`/documentation/edit-requests/${rid}/${action}`, { body: { note } }),
    onSuccess: (d) => { after(d); qc.invalidateQueries({ queryKey: ['edit-requests'] }); },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => api(`/documentation/${id}`, { method: 'DELETE' }),
    onSuccess: () => { message.success('Checklist deleted'); qc.invalidateQueries({ queryKey: ['documentation'] }); navigate(`/sanctions/${doc!.sanction_id}`); },
    onError,
  });
  const ssc = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: Record<string, unknown> }) => api(`/ssc${path}`, { body: body ?? {} }),
    onSuccess: (_, v) => {
      message.success(v.path === '' ? 'SSC generated. A checker must verify it before it is issued.' : 'Done');
      setSscOpen(null);
      setSscReject(null);
      refresh();
    },
    onError,
  });

  if (!doc || !shown) return <Card loading />;

  const isMaker = can('documentation.maker');
  const isChecker = can('documentation.checker');
  const mine = doc.updated_by === me?.id || doc.submitted_by === me?.id;
  const approved = doc.approved_edit_request;
  const openRequest = doc.edit_requests.find((r) => r.status === 'requested');
  const closed = doc.sanction_lifecycle === 'closed';
  const canEdit = isMaker && !closed && doc.status !== 'submitted' && (!doc.verified_at || (approved?.requested_by === me?.id));
  const canSubmit = isMaker && (doc.status === 'draft' || doc.status === 'rejected') && (!doc.verified_at || hasPending);
  const canCheck = isChecker && doc.status === 'submitted' && !mine;
  const canRequestEdit = isMaker && !!doc.verified_at && !closed && !openRequest && !approved;
  const done = doc.live.items.filter((i) => i.status === 'obtained' || i.status === 'waived').length;
  const titleName = (tid?: number) => (tid ? (titleById.get(tid)?.name as string) ?? '' : '');
  const keyLabel = (key: string) => {
    for (const i of [...doc.live.items, ...(doc.pending?.items ?? [])]) {
      if (i.key === key) return titleName(i.document_title_id);
      const s = i.sub_items.find((x) => x.key === key);
      if (s) return `${titleName(i.document_title_id)} · ${s.label}`;
    }
    return key;
  };

  const addCarried = () => {
    const current = (form.getFieldValue('items') ?? []) as DocItem[];
    const used = new Set(current.map((i) => i.document_title_id));
    const picked = carryOptions.flatMap((d) => d.items).filter((i) => carryPick.includes(i.id));
    const skipped = picked.filter((i) => used.has(i.document_title_id) || !used.add(i.document_title_id));
    const added = picked.filter((i) => !skipped.includes(i)).map((i) => ({
      key: newKey('d'), document_title_id: i.document_title_id, section: i.section === 'borrower' ? 'borrower' as const : 'general' as const, section_ref: null,
      mandatory: i.mandatory, facility_keys: doc.facilities.map((f) => f.key),
      status: i.status, obtained_date: i.obtained_date, expiry_date: i.expiry_date, deferred_until: i.deferred_until, remarks: i.remarks,
      carried_from_item_id: i.id, sub_items: i.sub_items.map((s) => ({ ...s, key: newKey('s') })),
    }));
    form.setFieldValue('items', grouped([...current, ...added], doc));
    setCarryOpen(false);
    setCarryPick([]);
    if (skipped.length) message.warning(`${skipped.map((s) => s.title).join(', ')} already on the checklist, so not added`);
    else message.success(`${added.length} line(s) added. Their files come along when you save.`);
  };

  const addMissing = async () => {
    try {
      const { add: lines, move } = await api<{
        add: Array<Omit<DocItem, 'key' | 'sub_items' | 'carried_from_item_id'>>;
        move: Array<{ key: string; section: DocSection; section_ref: string | null; facility_keys: string[] }>;
      }>(`/documentation/${id}/missing-policy-lines`);
      if (!lines.length && !move.length) { message.info('Every document the CRM policy asks for is already on the checklist.'); return; }
      const current = ((form.getFieldValue('items') ?? []) as DocItem[]).map((i) => {
        const m = move.find((x) => x.key === i.key);
        return m ? { ...i, section: m.section, section_ref: m.section_ref, facility_keys: m.facility_keys } : i;
      });
      const added = lines.map((l) => ({ ...l, key: newKey('d'), status: 'pending' as DocStatus, sub_items: [], carried_from_item_id: null }));
      form.setFieldValue('items', grouped([...current, ...added], doc));
      message.success(`${added.length} policy document(s) added as pending${move.length ? ` and ${move.length} existing line(s) moved under their facility or collateral` : ''}. Review and save; a checker then verifies the change.`);
    } catch (e) {
      onError(e as Error);
    }
  };
  const groupStats = (p: string) => {
    const list = watched.filter((w) => partOf(w) === p);
    const ok = list.filter((w) => {
      const st = w.sub_items?.length ? rolled(w.sub_items as never) : w.status;
      return st === 'obtained' || st === 'waived';
    }).length;
    return { ok, total: list.length };
  };
  const setPart = (name: number, value: string) => {
    const [section, ref] = value.split(':');
    form.setFieldValue(['items', name, 'section'], section);
    form.setFieldValue(['items', name, 'section_ref'], ref ?? null);
    if (section === 'facility' && ref) form.setFieldValue(['items', name, 'facility_keys'], [ref]);
    form.setFieldValue('items', grouped(form.getFieldValue('items') ?? [], doc));
  };
  // Every facility and collateral gets a heading, even when the policy lists nothing for it (e.g. LC).
  const allParts = ['general', 'borrower', ...doc.facilities.map((f) => `facility:${f.key}`), ...doc.securities.map((x) => `security:${x.key}`)];
  const usedParts = new Set(watched.map((w) => partOf(w)));


  const checklist = (
    <Form form={form} layout="vertical" disabled={!editing} onFinish={(v) => save.mutate(v)}>
      <Form.List name="items">
        {(fields, { add, remove: del }) => {
          // Every facility and collateral gets a heading, even when the policy lists nothing for it (e.g. LC).
          const emptyParts = (from: number, to: number, at: number) => allParts.slice(from, to)
            .filter((p) => p !== 'general' && p !== 'borrower' && !usedParts.has(p))
            .map((p) => (
              <div key={`empty-${p}`} style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '18px 0 8px', padding: '6px 10px', background: '#F5F7F8', borderLeft: '4px solid #B4CF66', borderRadius: 4 }}>
                <Typography.Text strong>{partLabel(p)}</Typography.Text>
                <Typography.Text type="secondary">No documents for this yet. Use "Add missing policy documents", or add what the bank requires where the policy has no list.</Typography.Text>
                {editing && (
                  <Button size="small" type="link" icon={<PlusOutlined />} style={{ marginLeft: 'auto' }}
                    onClick={() => add({
                      key: newKey('d'), status: 'pending', mandatory: true, sub_items: [], section: p.split(':')[0], section_ref: p.split(':')[1],
                      facility_keys: p.startsWith('facility:') ? [p.split(':')[1]] : doc.facilities.filter((x) => !x.is_inner).map((x) => x.key),
                    }, at)}>Add here</Button>
                )}
              </div>
            ));
          let shownUpTo = 0;
          return (
          <>
            {fields.map((f, i) => {
              const w = watched[i] ?? {};
              const part = partOf(w);
              const firstOfPart = i === 0 || partOf(watched[i - 1] ?? {}) !== part;
              const stats = firstOfPart ? groupStats(part) : null;
              let lastOfPart = i;
              while (lastOfPart + 1 < fields.length && partOf(watched[lastOfPart + 1] ?? {}) === part) lastOfPart++;
              let before: React.ReactNode[] = [];
              if (firstOfPart) {
                const idx = allParts.indexOf(part);
                if (idx >= shownUpTo) { before = emptyParts(shownUpTo, idx, i); shownUpTo = idx + 1; }
              }
              const title = titleById.get(w.document_title_id as number);
              const subs = (w.sub_items ?? []) as Array<Partial<DocItem>>;
              const status = subs.length ? rolled(subs as never) : (w.status as DocStatus);
              const k = w.key as string;
              return (
                <div key={f.key}>
                {before}
                {firstOfPart && stats && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: i === 0 ? '0 0 8px' : '18px 0 8px', padding: '6px 10px', background: '#F5F7F8', borderLeft: '4px solid #146152', borderRadius: 4 }}>
                    <Typography.Text strong>{partLabel(part)}</Typography.Text>
                    <Progress percent={stats.total ? Math.round((stats.ok / stats.total) * 100) : 0} size="small" style={{ width: 140, margin: 0 }} format={() => `${stats.ok} of ${stats.total}`} />
                    {editing && (
                      <Button size="small" type="link" icon={<PlusOutlined />} style={{ marginLeft: 'auto' }}
                        onClick={() => add({
                          key: newKey('d'), status: 'pending', mandatory: true, sub_items: [],
                          section: part.split(':')[0], section_ref: part.split(':')[1] ?? null,
                          facility_keys: part.startsWith('facility:') ? [part.split(':')[1]] : doc.facilities.filter((x) => !x.is_inner).map((x) => x.key),
                        }, lastOfPart + 1)}>Add here</Button>
                    )}
                  </div>
                )}
                <div style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: '8px 12px 0', marginBottom: 10, background: status === 'obtained' || status === 'waived' ? '#f6ffed' : undefined }}>
                  <Form.Item name={[f.name, 'key']} hidden><Input /></Form.Item>
                  <Form.Item name={[f.name, 'carried_from_item_id']} hidden><Input /></Form.Item>
                  <Form.Item name={[f.name, 'section']} hidden><Input /></Form.Item>
                  <Form.Item name={[f.name, 'section_ref']} hidden><Input /></Form.Item>
                  <Row gutter={10} align="top">
                    <Col flex="40px" style={{ paddingTop: 32, whiteSpace: 'nowrap' }}><Typography.Text strong>{i + 1}.</Typography.Text></Col>
                    <Col span={7}>
                      <Form.Item name={[f.name, 'document_title_id']} label={<Space size={4}>Document {w.carried_from_item_id ? <Tag color="cyan" style={{ marginLeft: 4 }}><RollbackOutlined /> carried forward</Tag> : null}</Space>} rules={[{ required: true }]}>
                        <Select showSearch={{ optionFilterProp: 'label' }} options={titles.map((t) => ({ value: t.id, label: t.name as string }))} />
                      </Form.Item>
                    </Col>
                    <Col span={5}><Form.Item name={[f.name, 'facility_keys']} label="Covers" rules={[{ required: true, message: 'Pick facilities' }]}>
                      <Select mode="multiple" maxTagCount={1} maxTagTextLength={16} options={facilityOptions} />
                    </Form.Item></Col>
                    <Col span={3}>
                      {subs.length ? (
                        <Form.Item label="Status" tooltip="Worked out from the sub-items"><DocStatusTag status={status} /></Form.Item>
                      ) : (
                        <Form.Item name={[f.name, 'status']} label="Status" rules={[{ required: true }]}><Select options={STATUS_OPTIONS} /></Form.Item>
                      )}
                    </Col>
                    {!subs.length && status === 'obtained' && <Col span={3}><Form.Item name={[f.name, 'obtained_date']} label="Obtained on" rules={[{ required: true }]}><DateInput /></Form.Item></Col>}
                    {!subs.length && (status === 'obtained' || status === 'inadequate') && (
                      <Col span={3}><Form.Item name={[f.name, 'expiry_date']} label="Expires on" rules={[{ required: !!title?.has_expiry && status === 'obtained' }]}><DateInput /></Form.Item></Col>
                    )}
                    {!subs.length && status === 'deferred' && <Col span={3}><Form.Item name={[f.name, 'deferred_until']} label="Deferred until" rules={[{ required: true }]}><DateInput /></Form.Item></Col>}
                    <Col flex="auto"><Form.Item name={[f.name, 'remarks']} label={!subs.length && ['deferred', 'waived', 'inadequate'].includes(status) ? 'Reason and approval' : 'Remarks'}
                      rules={[{ required: !subs.length && ['deferred', 'waived', 'inadequate'].includes(status) }]}><Input /></Form.Item></Col>
                    <Col flex="70px"><Form.Item name={[f.name, 'mandatory']} label="Required" valuePropName="checked"><Checkbox /></Form.Item></Col>
                    <Col flex="20px" style={{ paddingTop: 34 }}>{editing && <MinusCircleOutlined onClick={() => del(f.name)} />}</Col>
                  </Row>
                  <div style={{ margin: '-8px 0 8px 38px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                    {editing && (
                      <Space size={4}>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>Required under</Typography.Text>
                        <Select size="small" style={{ minWidth: 200 }} value={part} options={partOptions} onChange={(v) => setPart(f.name, v)} />
                      </Space>
                    )}
                    <FileList files={doc.files} itemKey={k} canUpload={canEdit} saved={savedKeys.has(k)} docId={id} onChange={refresh} />
                  </div>
                  {(subs.length > 0 || (editing && !!title?.allows_sub_items)) && (
                    <div style={{ marginLeft: 38, paddingLeft: 12, borderLeft: '3px solid #e6f4ff', marginBottom: 8 }}>
                      <Form.List name={[f.name, 'sub_items']}>
                        {(sf, { add: addS, remove: delS }) => (
                          <>
                            {sf.map((s, j) => {
                              const sw = subs[j] ?? {};
                              const ss = sw.status as DocStatus;
                              return (
                                <div key={s.key}>
                                  <Form.Item name={[s.name, 'key']} hidden><Input /></Form.Item>
                                  <Row gutter={8}>
                                    <Col span={5}><Form.Item name={[s.name, 'label']} label={j === 0 ? 'Sub-item' : undefined} rules={[{ required: true, message: 'Name it' }]}><Input placeholder="e.g. guarantor or policy no." /></Form.Item></Col>
                                    <Col span={3}><Form.Item name={[s.name, 'status']} label={j === 0 ? 'Status' : undefined} rules={[{ required: true }]}><Select options={STATUS_OPTIONS} /></Form.Item></Col>
                                    <Col span={3}>{ss === 'obtained' && <Form.Item name={[s.name, 'obtained_date']} label={j === 0 ? 'Obtained on' : undefined} rules={[{ required: true }]}><DateInput /></Form.Item>}
                                      {ss === 'deferred' && <Form.Item name={[s.name, 'deferred_until']} label={j === 0 ? 'Deferred until' : undefined} rules={[{ required: true }]}><DateInput placeholder="Deferred until" /></Form.Item>}</Col>
                                    <Col span={3}>{(ss === 'obtained' || ss === 'inadequate') && <Form.Item name={[s.name, 'expiry_date']} label={j === 0 ? 'Expires on' : undefined} rules={[{ required: !!title?.has_expiry && ss === 'obtained' }]}><DateInput /></Form.Item>}</Col>
                                    <Col flex="auto"><Form.Item name={[s.name, 'remarks']} label={j === 0 ? 'Remarks' : undefined} rules={[{ required: ['deferred', 'waived', 'inadequate'].includes(ss), message: 'Give the reason' }]}><Input /></Form.Item></Col>
                                    <Col flex="20px" style={{ paddingTop: j === 0 ? 34 : 6 }}>{editing && <MinusCircleOutlined onClick={() => delS(s.name)} />}</Col>
                                    <Col span={24} style={{ marginTop: -12, marginBottom: 8 }}>
                                      <FileList files={doc.files} itemKey={sw.key as string} canUpload={canEdit} saved={savedKeys.has(sw.key as string)} docId={id} onChange={refresh} />
                                    </Col>
                                  </Row>
                                </div>
                              );
                            })}
                            {editing && <Button size="small" type="dashed" icon={<PlusOutlined />} style={{ marginBottom: 8 }} onClick={() => addS({ key: newKey('s'), status: 'pending', mandatory: true })}>Add sub-item</Button>}
                          </>
                        )}
                      </Form.List>
                    </div>
                  )}
                </div>
                </div>
              );
            })}
            {emptyParts(shownUpTo, allParts.length, fields.length)}
            {fields.length === 0 && <Empty description="No document lines yet" />}
            {editing && (
              <Space>
                <Button type="dashed" icon={<PlusOutlined />} onClick={() => {
                  let at = 0;
                  while (at < fields.length && (watched[at]?.section ?? 'general') === 'general') at++;
                  add({ key: newKey('d'), status: 'pending', mandatory: true, section: 'general', section_ref: null, facility_keys: doc.facilities.map((x) => x.key), sub_items: [] }, at);
                }}>Add general document</Button>
                <Tooltip title="Adds the Annexure-1 documents this sanction's borrower, facilities and collateral need that are not on the checklist yet">
                  <Button onClick={addMissing}>Add missing policy documents</Button>
                </Tooltip>
                <Button icon={<RollbackOutlined />} onClick={() => setCarryOpen(true)}>Carry forward from an earlier sanction</Button>
              </Space>
            )}
          </>
          );
        }}
      </Form.List>
      <Form.Item name="remarks" label="Checklist remarks" style={{ marginTop: 16 }}><Input.TextArea rows={2} /></Form.Item>
    </Form>
  );

  const sscPanel = (
    <>
      {!doc.ssc_check.ready && <Alert type="info" showIcon style={{ marginBottom: 12 }} title={doc.ssc_check.reason} />}
      {doc.ssc_check.ready && doc.ssc_check.outstanding.length > 0 && (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }} title="A clean SSC is not available yet. These required documents are outstanding:"
          description={<ul style={{ margin: 0, paddingLeft: 18 }}>{doc.ssc_check.outstanding.map((o) => <li key={o.key}>{o.title}: {DOC_STATUS[o.status].label.toLowerCase()}{o.deferred_until ? `, to be obtained by ${o.deferred_until}` : ''}</li>)}</ul>} />
      )}
      {doc.ssc_check.clean_allowed && <Alert type="success" showIcon style={{ marginBottom: 12 }} title="Every required document is obtained. A clean SSC can be issued." />}
      {can('ssc.maker') && (
        <Space style={{ marginBottom: 12 }}>
          <Tooltip title={doc.ssc_check.clean_allowed ? '' : 'Needs every required document obtained or waived'}>
            <Button type="primary" disabled={!doc.ssc_check.clean_allowed} onClick={() => { setSscDate(today()); setSscOpen('clean'); }}>Generate clean SSC</Button>
          </Tooltip>
          <Tooltip title={doc.ssc_check.conditional_allowed ? '' : doc.ssc_check.ready ? 'Everything is obtained; issue a clean SSC' : doc.ssc_check.reason}>
            <Button disabled={!doc.ssc_check.conditional_allowed} onClick={() => { setSscDate(today()); setSscOpen('conditional'); }}>Generate conditional SSC</Button>
          </Tooltip>
        </Space>
      )}
      <Table size="small" rowKey="id" pagination={false} dataSource={doc.sscs} locale={{ emptyText: 'No SSC yet' }}
        columns={[
          { title: 'SSC no.', dataIndex: 'ssc_no' },
          { title: 'Kind and status', render: (_, s) => <SscTag kind={s.kind} status={s.status} /> },
          { title: 'Date', dataIndex: 'ssc_date' },
          { title: 'Outstanding', render: (_, s) => s.outstanding.length ? s.outstanding.map((o) => o.title).join(', ') : '-' },
          { title: 'Made by', dataIndex: 'created_by_name' },
          { title: 'Verified by', render: (_, s) => s.verified_by_name ?? (s.reject_reason ? `Rejected: ${s.reject_reason}` : '-') },
          {
            title: '', render: (_, s) => (
              <Space>
                <Button size="small" icon={<FilePdfOutlined />} onClick={() => openFile(`/ssc/${s.id}/pdf`, `${s.ssc_no}.pdf`, true).catch(onError)}>PDF</Button>
                {s.status === 'submitted' && can('ssc.checker') && s.created_by !== me?.id && (
                  <>
                    <Button size="small" type="primary" loading={ssc.isPending} onClick={() => ssc.mutate({ path: `/${s.id}/verify`, body: { version: s.version } })}>Verify and issue</Button>
                    <Button size="small" danger onClick={() => { setRejectReason(''); setSscReject(s.id); }}>Reject</Button>
                  </>
                )}
                {s.status === 'submitted' && s.created_by === me?.id && (
                  <Popconfirm title="Cancel this SSC?" onConfirm={() => ssc.mutate({ path: `/${s.id}/cancel` })}><Button size="small">Cancel</Button></Popconfirm>
                )}
              </Space>
            ),
          },
        ]} />
    </>
  );

  const pendingSsc = doc.sscs.filter((s) => s.status === 'submitted').length;

  return (
    <Card
      title={<Space><span>Checklist · {doc.sanction_no}</span><SanctionStatusTag status={doc.status} verifiedAt={doc.verified_at} action={hasPending ? 'update' : null} /></Space>}
      extra={
        <Space>
          {editing ? (
            <>
              <Button onClick={() => { setEditing(false); form.setFieldsValue({ remarks: shown.remarks, items: grouped(shown.items, doc) }); }}>Cancel</Button>
              <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Save</Button>
            </>
          ) : (
            <>
              {canEdit && <Button onClick={() => { setShowing('pending'); setEditing(true); setTab('checklist'); }}>Edit checklist</Button>}
              {canRequestEdit && <Button onClick={() => { setRequestReason(''); setRequestOpen(true); }}>Request edit</Button>}
              {canSubmit && <Button type="primary" loading={act.isPending} onClick={() => act.mutate({ action: 'submit' })}>Submit to checker</Button>}
              {isMaker && doc.status === 'submitted' && doc.submitted_by === me?.id && <Button onClick={() => act.mutate({ action: 'withdraw' })}>Withdraw</Button>}
              {isMaker && hasPending && doc.status !== 'submitted' && doc.updated_by === me?.id && (
                <Popconfirm title="Discard this change? The verified checklist stays as it is." onConfirm={() => act.mutate({ action: 'discard' })}><Button>Discard change</Button></Popconfirm>
              )}
              {isMaker && !doc.verified_at && doc.status !== 'submitted' && (
                <Popconfirm title="Delete this unverified checklist and its files?" onConfirm={() => remove.mutate()}><Button danger icon={<DeleteOutlined />}>Delete</Button></Popconfirm>
              )}
              {canCheck && <Button danger onClick={() => { setRejectReason(''); setRejectOpen(true); }}>Reject</Button>}
              {canCheck && <Button type="primary" loading={act.isPending} onClick={() => act.mutate({ action: 'verify' })}>Verify</Button>}
            </>
          )}
        </Space>
      }
    >
      <Descriptions size="small" column={4} style={{ marginBottom: 12 }}>
        <Descriptions.Item label="Customer"><Link to={`/customers/${doc.customer_id}`}>{doc.customer_no} · {doc.customer_name}</Link></Descriptions.Item>
        <Descriptions.Item label="Sanction"><Link to={`/sanctions/${doc.sanction_id}`}>{doc.sanction_ref}</Link>&nbsp;({doc.sanction_date})</Descriptions.Item>
        <Descriptions.Item label="Obtained"><Progress percent={doc.live.items.length ? Math.round((done / doc.live.items.length) * 100) : 0} size="small" format={() => `${done} of ${doc.live.items.length}`} style={{ width: 160 }} /></Descriptions.Item>
        {doc.verified_by_name && <Descriptions.Item label="Verified by">{doc.verified_by_name}</Descriptions.Item>}
      </Descriptions>

      {!editing && (
        <>
          {doc.status === 'rejected' && <Alert type="error" showIcon style={{ marginBottom: 12 }} title={`Rejected: ${doc.reject_reason}`} description="Correct it and submit again." />}
          {doc.status === 'submitted' && mine && <Alert type="info" showIcon style={{ marginBottom: 12 }} title="You submitted this, so a different user must verify it." />}
          {openRequest && (
            <Alert type="info" showIcon style={{ marginBottom: 12 }} title={`Edit request by ${openRequest.requested_by_name} is waiting for a DM: "${openRequest.reason}"`}
              action={can('documentation.approve_edit') && openRequest.requested_by !== me?.id ? (
                <Space orientation="vertical">
                  <Button size="small" type="primary" onClick={() => decide.mutate({ rid: openRequest.id, action: 'approve' })}>Approve</Button>
                  <Button size="small" danger onClick={() => { const note = window.prompt('Reason for declining'); if (note) decide.mutate({ rid: openRequest.id, action: 'decline', note }); }}>Decline</Button>
                </Space>
              ) : openRequest.requested_by === me?.id ? <Button size="small" onClick={() => decide.mutate({ rid: openRequest.id, action: 'cancel' })}>Cancel request</Button> : undefined} />
          )}
          {approved && !hasPending && (
            <Alert type="success" showIcon style={{ marginBottom: 12 }}
              title={approved.requested_by === me?.id ? 'Your edit request is approved. Edit the checklist, then submit the change to a checker.' : `${approved.requested_by_name}'s edit request is approved; they can change the checklist now.`}
              action={approved.requested_by === me?.id ? <Button size="small" onClick={() => decide.mutate({ rid: approved.id, action: 'cancel' })}>Cancel request</Button> : undefined} />
          )}
          {hasPending && (
            <Alert type="warning" showIcon style={{ marginBottom: 12 }}
              title={`A change by ${doc.updated_by_name ?? 'a maker'} is open. The verified checklist stays in use until it is verified.`}
              action={<Segmented value={showing} onChange={(v) => setShowing(v as 'live' | 'pending')} options={[{ value: 'pending', label: 'Proposed' }, { value: 'live', label: 'Verified' }]} />} />
          )}
        </>
      )}

      <Tabs activeKey={tab} onChange={setTab} items={[
        { key: 'checklist', label: 'Checklist', forceRender: true, children: checklist },
        { key: 'ssc', label: <Badge count={pendingSsc} size="small" offset={[8, 0]}>SSC</Badge>, children: sscPanel },
        ...(can('vault.view') ? [{ key: 'vault', label: 'Vault', children: <DocumentationVaultTab doc={doc} /> }] : []),
        {
          key: 'history', label: 'Status history', children: (
            <Table size="small" rowKey="id" pagination={{ pageSize: 20, hideOnSinglePage: true }} dataSource={history}
              columns={[
                { title: 'Verified', render: (_, h) => new Date(h.verified_at as string).toLocaleString() },
                { title: 'Document', render: (_, h) => keyLabel(h.item_key as string) },
                { title: 'Change', render: (_, h) => <Space size={4}>{h.from_status ? <DocStatusTag status={h.from_status as DocStatus} /> : <Tag>new</Tag>}→<DocStatusTag status={h.to_status as DocStatus} /></Space> },
                { title: 'Deferred until', dataIndex: 'deferred_until' },
                { title: 'Remarks', dataIndex: 'remarks' },
                { title: 'Maker', dataIndex: 'made_by_name' },
                { title: 'Checker', dataIndex: 'verified_by_name' },
              ]} />
          ),
        },
        {
          key: 'requests', label: 'Edit requests', children: (
            <Table size="small" rowKey="id" pagination={false} dataSource={doc.edit_requests} locale={{ emptyText: 'No edit requests' }}
              columns={[
                { title: 'Asked', render: (_, r) => `${r.requested_by_name} · ${new Date(r.requested_at).toLocaleString()}` },
                { title: 'Reason', dataIndex: 'reason' },
                { title: 'Status', dataIndex: 'status' },
                { title: 'Decision', render: (_, r) => r.decided_by_name ? `${r.decided_by_name}${r.decision_note ? `: ${r.decision_note}` : ''}` : '-' },
              ]} />
          ),
        },
      ]} />

      <Modal open={rejectOpen} title="Reject checklist" onCancel={() => setRejectOpen(false)} okText="Reject" okButtonProps={{ danger: true, disabled: !rejectReason.trim(), loading: act.isPending }}
        onOk={() => act.mutate({ action: 'reject', body: { reason: rejectReason } })}>
        <Input.TextArea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Reason" autoFocus />
      </Modal>
      <Modal open={sscReject !== null} title="Reject SSC" onCancel={() => setSscReject(null)} okText="Reject" okButtonProps={{ danger: true, disabled: !rejectReason.trim() }}
        onOk={() => ssc.mutate({ path: `/${sscReject}/reject`, body: { reason: rejectReason } })}>
        <Input.TextArea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Reason" autoFocus />
      </Modal>
      <Modal open={requestOpen} title="Request to edit the verified checklist" okText="Send to DM" okButtonProps={{ disabled: !requestReason.trim(), loading: act.isPending }}
        onCancel={() => setRequestOpen(false)} onOk={() => act.mutate({ action: 'edit-requests', body: { reason: requestReason } })}>
        <p>Once a DM approves, you can change the checklist. The change then goes to a checker.</p>
        <Input.TextArea rows={3} value={requestReason} onChange={(e) => setRequestReason(e.target.value)} placeholder="What needs to change, and why" autoFocus />
      </Modal>
      <Modal open={!!sscOpen} title={sscOpen === 'clean' ? 'Generate clean SSC' : 'Generate conditional SSC'} okText="Generate" confirmLoading={ssc.isPending}
        onCancel={() => setSscOpen(null)} onOk={() => ssc.mutate({ path: '', body: { documentation_id: id, kind: sscOpen, ssc_date: sscDate } })}>
        <p>{sscOpen === 'clean' ? 'The certificate states that every security document has been obtained.' : 'The certificate lists the documents still outstanding, with their due dates.'} A checker must verify it before it is issued.</p>
        <Form layout="vertical"><Form.Item label="SSC date"><Input type="date" value={sscDate} onChange={(e) => setSscDate(e.target.value)} /></Form.Item></Form>
      </Modal>
      <Modal open={carryOpen} title="Carry forward from an earlier sanction" width={820} okText="Add selected" okButtonProps={{ disabled: !carryPick.length }}
        onCancel={() => setCarryOpen(false)} onOk={addCarried}>
        {carryOptions.length === 0 ? <Empty description="This customer has no other verified checklist" /> : carryOptions.map((d) => (
          <div key={d.id} style={{ marginBottom: 16 }}>
            <Typography.Text strong>{d.sanction_no} · {d.sanction_ref} ({d.sanction_date})</Typography.Text>
            <Table size="small" rowKey="id" pagination={false} dataSource={d.items}
              rowSelection={{ selectedRowKeys: carryPick.filter((x) => d.items.some((i) => i.id === x)), onChange: (keys) => setCarryPick([...carryPick.filter((x) => !d.items.some((i) => i.id === x)), ...(keys as number[])]) }}
              columns={[
                { title: 'Document', dataIndex: 'title' },
                { title: 'Status', render: (_, i) => <DocStatusTag status={i.status} /> },
                { title: 'Expires', dataIndex: 'expiry_date' },
                { title: 'Files', dataIndex: 'file_count' },
              ]} />
          </div>
        ))}
      </Modal>
    </Card>
  );
}

/** The Documentation tab on a sanction: the checklist summary, or the way to start one. */
export function SanctionDocumentationTab({ sanctionId, verified, closed, templateId }: { sanctionId: number; verified: boolean; closed: boolean; templateId: number | null }) {
  const { can } = useAuth();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const { data, isLoading } = useQuery({
    queryKey: ['documentation', 'by-sanction', sanctionId],
    queryFn: () => api<{ documentation: Documentation | null }>(`/documentation/by-sanction/${sanctionId}`),
    enabled: can('documentation.view'),
  });
  const { data: templates = [] } = useQuery({ queryKey: ['setup', 'checklist-templates', 'live'], queryFn: () => api<SetupRecord[]>('/setup/checklist-templates?live=true') });
  const { data: carry = [] } = useQuery({
    queryKey: ['carry-forward', sanctionId], enabled: verified && !data?.documentation && can('documentation.maker'),
    queryFn: () => api<Array<{ id: number; sanction_no: string; sanction_ref: string; sanction_date: string }>>(`/documentation/carry-forward/${sanctionId}`),
  });
  const create = useMutation({
    mutationFn: (v: { checklist_template_id?: number; carry_from_documentation_id?: number }) =>
      api<Documentation & { carry_left_out?: Array<{ title: string; part: string; status: DocStatus; files: number }> }>('/documentation', { body: { sanction_id: sanctionId, ...v } }),
    onSuccess: (d) => {
      qc.invalidateQueries({ queryKey: ['documentation'] });
      const left = d.carry_left_out ?? [];
      if (left.length) {
        // documents already obtained or with files matter most; plain pending lines are only counted per property
        const important = left.filter((x) => x.files > 0 || x.status !== 'pending');
        const rest = new Map<string, number>();
        for (const x of left) if (!important.includes(x)) rest.set(x.part, (rest.get(x.part) ?? 0) + 1);
        modal.warning({
          width: 620,
          title: `Checklist prepared. ${left.length} document(s) were not carried forward`,
          content: (
            <>
              <p>They belong to a facility or property that is not on this sanction, or that could not be matched to one with certainty (same deed no., or one property with the same description and location). They stay on the earlier checklist. Add them here if they still apply, and check each property's deed.</p>
              {important.length > 0 && <><Typography.Text strong>Obtained or with files</Typography.Text>
                <ul style={{ maxHeight: 220, overflow: 'auto' }}>{important.map((x, n) => <li key={n}>{x.title} · {x.part} · {DOC_STATUS[x.status].label}{x.files ? ` · ${x.files} file(s)` : ''}</li>)}</ul></>}
              {rest.size > 0 && <><Typography.Text strong>Pending, no files</Typography.Text>
                <ul>{[...rest].map(([part, n]) => <li key={part}>{part}: {n} document(s)</li>)}</ul></>}
            </>
          ),
        });
      } else message.success('Checklist prepared');
      navigate(`/documentation/${d.id}`);
    },
    onError: (e: Error) => message.error(e.message),
  });
  if (!can('documentation.view')) return <Alert type="info" title="You do not have access to documentation" />;
  if (isLoading) return <Card loading variant="borderless" />;
  const d = data?.documentation;
  if (d) {
    const done = d.live.items.filter((i) => i.status === 'obtained' || i.status === 'waived').length;
    const latest = d.sscs.find((s) => s.status === 'verified' || s.status === 'submitted');
    return (
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Descriptions size="small" column={3} bordered>
          <Descriptions.Item label="Checklist"><SanctionStatusTag status={d.status} verifiedAt={d.verified_at} action={d.pending ? 'update' : null} /></Descriptions.Item>
          <Descriptions.Item label="Obtained">{done} of {d.live.items.length}</Descriptions.Item>
          <Descriptions.Item label="SSC">{latest ? <SscTag kind={latest.kind} status={latest.status} /> : 'None yet'}</Descriptions.Item>
        </Descriptions>
        {d.ssc_check.outstanding.length > 0 && (
          <Typography.Text type="secondary">Outstanding: {d.ssc_check.outstanding.map((o) => o.title).join(', ')}</Typography.Text>
        )}
        <Button type="primary" onClick={() => navigate(`/documentation/${d.id}`)}>Open checklist</Button>
      </Space>
    );
  }
  if (!verified) return <Alert type="info" showIcon title="The checklist can be prepared once the sanction is verified." />;
  if (closed) return <Alert type="info" showIcon title="The sanction is closed." />;
  if (!can('documentation.maker')) return <Alert type="info" showIcon title="No checklist has been prepared yet." />;
  return (
    <Form form={form} name="new_checklist" layout="vertical" style={{ maxWidth: 560 }} initialValues={{ checklist_template_id: templateId ?? undefined }} onFinish={(v) => create.mutate(clean(v) as never)}>
      <Typography.Paragraph>No checklist yet. Start it from a checklist template, or carry forward the whole checklist (with its files) from an earlier sanction of this customer.</Typography.Paragraph>
      <Form.Item name="checklist_template_id" label="Checklist template">
        <Select allowClear options={templates.map((t) => ({ value: t.id, label: t.name as string }))} />
      </Form.Item>
      <Form.Item name="carry_from_documentation_id" label="Or carry forward from" extra={carry.length ? undefined : 'This customer has no other verified checklist'}>
        <Select allowClear disabled={!carry.length} options={carry.map((c) => ({ value: c.id, label: `${c.sanction_no} · ${c.sanction_ref} (${c.sanction_date})` }))} />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={create.isPending}>Prepare checklist</Button>
    </Form>
  );
}
