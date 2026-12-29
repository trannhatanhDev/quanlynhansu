import {
  ACTIVE_PLANNING_STATUSES,
  PLANNING_STATUS_LABELS,
  formatVietnameseDate,
  type PlanningPositionRow,
  type PlanningRowDto,
  type PlanningStatusCode,
  type PlanningSummary,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Flex,
  Input,
  Popconfirm,
  Row,
  Select,
  Statistic,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client';
import { useCan, usePositions, useSave } from '../api/hooks';
import { UnitSelect } from '../components/fields';
import { usePlanningTerms } from '../components/person-forms';
import { PlanningFilesModal, PlanningImportModal, PlanningModal } from '../components/planning';
import { DataTable } from '../components/DataTable';

const STATUS_COLORS: Record<PlanningStatusCode, string | undefined> = {
  PLANNED: 'blue',
  ADDED: 'cyan',
  REMOVED: 'red',
  APPOINTED: 'green',
};

interface Filters {
  termId?: number;
  unitId?: number;
  positionId?: number;
  status?: PlanningStatusCode;
  q?: string;
}

const query = (f: Filters) =>
  new URLSearchParams(
    Object.entries(f)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)]),
  ).toString();

const decisionText = (p: {
  decisionNo: string | null;
  decisionSymbol: string | null;
  decisionDate: string | null;
}) =>
  [p.decisionNo, p.decisionSymbol].filter(Boolean).join('/') +
  (p.decisionDate ? ` ngày ${formatVietnameseDate(p.decisionDate)}` : '');

