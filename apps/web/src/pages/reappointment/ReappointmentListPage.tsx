import {
  ALERT_LEVEL_LABELS,
  CASE_STATUS_LABELS,
  OPEN_BLOCK_LABELS,
  REAPPOINT_STEPS,
  formatVietnameseDate,
  type AlertLevel,
  type ReappointmentRow,
} from '@qlns/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, DatePicker, Flex, Input, Select, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { Link, useLocation, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { useCan, usePositions } from '../../api/hooks';
import { UnitSelect } from '../../components/fields';
import { DataTable } from '../../components/DataTable';
import { LevelTag } from '../../components/LevelTag';
import { OpenCaseButton } from './OpenCaseButton';
import { StepNote } from './StepNote';

function progress(row: ReappointmentRow, canOpen: boolean, from: string) {
  if (!row.caseStatus || !row.currentStep) {
    return (
      <Flex vertical gap={4} align="start">
        {row.openBlocks.map((block) => (
          <Tooltip key={block.code} title={block.text}>
            <Tag color="purple">{OPEN_BLOCK_LABELS[block.code]}</Tag>
          </Tooltip>
        ))}
        {row.openBlocks.length > 0 ? null : canOpen && row.inEditScope ? (
          <OpenCaseButton row={row} from={from} />
        ) : (
          <Tag>Chưa mở quy trình</Tag>
        )}
        {row.previousIncomplete && <Tag color="orange">Hồ sơ đợt vừa bổ nhiệm còn thiếu</Tag>}
      </Flex>
    );
  }
  const step = REAPPOINT_STEPS[row.currentStep - 1];
  return (
    <Flex vertical>
      <span>
        {/* Trang chi tiết mở sẵn quy trình ở đúng bước hiện tại. */}
        <Link to={`/bo-nhiem-lai/${row.appointmentId}`} state={{ from }}>
          Bước {row.currentStep}: {step?.name}
        </Link>{' '}
        {row.caseStatus !== 'IN_PROGRESS' && (
          <Tag color="orange">{CASE_STATUS_LABELS[row.caseStatus]}</Tag>
        )}
      </span>
      {row.currentStepStatus && (
        <small>
          <StepNote status={row.currentStepStatus} needsReview={row.currentStepNeedsReview} />
        </small>
      )}
    </Flex>
  );
}

export function ReappointmentListPage() {
  const location = useLocation();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const { data: positions = [] } = usePositions();
  // Bộ lọc nằm trên URL để quay lại từ trang chi tiết vẫn giữ nguyên.
  const query = params.toString();
  const { data, isFetching, error } = useQuery({
    queryKey: ['reappointments', query],
    queryFn: () =>
      api.get<{ total: number; items: ReappointmentRow[] }>(`/reappointments?${query}`),
    placeholderData: keepPreviousData,
  });

  const setFilter = (changes: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries({ page: undefined, ...changes })) {
      if (value === undefined || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    setParams(next, { replace: true });
  };
  const numberParam = (key: string) => Number(params.get(key)) || undefined;

  return (
    <>
      <Typography.Title level={3}>Quản lý quy trình bổ nhiệm lại</Typography.Title>
      <Flex className="filters" gap={8} wrap style={{ marginBottom: 16 }}>
        <Input.Search
          allowClear
          aria-label="Họ tên hoặc đủ 12 số CCCD"
          placeholder="Họ tên hoặc đủ 12 số CCCD"
          defaultValue={params.get('q') ?? ''}
          onSearch={(q) => setFilter({ q: q.trim() })}
          style={{ width: 280 }}
        />
        <div style={{ width: 240 }}>
          <UnitSelect
            value={numberParam('unitId')}
            onChange={(unitId) => setFilter({ unitId })}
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
          value={numberParam('positionId')}
          onChange={(positionId) => setFilter({ positionId })}
          options={positions.map((p) => ({ value: p.id, label: p.name }))}
        />
        <Select
          allowClear
          aria-label="Lọc theo mức cảnh báo"
          placeholder="Lọc theo mức cảnh báo"
          style={{ width: 210 }}
          value={params.get('level') ?? undefined}
          onChange={(level) => setFilter({ level })}
          options={(Object.keys(ALERT_LEVEL_LABELS) as AlertLevel[])
            .reverse()
            .map((level) => ({ value: level, label: ALERT_LEVEL_LABELS[level] }))}
        />
        <DatePicker
          picker="year"
          aria-label="Năm hết nhiệm kỳ"
          placeholder="Năm hết nhiệm kỳ"
          style={{ width: 190 }}
          value={numberParam('year') ? dayjs(`${numberParam('year')}-01-01`) : null}
          onChange={(date) => setFilter({ year: date?.year() })}
        />
      </Flex>

      {error && <Alert type="error" showIcon title={error.message} style={{ marginBottom: 12 }} />}
      <DataTable<ReappointmentRow>
        rowKey="appointmentId"
        loading={isFetching}
        dataSource={data?.items}
        scroll={{ x: true }}
        pagination={{
          total: data?.total,
          current: numberParam('page') ?? 1,
          pageSize: numberParam('pageSize') ?? 20,
          showSizeChanger: true,
          showTotal: (total) => `Tổng ${total} chức vụ đang giữ`,
          onChange: (page, pageSize) => setFilter({ page, pageSize }),
        }}
        columns={[
          {
            title: 'Họ và tên',
            dataIndex: 'fullName',
            minWidth: 150,
            render: (name: string, row) => (
              <Link
                to={`/bo-nhiem-lai/${row.appointmentId}?tab=thong-tin`}
                state={{ from: location.search }}
              >
                {name}
              </Link>
            ),
          },
          { title: 'Chức vụ', dataIndex: 'positionName' },
          { title: 'Đơn vị', dataIndex: 'unitName', minWidth: 140 },
          { title: 'Hết nhiệm kỳ', dataIndex: 'endDate', render: formatVietnameseDate },
          {
            title: 'Còn lại',
            dataIndex: 'daysLeft',
            render: (days: number) => (days < 0 ? `Quá ${-days} ngày` : `${days} ngày`),
          },
          {
            title: 'Mức cảnh báo',
            dataIndex: 'level',
            render: (level: AlertLevel | null) => level && <LevelTag level={level} />,
          },
          {
            title: 'Bước hiện tại',
            minWidth: 150,
            render: (_, row) => progress(row, can('reappointment:process'), location.search),
          },
        ]}
      />
    </>
  );
}
