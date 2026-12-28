import { useQueryClient } from '@tanstack/react-query';
import { Alert, Flex, Spin } from 'antd';
import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { ApiError, setUnauthenticatedHandler } from './api/client';
import { useMe } from './api/hooks';
import { AppLayout } from './layout/AppLayout';
import { AdminPage } from './pages/admin/AdminPage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { NewAppointmentPage } from './pages/appointment/NewAppointmentPage';
import { PersonDetailPage } from './pages/persons/PersonDetailPage';
import { PersonsPage } from './pages/persons/PersonsPage';
import { ReappointmentDetailPage } from './pages/reappointment/ReappointmentDetailPage';
import { ReappointmentListPage } from './pages/reappointment/ReappointmentListPage';
import { PlanningPage } from './pages/PlanningPage';
import { PlaceholderPage } from './pages/PlaceholderPage';

export function App() {
  const { data: user, error, isPending } = useMe();
  const client = useQueryClient();
  const { pathname } = useLocation();

  // Phiên hết hạn giữa chừng: xoá dữ liệu đã tải rồi quay về màn đăng nhập.
  useEffect(() => {
    setUnauthenticatedHandler(() => {
      if (client.getQueryData(['me'])) window.location.assign('/');
    });
  }, [client]);

  if (error instanceof ApiError && error.status === 401) return <LoginPage />;
  if (isPending) {
    return (
      <Flex justify="center" style={{ padding: 48 }}>
        <Spin />
      </Flex>
    );
  }
  if (!user) return <Alert type="error" showIcon title={error?.message} />;

  if (user.mustChangePassword && pathname !== '/doi-mat-khau') {
    return <Navigate to="/doi-mat-khau" replace />;
  }

  return (
    <Routes>
      <Route element={<AppLayout user={user} />}>
        <Route index element={<DashboardPage />} />
        <Route path="ho-so" element={<PersonsPage />} />
        <Route path="ho-so/:id" element={<PersonDetailPage />} />
        <Route path="bo-nhiem-moi" element={<NewAppointmentPage />} />
        <Route path="bo-nhiem-moi/:id" element={<ReappointmentDetailPage />} />
        <Route path="bo-nhiem-lai" element={<ReappointmentListPage />} />
        <Route path="bo-nhiem-lai/:id" element={<ReappointmentDetailPage />} />
        <Route path="quy-hoach" element={<PlanningPage />} />
        <Route path="quan-tri" element={<AdminPage />} />
        <Route path="doi-mat-khau" element={<ChangePasswordPage />} />
        <Route path="*" element={<PlaceholderPage title="Không tìm thấy trang" note="" />} />
      </Route>
    </Routes>
  );
}
