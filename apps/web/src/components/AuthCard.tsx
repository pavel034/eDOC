import { Card, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useAuth } from '../auth';
import { BrandMark } from './BrandMark';

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  const { bank } = useAuth();
  const product = (bank['bank.product_name'] as string) ?? 'EDMS';
  const tagline = (bank['bank.tagline'] as string) ?? '';
  return (
    <div style={{ minHeight: '100vh', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(360px, 480px)', background: '#F5F7F8' }} className="auth-split">
      <div className="auth-hero" style={{ background: 'linear-gradient(150deg, #146152 0%, #0f4a3f 55%, #44803F 100%)', color: '#fff', padding: '64px 56px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <BrandMark size={40} />
          <div>
            <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: 0.5 }}>{product}</div>
            <div style={{ opacity: 0.8, fontSize: 13 }}>{(bank['bank.name'] as string) ?? ''}</div>
          </div>
        </div>
        <div>
          <div style={{ fontSize: 34, fontWeight: 700, lineHeight: 1.2, maxWidth: 520 }}>{tagline || 'Enterprise Document Management System'}</div>
          <div style={{ marginTop: 16, opacity: 0.85, maxWidth: 520 }}>Correspondence, approvals, compliance, credit documentation and the vault, in one place with a full audit trail.</div>
        </div>
        <div style={{ height: 4, width: 96, background: '#B4CF66', borderRadius: 2 }} />
      </div>
      <div style={{ display: 'grid', placeItems: 'center', padding: 24 }}>
        <Card style={{ width: '100%', maxWidth: 380, boxShadow: '0 8px 24px rgba(20,97,82,0.08)' }}>
          <Typography.Title level={4} style={{ marginTop: 0, marginBottom: 4 }}>{title}</Typography.Title>
          <Typography.Text type="secondary">Enterprise Document Management System</Typography.Text>
          <div style={{ marginTop: 24 }}>{children}</div>
        </Card>
      </div>
    </div>
  );
}
