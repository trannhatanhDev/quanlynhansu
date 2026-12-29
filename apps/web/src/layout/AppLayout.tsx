import { ROLE_NAMES, type CurrentUser } from '@qlns/shared';
import { Avatar, Button, Input, Layout, Menu } from 'antd';
import { useEffect, useState, type CSSProperties } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { api } from '../api/client';
import { useSave } from '../api/hooks';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { NotificationBell } from '../pages/dashboard/NotificationBell';
import { Icon, initials, type IconName } from './icons';

/** Menu chỉ hiện mục người dùng có quyền; API vẫn kiểm tra lại ở mọi request. */
const MENU: { key: string; label: string; icon: IconName; any: string[] }[] = [
  { key: '/', label: 'Dashboard', icon: 'dashboard', any: ['dashboard:view'] },
  { key: '/ho-so', label: 'Danh sách CBVC', icon: 'persons', any: ['person:view'] },
  {
    key: '/bo-nhiem-moi',
    label: 'Bổ nhiệm mới',
    icon: 'newAppointment',
    any: ['reappointment:view'],
  },
  {
    key: '/bo-nhiem-lai',
    label: 'Bổ nhiệm lại',
    icon: 'reappointment',
    any: ['reappointment:view'],
  },
  { key: '/quy-hoach', label: 'Quy hoạch', icon: 'planning', any: ['planning:view'] },
];

const ADMIN_PERMISSIONS = [
  'account:manage',
  'catalog:manage',
  'planning_term:manage',
  'template:manage',
  'setting:manage',
  'audit:view',
];

const item = (key: string, label: string, icon: IconName) => ({
  key,
  icon: <Icon name={icon} />,
  label: <Link to={key}>{label}</Link>,
});

export function AppLayout({ user }: { user: CurrentUser }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  // Màn hình hẹp: menu đè lên nội dung và tự đóng khi chuyển trang.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (narrow) setCollapsed(true);
  }, [pathname, narrow]);
  const selected = `/${pathname.split('/')[1] ?? ''}`;
  const logout = useSave(() => api.post('/auth/logout'), {
    onDone: () => window.location.assign('/'),
  });
  const can = (codes: string[]) => codes.some((code) => user.permissions.includes(code));
  const locked = user.mustChangePassword;
  const main = locked ? [] : MENU.filter((m) => can(m.any));

  // Thanh cố định ở đáy (chuyển bước) căn theo bề rộng menu đang hiện.
  return (
    <Layout
      className="shell"
      style={{ '--sider-width': narrow || collapsed ? '0px' : '250px' } as CSSProperties}
    >
      <Layout.Sider
        className="shell-sider"
        breakpoint="lg"
        collapsedWidth={0}
        theme="light"
        width={250}
        trigger={null}
        collapsed={collapsed}
        onBreakpoint={(broken) => {
          setNarrow(broken);
          setCollapsed(broken);
        }}
      >
        <Link to="/" className="brand">
          <img className="brand-mark" src="/logo.png" alt="Logo Trường" />
          <span>Quản lý nhân sự</span>
        </Link>
        <nav className="shell-nav">
          {main.length > 0 && <div className="menu-section">Nghiệp vụ</div>}
          <Menu
            mode="inline"
            selectedKeys={[selected]}
            items={main.map((m) => item(m.key, m.label, m.icon))}
          />
          <div className="menu-section">Hệ thống</div>
          <Menu
            mode="inline"
            selectedKeys={[selected]}
            onClick={({ key }) => {
              if (key === 'logout') logout.mutate(undefined);
            }}
            items={[
              ...(!locked && can(ADMIN_PERMISSIONS)
                ? [item('/quan-tri', 'Quản trị', 'settings')]
                : []),
              item('/doi-mat-khau', 'Đổi mật khẩu', 'password'),
              { key: 'logout', icon: <Icon name="logout" />, label: 'Đăng xuất' },
            ]}
          />
        </nav>
      </Layout.Sider>
      {narrow && !collapsed && (
        <div className="shell-mask" aria-hidden onClick={() => setCollapsed(true)} />
      )}
      <Layout className="shell-main">
        <Layout.Header className="shell-header">
          <Button
            type="text"
            aria-label="Ẩn hoặc hiện menu"
            icon={<Icon name="menu" />}
            onClick={() => setCollapsed(!collapsed)}
          />
          {!locked && can(['person:view']) && (
            <Input
              className="header-search"
              allowClear
              prefix={<Icon name="search" size={16} />}
              aria-label="Tìm hồ sơ theo họ tên…"
              placeholder="Tìm hồ sơ theo họ tên…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onPressEnter={() => {
                if (!search.trim()) return;
                void navigate(`/ho-so?q=${encodeURIComponent(search.trim())}`);
                setSearch('');
              }}
            />
          )}
          <div className="header-actions">
            {!locked && <NotificationBell />}
            <div className="header-user">
              <div className="header-user-text">
                <strong>{user.fullName}</strong>
                <span className="muted">{ROLE_NAMES[user.roleCode]}</span>
              </div>
              <Avatar size={42} className="avatar-soft">
                {initials(user.fullName)}
              </Avatar>
            </div>
          </div>
        </Layout.Header>
        <Layout.Content className="shell-content">
          <ErrorBoundary resetKey={pathname}>
            <Outlet />
          </ErrorBoundary>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
