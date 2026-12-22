import { useEffect, useMemo, useState } from 'react';
import {
  Alert, App, Button, Card, Checkbox, Col, Descriptions, Divider, Form, Input, InputNumber, Modal, Popconfirm, Row, Segmented, Select, Space, Tabs, Typography,
} from 'antd';
import { CloudDownloadOutlined, MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { api, type Customer, type CustomerAggregate, type SetupRecord } from '../api';
import { useAuth } from '../auth';
import { reportInvalid } from '../components/formErrors';
import { CustomerStatusTag } from '../components/CustomerStatusTag';
import { CUSTOMER_TYPE_LABEL } from './Customers';
import { SanctionsTable } from './Sanctions';
import type { SanctionRow } from '../api';

const PERSON_ROLES = ['proprietor', 'owner', 'director', 'partner', 'signatory', 'nominee'];
const CIB_CLASSES = [
  { value: 'NIL', label: 'NIL (no liability)' }, { value: 'STD', label: 'STD (standard)' }, { value: 'SMA', label: 'SMA (special mention)' },
  { value: 'SS', label: 'SS (sub-standard)' }, { value: 'DF', label: 'DF (doubtful)' }, { value: 'BL', label: 'BL (bad/loss)' },
];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const SECTION_LABEL: Record<string, string> = {
  branch_ids: 'Other branches', people: 'People and signatories', guarantors: 'Guarantors', codes: 'Codes', ratings: 'Ratings', cib_reports: 'CIB reports',
};
const FIELD_LABEL: Record<string, string> = {
  cbs_id: 'CBS ID', name: 'Name', customer_type: 'Type', banking_mode: 'Banking', branch_id: 'Branch', rm_user_id: 'RM', customer_group_id: 'Group concern',
  address: 'Address', phone: 'Phone', email: 'Email', tin: 'TIN', bin_vat: 'BIN / VAT', trade_license_no: 'Trade license', trade_license_expiry: 'Trade license expiry',
  registration_no: 'Registration no.', incorporation_date: 'Incorporation date', business_nature: 'Nature of business', remarks: 'Remarks',
};

/** JSON with sorted keys: PostgreSQL JSONB does not keep key order. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] != null).map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** Which parts of the record a pending change touches, for the checker. */
function changedParts(live: CustomerAggregate, pending: CustomerAggregate): string[] {
  return Object.keys({ ...live, ...pending })
    .filter((k) => stable((live as never)[k]) !== stable((pending as never)[k]))
    .map((k) => SECTION_LABEL[k] ?? FIELD_LABEL[k] ?? k);
}

/** Form values use one select per code type; the API takes a list of {code_type_id, code_value_id}. */
function toForm(a: CustomerAggregate) {
  return { ...a, code_map: Object.fromEntries(a.codes.map((c) => [c.code_type_id, c.code_value_id])) };
}
function fromForm(v: Record<string, unknown>) {
  const { code_map, ...rest } = v as { code_map?: Record<string, number | undefined> };
  const codes = Object.entries(code_map ?? {})
    .filter(([, val]) => val)
    .map(([type, val]) => ({ code_type_id: Number(type), code_value_id: val as number }));
  const clean = (rows?: Array<Record<string, unknown>>) =>
    (rows ?? []).map((r) => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x === '' || x === undefined ? null : x])));
  const out = Object.fromEntries(Object.entries(rest).map(([k, x]) => [k, x === '' || x === undefined ? null : x])) as Record<string, unknown>;
  return {
    ...out,
    branch_ids: (rest as { branch_ids?: number[] }).branch_ids ?? [],
    people: clean((rest as { people?: Array<Record<string, unknown>> }).people),
    guarantors: clean((rest as { guarantors?: Array<Record<string, unknown>> }).guarantors),
    ratings: clean((rest as { ratings?: Array<Record<string, unknown>> }).ratings),
    cib_reports: clean((rest as { cib_reports?: Array<Record<string, unknown>> }).cib_reports),
    codes,
  };
}

const DateInput = (props: Record<string, unknown>) => <Input type="date" {...props} />;

