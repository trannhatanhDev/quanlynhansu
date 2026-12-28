import { Empty, Tabs, Typography } from 'antd';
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

export function AdminPage() {
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const tabs = [
    ...(can('account:manage')
      ? [{ key: 'tai-khoan', label: 'Người dùng, phân quyền', children: <UsersTab /> }]
      : []),
    ...(can('catalog:manage')
      ? [
          { key: 'don-vi', label: 'Đơn vị', children: <UnitsTab /> },
          { key: 'chuc-vu', label: 'Danh mục chức vụ', children: <PositionsTab /> },
          { key: 'trinh-do', label: 'Danh mục trình độ', children: <QualificationsTab /> },
          { key: 'hoi-nghi', label: 'Loại hội nghị', children: <MeetingTypesTab /> },
          { key: 'ho-so', label: 'Thành phần hồ sơ', children: <ChecklistItemsTab /> },
        ]
      : []),
    ...(can('planning_term:manage')
      ? [{ key: 'quy-hoach', label: 'Nhiệm kỳ quy hoạch', children: <PlanningTermsTab /> }]
      : []),
    ...(can('template:manage')
      ? [
          { key: 'mau', label: 'Mẫu văn bản', children: <TemplatesTab /> },
          { key: 'tu-dien', label: 'Từ điển trường', children: <DictionaryTab /> },
        ]
      : []),
    ...(can('setting:manage')
      ? [{ key: 'cau-hinh', label: 'Cấu hình', children: <SettingsTab /> }]
      : []),
    ...(can('audit:view')
      ? [{ key: 'nhat-ky', label: 'Nhật ký hệ thống', children: <AuditTab /> }]
      : []),
  ];

  return (
    <>
      <Typography.Title level={3}>Quản trị</Typography.Title>
      {tabs.length === 0 ? (
        <Empty description="Bạn không có quyền quản trị." />
      ) : (
        <Tabs
          items={tabs}
          activeKey={params.get('tab') ?? tabs[0]!.key}
          onChange={(tab) => setParams({ tab }, { replace: true })}
        />
      )}
    </>
  );
}
