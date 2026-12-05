import { Route, Routes } from 'react-router';
import { AppLayout } from './layout/AppLayout';
import { DashboardPage } from './pages/DashboardPage';
import { PlaceholderPage } from './pages/PlaceholderPage';

export function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="ho-so" element={<PlaceholderPage title="Hồ sơ cá nhân" />} />
        <Route path="bo-nhiem-moi" element={<PlaceholderPage title="Bổ nhiệm mới" />} />
        <Route path="bo-nhiem-lai" element={<PlaceholderPage title="Bổ nhiệm lại" />} />
        <Route path="quan-tri" element={<PlaceholderPage title="Quản trị" />} />
        <Route path="*" element={<PlaceholderPage title="Không tìm thấy trang" note="" />} />
      </Route>
    </Routes>
  );
}
