import {
  ALERT_FLAG_LABELS,
  PLANNING_STATUS_LABELS,
  type AlertRow,
  type PlanningSummary,
  type DashboardListKind,
  type DashboardOverview,
  type PersonDetail,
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
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../api/client';
import { useCan, useSave, usePositions } from '../api/hooks';
import { EmailReportButtons } from './dashboard/EmailReport';
import { UnitSelect } from '../components/fields';
import { BarList, ColumnChart, DonutChart, TrendChart, type SelectPart } from './dashboard/Charts';
import { ListModal, type ListTarget } from './dashboard/ListModal';
import {
  DossierStatus,
  GenderComposition,
  KpiRow,
  MonthlyStatistics,
  TermStatusTable,
  type KpiFilter,
} from './dashboard/Overview';
import { TimelineView } from './dashboard/TimelineView';
import { DataTable } from '../components/DataTable';
import { LevelTag } from '../components/LevelTag';

type CardFilter = KpiFilter;

const TABS = ['overview', 'alerts', 'timeline', 'planning'] as const;
const CARD_FILTERS: { value: CardFilter; label: string }[] = [
  { value: 'all', label: 'Tất cả cảnh báo' },
  { value: 'expiring', label: 'Sắp hết nhiệm kỳ' },
  { value: 'overdue', label: 'Tiếp tục thực hiện nhiệm vụ' },
  { value: 'inProgress', label: 'Đang bổ nhiệm lại' },
  { value: 'retirement', label: 'Thuộc diện kéo dài' },
];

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
    <Flex className="filters" gap={8} wrap style={{ marginBottom: 16 }}>
      <div style={{ width: 260 }}>
        <UnitSelect
          value={value.unitId}
          onChange={(unitId) => onChange({ ...value, unitId })}
          aria-label="Lọc theo đơn vị"
          placeholder="Lọc theo đơn vị"
        />
      </div>
      <Select
        allowClear
        showSearch={{ optionFilterProp: 'label' }}
        aria-label="Lọc theo chức vụ"
        placeholder="Lọc theo chức vụ"
        style={{ width: 220 }}
        value={value.positionId}
        onChange={(positionId) => onChange({ ...value, positionId })}
        options={positions.map((p) => ({ value: p.id, label: p.name }))}
      />
      {!hideYear && (
        <Select
          allowClear
          aria-label="Năm hết nhiệm kỳ"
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
  const can = useCan();
  // Hồ sơ đang bổ nhiệm lại có thể chưa đến mốc cảnh báo nên phải hỏi riêng máy chủ.
  const search = `${query(filters)}${cardFilter === 'inProgress' ? '&inProgress=1' : ''}`;
  const alerts = useQuery({
    queryKey: ['dashboard', 'alerts', search],
    queryFn: () => api.get<AlertRow[]>(`/dashboard/alerts?${search}`),
  });
  const exportExcel = useSave(() =>
    api.download(`/dashboard/alerts/export?${search}`, 'canh-bao-het-nhiem-ky.xlsx'),
  );
  const rows = (alerts.data ?? []).filter((r) => {
    if (cardFilter === 'expiring') return r.level && r.level !== 'OVERDUE';
    if (cardFilter === 'overdue') return r.level === 'OVERDUE';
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
            minWidth: 150,
            render: (name: string, r) => <Link to={`/ho-so/${r.personId}`}>{name}</Link>,
          },
          { title: 'Chức vụ', dataIndex: 'positionName' },
          { title: 'Đơn vị', dataIndex: 'unitName', minWidth: 130 },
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
                {r.level && <LevelTag level={r.level} />}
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
            minWidth: 160,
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
            // Bảng nhiều cột: nút vào quy trình luôn thấy, không phải cuộn ngang.
            fixed: 'right',
            render: (_, r) => (
              <Link to={`/bo-nhiem-lai/${r.appointmentId}`} style={{ whiteSpace: 'nowrap' }}>
                {r.caseStatus
                  ? 'Xem quy trình'
                  : can('reappointment:process') && r.canOpen
                    ? 'Mở quy trình'
                    : 'Xem chi tiết'}
              </Link>
            ),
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
  const can = useCan();
  const exportExcel = useSave(() =>
    api.download(`/plannings/export?${query(filters)}`, 'quy-hoach.xlsx'),
  );
  return (
    <>
      <Filters value={filters} onChange={onChange} hideYear />
      {can('file:export') && (
        <Flex justify="end" style={{ marginBottom: 12 }}>
          <Button loading={exportExcel.isPending} onClick={() => exportExcel.mutate(undefined)}>
            Xuất Excel
          </Button>
        </Flex>
      )}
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
                styles={{ content: { color: '#b45309' } }}
              />
              <Link to="/quy-hoach">Mở màn hình quản lý quy hoạch</Link>
            </Flex>
          </Card>
        </Col>
      </Row>
    </>
  );
}

function PersonTimelineTab({
  personId,
  onChange,
}: {
  personId?: number;
  onChange: (personId?: number) => void;
}) {
  const [search, setSearch] = useState('');
  const can = useCan();
  const exportExcel = useSave((id: number) =>
    api.download(`/dashboard/timeline/${id}/export`, 'qua-trinh-giu-chuc-vu.xlsx'),
  );
  const found = useQuery({
    queryKey: ['person-pick', search],
    queryFn: () =>
      api.get<{ items: PersonListItem[] }>(
        `/persons?pageSize=20${search ? `&q=${encodeURIComponent(search)}` : ''}`,
      ),
  });
  const options = (found.data?.items ?? []).map((p) => ({
    value: p.id,
    label: `${p.fullName} – ${p.unitName}`,
  }));
  // Mở lại từ địa chỉ trang: người đã chọn có thể không nằm trong kết quả đang tìm.
  const missing = personId !== undefined && !options.some((o) => o.value === personId);
  const chosen = useQuery({
    queryKey: ['person', String(personId)],
    queryFn: () => api.get<PersonDetail>(`/persons/${personId}`),
    enabled: missing,
    retry: false,
  });
  return (
    <Flex vertical gap={16}>
      <Select
        showSearch={{ filterOption: false, onSearch: setSearch }}
        aria-label="Chọn người"
        placeholder="Gõ họ tên để chọn người cần xem"
        style={{ maxWidth: 420 }}
        value={personId}
        onChange={onChange}
        loading={found.isFetching}
        options={options}
        labelRender={({ label }) => label ?? chosen.data?.fullName ?? 'Đang tải…'}
      />
      {personId && can('file:export') && (
        <Flex justify="end">
          <Button loading={exportExcel.isPending} onClick={() => exportExcel.mutate(personId)}>
            Xuất Excel
          </Button>
        </Flex>
      )}
      {personId ? <TimelineView personId={personId} /> : <Empty description="Chọn một người" />}
    </Flex>
  );
}

export function DashboardPage() {
  const can = useCan();
  const navigate = useNavigate();
  // Tab và bộ lọc nằm trên URL để tải lại hoặc quay lại trang vẫn giữ nguyên.
  const [params, setParams] = useSearchParams();
  const update = (changes: Record<string, string | number | null | undefined>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value === undefined || value === null) next.delete(key);
          else next.set(key, String(value));
        }
        return next;
      },
      { replace: true },
    );
  const numberParam = (key: string) => Number(params.get(key)) || undefined;
  const filters = {
    unitId: numberParam('unitId'),
    positionId: numberParam('positionId'),
    year: numberParam('year'),
  };
  const setFilters = ({ unitId, positionId, year }: Partial<typeof filters>) =>
    update({ unitId, positionId, year });
  const tab = TABS.find((t) => t === params.get('tab')) ?? 'overview';
  const cardFilter = CARD_FILTERS.find((o) => o.value === params.get('hien'))?.value ?? 'all';
  const showCard = (card: CardFilter) => (card === 'all' ? undefined : card);
  const overview = useQuery({
    queryKey: ['dashboard', 'overview', filters],
    queryFn: () => api.get<DashboardOverview>(`/dashboard/overview?${query(filters)}`),
  });

  const [list, setList] = useState<ListTarget>();
  const select =
    (kind: DashboardListKind): SelectPart =>
    (part) =>
      setList({ kind, ...part });
  const exportOverview = useSave(() =>
    api.download(`/dashboard/overview/export?${query(filters)}`, 'thong-ke-nhan-su.xlsx'),
  );

  const open = (card: CardFilter) => {
    update({ tab: 'alerts', hien: showCard(card) });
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
          update({
            tab: key === 'overview' ? undefined : key,
            ...(key === 'alerts' && { hien: undefined }),
          });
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
                    <Flex justify="space-between" align="center" gap={12} wrap>
                      <span className="muted">
                        Bấm vào thẻ hoặc biểu đồ để xem danh sách.
                        {filters.year &&
                          ' Số liệu bổ nhiệm mới, đã bổ nhiệm trong năm và thành phần hồ sơ không lọc theo năm hết nhiệm kỳ.'}
                      </span>
                      {can('file:export') && (
                        <Button
                          loading={exportOverview.isPending}
                          onClick={() => exportOverview.mutate(undefined)}
                        >
                          Xuất Excel thống kê
                        </Button>
                      )}
                    </Flex>
                    <KpiRow cards={overview.data.cards} onOpen={open} onList={setList} />
                    <Row gutter={[16, 16]}>
                      <Col xs={24} xl={16}>
                        <MonthlyStatistics trend={overview.data.trend} onSelect={select('month')} />
                      </Col>
                      <Col xs={24} xl={8}>
                        <GenderComposition
                          items={overview.data.byGender}
                          onSelect={select('gender')}
                        />
                      </Col>
                    </Row>
                    <TermStatusTable
                      rows={alerts.data ?? []}
                      loading={alerts.isLoading}
                      onShowAll={() => open('all')}
                    />
                    <Card title="Xu hướng số lần hết nhiệm kỳ (12 tháng trước đến 24 tháng sau)">
                      <TrendChart points={overview.data.trend} onSelect={select('month')} />
                    </Card>
                    <Row gutter={[16, 16]}>
                      <Col xs={24} xl={12}>
                        <Card
                          title="Bổ nhiệm lại đang xử lý theo bước"
                          extra={
                            <Button
                              type="link"
                              disabled={!overview.data.cards.reappointedThisYear}
                              onClick={() => setList({ kind: 'reappointed' })}
                            >
                              Đã xong trong năm: {overview.data.cards.reappointedThisYear}
                            </Button>
                          }
                        >
                          <ColumnChart
                            items={overview.data.bySteps}
                            onSelect={select('step')}

                            empty="Chưa có hồ sơ đang xử lý"
                          />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card
                          title="Bổ nhiệm mới đang xử lý theo bước"
                          extra={
                            <Button
                              type="link"
                              disabled={!overview.data.cards.newThisYear}
                              onClick={() => setList({ kind: 'newCompleted' })}
                            >
                              Đã xong trong năm: {overview.data.cards.newThisYear}
                            </Button>
                          }
                        >
                          <ColumnChart
                            items={overview.data.byNewSteps}
                            onSelect={select('newStep')}
                            empty="Chưa có hồ sơ bổ nhiệm mới đang xử lý"
                          />
                        </Card>
                      </Col>
                      {overview.data.dossier && (
                        <Col xs={24} xl={12}>
                          <DossierStatus data={overview.data.dossier} onList={setList} />
                        </Col>
                      )}
                      <Col xs={24} xl={12}>
                        <Card title="Hết nhiệm kỳ theo quý (năm nay)">
                          <ColumnChart
                            items={overview.data.byQuarter.map((q) => ({
                              ...q,
                              label: q.label.split('/')[0]!,
                            }))}
                            onSelect={({ value }) =>
                              setList({
                                kind: 'quarter',
                                value: overview.data.byQuarter
                                  .map((q) => q.label)
                                  .filter((label) => label.split('/')[0] === value[0]),
                              })
                            }
                          />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card title="Theo đơn vị">
                          <DonutChart items={overview.data.byUnit} onSelect={select('unit')} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card title="Theo chức vụ">
                          <BarList items={overview.data.byPosition} onSelect={select('position')} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card title="Theo độ tuổi">
                          <ColumnChart items={overview.data.byAge} onSelect={select('age')} />
                        </Card>
                      </Col>
                      <Col xs={24} xl={12}>
                        <Card title="Theo trình độ">
                          <DonutChart
                            items={overview.data.byQualification}
                            onSelect={select('qualification')}
                          />
                        </Card>
                      </Col>
                    </Row>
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
                <Flex className="filters" gap={8} align="center" wrap style={{ marginBottom: 8 }}>
                  <Typography.Text>Hiển thị:</Typography.Text>
                  <Select
                    aria-label="Hiển thị"
                    value={cardFilter}
                    onChange={(card) => update({ hien: showCard(card) })}
                    style={{ width: 320 }}
                    options={CARD_FILTERS}
                  />
                </Flex>
                <AlertsTable filters={filters} cardFilter={cardFilter} />
              </>
            ),
          },
          {
            key: 'timeline',
            label: 'Quá trình giữ chức vụ',
            children: (
              <PersonTimelineTab
                personId={numberParam('nguoi')}
                onChange={(nguoi) => update({ nguoi })}
              />
            ),
          },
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
      {list && (
        <ListModal target={list} filters={query(filters)} onClose={() => setList(undefined)} />
      )}
    </>
  );
}
