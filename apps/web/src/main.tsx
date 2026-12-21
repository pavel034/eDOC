import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp, ConfigProvider, type ThemeConfig } from 'antd';
import { AuthProvider } from './auth';
import { App } from './App';
import './styles.css';

/** EDMS palette: primary #146152, secondary #44803F, accent #B4CF66, background #F5F7F8, text #263238, alert #FF5A33. */
const theme: ThemeConfig = {
  token: {
    colorPrimary: '#146152', colorSuccess: '#44803F', colorError: '#FF5A33', colorWarning: '#d48806', colorInfo: '#146152',
    colorTextBase: '#263238', colorBgLayout: '#F5F7F8', borderRadius: 6, fontFamily: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
  },
  components: {
    Layout: { siderBg: '#0f4a3f', headerBg: '#ffffff', headerHeight: 60, triggerBg: '#0c3d34' },
    Menu: {
      darkItemBg: '#0f4a3f', darkSubMenuItemBg: '#0c3d34', darkItemSelectedBg: '#146152', darkItemColor: 'rgba(255,255,255,0.78)',
      darkGroupTitleColor: '#B4CF66', darkItemHoverBg: 'rgba(180,207,102,0.14)',
    },
    Card: { headerFontSize: 15 },
    Table: { headerBg: '#eef3f2' },
  },
};

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider theme={theme} componentSize="middle">
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <AuthProvider>
              <App />
            </AuthProvider>
          </BrowserRouter>
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  </StrictMode>,
);