export function CustomerDetailPage() {
  const { id: idParam } = useParams();
  const isNew = idParam === 'new';
  const id = isNew ? null : Number(idParam);
  const { can, me } = useAuth();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [custTab, setCustTab] = useState('profile');
  const [editing, setEditing] = useState(isNew);
  const [showing, setShowing] = useState<'live' | 'pending'>('pending');
  const [cbsOpen, setCbsOpen] = useState(false);
  const [cbsId, setCbsId] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [dupes, setDupes] = useState<Array<{ id: number; customer_no: string; name: string; branch_name: string }>>([]);

  const { data: customer } = useQuery({ queryKey: ['customer', id], queryFn: () => api<Customer>(`/customers/${id}`), enabled: !!id });
  const { data: branches = [] } = useQuery({ queryKey: ['setup', 'branches', 'live'], queryFn: () => api<SetupRecord[]>('/setup/branches?live=true') });
  const { data: codeTypes = [] } = useQuery({ queryKey: ['setup', 'code-types', 'live'], queryFn: () => api<SetupRecord[]>('/setup/code-types?live=true') });
  const { data: codeValues = [] } = useQuery({ queryKey: ['setup', 'code-values', 'live'], queryFn: () => api<SetupRecord[]>('/setup/code-values?live=true') });
  const { data: ratingTypes = [] } = useQuery({ queryKey: ['setup', 'rating-types', 'live'], queryFn: () => api<SetupRecord[]>('/setup/rating-types?live=true') });
  const { data: groups = [] } = useQuery({ queryKey: ['setup', 'customer-groups', 'live'], queryFn: () => api<SetupRecord[]>('/setup/customer-groups?live=true') });
  const { data: rms = [] } = useQuery({ queryKey: ['rm-options'], queryFn: () => api<Array<{ id: number; full_name: string; username: string }>>('/customers/rm-options') });

  const { data: sanctions } = useQuery({
    queryKey: ['sanctions', 'customer', id], enabled: !!id && can('sanctions.view'),
    queryFn: () => api<{ rows: SanctionRow[] }>(`/sanctions?customerId=${id}&pageSize=200`),
  });
  const customerCodeTypes = codeTypes.filter((t) => t.applies_to === 'customer');
  const hasPending = !!customer?.pending;
  const shown: CustomerAggregate | undefined = customer ? (hasPending && showing === 'pending' ? customer.pending! : customer.live) : undefined;

  useEffect(() => {
    if (isNew) form.setFieldsValue({ banking_mode: 'conventional', customer_type: 'company', branch_id: undefined, people: [], guarantors: [], ratings: [], cib_reports: [] });
  }, [isNew, form]);
  useEffect(() => {
    if (shown) form.setFieldsValue(toForm(shown));
  }, [shown, form, editing]);

  const invalidate = (c: Customer) => {
    qc.setQueryData(['customer', c.id], c);
    qc.invalidateQueries({ queryKey: ['customers'] });
  };
  const onError = (e: Error) => message.error(e.message);

  const save = useMutation({
    mutationFn: (v: Record<string, unknown>) =>
      isNew ? api<Customer>('/customers', { body: fromForm(v) }) : api<Customer>(`/customers/${id}`, { method: 'PUT', body: { ...fromForm(v), version: customer!.version } }),
    onSuccess: (c) => {
      message.success('Saved as draft. Submit it when it is complete.');
      invalidate(c);
      setEditing(false);
      setShowing('pending');
      if (isNew) navigate(`/customers/${c.id}`, { replace: true });
    },
    onError,
  });
  const act = useMutation({
    mutationFn: ({ action, body }: { action: string; body?: Record<string, unknown> }) =>
      api<Customer>(`/customers/${id}/${action}`, { body: { version: customer!.version, ...body } }),
    onSuccess: (c, v) => {
      message.success({ submit: 'Sent to a checker', verify: 'Customer verified', reject: 'Rejected and returned to the maker', withdraw: 'Taken back to draft', discard: 'Change discarded' }[v.action] ?? 'Done');
      invalidate(c);
      setRejectOpen(false);
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => api(`/customers/${id}`, { method: 'DELETE' }),
    onSuccess: () => { message.success('Draft deleted'); qc.invalidateQueries({ queryKey: ['customers'] }); navigate('/customers'); },
    onError,
  });

  const fetchCbs = async () => {
    try {
      const res = await api<{ found: boolean; adapter: string; customer?: Record<string, unknown> & { people?: Array<Record<string, unknown>> }; existing?: { customer_no: string } | null }>(`/cbs/customers/${encodeURIComponent(cbsId.trim())}`);
      if (!res.found) { message.warning(`No customer ${cbsId} in core banking`); return; }
      if (res.existing && (isNew || res.existing.customer_no !== customer?.customer_no)) {
        message.error(`CBS ID ${cbsId} is already customer ${res.existing.customer_no} in eDoc`);
        return;
      }
      const { people, branch_code: _b, ...profile } = res.customer!;
      const current = form.getFieldsValue(true);
      form.setFieldsValue({
        ...Object.fromEntries(Object.entries(profile).filter(([, v]) => v !== null && v !== undefined)),
        branch_id: profile.branch_id ?? current.branch_id,
        people: people?.length ? people : current.people,
      });
      setCbsOpen(false);
      message.success(`Filled from core banking${res.adapter === 'mock' ? ' (test data)' : ''}. Check the details before saving.`);
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const checkDuplicates = async () => {
    const v = form.getFieldsValue(true);
    const params = new URLSearchParams();
    if (v.tin) params.set('tin', v.tin);
    if (v.trade_license_no) params.set('trade_license_no', v.trade_license_no);
    const nid = v.people?.find((p: { nid?: string }) => p?.nid)?.nid;
    if (nid) params.set('nid', nid);
    if (id) params.set('exceptId', String(id));
    if ([...params.keys()].filter((k) => k !== 'exceptId').length === 0) { setDupes([]); return; }
    setDupes(await api(`/customers/duplicates?${params}`));
  };

  const mine = customer && (customer.updated_by === me?.id || customer.submitted_by === me?.id);
  const isMaker = can('customers.maker');
  const isChecker = can('customers.checker');
  const status = customer?.status;
  const canEdit = isMaker && customer && status !== 'submitted' && !(customer.verified_at && customer.pending && customer.updated_by !== me?.id);
  const canSubmit = isMaker && customer && (status === 'draft' || status === 'rejected') && (!customer.verified_at || hasPending);
  const canCheck = isChecker && status === 'submitted' && !mine;
  const parts = useMemo(() => (customer?.pending ? changedParts(customer.live, customer.pending) : []), [customer]);

  const disabled = !editing;
  const branchName = (bid?: number | null) => branches.find((b) => b.id === bid)?.name;

  return (
    <Card
      title={isNew ? 'New customer' : (
        <Space>
          <span>{customer?.customer_no}</span>
          <span>{customer?.live.name}</span>
          {customer && <CustomerStatusTag status={customer.status} verifiedAt={customer.verified_at} rejectReason={customer.reject_reason} />}
        </Space>
      )}
      extra={
        <Space>
          {editing ? (
            <>
              <Button icon={<CloudDownloadOutlined />} onClick={() => { setCbsId(form.getFieldValue('cbs_id') ?? ''); setCbsOpen(true); }} disabled={!can('customers.cbs_lookup')}>Fetch from core banking</Button>
              <Button onClick={() => { if (isNew) navigate('/customers'); else { setEditing(false); if (shown) form.setFieldsValue(toForm(shown)); } }}>Cancel</Button>
              <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Save draft</Button>
            </>
          ) : customer && (
            <>
              {canEdit && <Button onClick={() => { setShowing('pending'); setEditing(true); }}>{customer.verified_at && !hasPending ? 'Request a change' : 'Edit'}</Button>}
              {canSubmit && <Button type="primary" loading={act.isPending} onClick={() => act.mutate({ action: 'submit' })}>Submit to checker</Button>}
              {isMaker && status === 'submitted' && customer.submitted_by === me?.id && <Button onClick={() => act.mutate({ action: 'withdraw' })}>Withdraw</Button>}
              {isMaker && customer.verified_at && hasPending && status !== 'submitted' && (
                <Popconfirm title="Discard this change? The verified record stays as it is." onConfirm={() => act.mutate({ action: 'discard' })}><Button>Discard change</Button></Popconfirm>
              )}
              {isMaker && !customer.verified_at && status !== 'submitted' && (
                <Popconfirm title="Delete this unverified customer?" onConfirm={() => remove.mutate()}><Button danger>Delete</Button></Popconfirm>
              )}
              {canCheck && <Button danger onClick={() => { setRejectReason(''); setRejectOpen(true); }}>Reject</Button>}
              {canCheck && <Button type="primary" loading={act.isPending} onClick={() => act.mutate({ action: 'verify' })}>Verify</Button>}
            </>
          )}
        </Space>
      }
    >
      {customer && !editing && (
        <>
          {status === 'rejected' && <Alert type="error" showIcon style={{ marginBottom: 12 }} title={`Rejected: ${customer.reject_reason}`} description="Correct it and submit again." />}
          {status === 'submitted' && mine && <Alert type="info" showIcon style={{ marginBottom: 12 }} title="You submitted this, so a different user must verify it." />}
          {hasPending && (
            <Alert
              type="warning" showIcon style={{ marginBottom: 12 }}
              title={`A change by ${customer.updated_by_name ?? 'a maker'} is ${status === 'submitted' ? 'waiting for verification' : status === 'rejected' ? 'rejected' : 'in draft'}. The verified record stays in use until it is verified.`}
              description={<>Changed: {parts.join(', ') || 'nothing'}</>}
              action={<Segmented value={showing} onChange={(v) => setShowing(v as 'live' | 'pending')} options={[{ value: 'pending', label: 'Proposed' }, { value: 'live', label: 'Verified' }]} />}
            />
          )}
          <Descriptions size="small" column={4} style={{ marginBottom: 8 }}>
            <Descriptions.Item label="Branch">{customer.branch_name}</Descriptions.Item>
            <Descriptions.Item label="RM">{customer.rm_name ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="Last change by">{customer.updated_by_name ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="Verified by">{customer.verified_by_name ?? '-'}</Descriptions.Item>
          </Descriptions>
        </>
      )}
      {editing && dupes.length > 0 && (
        <Alert type="warning" showIcon closable style={{ marginBottom: 12 }} onClose={() => setDupes([])}
          title="Possible duplicates"
          description={dupes.map((d) => `${d.customer_no} ${d.name} (${d.branch_name})`).join('; ')} />
      )}

      <Form form={form} layout="vertical" disabled={disabled} onFinish={(v) => save.mutate(v)}
        onFinishFailed={({ errorFields }) => reportInvalid(errorFields, (t) => message.error(t), {
          tabs: { people: 'people', guarantors: 'guarantors', ratings: 'codes', cib_reports: 'cib' },
          labels: { people: 'People and signatories', guarantors: 'Guarantors', codes: 'Codes and ratings', cib: 'CIB', profile: 'Profile' }, openTab: setCustTab, form,
        })}
        onBlur={editing ? () => void checkDuplicates() : undefined}>
        <Tabs activeKey={custTab} onChange={setCustTab} items={[
          {
            key: 'profile', label: 'Profile', forceRender: true,
            children: (
              <Row gutter={16}>
                <Col span={12}><Form.Item name="name" label="Name" rules={[{ required: true }]}><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="cbs_id" label="CBS ID" extra="Leave empty while the customer has a temporary ID"><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="customer_type" label="Type" rules={[{ required: true }]}>
                  <Select options={Object.entries(CUSTOMER_TYPE_LABEL).map(([value, label]) => ({ value, label }))} />
                </Form.Item></Col>
                <Col span={6}><Form.Item name="banking_mode" label="Banking" rules={[{ required: true }]}>
                  <Select options={[{ value: 'conventional', label: 'Conventional' }, { value: 'islamic', label: 'Islamic' }]} />
                </Form.Item></Col>
                <Col span={6}><Form.Item name="branch_id" label="Branch" rules={[{ required: true }]}>
                  <Select showSearch={{ optionFilterProp: 'label' }} options={branches.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` }))} />
                </Form.Item></Col>
                <Col span={6}><Form.Item name="rm_user_id" label="RM">
                  <Select allowClear showSearch={{ optionFilterProp: 'label' }} options={rms.map((u) => ({ value: u.id, label: u.full_name }))} />
                </Form.Item></Col>
                <Col span={6}><Form.Item name="customer_group_id" label="Group concern">
                  <Select allowClear showSearch={{ optionFilterProp: 'label' }} options={groups.map((g) => ({ value: g.id, label: g.name }))} />
                </Form.Item></Col>
                <Col span={24}><Form.Item name="branch_ids" label="Also banks with these branches">
                  <Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={branches.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` }))} />
                </Form.Item></Col>
                <Col span={12}><Form.Item name="address" label="Address"><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="phone" label="Phone"><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="email" label="Email"><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="tin" label="TIN"><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="bin_vat" label="BIN / VAT"><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="trade_license_no" label="Trade license no."><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="trade_license_expiry" label="Trade license expiry"><DateInput /></Form.Item></Col>
                <Col span={6}><Form.Item name="registration_no" label="Registration no. (RJSC)"><Input /></Form.Item></Col>
                <Col span={6}><Form.Item name="incorporation_date" label="Incorporation date"><DateInput /></Form.Item></Col>
                <Col span={12}><Form.Item name="business_nature" label="Nature of business"><Input /></Form.Item></Col>
                <Col span={24}><Form.Item name="remarks" label="Remarks"><Input.TextArea rows={2} /></Form.Item></Col>
              </Row>
            ),
          },
          {
            key: 'people', label: 'People and signatories', forceRender: true,
            children: (
              <Form.List name="people">
                {(fields, { add, remove: del }) => (
                  <>
                    {fields.map((f, i) => (
                      <div key={f.key}>
                        {i > 0 && <Divider style={{ margin: '8px 0 16px' }} />}
                        <Row gutter={12}>
                          <Col span={4}><Form.Item name={[f.name, 'role']} label="Role" rules={[{ required: true }]}>
                            <Select options={PERSON_ROLES.map((r) => ({ value: r, label: cap(r) }))} />
                          </Form.Item></Col>
                          <Col span={7}><Form.Item name={[f.name, 'name']} label="Name" rules={[{ required: true }]}><Input /></Form.Item></Col>
                          <Col span={5}><Form.Item name={[f.name, 'nid']} label="NID"><Input /></Form.Item></Col>
                          <Col span={4}><Form.Item name={[f.name, 'date_of_birth']} label="Date of birth"><DateInput /></Form.Item></Col>
                          <Col span={3}><Form.Item name={[f.name, 'share_percent']} label="Share %"><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
                          <Col span={1} style={{ paddingTop: 34 }}>{editing && <MinusCircleOutlined onClick={() => del(f.name)} />}</Col>
                          <Col span={5}><Form.Item name={[f.name, 'designation']} label="Designation"><Input /></Form.Item></Col>
                          <Col span={5}><Form.Item name={[f.name, 'father_name']} label="Father's name"><Input /></Form.Item></Col>
                          <Col span={5}><Form.Item name={[f.name, 'mother_name']} label="Mother's name"><Input /></Form.Item></Col>
                          <Col span={4}><Form.Item name={[f.name, 'phone']} label="Phone"><Input /></Form.Item></Col>
                          <Col span={4}><Form.Item name={[f.name, 'is_signatory']} label="Signatory" valuePropName="checked"><Checkbox /></Form.Item></Col>
                          <Col span={10}><Form.Item name={[f.name, 'address']} label="Address"><Input /></Form.Item></Col>
                          <Col span={6}><Form.Item name={[f.name, 'passport_no']} label="Passport no."><Input /></Form.Item></Col>
                        </Row>
                      </div>
                    ))}
                    {fields.length === 0 && <Typography.Text type="secondary">No owners, directors or signatories yet.</Typography.Text>}
                    {editing && <div><Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ role: 'director' })} style={{ marginTop: 12 }}>Add person</Button></div>}
                  </>
                )}
              </Form.List>
            ),
          },
          {
            key: 'guarantors', label: 'Guarantors', forceRender: true,
            children: (
              <Form.List name="guarantors">
                {(fields, { add, remove: del }) => (
                  <>
                    {fields.map((f) => (
                      <Row gutter={12} key={f.key}>
                        <Col span={3}><Form.Item name={[f.name, 'kind']} label="Kind" rules={[{ required: true }]}>
                          <Select options={[{ value: 'personal', label: 'Personal' }, { value: 'corporate', label: 'Corporate' }]} />
                        </Form.Item></Col>
                        <Col span={5}><Form.Item name={[f.name, 'name']} label="Name" rules={[{ required: true }]}><Input /></Form.Item></Col>
                        <Col span={4}><Form.Item name={[f.name, 'nid']} label="NID / reg. no."><Input /></Form.Item></Col>
                        <Col span={3}><Form.Item name={[f.name, 'relationship']} label="Relationship"><Input /></Form.Item></Col>
                        <Col span={3}><Form.Item name={[f.name, 'phone']} label="Phone"><Input /></Form.Item></Col>
                        <Col span={5}><Form.Item name={[f.name, 'net_worth']} label="Net worth (BDT)"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item></Col>
                        <Col span={1} style={{ paddingTop: 34 }}>{editing && <MinusCircleOutlined onClick={() => del(f.name)} />}</Col>
                        <Col span={23}><Form.Item name={[f.name, 'address']} label="Address"><Input /></Form.Item></Col>
                      </Row>
                    ))}
                    {fields.length === 0 && <Typography.Text type="secondary">No guarantors yet.</Typography.Text>}
                    {editing && <div><Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ kind: 'personal' })} style={{ marginTop: 12 }}>Add guarantor</Button></div>}
                  </>
                )}
              </Form.List>
            ),
          },
          {
            key: 'codes', label: 'Codes and ratings', forceRender: true,
            children: (
              <>
                <Row gutter={16}>
                  {customerCodeTypes.map((t) => (
                    <Col span={8} key={t.id}>
                      <Form.Item name={['code_map', String(t.id)]} label={t.name}>
                        <Select allowClear showSearch={{ optionFilterProp: 'label' }}
                          options={codeValues.filter((v) => v.code_type_id === t.id).map((v) => ({ value: v.id, label: `${v.code} · ${v.name}` }))} />
                      </Form.Item>
                    </Col>
                  ))}
                </Row>
                <Divider titlePlacement="start">Credit ratings</Divider>
                <Form.List name="ratings">
                  {(fields, { add, remove: del }) => (
                    <>
                      {fields.map((f) => (
                        <Row gutter={12} key={f.key}>
                          <Col span={6}><Form.Item name={[f.name, 'rating_type_id']} label="Rating" rules={[{ required: true }]}>
                            <Select options={ratingTypes.map((r) => ({ value: r.id, label: r.name }))} />
                          </Form.Item></Col>
                          <Col span={5}>
                            <Form.Item noStyle shouldUpdate>
                              {({ getFieldValue }) => {
                                const type = ratingTypes.find((r) => r.id === getFieldValue(['ratings', f.name, 'rating_type_id']));
                                return (
                                  <Form.Item name={[f.name, 'grade']} label="Grade" rules={[{ required: true }]}>
                                    <Select options={((type?.grades as string[]) ?? []).map((g) => ({ value: g, label: g }))} />
                                  </Form.Item>
                                );
                              }}
                            </Form.Item>
                          </Col>
                          <Col span={3}><Form.Item name={[f.name, 'score']} label="Score"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
                          <Col span={4}><Form.Item name={[f.name, 'rated_on']} label="Rated on" rules={[{ required: true }]}><DateInput /></Form.Item></Col>
                          <Col span={5}><Form.Item name={[f.name, 'valid_until']} label="Valid until" extra={editing ? 'Empty: from the rating type' : undefined}><DateInput /></Form.Item></Col>
                          <Col span={1} style={{ paddingTop: 34 }}>{editing && <MinusCircleOutlined onClick={() => del(f.name)} />}</Col>
                        </Row>
                      ))}
                      {fields.length === 0 && <Typography.Text type="secondary">No ratings yet.</Typography.Text>}
                      {editing && <div><Button type="dashed" icon={<PlusOutlined />} onClick={() => add({})} style={{ marginTop: 12 }}>Add rating</Button></div>}
                    </>
                  )}
                </Form.List>
              </>
            ),
          },
          {
            key: 'cib', label: 'CIB', forceRender: true,
            children: (
              <Form.List name="cib_reports">
                {(fields, { add, remove: del }) => (
                  <>
                    {fields.map((f) => (
                      <Row gutter={12} key={f.key}>
                        <Col span={5}><Form.Item name={[f.name, 'subject_name']} label="Subject" rules={[{ required: true }]}><Input /></Form.Item></Col>
                        <Col span={3}><Form.Item name={[f.name, 'inquiry_date']} label="Inquiry date"><DateInput /></Form.Item></Col>
                        <Col span={3}><Form.Item name={[f.name, 'report_date']} label="Report date" rules={[{ required: true }]}><DateInput /></Form.Item></Col>
                        <Col span={4}><Form.Item name={[f.name, 'classification']} label="Classification" rules={[{ required: true }]}><Select options={CIB_CLASSES} /></Form.Item></Col>
                        <Col span={3}><Form.Item name={[f.name, 'outstanding']} label="Outstanding"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item></Col>
                        <Col span={2}><Form.Item name={[f.name, 'overdue']} label="Overdue"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item></Col>
                        <Col span={3}><Form.Item name={[f.name, 'expiry_date']} label="Valid until"><DateInput /></Form.Item></Col>
                        <Col span={1} style={{ paddingTop: 34 }}>{editing && <MinusCircleOutlined onClick={() => del(f.name)} />}</Col>
                        <Col span={23}><Form.Item name={[f.name, 'remarks']} label="Remarks"><Input /></Form.Item></Col>
                      </Row>
                    ))}
                    {fields.length === 0 && <Typography.Text type="secondary">No CIB reports yet. Uploading the report file comes with the documentation milestone.</Typography.Text>}
                    {editing && <div><Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ subject_name: form.getFieldValue('name'), classification: 'STD' })} style={{ marginTop: 12 }}>Add CIB report</Button></div>}
                  </>
                )}
              </Form.List>
            ),
          },
          {
            key: 'sanctions', label: `Sanctions${sanctions?.rows.length ? ` (${sanctions.rows.length})` : ''}`, disabled: isNew || !can('sanctions.view'),
            children: (
              <>
                {can('sanctions.maker') && !editing && (
                  <Button type="primary" icon={<PlusOutlined />} disabled={false} style={{ marginBottom: 12 }} onClick={() => navigate(`/sanctions/new?customer=${id}`)}>New sanction</Button>
                )}
                <SanctionsTable rows={sanctions?.rows ?? []} showCustomer={false} />
              </>
            ),
          },
          { key: 'documents', label: 'Documents', disabled: true, children: null },
        ]} />
      </Form>

      <Modal open={cbsOpen} title="Fetch from core banking" onCancel={() => setCbsOpen(false)} onOk={fetchCbs} okText="Fetch" okButtonProps={{ disabled: !cbsId.trim() }}>
        <p>Enter the customer's CBS ID. The details fill this form; nothing is saved until you press Save draft.</p>
        <Input value={cbsId} onChange={(e) => setCbsId(e.target.value)} placeholder="e.g. 1001000001" autoFocus onPressEnter={fetchCbs} />
      </Modal>
      <Modal open={rejectOpen} title="Reject" onCancel={() => setRejectOpen(false)} okText="Reject" okButtonProps={{ danger: true, disabled: !rejectReason.trim(), loading: act.isPending }}
        onOk={() => act.mutate({ action: 'reject', body: { reason: rejectReason } })}>
        <p>The maker's work is kept so they can correct it.</p>
        <Input.TextArea rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Reason" autoFocus />
      </Modal>
      {!isNew && customer && editing && customer.verified_at && (
        <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
          This customer is verified, so your change will wait for a checker. {branchName(customer.live.branch_id)} keeps using the verified record until then.
        </Typography.Paragraph>
      )}
    </Card>
  );
}
