import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, setUnauthorizedHandler, tokenStore, type Me } from './api';

interface AuthState {
  me: Me | null;
  loading: boolean;
  bank: Record<string, unknown>;
  can: (permission: string) => boolean;
  signIn: (token: string) => Promise<Me>;
  signOut: () => void;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [bank, setBank] = useState<Record<string, unknown>>({});

  const signOut = useCallback(() => {
    tokenStore.clear();
    setMe(null);
  }, []);

  const refresh = useCallback(async () => {
    if (!tokenStore.get()) {
      setMe(null);
      return;
    }
    try {
      setMe(await api<Me>('/auth/me'));
    } catch {
      signOut();
    }
  }, [signOut]);

  useEffect(() => {
    setUnauthorizedHandler(signOut);
    api<Record<string, unknown>>('/settings/public').then(setBank).catch(() => undefined);
    refresh().finally(() => setLoading(false));
  }, [refresh, signOut]);

  useEffect(() => {
    const name = (bank['bank.short_name'] as string) ?? '';
    const product = (bank['bank.product_name'] as string) ?? 'EDMS';
    document.title = name ? `${name} ${product}` : product;
  }, [bank]);

  const signIn = async (token: string) => {
    tokenStore.set(token);
    const m = await api<Me>('/auth/me');
    setMe(m);
    return m;
  };

  const can = (p: string) => !!me?.permissions.includes(p);

  return <AuthContext.Provider value={{ me, loading, bank, can, signIn, signOut, refresh }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
