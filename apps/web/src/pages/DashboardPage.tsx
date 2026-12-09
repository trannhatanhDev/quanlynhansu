import {
  ALERT_FLAG_LABELS,
  ALERT_LEVEL_LABELS,
  type AlertLevel,
  PLANNING_STATUS_LABELS,
  type AlertRow,
  type PlanningSummary,
  type DashboardOverview,
  type PersonListItem,
  formatVietnameseDate,
  REAPPOINT_STEPS,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Flex,
  Row,
  Select,
  Spin,
  Statistic,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api/client';
import { useCan, useSave, usePositions } from '../api/hooks';
import { EmailReportButtons } from './dashboard/EmailReport';
import { UnitSelect } from '../components/fields';
import { BarList, ColumnChart, DonutChart, TrendChart } from './dashboard/Charts';
import {
  GenderComposition,
  KpiRow,
  MonthlyStatistics,
  TermStatusTable,
  type KpiFilter,
} from './dashboard/Overview';
import { TimelineView } from './dashboard/TimelineView';
import { DataTable } from '../components/DataTable';

const LEVEL_COLORS: Record<AlertLevel, string> = {
  PREPARE: 'blue',
  NOTIFY: 'gold',
  URGENT: 'orange',
  OVERDUE: 'red',
};

type CardFilter = KpiFilter;

function Filters({
  value,
  onChange,
  hideYear = false,
}: {
  hideYear?: boolean;
  value: { unitId?: number; positionId?: number; year?: number };
  onChange: (value: { unitId?: number; positionId?: number; year?: number }) => void;
}) {
  const { data: positions = [] } = usePositions();
  const year = new Date().getFullYear();
  return (
    <Flex gap={8} wrap style={{ marginBottom: 16 }}>
      <div style={{ width: 260 }}>
        <UnitSelect
          value={value.unitId}
          onChange={(unitId) => onChange({ ...value, unitId })}
          placeholder="Lọc theo đơn vị"
        />
      </div>
      <Select
        allowClear
        showSearch={{ optionFilterProp: 'label' }}
        placeholder="Lọc theo chức vụ"
        style={{ width: 220 }}
        value={value.positionId}
        onChange={(positionId) => onChange({ ...value, positionId })}
        options={positions.map((p) => ({ value: p.id, label: p.name }))}
      />
      {!hideYear && (
        <Select
          allowClear
          placeholder="Năm hết nhiệm kỳ"
          style={{ width: 170 }}
          value={value.year}
          onChange={(y) => onChange({ ...value, year: y })}
          options={Array.from({ length: 8 }, (_, i) => year - 1 + i).map((y) => ({
            value: y,
            label: `Năm ${y}`,
          }))}
        />
      )}
    </Flex>
  );
}

const query = (f: { unitId?: number; positionId?: number; year?: number }) =>
  new URLSearchParams(
    Object.entries(f)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  ).toString();

function AlertsTable({
  filters,
  cardFilter,
}: {
  filters: { unitId?: number; positionId?: number; year?: number };
  cardFilter: CardFilter;
}) {
  const alerts = useQuery({
    queryKey: ['dashboard', 'alerts', filters],
    queryFn: () => api.get<AlertRow[]>(`/dashboard/alerts?${query(filters)}`),
  });
  const exportExcel = useSave(() =>
    api.download(`/dashboard/alerts/export?${query(filters)}`, 'canh-bao-het-nhiem-ky.xlsx'),
  );
  const rows = (alerts.data ?? []).filter((r) => {
    if (cardFilter === 'expiring') return r.level && r.level !== 'OVERDUE';
    if (cardFilter === 'overdue') return r.level === 'OVERDUE';
    if (cardFilter === 'inProgress') return r.caseStatus === 'IN_PROGRESS';
    if (cardFilter === 'retirement') return r.flags.includes('RETIREMENT_CLOSE');
    return true;
  });
  return (
    <>
      <Flex justify="end" style={{ marginBottom: 8 }}>
        <Button loading={exportExcel.isPending} onClick={() => exportExcel.mutate(undefined)}>
          Xuất Excel
        </Button>
      </Flex>
      <DataTable<AlertRow>
        size="small"
        rowKey="appointmentId"
        loading={alerts.isLoading}
        dataSource={rows}
        scroll={{ x: true }}
        pagination={{ pageSize: 20, showTotal: (t) => `Tổng ${t}` }}
        columns={[
          {
            title: 'Họ và tên',
            dataIndex: 'fullName',
            render: (name: string, r) => <Link to={`/ho-so/${r.personId}`}>{name}</Link>,
          },
          { title: 'Chức vụ', dataIndex: 'positionName' },
          { title: 'Đơn vị', dataIndex: 'unitName' },
          { title: 'Trạng thái', dataIndex: 'statusLabel' },
          { title: 'Hết nhiệm kỳ', dataIndex: 'endDate', render: formatVietnameseDate },
          {
            title: 'Còn lại (ngày)',
            dataIndex: 'daysLeft',
            render: (d: number) => (d < 0 ? `Quá ${-d}` : d),
          },
          {
            title: 'Mức',
            render: (_, r) => (
              <Flex gap={4} wrap>
                {r.level && <Tag color={LEVEL_COLORS[r.level]}>{ALERT_LEVEL_LABELS[r.level]}</Tag>}
                {r.flags.map((f) => (
                  <Tag key={f} color={f === 'RETIREMENT_CLOSE' ? 'purple' : 'red'}>
                    {ALERT_FLAG_LABELS[f]}
                  </Tag>
                ))}
              </Flex>
            ),
          },
          {
            title: 'Bước hiện tại',
            render: (_, r) =>
              r.currentStep ? (
                <>
                  Bước {r.currentStep}: {REAPPOINT_STEPS[r.currentStep - 1]?.name}
                </>
              ) : (
                <Tag>Chưa mở quy trình</Tag>
              ),
          },
          {
            title: '',
            render: (_, r) => <Link to={`/bo-nhiem-lai/${r.appointmentId}`}>Mở quy trình</Link>,
          },
        ]}
      />
    </>
  );
}

function PlanningTab({
  filters,
  onChange,
}: {
  filters: { unitId?: number; positionId?: number; year?: number };
  onChange: (value: { unitId?: number; positionId?: number; year?: number }) => void;
}) {
  const summary = useQuery({
    queryKey: ['plannings', 'summary', 'dashboard', filters],
    queryFn: () => api.get<PlanningSummary>(`/plannings/summary?${query(filters)}`),
  });
  const s = summary.data;
  return (
    <>
      <Filters value={filters} onChange={onChange} hideYear />
      {s && s.gaps > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title={`Có ${s.gaps} chức vụ đang có người giữ nhưng chưa có người kế cận.`}
          action={<Link to="/quy-hoach">Xem chi tiết</Link>}
        />
      )}
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={12}>
          <Card size="small" title="Quy hoạch theo trạng thái (nhiệm kỳ đang xem)">
            <DonutChart
              items={(s?.byStatus ?? []).map((x) => ({
                label: PLANNING_STATUS_LABELS[x.status],
                count: x.count,
              }))}
              empty="Chưa có dữ liệu quy hoạch"
            />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card size="small" title="Chức vụ và người kế cận">
            <Flex vertical gap={8}>
              <Statistic title="Chức vụ đang có người giữ" value={s?.positions ?? 0} />
              <Statistic
                title="Chưa có người kế cận"
                value={s?.gaps ?? 0}
                styles={{ content: { color: '#d46b08' } }}
              />
              <Link to="/quy-hoach">Mở màn hình quản lý quy hoạch</Link>
            </Flex>
          </Card>
        </Col>
      </Row>
    </>
  );
}

