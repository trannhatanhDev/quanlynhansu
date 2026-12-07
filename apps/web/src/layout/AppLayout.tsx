import { ROLE_NAMES, type CurrentUser } from '@qlns/shared';
import { Avatar, Input, Layout, Menu } from 'antd';
import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { api } from '../api/client';
import { useSave } from '../api/hooks';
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
  const selected = `/${pathname.split('/')[1] ?? ''}`;
  const logout = useSave(() => api.post('/auth/logout'), {
    onDone: () => window.location.assign('/'),
  });
  const can = (codes: string[]) => codes.some((code) => user.permissions.includes(code));
  const locked = user.mustChangePassword;
  const main = locked ? [] : MENU.filter((m) => can(m.any));

  return (
    <Layout className="shell">
      <Layout.Header className="shell-header">
        <Link to="/" className="brand">
          <span className="brand-mark">BN</span>
          <span className="brand-name">Quản lý bổ nhiệm</span>
        </Link>
        {!locked && can(['person:view']) && (
          <Input
            className="header-search"
            variant="borderless"
            allowClear
            prefix={<Icon name="search" size={18} />}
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
        <div className="header-actions">{!locked && <NotificationBell />}</div>
      </Layout.Header>
      <Layout>
        <Layout.Sider
          className="shell-sider"
          breakpoint="lg"
          collapsedWidth={0}
          theme="light"
          width={232}
          zeroWidthTriggerStyle={{ top: -56 }}
        >
          <div className="user-card">
            <Avatar size={44} style={{ background: '#e6defc', color: '#3d1fb0', flex: 'none' }}>
              {initials(user.fullName)}
            </Avatar>
            <div>
              <strong>{user.fullName}</strong>
              <span className="muted">{ROLE_NAMES[user.roleCode]}</span>
            </div>
          </div>
          <Menu
            mode="inline"
            selectedKeys={[selected]}
            items={main.map((m) => item(m.key, m.label, m.icon))}
          />
          <div className="menu-divider" />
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
        </Layout.Sider>
        <Layout.Content className="shell-content">
          <Outlet />
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
