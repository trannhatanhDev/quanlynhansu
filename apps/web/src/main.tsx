import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntdApp, ConfigProvider } from 'antd';
import viVN from 'antd/locale/vi_VN';
import 'dayjs/locale/vi';
import dayjs from 'dayjs';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import '@fontsource/open-sans/400.css';
import '@fontsource/open-sans/500.css';
import '@fontsource/open-sans/600.css';
import '@fontsource/open-sans/700.css';
import './styles.css';

dayjs.locale('vi');

const queryClient = new QueryClient();

// Dùng data router để hỏi trước khi rời trang còn dữ liệu chưa lưu (useBlocker).
const router = createBrowserRouter([
  {
    path: '*',
    element: (
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    ),
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider
      locale={viVN}
      // Hộp thoại chỉ đóng bằng nút X, Hủy hoặc Lưu: bấm ra ngoài không đóng (Esc tắt ở từng Modal).
      modal={{ mask: { closable: false } }}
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
          fontFamily: "'Open Sans', system-ui, sans-serif",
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
        <AntdApp>
          <RouterProvider router={router} />
        </AntdApp>
      </QueryClientProvider>
    </ConfigProvider>
  </StrictMode>,
);
