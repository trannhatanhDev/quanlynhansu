import {
  ALERT_FLAG_LABELS,
  ALERT_LEVEL_LABELS,
  type AlertLevel,
  type AlertRow,
  type CountItem,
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
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client';
import { useSave, usePositions } from '../api/hooks';
import { UnitSelect } from '../components/fields';
import { TimelineView } from './dashboard/TimelineView';

const LEVEL_COLORS: Record<AlertLevel, string> = {
  PREPARE: 'blue',
  NOTIFY: 'gold',
  URGENT: 'orange',
  OVERDUE: 'red',
};

type CardFilter = 'all' | 'expiring' | 'overdue' | 'inProgress' | 'retirement';

/** Biểu đồ cột ngang đơn giản (không cần thư viện biểu đồ). */
function Bars({ items, empty }: { items: CountItem[]; empty?: string }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  if (items.every((i) => i.count === 0)) return <Empty description={empty ?? 'Chưa có dữ liệu'} />;
  return (
    <Flex vertical gap={6}>
      {items.map((item) => (
        <Flex key={item.label} align="center" gap={8}>
          <div style={{ width: 150, flex: 'none', fontSize: 13 }} title={item.label}>
            <Typography.Text ellipsis style={{ maxWidth: 150 }}>
              {item.label}
            </Typography.Text>
          </div>
          <div style={{ flex: 1, background: '#f0f0f0', borderRadius: 4, height: 16 }}>
            <div
              style={{
                width: `${(item.count / max) * 100}%`,
                background: '#1677ff',
                borderRadius: 4,
                height: 16,
                minWidth: item.count ? 4 : 0,
              }}
            />
          </div>
          <span style={{ width: 32, textAlign: 'right' }}>{item.count}</span>
        </Flex>
      ))}
    </Flex>
  );
}

function Filters({
  value,
  onChange,
}: {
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
      <Table<AlertRow>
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
  const cards = overview.data?.cards;
  const tile = (title: string, value: number | undefined, onClick?: () => void, color?: string) => (
    <Col xs={12} md={8} xl={4}>
      <Card
        size="small"
        hoverable={!!onClick}
        onClick={onClick}
        style={{ cursor: onClick ? 'pointer' : undefined }}
      >
        <Statistic title={title} value={value ?? 0} styles={{ content: { color } }} />
      </Card>
    </Col>
  );

  return (
    <>
      <Typography.Title level={3}>Dashboard</Typography.Title>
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
                    <Row gutter={[12, 12]}>
                      {tile('Người giữ chức vụ', cards?.total)}
                      {tile('Sắp hết nhiệm kỳ', cards?.expiring, () => open('expiring'), '#d46b08')}
                      {tile('Quá hạn', cards?.overdue, () => open('overdue'), '#cf1322')}
                      {tile('Đang bổ nhiệm lại', cards?.inProgress, () => open('inProgress'))}
                      {tile('Đã bổ nhiệm lại trong năm', cards?.reappointedThisYear)}
                      {tile(
                        'Thuộc diện kéo dài',
                        cards?.retirementClose,
                        () => open('retirement'),
                        '#531dab',
                      )}
                    </Row>
                    <Row gutter={[16, 16]}>
                      <Col xs={24} xl={12}>
                        <Card size="small" title="Hồ sơ đang xử lý theo bước">
                          <Bars items={overview.data.bySteps} empty="Chưa có hồ sơ đang xử lý" />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card size="small" title="Hết nhiệm kỳ theo tháng (12 tháng tới)">
                          <Bars items={overview.data.byMonth} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card size="small" title="Hết nhiệm kỳ theo quý (năm nay)">
                          <Bars items={overview.data.byQuarter} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card size="small" title="Theo đơn vị">
                          <Bars items={overview.data.byUnit} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card size="small" title="Theo chức vụ">
                          <Bars items={overview.data.byPosition} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card size="small" title="Theo giới tính">
                          <Bars items={overview.data.byGender} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card size="small" title="Theo độ tuổi">
                          <Bars items={overview.data.byAge} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card size="small" title="Theo trình độ">
                          <Bars items={overview.data.byQualification} />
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
                      { value: 'overdue', label: 'Quá hạn' },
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
        ]}
      />
    </>
  );
}
