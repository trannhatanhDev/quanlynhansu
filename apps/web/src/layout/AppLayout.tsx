import { Layout, Menu, Typography } from 'antd';
import { Link, Outlet, useLocation } from 'react-router';

const MENU = [
  { key: '/', label: 'Dashboard' },
  { key: '/ho-so', label: 'Hồ sơ cá nhân' },
  { key: '/bo-nhiem-moi', label: 'Bổ nhiệm mới' },
  { key: '/bo-nhiem-lai', label: 'Bổ nhiệm lại' },
  { key: '/quan-tri', label: 'Quản trị' },
];

export function AppLayout() {
  const { pathname } = useLocation();
  const selected = `/${pathname.split('/')[1] ?? ''}`;

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider breakpoint="lg" collapsedWidth={0} theme="light" width={220}>
        <Typography.Title level={4} style={{ margin: 16 }}>
          Quản lý bổ nhiệm
        </Typography.Title>
        <Menu
          mode="inline"
          selectedKeys={[selected]}
          items={MENU.map(({ key, label }) => ({ key, label: <Link to={key}>{label}</Link> }))}
        />
      </Layout.Sider>
      <Layout.Content style={{ padding: 24 }}>
        <Outlet />
      </Layout.Content>
    </Layout>
  );
}
