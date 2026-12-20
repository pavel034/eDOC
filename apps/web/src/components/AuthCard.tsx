import { Card, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useAuth } from '../auth';

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  const { bank } = useAuth();
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#f3f5f4' }}>
      <Card style={{ width: 380 }}>
        <Typography.Title level={4} style={{ marginBottom: 0 }}>eDoc</Typography.Title>
        <Typography.Text type="secondary">{(bank['bank.name'] as string) ?? ''}</Typography.Text>
        <Typography.Title level={5} style={{ marginTop: 24 }}>{title}</Typography.Title>
        {children}
      </Card>
    </div>
  );
}
