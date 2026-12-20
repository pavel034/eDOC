import { useState } from 'react';
import { Alert, App, Button, Card, Form, Input } from 'antd';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { AuthCard } from '../components/AuthCard';

export function ChangePasswordPage({ forced = false }: { forced?: boolean }) {
  const { refresh, signOut } = useAuth();
  const { message } = App.useApp();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();

  const onFinish = async (v: { currentPassword: string; newPassword: string }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ token: string }>('/auth/change-password', { body: { currentPassword: v.currentPassword, newPassword: v.newPassword } });
      tokenStore.set(res.token);
      await refresh();
      form.resetFields();
      message.success('Password changed');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const body = (
    <>
      {forced && <Alert type="info" showIcon style={{ marginBottom: 16 }} title="Please choose a new password before you continue." />}
      {error && <Alert type="error" showIcon style={{ marginBottom: 16 }} title={error} />}
      <Form form={form} layout="vertical" onFinish={onFinish} requiredMark={false}>
        <Form.Item name="currentPassword" label="Current password" rules={[{ required: true }]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item name="newPassword" label="New password" extra="At least 8 characters, with letters and numbers" rules={[{ required: true }]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          name="confirm" label="Repeat new password" dependencies={['newPassword']}
          rules={[{ required: true }, ({ getFieldValue }) => ({
            validator: (_, v) => (v === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error('The passwords do not match'))),
          })]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={busy} block={forced}>Change password</Button>
        {forced && <Button type="link" block onClick={signOut} style={{ marginTop: 8 }}>Sign out</Button>}
      </Form>
    </>
  );

  return forced ? <AuthCard title="Change password">{body}</AuthCard> : <Card title="Change password" style={{ maxWidth: 420 }}>{body}</Card>;
}
