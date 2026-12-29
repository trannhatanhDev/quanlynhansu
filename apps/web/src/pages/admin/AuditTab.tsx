import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, DatePicker, Flex, Input, Select, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../api/client';
import { useCan, useSave } from '../../api/hooks';
import { DataTable } from '../../components/DataTable';

interface AuditItem {
  id: number;
  createdAt: string;
  userName: string | null;
  action: string;
  resource: string;
  resourceId: string | null;
  detail: unknown;
  ip: string | null;
}

interface Filters {
  action?: string;
  resource?: string;
  resourceId?: string;
  from?: string;
  to?: string;
}

const toQuery = (filters: Filters, extra: Record<string, string | number> = {}) =>
  new URLSearchParams(
    Object.entries({ ...filters, ...extra })
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)]),
  ).toString();

/** Nhật ký hệ thống: chỉ đọc; ai làm gì, lúc nào, từ máy nào. Không ghi mật khẩu, số CCCD. */
export function AuditTab() {
  const can = useCan();
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const facets = useQuery({
    queryKey: ['audit', 'facets'],
    queryFn: () => api.get<{ actions: string[]; resources: string[] }>('/audit-logs/facets'),
  });
  const logs = useQuery({
    queryKey: ['audit', filters, page, pageSize],
    queryFn: () =>
      api.get<{ total: number; items: AuditItem[] }>(
        `/audit-logs?${toQuery(filters, { page, pageSize })}`,
      ),
    placeholderData: keepPreviousData,
  });
  const exportExcel = useSave(() =>
    api.download(`/audit-logs/export?${toQuery(filters)}`, 'nhat-ky-he-thong.xlsx'),
  );
  const change = (patch: Filters) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  return (
    <Flex vertical gap={12}>
      <Typography.Text type="secondary">
        Nhật ký chỉ đọc, không sửa hay xoá được. Mật khẩu và số CCCD không được ghi vào nhật ký.
      </Typography.Text>
      <Flex className="filters" gap={8} wrap>
        <Select
          allowClear
          showSearch={{ optionFilterProp: 'label' }}
          aria-label="Hành động"
          placeholder="Hành động"
          style={{ width: 200 }}
          onChange={(action) => change({ action })}
          options={(facets.data?.actions ?? []).map((a) => ({ value: a, label: a }))}
        />
        <Select
          allowClear
          showSearch={{ optionFilterProp: 'label' }}
          aria-label="Đối tượng"
          placeholder="Đối tượng"
          style={{ width: 180 }}
          onChange={(resource) => change({ resource })}
          options={(facets.data?.resources ?? []).map((r) => ({ value: r, label: r }))}
        />
        <Input.Search
          allowClear
          aria-label="Mã đối tượng"
          placeholder="Mã đối tượng"
          style={{ width: 160 }}
          onSearch={(resourceId) => change({ resourceId: resourceId.trim() })}
        />
        <DatePicker.RangePicker
          aria-label="Khoảng ngày"
          format="DD/MM/YYYY"
          onChange={(range) =>
            change({
              from: range?.[0]?.format('YYYY-MM-DD'),
              to: range?.[1]?.format('YYYY-MM-DD'),
            })
          }
        />
        {can('file:export') && (
          <Button loading={exportExcel.isPending} onClick={() => exportExcel.mutate(undefined)}>
            Xuất Excel
          </Button>
        )}
      </Flex>
      <DataTable<AuditItem>
        size="small"
        rowKey="id"
        loading={logs.isFetching}
        dataSource={logs.data?.items}
        scroll={{ x: true }}
        pagination={{
          current: page,
          pageSize,
          total: logs.data?.total,
          showSizeChanger: true,
          pageSizeOptions: [20, 50, 100],
          showTotal: (total) => `Tổng ${total}`,
          onChange: (p, size) => {
            setPage(p);
            setPageSize(size);
          },
        }}
        expandable={{
          rowExpandable: (row) => row.detail !== null && row.detail !== undefined,
          expandedRowRender: (row) => (
            <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
              {JSON.stringify(row.detail, null, 2)}
            </pre>
          ),
        }}
        columns={[
          {
            title: 'Thời điểm',
            dataIndex: 'createdAt',
            render: (value: string) => new Date(value).toLocaleString('vi-VN'),
          },
          { title: 'Người dùng', dataIndex: 'userName', render: (v: string | null) => v ?? '—' },
          { title: 'Hành động', dataIndex: 'action' },
          { title: 'Đối tượng', dataIndex: 'resource' },
          { title: 'Mã', dataIndex: 'resourceId' },
          { title: 'IP', dataIndex: 'ip' },
        ]}
      />
    </Flex>
  );
}
