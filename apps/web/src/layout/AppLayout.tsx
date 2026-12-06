import { ROLE_NAMES, type CurrentUser } from '@qlns/shared';
import { Button, Flex, Layout, Menu, Typography } from 'antd';
import { Link, Outlet, useLocation } from 'react-router';
import { api } from '../api/client';
import { useSave } from '../api/hooks';
import { NotificationBell } from '../pages/dashboard/NotificationBell';

/** Menu chỉ hiện mục người dùng có quyền; API vẫn kiểm tra lại ở mọi request. */
const MENU = [
  { key: '/', label: 'Dashboard', any: ['dashboard:view'] },
  { key: '/ho-so', label: 'Hồ sơ cá nhân', any: ['person:view'] },
  { key: '/bo-nhiem-moi', label: 'Bổ nhiệm mới', any: ['reappointment:view'] },
  { key: '/bo-nhiem-lai', label: 'Bổ nhiệm lại', any: ['reappointment:view'] },
  { key: '/quy-hoach', label: 'Quy hoạch', any: ['planning:view'] },
  {
    key: '/quan-tri',
    label: 'Quản trị',
    any: ['account:manage', 'catalog:manage', 'template:manage', 'setting:manage', 'audit:view'],
  },
];

export function AppLayout({ user }: { user: CurrentUser }) {
  const { pathname } = useLocation();
  const selected = `/${pathname.split('/')[1] ?? ''}`;
  const logout = useSave(() => api.post('/auth/logout'), {
    onDone: () => window.location.assign('/'),
  });
  const items = user.mustChangePassword
    ? []
    : MENU.filter((m) => m.any.some((code) => user.permissions.includes(code)));

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider breakpoint="lg" collapsedWidth={0} theme="light" width={220}>
        <Typography.Title level={4} style={{ margin: 16 }}>
          Quản lý bổ nhiệm
        </Typography.Title>
        <Menu
          mode="inline"
          selectedKeys={[selected]}
          items={items.map(({ key, label }) => ({ key, label: <Link to={key}>{label}</Link> }))}
        />
      </Layout.Sider>
      <Layout>
        <Flex justify="end" align="center" gap={12} wrap style={{ padding: '12px 24px 0' }}>
          {!user.mustChangePassword && <NotificationBell />}
          <Typography.Text>
            {user.fullName} ({ROLE_NAMES[user.roleCode]})
          </Typography.Text>
          <Link to="/doi-mat-khau">Đổi mật khẩu</Link>
          <Button onClick={() => logout.mutate(undefined)}>Đăng xuất</Button>
        </Flex>
        <Layout.Content style={{ padding: 24 }}>
          <Outlet />
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