/** Quản lý quy hoạch theo nhiệm kỳ: xem theo chức vụ, theo người; cảnh báo chức vụ chưa có người kế cận. */
export function PlanningPage() {
  const can = useCan();
  const canWrite = can('planning:write');
  const { data: terms = [] } = usePlanningTerms();
  const { data: positions = [] } = usePositions();
  const [filters, setFilters] = useState<Filters>({});
  const [gapOnly, setGapOnly] = useState(false);
  const [tab, setTab] = useState('position');
  const [editing, setEditing] = useState<PlanningRowDto | null | undefined>();
  const [files, setFiles] = useState<PlanningRowDto>();
  const [importing, setImporting] = useState(false);

  const summary = useQuery({
    queryKey: ['plannings', 'summary', filters],
    queryFn: () => api.get<PlanningSummary>(`/plannings/summary?${query(filters)}`),
  });
  // Nhiệm kỳ đang xem: do người dùng chọn, nếu không thì nhiệm kỳ mặc định của máy chủ.
  const effective = { ...filters, termId: filters.termId ?? summary.data?.termId ?? undefined };
  const byPosition = useQuery({
    queryKey: ['plannings', 'by-position', effective],
    queryFn: () => api.get<PlanningPositionRow[]>(`/plannings/by-position?${query(effective)}`),
    enabled: summary.isSuccess,
  });
  const byPerson = useQuery({
    queryKey: ['plannings', 'by-person', effective],
    queryFn: () => api.get<PlanningRowDto[]>(`/plannings/by-person?${query(effective)}`),
    enabled: summary.isSuccess,
  });
  const exportExcel = useSave(() =>
    api.download(`/plannings/export?${query(effective)}`, 'quy-hoach.xlsx'),
  );
  const remove = useSave((id: number) => api.delete(`/plannings/${id}`), {
    success: 'Đã xoá quy hoạch.',
    invalidate: ['plannings'],
  });
  const setStatus = useSave(
    ({ id, status }: { id: number; status: PlanningStatusCode }) =>
      api.post(`/plannings/${id}/status`, { status }),
    { success: 'Đã đổi trạng thái.', invalidate: ['plannings'] },
  );

  const set = (patch: Filters) => setFilters((f) => ({ ...f, ...patch }));
  const s = summary.data;
  const count = (status: PlanningStatusCode) =>
    s?.byStatus.find((x) => x.status === status)?.count ?? 0;
  const positionRows = (byPosition.data ?? []).filter((r) => (gapOnly ? r.gap : true));
  const tile = (title: string, value: number, color?: string, onClick?: () => void) => (
    <Col xs={12} md={8} xl={4}>
      <Card
        size="small"
        hoverable={!!onClick}
        onClick={onClick}
        style={{ cursor: onClick ? 'pointer' : undefined }}
      >
        <Statistic title={title} value={value} styles={{ content: { color } }} />
      </Card>
    </Col>
  );

  return (
    <>
      <Typography.Title level={3}>Quy hoạch chức vụ</Typography.Title>
      <Flex className="filters" gap={8} wrap style={{ marginBottom: 16 }}>
        <Select
          style={{ width: 180 }}
          aria-label="Nhiệm kỳ quy hoạch"
          placeholder="Nhiệm kỳ quy hoạch"
          value={effective.termId}
          onChange={(termId) => set({ termId })}
          options={terms.map((t) => ({ value: t.id, label: t.name }))}
        />
        <div style={{ width: 240 }}>
          <UnitSelect
            value={filters.unitId}
            onChange={(unitId) => set({ unitId })}
            aria-label="Lọc theo đơn vị"
            placeholder="Lọc theo đơn vị"
          />
        </div>
        <Select
          allowClear
          showSearch={{ optionFilterProp: 'label' }}
          aria-label="Lọc theo chức vụ"
          placeholder="Lọc theo chức vụ"
          style={{ width: 200 }}
          value={filters.positionId}
          onChange={(positionId) => set({ positionId })}
          options={positions.map((p) => ({ value: p.id, label: p.name }))}
        />
        <Select
          allowClear
          aria-label="Lọc theo trạng thái"
          placeholder="Lọc theo trạng thái"
          style={{ width: 190 }}
          value={filters.status}
          onChange={(status) => set({ status })}
          options={Object.entries(PLANNING_STATUS_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
        />
        <Input.Search
          allowClear
          aria-label="Tìm theo họ tên"
          placeholder="Tìm theo họ tên"
          style={{ width: 200 }}
          onSearch={(q) => set({ q: q.trim() })}
        />
        <Flex gap={8} style={{ marginLeft: 'auto' }}>
          {can('file:export') && (
            <Button loading={exportExcel.isPending} onClick={() => exportExcel.mutate(undefined)}>
              Xuất Excel
            </Button>
          )}
          {canWrite && <Button onClick={() => setImporting(true)}>Nhập Excel</Button>}
          {canWrite && (
            <Button type="primary" onClick={() => setEditing(null)}>
              Thêm quy hoạch
            </Button>
          )}
        </Flex>
      </Flex>

      {terms.length === 0 && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          title="Chưa có nhiệm kỳ quy hoạch. Quản trị viên tạo ở Quản trị → Nhiệm kỳ quy hoạch."
        />
      )}
      {s && s.gaps > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title={`Có ${s.gaps} chức vụ đang có người giữ nhưng chưa có người kế cận (cần từ ${s.minSuccessors} người đang quy hoạch hoặc bổ sung).`}
          action={
            <Button
              size="small"
              onClick={() => {
                setTab('position');
                setGapOnly(true);
              }}
            >
              Xem các chức vụ này
            </Button>
          }
        />
      )}

      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        {tile('Bản ghi quy hoạch', s?.total ?? 0)}
        {tile('Đang quy hoạch', count('PLANNED'), '#1677ff')}
        {tile('Bổ sung quy hoạch', count('ADDED'), '#08979c')}
        {tile('Đưa ra khỏi quy hoạch', count('REMOVED'), '#cf1322')}
        {tile('Đã bổ nhiệm', count('APPOINTED'), '#389e0d')}
        {tile('Chức vụ chưa có người kế cận', s?.gaps ?? 0, '#b45309', () => {
          setTab('position');
          setGapOnly(true);
        })}
      </Row>

      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'position',
            label: 'Theo chức vụ (ai được quy hoạch)',
            children: (
              <>
                <Checkbox
                  checked={gapOnly}
                  onChange={(e) => setGapOnly(e.target.checked)}
                  style={{ marginBottom: 8 }}
                >
                  Chỉ hiện chức vụ chưa có người kế cận
                </Checkbox>
                <DataTable<PlanningPositionRow>
                  size="small"
                  rowKey={(r) => `${r.positionId}:${r.unitId}`}
                  loading={byPosition.isLoading}
                  dataSource={positionRows}
                  scroll={{ x: true }}
                  pagination={{ pageSize: 20, showTotal: (t) => `Tổng ${t}` }}
                  expandable={{
                    rowExpandable: (r) => r.successors.length > 0,
                    expandedRowRender: (r) => (
                      <DataTable
                        size="small"
                        rowKey="planningId"
                        pagination={false}
                        dataSource={r.successors}
                        columns={[
                          {
                            title: 'Người kế cận',
                            dataIndex: 'fullName',
                            render: (name: string, x) => (
                              <Link to={`/ho-so/${x.personId}`}>{name}</Link>
                            ),
                          },
                          {
                            title: 'Trạng thái',
                            dataIndex: 'status',
                            render: (st: PlanningStatusCode) => (
                              <Tag color={STATUS_COLORS[st]}>{PLANNING_STATUS_LABELS[st]}</Tag>
                            ),
                          },
                          { title: 'Văn bản', render: (_, x) => decisionText(x) },
                        ]}
                      />
                    ),
                  }}
                  columns={[
                    { title: 'Chức vụ', dataIndex: 'positionName' },
                    { title: 'Đơn vị', dataIndex: 'unitName' },
                    {
                      title: 'Người đang giữ',
                      render: (_, r) =>
                        r.holders.length ? (
                          r.holders.map((h) => (
                            <div key={h.personId}>
                              <Link to={`/ho-so/${h.personId}`}>{h.fullName}</Link>{' '}
                              <Typography.Text type="secondary">
                                (đến {formatVietnameseDate(h.endDate)})
                              </Typography.Text>
                            </div>
                          ))
                        ) : (
                          <Typography.Text type="secondary">Chưa có người giữ</Typography.Text>
                        ),
                    },
                    {
                      title: 'Người kế cận',
                      render: (_, r) => (
                        <>
                          {r.successors.filter((x) => ACTIVE_PLANNING_STATUSES.includes(x.status))
                            .length + r.hiddenSuccessors}
                          {r.hiddenSuccessors > 0 && (
                            <Typography.Text type="secondary">
                              {' '}
                              ({r.hiddenSuccessors} người ngoài phạm vi)
                            </Typography.Text>
                          )}
                        </>
                      ),
                    },
                    {
                      title: 'Cảnh báo',
                      render: (_, r) =>
                        r.gap ? <Tag color="orange">Chưa có người kế cận</Tag> : null,
                    },
                  ]}
                />
              </>
            ),
          },
          {
            key: 'person',
            label: 'Theo người (quy hoạch chức vụ nào)',
            children: (
              <DataTable<PlanningRowDto>
                size="small"
                rowKey="id"
                loading={byPerson.isLoading}
                dataSource={byPerson.data}
                scroll={{ x: true }}
                pagination={{ pageSize: 20, showTotal: (t) => `Tổng ${t}` }}
                columns={[
                  {
                    title: 'Họ và tên',
                    dataIndex: 'fullName',
                    render: (name: string, r) => <Link to={`/ho-so/${r.personId}`}>{name}</Link>,
                  },
                  { title: 'Chức vụ quy hoạch', dataIndex: 'positionName' },
                  { title: 'Đơn vị', dataIndex: 'unitName' },
                  { title: 'Nhiệm kỳ', dataIndex: 'termName' },
                  { title: 'Văn bản', render: (_, r) => decisionText(r) },
                  {
                    title: 'Trạng thái',
                    dataIndex: 'status',
                    render: (st: PlanningStatusCode, r) => (
                      <Flex gap={4} wrap>
                        <Tag color={STATUS_COLORS[st]}>{PLANNING_STATUS_LABELS[st]}</Tag>
                        {r.appointedMatch && <Tag color="gold">Đang giữ chức vụ này</Tag>}
                      </Flex>
                    ),
                  },
                  {
                    title: 'Minh chứng',
                    render: (_, r) => (
                      <Button type="link" size="small" onClick={() => setFiles(r)}>
                        {r.fileCount} file
                      </Button>
                    ),
                  },
                  {
                    title: '',
                    render: (_, r) =>
                      canWrite && (
                        <Flex gap={0} wrap>
                          {r.appointedMatch && (
                            <Popconfirm
                              title="Chuyển sang Đã bổ nhiệm?"
                              onConfirm={() => setStatus.mutate({ id: r.id, status: 'APPOINTED' })}
                            >
                              <Button type="link" size="small">
                                Chuyển Đã bổ nhiệm
                              </Button>
                            </Popconfirm>
                          )}
                          <Button type="link" size="small" onClick={() => setEditing(r)}>
                            Sửa
                          </Button>
                          <Popconfirm
                            title="Xoá quy hoạch này?"
                            onConfirm={() => remove.mutate(r.id)}
                          >
                            <Button type="link" size="small" danger>
                              Xoá
                            </Button>
                          </Popconfirm>
                        </Flex>
                      ),
                  },
                ]}
              />
            ),
          },
        ]}
      />

      {editing !== undefined && (
        <PlanningModal planning={editing} onClose={() => setEditing(undefined)} />
      )}
      {files && (
        <PlanningFilesModal
          planningId={files.id}
          title={`${files.fullName} – ${files.positionName}`}
          editable={canWrite}
          onClose={() => setFiles(undefined)}
        />
      )}
      {importing && <PlanningImportModal onClose={() => setImporting(false)} />}
    </>
  );
}
