import { formatVietnameseDate, type PersonDetail, type PersonListItem } from '@qlns/shared';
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
  Table,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { useCan, usePositions, useSave } from '../../api/hooks';
import { UnitSelect } from '../../components/fields';
import {
  AppointmentFields,
  PersonFields,
  PlanningFields,
  suggestEndDate,
  suggestRetirement,
} from '../../components/person-forms';
import { ImportModal } from './ImportModal';

function CreateModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form] = Form.useForm();
  const navigate = useNavigate();
  const can = useCan();
  const [hasPlanning, setHasPlanning] = useState(false);
  const create = useSave((values: unknown) => api.post<PersonDetail>('/persons', values), {
    success: 'Đã thêm hồ sơ.',
    invalidate: ['persons'],
    onDone: (person) => void navigate(`/ho-so/${person.id}`),
  });

  return (
    <Modal
      title="Thêm hồ sơ cá nhân"
      open={open}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={create.isPending}
      width={800}
      destroyOnHidden
      afterClose={() => setHasPlanning(false)}
    >
      <Form
        form={form}
        layout="vertical"
        preserve={false}
        initialValues={{ appointment: { termYears: 5, concurrent: false } }}
        onValuesChange={(changed) => {
          suggestEndDate(form, changed, ['appointment']);
          void suggestRetirement(form, changed, ['person']);
          // Mặc định đơn vị bổ nhiệm theo đơn vị công tác.
          if (changed.person?.unitId && !form.getFieldValue(['appointment', 'unitId'])) {
            form.setFieldValue(['appointment', 'unitId'], changed.person.unitId);
          }
        }}
        onFinish={(values) =>
          create.mutate({ ...values, planning: hasPlanning ? values.planning : null })
        }
      >
        <PersonFields prefix={['person']} />
        <Typography.Title level={5}>Bổ nhiệm hiện tại</Typography.Title>
        <AppointmentFields prefix={['appointment']} />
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
                    form.getFieldValue(['appointment', 'unitId']),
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

export function PersonsPage() {
  const can = useCan();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const { data: positions = [] } = usePositions();

  // Bộ lọc nằm trên URL để quay lại từ trang chi tiết vẫn giữ nguyên.
  const query = params.toString();
  const { data, isFetching, error } = useQuery({
    queryKey: ['persons', query],
    queryFn: () => api.get<{ total: number; items: PersonListItem[] }>(`/persons?${query}`),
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

  const exportExcel = useSave(() => api.download(`/persons/export?${query}`, 'ho-so-ca-nhan.xlsx'));

  return (
    <>
      <Flex justify="space-between" align="center" wrap gap={8}>
        <Typography.Title level={3}>Hồ sơ cá nhân</Typography.Title>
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

      <Flex gap={8} wrap style={{ marginBottom: 16 }}>
        <Input.Search
          allowClear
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
            placeholder="Lọc theo đơn vị"
          />
        </div>
        <Select
          allowClear
          showSearch={{ optionFilterProp: 'label' }}
          placeholder="Lọc theo chức vụ"
          style={{ width: 220 }}
          value={numberParam('positionId')}
          onChange={(positionId) => setFilter({ positionId })}
          options={positions.map((p) => ({ value: p.id, label: p.name }))}
        />
        <Select
          style={{ width: 170 }}
          value={params.get('state') ?? 'active'}
          onChange={(state) => setFilter({ state })}
          options={[
            { value: 'active', label: 'Đang sử dụng' },
            { value: 'deactivated', label: 'Ngừng sử dụng' },
          ]}
        />
      </Flex>

      {error && <Alert type="error" showIcon title={error.message} style={{ marginBottom: 12 }} />}
      <Table<PersonListItem>
        rowKey="id"
        loading={isFetching}
        dataSource={data?.items}
        scroll={{ x: true }}
        pagination={{
          total: data?.total,
          current: numberParam('page') ?? 1,
          pageSize: numberParam('pageSize') ?? 20,
          showSizeChanger: true,
          showTotal: (total) => `Tổng ${total} hồ sơ`,
          onChange: (page, pageSize) => setFilter({ page, pageSize }),
        }}
        columns={[
          {
            title: 'Họ và tên',
            dataIndex: 'fullName',
            render: (name: string, row) => (
              <>
                <Link to={`/ho-so/${row.id}`} state={{ from: location.search }}>
                  {name}
                </Link>{' '}
                {row.deactivated && <Tag>Ngừng sử dụng</Tag>}
              </>
            ),
          },
          { title: 'Số CCCD', dataIndex: 'nationalId' },
          { title: 'Đơn vị công tác', dataIndex: 'unitName' },
          {
            title: 'Chức vụ đang giữ',
            dataIndex: 'positions',
            render: (list: PersonListItem['positions']) =>
              list.map((p, i) => (
                <div key={i}>
                  {p.positionName} – {p.unitName} (đến {formatVietnameseDate(p.endDate)})
                </div>
              )),
          },
        ]}
      />

      <CreateModal open={creating} onClose={() => setCreating(false)} />
      <ImportModal open={importing} onClose={() => setImporting(false)} />
    </>
  );
}
