import { useState } from 'react';
import { Alert, Button, Form, Input } from 'antd';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { AuthCard } from '../components/AuthCard';

export function ForgotPasswordPage() {
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onFinish = async (v: { identifier: string }) => {
    setBusy(true);
    try {
      const res = await api<{ message: string }>('/auth/forgot-password', { body: v });
      setDone(res.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthCard title="Forgot password">
      {done ? <Alert type="success" showIcon title={done} /> : (
        <Form layout="vertical" onFinish={onFinish} requiredMark={false}>
          <Form.Item name="identifier" label="User ID or email" rules={[{ required: true }]}>
            <Input autoFocus />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={busy}>Send reset link</Button>
        </Form>
      )}
      <div style={{ marginTop: 16 }}><Link to="/">Back to sign in</Link></div>
    </AuthCard>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onFinish = async (v: { newPassword: string }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ message: string }>('/auth/reset-password', { body: { token: params.get('token') ?? '', newPassword: v.newPassword } });
      setDone(res.message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthCard title="Set a new password">
      {done ? <Alert type="success" showIcon title={done} /> : (
        <>
          {error && <Alert type="error" showIcon style={{ marginBottom: 16 }} title={error} />}
          <Form layout="vertical" onFinish={onFinish} requiredMark={false}>
            <Form.Item name="newPassword" label="New password" extra="At least 8 characters, with letters and numbers" rules={[{ required: true }]}>
              <Input.Password autoFocus autoComplete="new-password" />
            </Form.Item>
            <Form.Item
              name="confirm" label="Repeat new password" dependencies={['newPassword']}
              rules={[{ required: true }, ({ getFieldValue }) => ({
                validator: (_, v) => (v === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error('The passwords do not match'))),
              })]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={busy}>Save password</Button>
          </Form>
        </>
      )}
      <div style={{ marginTop: 16 }}><Link to="/">Back to sign in</Link></div>
    </AuthCard>
  );
}
