import { useEffect, useState } from 'react';
import {
  Alert, App, Button, Card, Checkbox, Col, Descriptions, Divider, Form, Input, InputNumber, Modal, Popconfirm, Row, Segmented, Select, Space, Table, Tabs, Typography,
} from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, money, type Customer, type Sanction, type SanctionAggregate, type SetupRecord } from '../api';
import { useAuth } from '../auth';
import { reportInvalid } from '../components/formErrors';
import { LifecycleTag, SanctionStatusTag } from '../components/SanctionTags';
import { SanctionDocumentationTab } from './DocumentationDetail';

const CHARGE_TYPES = [
  ['lien', 'Lien'], ['hypothecation', 'Hypothecation'], ['registered_mortgage', 'Registered mortgage'], ['equitable_mortgage', 'Equitable mortgage'],
  ['pledge', 'Pledge'], ['assignment', 'Assignment'], ['other', 'Other'],
].map(([value, label]) => ({ value, label }));
const FREQUENCIES = [['one_time', 'One time'], ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['half_yearly', 'Half-yearly'], ['yearly', 'Yearly']]
  .map(([value, label]) => ({ value, label }));
const DateInput = (props: Record<string, unknown>) => <Input type="date" {...props} />;
const newKey = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

function clean(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' || x === undefined ? null : clean(x)]));
  return v;
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] != null).map((k) => `${k}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

export function SanctionDetailPage() {
  const { id: idParam } = useParams();
  const [search] = useSearchParams();
  const isNew = idParam === 'new';
  const id = isNew ? null : Number(idParam);
  const { can, me } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [editing, setEditing] = useState(isNew);
  const [showing, setShowing] = useState<'live' | 'pending'>('pending');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [activateOpen, setActivateOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [tab, setTab] = useState('header');
  const [activateForm] = Form.useForm();
  const [closeForm] = Form.useForm();

  const { data: sanction } = useQuery({ queryKey: ['sanction', id], queryFn: () => api<Sanction>(`/sanctions/${id}`), enabled: !!id });
  const customerId = isNew ? Number(search.get('customer')) : sanction?.live.customer_id;
  const { data: customer } = useQuery({ queryKey: ['customer', customerId], queryFn: () => api<Customer>(`/customers/${customerId}`), enabled: !!customerId });
  const live = (list: string) => ({ queryKey: ['setup', list, 'live'], queryFn: () => api<SetupRecord[]>(`/setup/${list}?live=true`) });
  const { data: facilityTypes = [] } = useQuery(live('facility-types'));
  const { data: securityTypes = [] } = useQuery(live('security-types'));
  const { data: covenantTypes = [] } = useQuery(live('covenant-types'));
  const { data: templates = [] } = useQuery(live('checklist-templates'));

  const hasUpdate = sanction?.pending_action === 'update' && !!sanction.pending;
  const shown: SanctionAggregate | undefined = sanction ? (hasUpdate && showing === 'pending' ? sanction.pending! : sanction.live) : undefined;

  useEffect(() => {
    if (isNew && customerId) {
      form.setFieldsValue({ customer_id: customerId, proposal_type: 'new', currency: 'BDT', facilities: [{ key: newKey('f') }], securities: [], covenants: [] });
    }
  }, [isNew, customerId, form]);
  useEffect(() => {
    if (shown) form.setFieldsValue(shown);
  }, [shown, form, editing]);

  const bankingMode = customer?.live.banking_mode ?? sanction?.banking_mode;
  const typeOptions = facilityTypes
    .filter((t) => t.banking_mode === 'both' || t.banking_mode === bankingMode)
    .map((t) => ({ value: t.id, label: `${t.name}${t.category === 'non_funded' ? ' (non-funded)' : ''}` }));
  const typeName = (tid: unknown) => facilityTypes.find((t) => t.id === tid)?.name ?? '';

  const onError = (e: Error) => message.error(e.message);
  const after = (s: Sanction) => {
    qc.setQueryData(['sanction', s.id], s);
    qc.invalidateQueries({ queryKey: ['sanctions'] });
  };
  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) => {
      const body = clean({ ...v, customer_id: customerId });
      return isNew ? api<Sanction>('/sanctions', { body }) : api<Sanction>(`/sanctions/${id}`, { method: 'PUT', body: { ...(body as object), version: sanction!.version } });
    },
    onSuccess: (s) => {
      message.success('Saved as draft. Submit it when it is complete.');
      after(s);
      setEditing(false);
      setShowing('pending');
      if (isNew) navigate(`/sanctions/${s.id}`, { replace: true });
    },
    onError,
  });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: Record<string, unknown> }) =>
      api<Sanction>(`/sanctions/${id}/${action}`, { body: { version: sanction!.version, ...body } }),
    onSuccess: (s, v) => {
      message.success({
        submit: 'Sent to a checker', verify: 'Verified', reject: 'Rejected and returned to the maker', withdraw: 'Taken back to draft',
        discard: 'Request discarded', activate: 'Activation request saved. Submit it to a checker.', close: 'Closing request saved. Submit it to a checker.',
      }[v.action] ?? 'Done');
      after(s);
      setRejectOpen(false);
      setActivateOpen(false);
      setCloseOpen(false);
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => api(`/sanctions/${id}`, { method: 'DELETE' }),
    onSuccess: () => { message.success('Draft deleted'); qc.invalidateQueries({ queryKey: ['sanctions'] }); navigate(`/customers/${customerId}`); },
    onError,
  });

  const isMaker = can('sanctions.maker');
  const isChecker = can('sanctions.checker');
  const status = sanction?.status;
  const mine = sanction && (sanction.updated_by === me?.id || sanction.submitted_by === me?.id);
  const openRequest = !!sanction?.verified_at && !!sanction.pending;
  const canEdit = isMaker && sanction && sanction.lifecycle === 'sanctioned' && status !== 'submitted'
    && (!openRequest || (sanction.pending_action === 'update' && sanction.updated_by === me?.id));
  const canSubmit = isMaker && sanction && (status === 'draft' || status === 'rejected') && (!sanction.verified_at || openRequest);
  const canCheck = isChecker && status === 'submitted' && !mine;
  const settled = sanction?.verified_at && status === 'verified';

  const facilityOptions = (Form.useWatch('facilities', form) ?? []) as Array<{ key: string; facility_type_id?: number; parent_key?: string }>;
  const facilityLabel = (f: { key: string; facility_type_id?: number }, i: number) => `${i + 1}. ${typeName(f.facility_type_id) || 'Facility'}`;
  const watchedFacilities = Form.useWatch('facilities', form) as Array<{ limit_amount?: number; parent_key?: string }> | undefined;
  const totalLimit = (watchedFacilities ?? []).filter((f) => f && !f.parent_key).reduce((s, f) => s + Number(f.limit_amount ?? 0), 0);
  const changed = hasUpdate ? (['facilities', 'securities', 'covenants'] as const).filter((k) => stable(sanction!.live[k]) !== stable(sanction!.pending![k])) : [];
  const headerChanged = hasUpdate && Object.keys(sanction!.live).some((k) => !['facilities', 'securities', 'covenants'].includes(k)
    && stable((sanction!.live as never)[k]) !== stable((sanction!.pending as never)[k]));

  return (
    <Card
      title={isNew ? 'New sanction' : (
        <Space>
          <span>{sanction?.sanction_no}</span>
          {sanction && <LifecycleTag lifecycle={sanction.lifecycle} />}
          {sanction && <SanctionStatusTag status={sanction.status} verifiedAt={sanction.verified_at} action={sanction.pending_action} />}
        </Space>
      )}
      extra={
        <Space>
          {editing ? (
            <>
              <Button onClick={() => { if (isNew) navigate(`/customers/${customerId}`); else { setEditing(false); if (shown) form.setFieldsValue(shown); } }}>Cancel</Button>
              <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Save draft</Button>
            </>
          ) : sanction && (
            <>
              {canEdit && <Button onClick={() => { setShowing('pending'); setEditing(true); if (tab === 'documents') setTab('header'); }}>{sanction.verified_at && !openRequest ? 'Request a change' : 'Edit'}</Button>}
              {isMaker && settled && sanction.lifecycle === 'sanctioned' && <Button onClick={() => { activateForm.resetFields(); setActivateOpen(true); }}>Activate</Button>}
              {isMaker && settled && sanction.lifecycle !== 'closed' && <Button onClick={() => { closeForm.resetFields(); setCloseOpen(true); }}>Close</Button>}
              {canSubmit && <Button type="primary" loading={act.isPending} onClick={() => act.mutate({ action: 'submit' })}>Submit to checker</Button>}
              {isMaker && status === 'submitted' && sanction.submitted_by === me?.id && <Button onClick={() => act.mutate({ action: 'withdraw' })}>Withdraw</Button>}
              {isMaker && openRequest && status !== 'submitted' && (
                <Popconfirm title="Discard this request? The verified sanction stays as it is." onConfirm={() => act.mutate({ action: 'discard' })}><Button>Discard request</Button></Popconfirm>
              )}
              {isMaker && !sanction.verified_at && status !== 'submitted' && (
                <Popconfirm title="Delete this unverified sanction?" onConfirm={() => remove.mutate()}><Button danger>Delete</Button></Popconfirm>
              )}
              {canCheck && <Button danger onClick={() => { setRejectReason(''); setRejectOpen(true); }}>Reject</Button>}
              {canCheck && <Button type="primary" loading={act.isPending} onClick={() => act.mutate({ action: 'verify' })}>Verify</Button>}
            </>
          )}
        </Space>
      }
    >
      <Descriptions size="small" column={4} style={{ marginBottom: 12 }}>
        <Descriptions.Item label="Customer">{customer ? <Link to={`/customers/${customer.id}`}>{customer.customer_no} · {customer.live.name}</Link> : '-'}</Descriptions.Item>
        <Descriptions.Item label="CBS ID">{customer?.live.cbs_id ?? 'Temporary'}</Descriptions.Item>
        <Descriptions.Item label="Banking">{bankingMode}</Descriptions.Item>
        <Descriptions.Item label="Total limit">{money(editing ? totalLimit : (shown?.facilities ?? []).filter((f) => !f.parent_key).reduce((s, f) => s + Number(f.limit_amount), 0), shown?.currency ?? 'BDT')}</Descriptions.Item>
        {sanction?.activation_date && <Descriptions.Item label="Activated">{sanction.activation_date}</Descriptions.Item>}
        {sanction?.close_date && <Descriptions.Item label="Closed">{sanction.close_date} · {sanction.close_reason}</Descriptions.Item>}
        {sanction?.verified_by_name && <Descriptions.Item label="Verified by">{sanction.verified_by_name}</Descriptions.Item>}
      </Descriptions>

      {sanction && !editing && (
        <>
          {customer && !customer.verified_at && <Alert type="warning" showIcon style={{ marginBottom: 12 }} title="The customer is not verified yet. The checker cannot verify this sanction until it is." />}
          {status === 'rejected' && <Alert type="error" showIcon style={{ marginBottom: 12 }} title={`Rejected: ${sanction.reject_reason}`} description="Correct it and submit again, or discard it." />}
          {status === 'submitted' && mine && <Alert type="info" showIcon style={{ marginBottom: 12 }} title="You submitted this, so a different user must verify it." />}
          {hasUpdate && (
            <Alert type="warning" showIcon style={{ marginBottom: 12 }}
              title={`A change by ${sanction.updated_by_name ?? 'a maker'} is open. The verified sanction stays in use until it is verified.`}
              description={`Changed: ${[headerChanged && 'Approval and sanction', changed.includes('facilities') && 'Facilities', changed.includes('securities') && 'Securities', changed.includes('covenants') && 'Covenants'].filter(Boolean).join(', ') || 'nothing'}`}
              action={<Segmented value={showing} onChange={(v) => setShowing(v as 'live' | 'pending')} options={[{ value: 'pending', label: 'Proposed' }, { value: 'live', label: 'Verified' }]} />} />
          )}
          {sanction.pending_action === 'activate' && sanction.pending && (
            <Alert type="warning" showIcon style={{ marginBottom: 12 }} title={`Activation requested for ${String(sanction.pending.activation_date)} with CBS customer ID ${String(sanction.pending.customer_cbs_id)}`}
              description={Object.entries(sanction.pending.accounts as Record<string, string>).map(([k, acc]) => {
                const i = sanction.live.facilities.findIndex((f) => f.key === k);
                return `${facilityLabel(sanction.live.facilities[i], i)}: account ${acc}`;
              }).join(' · ')} />
          )}
          {sanction.pending_action === 'close' && sanction.pending && (
            <Alert type="warning" showIcon style={{ marginBottom: 12 }} title={`Closing requested for ${String(sanction.pending.close_date)}`} description={String(sanction.pending.reason)} />
          )}
        </>
      )}

      <Form form={form} layout="vertical" disabled={!editing} onFinish={(v) => save.mutate(v)}
        onFinishFailed={({ errorFields }) => reportInvalid(errorFields, (t) => message.error(t), {
          tabs: { facilities: 'facilities', securities: 'securities', covenants: 'covenants' },
          labels: { facilities: 'Facilities', securities: 'Securities', covenants: 'Covenants' }, openTab: setTab, form,
        })}>
        <Tabs activeKey={tab} onChange={setTab} items={[
          {
            key: 'header', label: 'Approval and sanction', forceRender: true,
            children: (
              <Row gutter={16}>
                <Col span={6}><Form.Item name="proposal_type" label="Proposal" rules={[{ required: true }]}>
                  <Select options={[['new', 'New'], ['renewal', 'Renewal'], ['enhancement', 'Enhancement'], ['reduction', 'Reduction']].map(([value, label]) => ({ value, label }))} />
                </Form.Item></Col>
                <Col span={6}><Form.Item name="approval_ref" label="Approval ref."><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="approval_date" label="Approval date"><DateInput /></Form.Item></Col>
                <Col span={6}><Form.Item name="approving_authority" label="Approved by"><Input placeholder="e.g. Executive Committee" /></Form.Item></Col>
                <Col span={6}><Form.Item name="sanction_ref" label="Sanction letter ref." rules={[{ required: true }]}><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="sanction_date" label="Sanction date" rules={[{ required: true }]}><DateInput /></Form.Item></Col>
                <Col span={6}><Form.Item name="expiry_date" label="Expiry date"><DateInput /></Form.Item></Col>
                <Col span={6}><Form.Item name="currency" label="Currency"><Input maxLength={3} /></Form.Item></Col>
                <Col span={12}><Form.Item name="checklist_template_id" label="Documentation checklist template" extra="Used to build the checklist in the documentation milestone">
                  <Select allowClear options={templates.map((t) => ({ value: t.id, label: t.name }))} />
                </Form.Item></Col>
                <Col span={24}><Form.Item name="remarks" label="Remarks"><Input.TextArea rows={2} /></Form.Item></Col>
              </Row>
            ),
          },
          {
            key: 'facilities', label: 'Facilities', forceRender: true,
            children: (
              <Form.List name="facilities">
                {(fields, { add, remove: del }) => (
                  <>
                    {fields.map((f, i) => (
                      <div key={f.key} style={{ background: i % 2 ? '#fafafa' : undefined, padding: '8px 8px 0', marginBottom: 8 }}>
                        <Form.Item name={[f.name, 'key']} hidden><Input /></Form.Item>
                        <Row gutter={12}>
                          <Col span={1} style={{ paddingTop: 34 }}><Typography.Text strong>{i + 1}.</Typography.Text></Col>
                          <Col span={6}><Form.Item name={[f.name, 'facility_type_id']} label="Facility" rules={[{ required: true }]}><Select showSearch={{ optionFilterProp: 'label' }} options={typeOptions} /></Form.Item></Col>
                          <Col span={5}><Form.Item name={[f.name, 'parent_key']} label="Inner limit of">
                            <Select allowClear placeholder="Main facility" options={facilityOptions.map((o, j) => ({ o, j })).filter(({ o, j }) => j !== i && o && !o.parent_key).map(({ o, j }) => ({ value: o.key, label: facilityLabel(o, j) }))} />
                          </Form.Item></Col>
                          <Col span={4}><Form.Item name={[f.name, 'limit_amount']} label="Limit" rules={[{ required: true }]}><InputNumber min={0} style={{ width: '100%' }} formatter={(v) => (v ? Number(v).toLocaleString('en-IN') : '')} parser={(v) => Number((v ?? '').replace(/,/g, '')) as never} /></Form.Item></Col>
                          <Col span={2}><Form.Item name={[f.name, 'rate_percent']} label="Rate %"><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
                          <Col span={2}><Form.Item name={[f.name, 'margin_percent']} label="Margin %"><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
                          <Col span={3}><Form.Item name={[f.name, 'expiry_date']} label="Expiry"><DateInput /></Form.Item></Col>
                          <Col span={1} style={{ paddingTop: 34 }}>{editing && fields.length > 1 && <MinusCircleOutlined onClick={() => del(f.name)} />}</Col>
                          <Col span={1} />
                          <Col span={2}><Form.Item name={[f.name, 'tenor_months']} label="Tenor (months)"><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
                          <Col span={2}><Form.Item name={[f.name, 'is_revolving']} label="Revolving" valuePropName="checked"><Checkbox /></Form.Item></Col>
                          <Col span={10}><Form.Item name={[f.name, 'purpose']} label="Purpose"><Input /></Form.Item></Col>
                          {!editing && shown?.facilities[i]?.cbs_account_no && <Col span={4}><Form.Item label="CBS account"><Input value={shown.facilities[i].cbs_account_no ?? ''} /></Form.Item></Col>}
                          <Col span={23} offset={1}>
                            <Form.List name={[f.name, 'guarantors']}>
                              {(gs, { add: addG, remove: delG }) => (
                                <>
                                  {gs.map((g) => (
                                    <Row gutter={8} key={g.key}>
                                      <Col span={4}><Form.Item name={[g.name, 'kind']} label="Guarantor" rules={[{ required: true }]}><Select options={[{ value: 'personal', label: 'Personal' }, { value: 'corporate', label: 'Corporate' }]} /></Form.Item></Col>
                                      <Col span={7}><Form.Item name={[g.name, 'name']} label="Name" rules={[{ required: true }]}>
                                        <Select showSearch allowClear mode={undefined} options={(customer?.live.guarantors ?? []).map((cg) => ({ value: String(cg.name), label: `${cg.name}${cg.nid ? ` (${cg.nid})` : ''}` }))}
                                          onChange={(v) => {
                                            const cg = customer?.live.guarantors.find((x) => x.name === v);
                                            if (cg) form.setFieldValue(['facilities', f.name, 'guarantors', g.name], { ...form.getFieldValue(['facilities', f.name, 'guarantors', g.name]), name: cg.name, nid: cg.nid, kind: cg.kind });
                                          }} placeholder="Pick from the customer's guarantors" />
                                      </Form.Item></Col>
                                      <Col span={5}><Form.Item name={[g.name, 'nid']} label="NID / reg. no."><Input /></Form.Item></Col>
                                      <Col span={6}><Form.Item name={[g.name, 'guaranteed_amount']} label="Amount guaranteed"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item></Col>
                                      <Col span={1} style={{ paddingTop: 34 }}>{editing && <MinusCircleOutlined onClick={() => delG(g.name)} />}</Col>
                                    </Row>
                                  ))}
                                  {editing && <Button size="small" type="dashed" icon={<PlusOutlined />} onClick={() => addG({ kind: 'personal' })} style={{ marginBottom: 12 }}>Add guarantor to this facility</Button>}
                                </>
                              )}
                            </Form.List>
                          </Col>
                        </Row>
                      </div>
                    ))}
                    {editing && <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ key: newKey('f'), guarantors: [] })}>Add facility</Button>}
                    {editing && <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>Total of main limits: {money(totalLimit)}. Inner limits sit inside their main facility and are not added again.</Typography.Paragraph>}
                  </>
                )}
              </Form.List>
            ),
          },
          {
            key: 'securities', label: 'Securities', forceRender: true,
            children: (
              <Form.List name="securities">
                {(fields, { add, remove: del }) => (
                  <>
                    {fields.map((f, i) => (
                      <div key={f.key}>
                        {i > 0 && <Divider style={{ margin: '4px 0 12px' }} />}
                        <Form.Item name={[f.name, 'key']} hidden><Input /></Form.Item>
                        <Row gutter={12}>
                          <Col span={5}><Form.Item name={[f.name, 'security_type_id']} label="Security type" rules={[{ required: true }]}><Select options={securityTypes.map((t) => ({ value: t.id, label: t.name }))} /></Form.Item></Col>
                          <Col span={4}><Form.Item name={[f.name, 'charge_type']} label="Charge" rules={[{ required: true }]}><Select options={CHARGE_TYPES} /></Form.Item></Col>
                          <Col span={14}><Form.Item name={[f.name, 'description']} label="Description" rules={[{ required: true }]}><Input /></Form.Item></Col>
                          <Col span={1} style={{ paddingTop: 34 }}>{editing && <MinusCircleOutlined onClick={() => del(f.name)} />}</Col>
                          <Col span={5}><Form.Item name={[f.name, 'owner_name']} label="Owner"><Input /></Form.Item></Col>
                          <Col span={4}><Form.Item name={[f.name, 'market_value']} label="Market value"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item></Col>
                          <Col span={4}><Form.Item name={[f.name, 'forced_sale_value']} label="Forced sale value"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item></Col>
                          <Col span={3}><Form.Item name={[f.name, 'valuation_date']} label="Valued on"><DateInput /></Form.Item></Col>
                          <Col span={4}><Form.Item name={[f.name, 'valuer']} label="Valuer"><Input /></Form.Item></Col>
                          <Col span={4}><Form.Item name={[f.name, 'deed_no']} label="Deed no."><Input /></Form.Item></Col>
                          <Col span={10}><Form.Item name={[f.name, 'location']} label="Location"><Input /></Form.Item></Col>
                          <Col span={13}><Form.Item name={[f.name, 'facility_keys']} label="Backs these facilities" rules={[{ required: true, message: 'Pick at least one facility' }]}>
                            <Select mode="multiple" options={facilityOptions.filter(Boolean).map((o, j) => ({ value: o.key, label: facilityLabel(o, j) }))} />
                          </Form.Item></Col>
                        </Row>
                      </div>
                    ))}
                    {fields.length === 0 && <Typography.Paragraph type="secondary">No securities yet.</Typography.Paragraph>}
                    {editing && <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ key: newKey('s'), facility_keys: [] })}>Add security</Button>}
                  </>
                )}
              </Form.List>
            ),
          },
          {
            key: 'covenants', label: 'Covenants', forceRender: true,
            children: (
              <Form.List name="covenants">
                {(fields, { add, remove: del }) => (
                  <>
                    {fields.map((f) => (
                      <Row gutter={12} key={f.key}>
                        <Form.Item name={[f.name, 'key']} hidden><Input /></Form.Item>
                        <Col span={7}><Form.Item name={[f.name, 'covenant_type_id']} label="Covenant" rules={[{ required: true }]}>
                          <Select options={covenantTypes.map((t) => ({ value: t.id, label: t.name }))}
                            onChange={(v) => { const t = covenantTypes.find((x) => x.id === v); if (t) form.setFieldValue(['covenants', f.name, 'frequency'], t.default_frequency); }} />
                        </Form.Item></Col>
                        <Col span={4}><Form.Item name={[f.name, 'frequency']} label="Frequency" rules={[{ required: true }]}><Select options={FREQUENCIES} /></Form.Item></Col>
                        <Col span={3}><Form.Item name={[f.name, 'first_due_date']} label="First due"><DateInput /></Form.Item></Col>
                        <Col span={4}><Form.Item name={[f.name, 'facility_key']} label="Facility">
                          <Select allowClear placeholder="Whole sanction" options={facilityOptions.filter(Boolean).map((o, j) => ({ value: o.key, label: facilityLabel(o, j) }))} />
                        </Form.Item></Col>
                        <Col span={5}><Form.Item name={[f.name, 'description']} label="Details"><Input /></Form.Item></Col>
                        <Col span={1} style={{ paddingTop: 34 }}>{editing && <MinusCircleOutlined onClick={() => del(f.name)} />}</Col>
                      </Row>
                    ))}
                    {fields.length === 0 && <Typography.Paragraph type="secondary">No covenants yet.</Typography.Paragraph>}
                    {editing && <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ key: newKey('c') })}>Add covenant</Button>}
                  </>
                )}
              </Form.List>
            ),
          },
          {
            key: 'documents', label: 'Documentation', disabled: isNew || editing,
            children: null, // rendered below, outside the sanction form
          },
        ]} />
      </Form>
      {tab === 'documents' && sanction && (
        <SanctionDocumentationTab sanctionId={sanction.id} verified={!!sanction.verified_at} closed={sanction.lifecycle === 'closed'} templateId={sanction.live.checklist_template_id as number | null} />
      )}

      <Modal open={rejectOpen} title="Reject" onCancel={() => setRejectOpen(false)} okText="Reject" okButtonProps={{ danger: true, disabled: !rejectReason.trim(), loading: act.isPending }}
        onOk={() => act.mutate({ action: 'reject', body: { reason: rejectReason } })}>
        <p>The maker's work is kept so they can correct it.</p>
        <Input.TextArea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Reason" autoFocus />
      </Modal>

      <Modal open={activateOpen} title="Activate sanction" width={640} onCancel={() => setActivateOpen(false)} okText="Save activation request" confirmLoading={act.isPending}
        onOk={() => activateForm.submit()}>
        {!customer?.live.cbs_id ? (
          <Alert type="error" showIcon title="The customer still has a temporary ID" description="Add the real CBS customer ID on the customer record and have it verified, then come back." />
        ) : (
          <Form form={activateForm} layout="vertical" onFinish={(v) => act.mutate({ action: 'activate', body: { activation_date: v.activation_date, accounts: v.accounts ?? {} } })}>
            <p>CBS customer ID: <b>{customer.live.cbs_id}</b>. Enter the CBS account opened for each facility. A checker must verify the activation.</p>
            <Form.Item name="activation_date" label="Activation date" rules={[{ required: true }]}><DateInput /></Form.Item>
            <Table size="small" pagination={false} rowKey="key" dataSource={sanction?.live.facilities ?? []}
              columns={[
                { title: 'Facility', render: (_, f, i) => `${facilityLabel(f, i)}${f.parent_key ? ' (inner)' : ''}` },
                { title: 'Limit', align: 'right', render: (_, f) => money(f.limit_amount) },
                { title: 'CBS account no.', render: (_, f) => (
                  <Form.Item name={['accounts', f.key]} style={{ margin: 0 }} rules={f.parent_key ? [] : [{ required: true, message: 'Required' }]}><Input /></Form.Item>
                ) },
              ]} />
          </Form>
        )}
      </Modal>

      <Modal open={closeOpen} title="Close sanction" onCancel={() => setCloseOpen(false)} okText="Save closing request" confirmLoading={act.isPending} onOk={() => closeForm.submit()}>
        <Form form={closeForm} layout="vertical" onFinish={(v) => act.mutate({ action: 'close', body: v })}>
          <Form.Item name="close_date" label="Closing date" rules={[{ required: true }]}><DateInput /></Form.Item>
          <Form.Item name="reason" label="Reason" rules={[{ required: true }]}><Input.TextArea rows={3} placeholder="e.g. Fully adjusted" /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