function PersonTimelineTab() {
  const [personId, setPersonId] = useState<number>();
  const [search, setSearch] = useState('');
  const found = useQuery({
    queryKey: ['person-pick', search],
    queryFn: () =>
      api.get<{ items: PersonListItem[] }>(
        `/persons?pageSize=20${search ? `&q=${encodeURIComponent(search)}` : ''}`,
      ),
  });
  return (
    <Flex vertical gap={16}>
      <Select
        showSearch={{ filterOption: false, onSearch: setSearch }}
        placeholder="Gõ họ tên để chọn người xem timeline"
        style={{ maxWidth: 420 }}
        value={personId}
        onChange={setPersonId}
        loading={found.isFetching}
        options={(found.data?.items ?? []).map((p) => ({
          value: p.id,
          label: `${p.fullName} – ${p.unitName}`,
        }))}
      />
      {personId ? <TimelineView personId={personId} /> : <Empty description="Chọn một người" />}
    </Flex>
  );
}

export function DashboardPage() {
  const can = useCan();
  const navigate = useNavigate();
  const [filters, setFilters] = useState<{ unitId?: number; positionId?: number; year?: number }>(
    {},
  );
  const [tab, setTab] = useState('overview');
  const [cardFilter, setCardFilter] = useState<CardFilter>('all');
  const overview = useQuery({
    queryKey: ['dashboard', 'overview', filters],
    queryFn: () => api.get<DashboardOverview>(`/dashboard/overview?${query(filters)}`),
  });

  const open = (card: CardFilter) => {
    setCardFilter(card);
    setTab('alerts');
  };
  const alerts = useQuery({
    queryKey: ['dashboard', 'alerts', filters],
    queryFn: () => api.get<AlertRow[]>(`/dashboard/alerts?${query(filters)}`),
  });

  return (
    <>
      <div className="page-head">
        <div>
          <Typography.Title level={3}>Dashboard</Typography.Title>
          <span className="muted">
            {new Date().toLocaleDateString('vi-VN', {
              weekday: 'long',
              day: '2-digit',
              month: '2-digit',
              year: 'numeric',
            })}
          </span>
        </div>
        <Flex gap={8} wrap>
          <EmailReportButtons />
          {can('person:write') && (
            <Button
              type="primary"
              onClick={() => void navigate('/ho-so', { state: { create: true } })}
            >
              + Thêm hồ sơ
            </Button>
          )}
        </Flex>
      </div>
      <Tabs
        activeKey={tab}
        onChange={(key) => {
          setTab(key);
          if (key === 'alerts') setCardFilter('all');
        }}
        items={[
          {
            key: 'overview',
            label: 'Tổng quan',
            children: (
              <>
                <Filters value={filters} onChange={setFilters} />
                {overview.error && <Alert type="error" showIcon title={overview.error.message} />}
                {overview.isLoading && <Spin />}
                {overview.data && (
                  <Flex vertical gap={16}>
                    <KpiRow cards={overview.data.cards} onOpen={open} />
                    <Row gutter={[16, 16]}>
                      <Col xs={24} xl={16}>
                        <MonthlyStatistics trend={overview.data.trend} />
                      </Col>
                      <Col xs={24} xl={8}>
                        <GenderComposition items={overview.data.byGender} />
                      </Col>
                    </Row>
                    <TermStatusTable
                      rows={alerts.data ?? []}
                      loading={alerts.isLoading}
                      onShowAll={() => open('all')}
                    />
                    <Card title="Xu hướng số lần hết nhiệm kỳ (12 tháng trước đến 24 tháng sau)">
                      <TrendChart points={overview.data.trend} />
                    </Card>
                    <Row gutter={[16, 16]}>
                      <Col xs={24} xl={12}>
                        <Card title="Hồ sơ đang xử lý theo bước">
                          <ColumnChart
                            items={overview.data.bySteps}

                            empty="Chưa có hồ sơ đang xử lý"
                          />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card title="Hết nhiệm kỳ theo quý (năm nay)">
                          <ColumnChart
                            items={overview.data.byQuarter.map((q) => ({
                              ...q,
                              label: q.label.split('/')[0]!,
                            }))}
                          />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card title="Theo đơn vị">
                          <DonutChart items={overview.data.byUnit} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card title="Theo chức vụ">
                          <BarList items={overview.data.byPosition} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card title="Theo độ tuổi">
                          <ColumnChart items={overview.data.byAge} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card title="Theo trình độ">
                          <DonutChart items={overview.data.byQualification} />
                        </Card>
                      </Col>
                    </Row>
                    <Typography.Text type="secondary">
                      Bổ nhiệm mới: Chưa triển khai.
                    </Typography.Text>
                  </Flex>
                )}
              </>
            ),
          },
          {
            key: 'alerts',
            label: 'Cảnh báo hết nhiệm kỳ',
            children: (
              <>
                <Filters value={filters} onChange={setFilters} />
                <Flex gap={8} align="center" wrap style={{ marginBottom: 8 }}>
                  <Typography.Text>Hiển thị:</Typography.Text>
                  <Select
                    value={cardFilter}
                    onChange={setCardFilter}
                    style={{ width: 240 }}
                    options={[
                      { value: 'all', label: 'Tất cả cảnh báo' },
                      { value: 'expiring', label: 'Sắp hết nhiệm kỳ' },
                      { value: 'overdue', label: 'Tiếp tục thực hiện nhiệm vụ' },
                      { value: 'inProgress', label: 'Đang bổ nhiệm lại' },
                      { value: 'retirement', label: 'Thuộc diện kéo dài' },
                    ]}
                  />
                </Flex>
                <AlertsTable filters={filters} cardFilter={cardFilter} />
              </>
            ),
          },
          { key: 'timeline', label: 'Timeline cá nhân', children: <PersonTimelineTab /> },
          ...(can('planning:view')
            ? [
                {
                  key: 'planning',
                  label: 'Quy hoạch',
                  children: <PlanningTab filters={filters} onChange={setFilters} />,
                },
              ]
            : []),
        ]}
      />
    </>
  );
}
