import { Button, Checkbox, Form, Input, InputNumber, Select, Space, Switch } from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { api, type FieldSpec, type SetupRecord } from '../api';

function RefSelect({ list, value, onChange }: { list: string; value?: number; onChange?: (v: number) => void }) {
  const { data = [] } = useQuery({ queryKey: ['setup', list, 'live'], queryFn: () => api<SetupRecord[]>(`/setup/${list}?live=true`) });
  return (
    <Select
      showSearch={{ optionFilterProp: 'label' }}
      value={value}
      onChange={onChange}
      options={data.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` }))}
    />
  );
}

function ChecklistItems({ name }: { name: string }) {
  const { data = [] } = useQuery({ queryKey: ['setup', 'document-titles', 'live'], queryFn: () => api<SetupRecord[]>('/setup/document-titles?live=true') });
  return (
    <Form.List name={name}>
      {(fields, { add, remove }) => (
        <>
          {fields.map((f) => (
            <Space key={f.key} align="baseline" style={{ display: 'flex' }}>
              <Form.Item name={[f.name, 'title_code']} rules={[{ required: true, message: 'Pick a document title' }]} style={{ width: 380 }}>
                <Select showSearch={{ optionFilterProp: 'label' }} options={data.map((t) => ({ value: t.code, label: t.name }))} placeholder="Document title" />
              </Form.Item>
              <Form.Item name={[f.name, 'mandatory']} valuePropName="checked">
                <Checkbox>Mandatory</Checkbox>
              </Form.Item>
              <MinusCircleOutlined onClick={() => remove(f.name)} />
            </Space>
          ))}
          <Button type="dashed" onClick={() => add({ mandatory: true })} icon={<PlusOutlined />}>Add document</Button>
        </>
      )}
    </Form.List>
  );
}

function Recipients({ name }: { name: string }) {
  return (
    <Form.List name={name}>
      {(fields, { add, remove }) => (
        <>
          {fields.map((f) => (
            <Space key={f.key} align="baseline" style={{ display: 'flex' }}>
              <Form.Item name={[f.name, 'type']} rules={[{ required: true }]} style={{ width: 180 }}>
                <Select options={[
                  { value: 'rm', label: 'The RM' },
                  { value: 'branch_manager', label: 'Branch manager' },
                  { value: 'group', label: 'User group (code)' },
                  { value: 'email', label: 'Email address' },
                ]} />
              </Form.Item>
              <Form.Item noStyle shouldUpdate>
                {({ getFieldValue }) => {
                  const t = getFieldValue([name, f.name, 'type']);
                  return t === 'group' || t === 'email' ? (
                    <Form.Item name={[f.name, 'value']} rules={[{ required: true }]} style={{ width: 240 }}>
                      <Input placeholder={t === 'email' ? 'name@bank.com' : 'Group code'} />
                    </Form.Item>
                  ) : null;
                }}
              </Form.Item>
              <MinusCircleOutlined onClick={() => remove(f.name)} />
            </Space>
          ))}
          <Button type="dashed" onClick={() => add({ type: 'rm' })} icon={<PlusOutlined />}>Add recipient</Button>
        </>
      )}
    </Form.List>
  );
}

/** One form item per field spec, with purpose-built editors for the JSON fields. */
export function FieldInput({ field, listKey, locked }: { field: FieldSpec; listKey: string; locked?: boolean }) {
  const rules = field.required ? [{ required: true, message: `${field.label} is required` }] : [];
  if (field.type === 'json' && listKey === 'checklist-templates' && field.name === 'items') {
    return <Form.Item label={field.label}><ChecklistItems name={field.name} /></Form.Item>;
  }
  if (field.type === 'json' && field.name === 'recipients') {
    return <Form.Item label={field.label}><Recipients name={field.name} /></Form.Item>;
  }
  let input;
  switch (field.type) {
    case 'boolean':
      return <Form.Item name={field.name} label={field.label} valuePropName="checked"><Switch /></Form.Item>;
    case 'text':
      input = <Input.TextArea rows={field.name === 'body' ? 6 : 3} />;
      break;
    case 'int':
      input = <InputNumber style={{ width: 160 }} precision={0} />;
      break;
    case 'enum':
      input = <Select options={field.options!.map((o) => ({ value: o, label: o.replace(/_/g, ' ') }))} />;
      break;
    case 'ref':
      input = <RefSelect list={field.ref!} />;
      break;
    case 'json':
      // grades and lead_days: lists of values typed as tags
      input = field.name === 'lead_days'
        ? <Select mode="tags" tokenSeparators={[',', ' ']} placeholder="e.g. 30, 15, 7" />
        : <Select mode="tags" tokenSeparators={[',']} />;
      break;
    default:
      input = <Input maxLength={field.maxLength} disabled={locked && field.name === 'code'} />;
  }
  return <Form.Item name={field.name} label={field.label} rules={rules}>{input}</Form.Item>;
}
