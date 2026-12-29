import {
  CASE_STATUS_LABELS,
  REAPPOINT_STEPS,
  displayStepNo,
  type Eligibility,
  type NewCaseRow,
  type PersonList,
} from '@qlns/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Button, Flex, Form, Input, Modal, Select, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../api/client';
import { useCan, usePositions, useSave } from '../../api/hooks';
import { DataTable } from '../../components/DataTable';
import { UnitSelect } from '../../components/fields';
import { StepNote } from '../reappointment/StepNote';

interface Target {
  personId: number;
  positionId: number;
  unitId: number;
  note?: string;
}

const required = [{ required: true, message: 'Bắt buộc nhập' }];

function OpenModal({ onClose }: { onClose: () => void }) {
  const [form] = Form.useForm<Target>();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [checked, setChecked] = useState<Eligibility>();
  const { data: positions = [] } = usePositions();
  const persons = useQuery({
    queryKey: ['persons', 'picker', search],
    queryFn: () => api.get<PersonList>(`/persons?pageSize=20&q=${encodeURIComponent(search)}`),
    placeholderData: keepPreviousData,
  });
  const check = useSave(
    (values: Target) => api.post<Eligibility>('/reappointments/new/check', values),
    {
      onDone: (result) => {
        setChecked(result);
        // Không có gì phải xác nhận thì mở luôn.
        if (!result.blockers.length && !result.warnings.length)
          open.mutate(form.getFieldsValue(true));
      },
    },
  );
  const open = useSave(
    (values: Target) => api.post<{ appointmentId: number }>('/reappointments/new', values),
    {
      success: 'Đã mở hồ sơ bổ nhiệm mới.',
      invalidate: ['new-cases'],
      onDone: ({ appointmentId }) => navigate(`/bo-nhiem-moi/${appointmentId}`),
    },
  );
  const warned = !!checked && !checked.blockers.length && checked.warnings.length > 0;

  return (
    <Modal
      keyboard={false}
      title="Mở hồ sơ bổ nhiệm mới"
      open
      onCancel={onClose}
      okText={warned ? 'Vẫn mở quy trình' : 'Mở quy trình'}
      confirmLoading={check.isPending || open.isPending}
      onOk={() => form.submit()}
    >
      <Form
        form={form}
        layout="vertical"
        // Đổi người, chức vụ, đơn vị thì kiểm tra lại.
        onValuesChange={(changed) => !('note' in changed) && setChecked(undefined)}
        onFinish={(values) => (warned ? open.mutate(values) : check.mutate(values))}
      >
        <Form.Item name="personId" label="Viên chức" rules={required}>
          <Select
            showSearch={{ filterOption: false, onSearch: setSearch }}
            loading={persons.isFetching}
            placeholder="Gõ họ tên hoặc đủ 12 số CCCD"
            options={persons.data?.items.map((p) => ({
              value: p.id,
              label: `${p.fullName} – ${p.unitName}`,
              disabled: !p.inEditScope || p.deactivated,
            }))}
          />
        </Form.Item>
        <Form.Item name="positionId" label="Chức vụ bổ nhiệm" rules={required}>
          <Select
            showSearch={{ optionFilterProp: 'label' }}
            options={positions.filter((p) => p.active).map((p) => ({ value: p.id, label: p.name }))}
          />
        </Form.Item>
        <Form.Item name="unitId" label="Đơn vị" rules={required}>
          <UnitSelect />
        </Form.Item>
        {checked?.blockers.map((text) => (
          <Alert key={text} type="error" showIcon title={text} style={{ marginBottom: 8 }} />
        ))}
        {warned &&
          checked.warnings.map((text) => (
            <Alert key={text} type="warning" showIcon title={text} style={{ marginBottom: 8 }} />
          ))}
        {warned && (
          <Form.Item name="note" label="Lý do vẫn mở quy trình" rules={required}>
            <Input.TextArea rows={3} maxLength={2000} />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}

export function NewAppointmentPage() {
  const can = useCan();
  const [opening, setOpening] = useState(false);
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const { data, isFetching, error } = useQuery({
    queryKey: ['new-cases', query],
    queryFn: () => api.get<{ total: number; items: NewCaseRow[] }>(`/reappointments/new?${query}`),
    placeholderData: keepPreviousData,
  });
  const set = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries({ page: undefined, ...changes })) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  return (
    <>
      <Typography.Title level={3}>Quản lý quy trình bổ nhiệm mới</Typography.Title>
      <Flex className="filters" gap={8} wrap justify="space-between" style={{ marginBottom: 16 }}>
        <Input.Search
          allowClear
          aria-label="Họ tên hoặc đủ 12 số CCCD"
          placeholder="Họ tên hoặc đủ 12 số CCCD"
          defaultValue={params.get('q') ?? ''}
          onSearch={(q) => set({ q: q.trim() })}
          style={{ width: 280 }}
        />
        {can('reappointment:process') && (
          <Button type="primary" onClick={() => setOpening(true)}>
            Mở hồ sơ bổ nhiệm mới
          </Button>
        )}
      </Flex>
      {error && <Alert type="error" showIcon title={error.message} style={{ marginBottom: 12 }} />}
      <DataTable<NewCaseRow>
        rowKey="caseId"
        loading={isFetching}
        dataSource={data?.items}
        scroll={{ x: true }}
        pagination={{
          total: data?.total,
          current: Number(params.get('page')) || 1,
          pageSize: Number(params.get('pageSize')) || 20,
          showTotal: (total) => `Tổng ${total} hồ sơ`,
          onChange: (page, pageSize) => set({ page: String(page), pageSize: String(pageSize) }),
        }}
        columns={[
          {
            title: 'Họ và tên',
            dataIndex: 'fullName',
            render: (name: string, row) => (
              <Link to={`/bo-nhiem-moi/${row.appointmentId}`}>{name}</Link>
            ),
          },
          { title: 'Chức vụ bổ nhiệm', dataIndex: 'positionName' },
          { title: 'Đơn vị', dataIndex: 'unitName' },
          {
            title: 'Ngày mở',
            dataIndex: 'createdAt',
            render: (at: string) => new Date(at).toLocaleDateString('vi-VN'),
          },
          {
            title: 'Bước hiện tại',
            render: (_, row) => (
              <Flex vertical align="start">
                <span>
                  Bước {displayStepNo('NEW', row.currentStep)}:{' '}
                  {REAPPOINT_STEPS[row.currentStep - 1]?.name}
                </span>
                {row.currentStepStatus && row.caseStatus === 'IN_PROGRESS' && (
                  <small>
                    <StepNote status={row.currentStepStatus} needsReview={false} />
                  </small>
                )}
              </Flex>
            ),
          },
          {
            title: 'Trạng thái',
            dataIndex: 'caseStatus',
            render: (s: NewCaseRow['caseStatus']) => <Tag>{CASE_STATUS_LABELS[s]}</Tag>,
          },
        ]}
      />
      {opening && <OpenModal onClose={() => setOpening(false)} />}
    </>
  );
}
