import {
  POLITICAL_THEORY_LABELS,
  formatVietnameseDate,
  type PersonDetail,
  type PersonList,
  type PersonListItem,
} from '@qlns/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  Flex,
  Form,
  Input,
  Modal,
  Select,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { useCan, useDefaultTermYears, usePositions, useSave } from '../../api/hooks';
import { UnitSelect } from '../../components/fields';
import {
  AppointmentFields,
  PersonFields,
  PlanningFields,
  suggestEndDate,
  suggestRetirement,
} from '../../components/person-forms';
import { ImportModal } from './ImportModal';
import { DataTable } from '../../components/DataTable';
import { DeleteButton } from '../../components/DeleteButton';

function CreateModal({
  open,
  onClose,
  leader,
}: {
  open: boolean;
  onClose: () => void;
  /** Mở từ tab Lãnh đạo: mặc định nhập kèm bổ nhiệm. */
  leader: boolean;
}) {
  const [form] = Form.useForm();
  const [choice, setChoice] = useState<boolean>();
  const holds = choice ?? leader;
  const navigate = useNavigate();
  const can = useCan();
  const [hasPlanning, setHasPlanning] = useState(false);
  const termYears = useDefaultTermYears();
  const create = useSave((values: unknown) => api.post<PersonDetail>('/persons', values), {
    success: 'Đã thêm hồ sơ.',
    invalidate: ['persons'],
    onDone: (person) => void navigate(`/ho-so/${person.id}`),
  });

  return (
    <Modal
      keyboard={false}
      title="Thêm hồ sơ cá nhân"
      open={open}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={create.isPending}
      // Màn hình hẹp thì rộng hơn để còn nhập được.
      width={{ xs: '95%', md: '80%', lg: '60%' }}
      style={{ top: 10 }}
      cancelText="Hủy"
      okButtonProps={{ size: 'large', style: { minWidth: 160 } }}
      cancelButtonProps={{ size: 'large', style: { minWidth: 160 } }}
      styles={{ footer: { textAlign: 'center' } }}
      destroyOnHidden
      afterClose={() => {
        setHasPlanning(false);
        setChoice(undefined);
      }}
    >
      <Form
        form={form}
        layout="vertical"
        preserve={false}
        initialValues={{ appointment: { termYears, concurrent: false } }}
        onValuesChange={(changed) => {
          suggestEndDate(form, changed, ['appointment']);
          void suggestRetirement(form, changed, ['person']);
          // Mặc định đơn vị bổ nhiệm theo đơn vị công tác.
          if (changed.person?.unitId && !form.getFieldValue(['appointment', 'unitId'])) {
            form.setFieldValue(['appointment', 'unitId'], changed.person.unitId);
          }
        }}
        onFinish={(values) =>
          create.mutate({
            ...values,
            appointment: holds ? values.appointment : null,
            planning: hasPlanning ? values.planning : null,
          })
        }
      >
        <PersonFields prefix={['person']} />
        <Typography.Title level={5}>Bổ nhiệm hiện tại</Typography.Title>
        <Checkbox
          checked={holds}
          onChange={(e) => setChoice(e.target.checked)}
          style={{ marginBottom: 12 }}
        >
          Đang giữ chức vụ
        </Checkbox>
        {holds && <AppointmentFields prefix={['appointment']} />}
        {can('planning:write') && (
          <>
            <Typography.Title level={5}>Quy hoạch</Typography.Title>
            <Checkbox
              checked={hasPlanning}
              onChange={(e) => {
                setHasPlanning(e.target.checked);
                // Gợi ý theo bổ nhiệm hiện tại; sửa được.
                if (e.target.checked) {
                  form.setFieldValue(
                    ['planning', 'unitId'],
                    form.getFieldValue(['appointment', 'unitId']) ??
                      form.getFieldValue(['person', 'unitId']),
                  );
                }
              }}
              style={{ marginBottom: 12 }}
            >
              Có thông tin quy hoạch
            </Checkbox>
            {hasPlanning && <PlanningFields prefix={['planning']} />}
          </>
        )}
      </Form>
    </Modal>
  );
}

