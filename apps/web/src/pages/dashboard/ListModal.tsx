import {
  DASHBOARD_LISTS,
  formatVietnameseDate,
  type DashboardListKind,
  type DashboardListRow,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Modal } from 'antd';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { useCan, useSave } from '../../api/hooks';
import { DataTable } from '../../components/DataTable';

/** Phần số liệu được bấm; `other` là nhóm "Khác" (mọi nhãn ngoài `value`). */
export interface ListTarget {
  kind: DashboardListKind;
  value?: string[];
  other?: boolean;
}

/** Danh sách đứng sau một số liệu hoặc một phần của biểu đồ, xuất được ra Excel. */
export function ListModal({
  target,
  filters,
  onClose,
}: {
  target: ListTarget;
  /** Chuỗi truy vấn của bộ lọc đang chọn trên dashboard. */
  filters: string;
  onClose: () => void;
}) {
  const can = useCan();
  const search = new URLSearchParams(filters);
  search.set('kind', target.kind);
  for (const v of target.value ?? []) search.append('value', v);
  if (target.other) search.set('other', '1');
  const query = search.toString();
  const { data, error, isLoading } = useQuery({
    queryKey: ['dashboard', 'list', query],
    queryFn: () => api.get<DashboardListRow[]>(`/dashboard/list?${query}`),
  });
  const exportExcel = useSave(() =>
    api.download(`/dashboard/list/export?${query}`, 'danh-sach-dashboard.xlsx'),
  );
  const part = target.other ? 'Khác' : target.value?.join(', ');

  return (
    <Modal
      open
      onCancel={onClose}
      width={{ xs: '95%', lg: 1000 }}
      title={`${DASHBOARD_LISTS[target.kind]}${part ? `: ${part}` : ''}`}
      footer={[
        can('file:export') && (
          <Button
            key="export"
            disabled={!data?.length}
            loading={exportExcel.isPending}
            onClick={() => exportExcel.mutate(undefined)}
          >
            Xuất Excel
          </Button>
        ),
        <Button key="close" type="primary" onClick={onClose}>
          Đóng
        </Button>,
      ]}
    >
      {error ? (
        <Alert type="error" showIcon title={error.message} />
      ) : (
        <DataTable<DashboardListRow>
          size="small"
          rowKey="key"
          loading={isLoading}
          dataSource={data}
          scroll={{ x: true }}
          pagination={{ pageSize: 10, showTotal: (t) => `Tổng ${t}` }}
          columns={[
            {
              title: 'Họ và tên',
              dataIndex: 'fullName',
              minWidth: 150,
              render: (name: string, r) =>
                can('person:view') ? <Link to={`/ho-so/${r.personId}`}>{name}</Link> : name,
            },
            { title: 'Chức vụ', dataIndex: 'positionName', minWidth: 130 },
            { title: 'Đơn vị', dataIndex: 'unitName', minWidth: 130 },
            {
              title: 'Hết nhiệm kỳ',
              dataIndex: 'endDate',
              render: (d: string | null) => (d ? formatVietnameseDate(d) : '—'),
            },
            { title: 'Chi tiết', dataIndex: 'detail', minWidth: 200 },
            {
              title: '',
              render: (_, r) =>
                r.process &&
                can('reappointment:view') && (
                  <Link
                    to={`/${r.process.type === 'NEW' ? 'bo-nhiem-moi' : 'bo-nhiem-lai'}/${r.process.appointmentId}`}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    Xem quy trình
                  </Link>
                ),
            },
          ]}
        />
      )}
    </Modal>
  );
}
