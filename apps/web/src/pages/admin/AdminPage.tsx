import { Empty, Tabs, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useCan } from '../../api/hooks';
import { AuditTab } from './AuditTab';
import { DictionaryTab } from './DictionaryTab';
import {
  ChecklistItemsTab,
  MeetingTypesTab,
  PlanningTermsTab,
  PositionsTab,
  QualificationsTab,
  UnitsTab,
} from './CatalogTabs';
import { SettingsTab } from './SettingsTab';
import { TemplatesTab } from './TemplatesTab';
import { UsersTab } from './UsersTab';

interface AdminTab {
  key: string;
  label: string;
  permission: string;
  children: ReactNode;
}

/** Các mục quản trị chia nhóm; khóa của mục nằm trên URL (?tab=). */
const GROUPS: { key: string; label: string; tabs: AdminTab[] }[] = [
  {
    key: 'nhom-tai-khoan',
    label: 'Tài khoản',
    tabs: [
      {
        key: 'tai-khoan',
        label: 'Người dùng, phân quyền',
        permission: 'account:manage',
        children: <UsersTab />,
      },
    ],
  },
  {
    key: 'nhom-danh-muc',
    label: 'Danh mục',
    tabs: [
      { key: 'don-vi', label: 'Đơn vị', permission: 'catalog:manage', children: <UnitsTab /> },
      {
        key: 'chuc-vu',
        label: 'Chức vụ',
        permission: 'catalog:manage',
        children: <PositionsTab />,
      },
      {
        key: 'trinh-do',
        label: 'Trình độ',
        permission: 'catalog:manage',
        children: <QualificationsTab />,
      },
      {
        key: 'hoi-nghi',
        label: 'Loại hội nghị',
        permission: 'catalog:manage',
        children: <MeetingTypesTab />,
      },
      {
        key: 'ho-so',
        label: 'Thành phần hồ sơ',
        permission: 'catalog:manage',
        children: <ChecklistItemsTab />,
      },
      {
        key: 'quy-hoach',
        label: 'Nhiệm kỳ quy hoạch',
        permission: 'planning_term:manage',
        children: <PlanningTermsTab />,
      },
    ],
  },
  {
    key: 'nhom-mau',
    label: 'Mẫu văn bản',
    tabs: [
      {
        key: 'mau',
        label: 'Danh sách mẫu',
        permission: 'template:manage',
        children: <TemplatesTab />,
      },
      {
        key: 'tu-dien',
        label: 'Từ điển trường',
        permission: 'template:manage',
        children: <DictionaryTab />,
      },
    ],
  },
  {
    key: 'nhom-he-thong',
    label: 'Hệ thống',
    tabs: [
      {
        key: 'cau-hinh',
        label: 'Cấu hình',
        permission: 'setting:manage',
        children: <SettingsTab />,
      },
      {
        key: 'nhat-ky',
        label: 'Nhật ký hệ thống',
        permission: 'audit:view',
        children: <AuditTab />,
      },
    ],
  },
];

export function AdminPage() {
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const groups = GROUPS.map((g) => ({
    ...g,
    tabs: g.tabs.filter((t) => can(t.permission)),
  })).filter((g) => g.tabs.length > 0);
  const open = (tab: string) => setParams({ tab }, { replace: true });
  const requested = params.get('tab');
  const group = groups.find((g) => g.tabs.some((t) => t.key === requested)) ?? groups[0];

  return (
    <>
      <Typography.Title level={3}>Quản trị</Typography.Title>
      {!group ? (
        <Empty description="Bạn không có quyền quản trị." />
      ) : (
        <Tabs
          activeKey={group.key}
          onChange={(key) => open(groups.find((g) => g.key === key)!.tabs[0]!.key)}
          items={groups.map((g) => ({
            key: g.key,
            label: g.label,
            children:
              g.tabs.length === 1 ? (
                g.tabs[0]!.children
              ) : (
                <Tabs
                  size="small"
                  type="card"
                  activeKey={(g.tabs.find((t) => t.key === requested) ?? g.tabs[0]!).key}
                  onChange={open}
                  items={g.tabs.map(({ key, label, children }) => ({ key, label, children }))}
                />
              ),
          }))}
        />
      )}
    </>
  );
}