const DEFAULT_PAGE_SIZE = 50;

export function PersonsPage() {
  const can = useCan();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  // Nút "Thêm hồ sơ" ở Dashboard mở sẵn hộp thoại.
  const [creating, setCreating] = useState(
    () => (location.state as { create?: boolean } | null)?.create === true,
  );
  const [importing, setImporting] = useState(false);
  const { data: positions = [] } = usePositions();

  // Bộ lọc nằm trên URL để quay lại từ trang chi tiết vẫn giữ nguyên.
  const group = params.get('group') === 'staff' ? 'staff' : 'leaders';
  const apiParams = new URLSearchParams(params);
  apiParams.set('group', group);
  const pageSize = Number(params.get('pageSize')) || DEFAULT_PAGE_SIZE;
  apiParams.set('pageSize', String(pageSize));
  const query = apiParams.toString();
  const { data, isFetching, error } = useQuery({
    queryKey: ['persons', query],
    queryFn: () => api.get<PersonList>(`/persons?${query}`),
    placeholderData: keepPreviousData,
  });
  // Tìm từ thanh trên mà chỉ có kết quả ở nhóm viên chức thì chuyển sang tab đó.
  const onlyStaff =
    !params.get('group') &&
    !!params.get('q') &&
    data?.counts.leaders === 0 &&
    data.counts.staff > 0;
  useEffect(() => {
    if (!onlyStaff) return;
    const next = new URLSearchParams(params);
    next.set('group', 'staff');
    setParams(next, { replace: true });
  }, [onlyStaff, params, setParams]);

  const setFilter = (changes: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries({ page: undefined, ...changes })) {
      if (value === undefined || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    setParams(next, { replace: true });
  };
  const numberParam = (key: string) => Number(params.get(key)) || undefined;

  const exportExcel = useSave(() =>
    api.download(`/persons/export?${query}`, 'danh-sach-cbvc.xlsx'),
  );

  return (
    <>
      <Flex justify="space-between" align="center" wrap gap={8}>
        <Typography.Title level={3}>Danh sách CBVC</Typography.Title>
        <Flex gap={8} wrap>
          {can('person:write') && (
            <>
              <Button type="primary" onClick={() => setCreating(true)}>
                Thêm hồ sơ
              </Button>
              <Button onClick={() => setImporting(true)}>Nhập Excel</Button>
            </>
          )}
          {can('file:export') && (
            <Button loading={exportExcel.isPending} onClick={() => exportExcel.mutate(undefined)}>
              Xuất Excel
            </Button>
          )}
        </Flex>
      </Flex>

      <Tabs
        activeKey={group}
        // Lọc theo chức vụ chỉ có nghĩa với người đang giữ chức vụ.
        onChange={(key) => setFilter({ group: key, positionId: undefined })}
        items={[
          { key: 'leaders', label: `Lãnh đạo (${data?.counts.leaders ?? 0})` },
          { key: 'staff', label: `Viên chức chưa giữ chức vụ (${data?.counts.staff ?? 0})` },
        ]}
      />

      <Flex className="filters" gap={8} wrap align="center" style={{ marginBottom: 16 }}>
        <Input.Search
          allowClear
          aria-label="Họ tên hoặc đủ 12 số CCCD"
          placeholder="Họ tên hoặc đủ 12 số CCCD"
          key={params.get('q') ?? ''}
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
        {group === 'leaders' && (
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
        )}
        <Select
          aria-label="Tình trạng hồ sơ"
          style={{ width: 170 }}
          value={params.get('state') ?? 'active'}
          onChange={(state) => setFilter({ state })}
          options={[
            { value: 'active', label: 'Đang sử dụng' },
            { value: 'deactivated', label: 'Ngừng sử dụng' },
          ]}
        />
        {can('planning:view') && (
          <Checkbox
            checked={params.get('planned') === 'true'}
            onChange={(e) => setFilter({ planned: e.target.checked ? 'true' : undefined })}
          >
            Chỉ người trong quy hoạch
          </Checkbox>
        )}
      </Flex>

      {error && <Alert type="error" showIcon title={error.message} style={{ marginBottom: 12 }} />}
      <DataTable<PersonListItem>
        rowKey="id"
        loading={isFetching}
        dataSource={data?.items}
        scroll={{ x: true }}
        pagination={{
          total: data?.total,
          current: numberParam('page') ?? 1,
          pageSize,
          showSizeChanger: true,
          showTotal: (total) => `Tổng ${total} hồ sơ`,
          onChange: (page, pageSize) => setFilter({ page, pageSize }),
        }}
        columns={[
          {
            title: 'Họ và tên',
            dataIndex: 'fullName',
            minWidth: 170,
            render: (name: string, row) => (
              <>
                <Link to={`/ho-so/${row.id}`} state={{ from: location.search }}>
                  {name}
                </Link>{' '}
                {row.deactivated && <Tag>Ngừng sử dụng</Tag>}
              </>
            ),
          },
          ...(group === 'leaders'
            ? [
                {
                  title: 'Chức vụ đang giữ',
                  minWidth: 220,
                  dataIndex: 'positions',
                  render: (list: PersonListItem['positions'], row: PersonListItem) =>
                    list.map((p, i) => (
                      <div key={i}>
                        {/* Đơn vị đã có ở cột bên; chỉ gợi ý khi chức vụ thuộc đơn vị khác. */}
                        <Tooltip
                          title={p.unitName === row.unitName ? undefined : `Đơn vị: ${p.unitName}`}
                        >
                          <span>{p.positionName}</span>
                        </Tooltip>{' '}
                        <Typography.Text type="secondary">
                          (đến {formatVietnameseDate(p.endDate)})
                        </Typography.Text>
                      </div>
                    )),
                },
                { title: 'Đơn vị công tác', dataIndex: 'unitName', minWidth: 180 },
                {
                  title: 'Trạng thái',
                  key: 'statusLabel',
                  render: (_: unknown, row: PersonListItem) =>
                    row.positions.map((p, i) => (
                      <div key={i}>
                        <Tag color="green">{p.statusLabel}</Tag>
                      </div>
                    )),
                },
              ]
            : [
                { title: 'Đơn vị công tác', dataIndex: 'unitName', minWidth: 180 },
                {
                  title: 'Trình độ',
                  dataIndex: 'qualifications',
                },
                {
                  title: 'Đảng viên',
                  dataIndex: 'partyMember',
                  render: (member: boolean) => (member ? 'Có' : ''),
                },
                {
                  title: 'Lý luận chính trị',
                  dataIndex: 'politicalTheory',
                  render: (code: PersonListItem['politicalTheory']) =>
                    code ? POLITICAL_THEORY_LABELS[code] : '',
                },
              ]),
          ...(can('planning:view')
            ? [
                {
                  title: 'Quy hoạch',
                  dataIndex: 'plannings',
                  render: (list: PersonListItem['plannings']) =>
                    list?.map((p, i) => (
                      <div key={i}>
                        <Tooltip title={`Đơn vị được quy hoạch: ${p.unitName}`}>
                          <Tag color="purple">
                            {p.positionName} ({p.termName})
                          </Tag>
                        </Tooltip>
                      </div>
                    )),
                },
              ]
            : []),
          ...(can('person:delete')
            ? [
                {
                  title: '',
                  key: 'actions',
                  render: (_: unknown, row: PersonListItem) =>
                    row.inEditScope && (
                      <DeleteButton
                        url={`/persons/${row.id}`}
                        title={`Xoá hồ sơ của ${row.fullName}?`}
                        success="Đã xoá hồ sơ."
                      >
                        <Button type="link" size="small" danger>
                          Xoá
                        </Button>
                      </DeleteButton>
                    ),
                },
              ]
            : []),
        ]}
      />

      <CreateModal
        open={creating}
        leader={group === 'leaders'}
        onClose={() => setCreating(false)}
      />
      <ImportModal open={importing} onClose={() => setImporting(false)} />
    </>
  );
}
