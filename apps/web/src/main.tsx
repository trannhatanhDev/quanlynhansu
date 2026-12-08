import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntdApp, ConfigProvider } from 'antd';
import viVN from 'antd/locale/vi_VN';
import 'dayjs/locale/vi';
import dayjs from 'dayjs';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import './styles.css';

dayjs.locale('vi');

const queryClient = new QueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider
      locale={viVN}
      theme={{
        token: {
          colorPrimary: '#316aff',
          colorInfo: '#316aff',
          colorLink: '#316aff',
          colorText: '#1c2f47',
          colorTextHeading: '#0c243c',
          colorBgLayout: '#f8f9fc',
          colorBorderSecondary: '#eef0f6',
          borderRadius: 8,
          borderRadiusLG: 10,
          fontFamily: "'Be Vietnam Pro', system-ui, sans-serif",
        },
        components: {
          Table: { headerBg: '#ecf2fd', headerSplitColor: 'transparent' },
          Menu: {
            itemHeight: 42,
            itemBorderRadius: 8,
            itemSelectedBg: '#316aff',
            itemSelectedColor: '#fff',
            itemHoverBg: '#f1f5ff',
          },
        },
      }}
    >
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AntdApp>
            <App />
          </AntdApp>
        </BrowserRouter>
      </QueryClientProvider>
    </ConfigProvider>
  </StrictMode>,
);
