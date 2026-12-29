import { useQueryClient } from '@tanstack/react-query';
import { Alert, Flex, Spin } from 'antd';
import { useEffect, type ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { ApiError, setUnauthenticatedHandler } from './api/client';
import { useMe } from './api/hooks';
import { UnsavedProvider } from './components/unsaved';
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

  // Gõ thẳng địa chỉ trang không có quyền: báo rõ thay vì hiện trang trống với số liệu bằng 0.
  const only = (permission: string, page: ReactElement) =>
    user.permissions.includes(permission) ? (
      page
    ) : (
      <PlaceholderPage
        title="Không có quyền truy cập"
        note="Bạn chưa được cấp quyền xem trang này."
      />
    );

  return (
    <UnsavedProvider>
      <Routes>
        <Route element={<AppLayout user={user} />}>
          <Route index element={only('dashboard:view', <DashboardPage />)} />
          <Route path="ho-so" element={only('person:view', <PersonsPage />)} />
          <Route path="ho-so/:id" element={only('person:view', <PersonDetailPage />)} />
          <Route path="bo-nhiem-moi" element={only('reappointment:view', <NewAppointmentPage />)} />
          <Route
            path="bo-nhiem-moi/:id"
            element={only('reappointment:view', <ReappointmentDetailPage />)}
          />
          <Route
            path="bo-nhiem-lai"
            element={only('reappointment:view', <ReappointmentListPage />)}
          />
          <Route
            path="bo-nhiem-lai/:id"
            element={only('reappointment:view', <ReappointmentDetailPage />)}
          />
          <Route path="quy-hoach" element={only('planning:view', <PlanningPage />)} />
          <Route path="quan-tri" element={<AdminPage />} />
          <Route path="doi-mat-khau" element={<ChangePasswordPage />} />
          <Route path="*" element={<PlaceholderPage title="Không tìm thấy trang" note="" />} />
        </Route>
      </Routes>
    </UnsavedProvider>
  );
}
