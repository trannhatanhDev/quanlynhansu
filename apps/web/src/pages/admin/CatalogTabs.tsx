import {
  UNIT_TYPES,
  UNIT_TYPE_LABELS,
  VOTE_BASES,
  VOTE_BASE_LABELS,
  type ChecklistItemDto,
  type MeetingTypeDto,
  type PlanningTermDto,
  type PositionDto,
  type QualificationDto,
  type UnitDto,
  type UnitType,
} from '@qlns/shared';
import {
  Button,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Switch,
  Tag,
} from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api/client';
import { usePositions, useQualifications, useSave, useUnits } from '../../api/hooks';
import { UnitSelect } from '../../components/fields';
import { usePlanningTerms } from '../../components/person-forms';
import { useMeetingTypes } from '../reappointment/MeetingsCard';
import { DataTable } from '../../components/DataTable';

const required = [{ required: true, message: 'Bắt buộc nhập' }];

function EditModal({
  title,
  url,
  invalidate,
  initialValues,
  onClose,
  children,
}: {
  title: string;
  url: { method: 'post' | 'put'; path: string };
  invalidate: string;
  initialValues: object;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [form] = Form.useForm();
  const save = useSave((values: unknown) => api[url.method](url.path, values), {
    success: 'Đã lưu.',
    invalidate: [invalidate],
    onDone: onClose,
  });
  return (
    <Modal
      keyboard={false}
      title={title}
      open
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={save.isPending}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={initialValues}
        onFinish={(values) => save.mutate(values)}
      >
        {children}
      </Form>
    </Modal>
  );
}

export function UnitsTab() {
  const { data, isLoading } = useUnits();
  const [editing, setEditing] = useState<UnitDto | null | undefined>();
  const remove = useSave((id: number) => api.delete(`/units/${id}`), {
    success: 'Đã xoá đơn vị.',
    invalidate: ['units'],
  });
  const nameOf = (id: number | null) => data?.find((u) => u.id === id)?.name ?? '';

  return (
    <Flex vertical gap={12} align="start">
      <Button type="primary" onClick={() => setEditing(null)}>
        Thêm đơn vị
      </Button>
      <DataTable<UnitDto>
        style={{ width: '100%' }}
        rowKey="id"
        loading={isLoading}
        dataSource={data}
        scroll={{ x: true }}
        columns={[
          { title: 'Tên đơn vị', dataIndex: 'name' },
          { title: 'Tên viết tắt', dataIndex: 'shortName' },
          {
            title: 'Loại đơn vị',
            dataIndex: 'type',
            render: (type: UnitType | null) => (type ? UNIT_TYPE_LABELS[type] : '—'),
          },
          { title: 'Đơn vị cấp trên', dataIndex: 'parentId', render: nameOf },
          {
            title: '',
            render: (_, unit) => (
              <Flex gap={4}>
                <Button type="link" size="small" onClick={() => setEditing(unit)}>
                  Sửa
                </Button>
                <Popconfirm title="Xoá đơn vị này?" onConfirm={() => remove.mutate(unit.id)}>
                  <Button type="link" size="small" danger>
                    Xoá
                  </Button>
                </Popconfirm>
              </Flex>
            ),
          },
        ]}
      />
      {editing !== undefined && (
        <EditModal
          title={editing ? 'Sửa đơn vị' : 'Thêm đơn vị'}
          url={
            editing
              ? { method: 'put', path: `/units/${editing.id}` }
              : { method: 'post', path: '/units' }
          }
          invalidate="units"
          initialValues={editing ?? {}}
          onClose={() => setEditing(undefined)}
        >
          <Form.Item name="type" label="Loại đơn vị" rules={required}>
            <Radio.Group
              options={UNIT_TYPES.map((value) => ({ value, label: UNIT_TYPE_LABELS[value] }))}
            />
          </Form.Item>
          <Form.Item name="name" label="Tên đơn vị" rules={required}>
            <Input />
          </Form.Item>
          <Form.Item
            name="shortName"
            label="Tên viết tắt"
            rules={required}
            extra="Dùng để ghi đơn vị trong file Excel."
          >
            <Input />
          </Form.Item>
          <Form.Item name="parentId" label="Đơn vị cấp trên">
            <UnitSelect />
          </Form.Item>
        </EditModal>
      )}
    </Flex>
  );
}

export function PositionsTab() {
  const { data, isLoading } = usePositions();
  const [editing, setEditing] = useState<PositionDto | null | undefined>();

  return (
    <Flex vertical gap={12} align="start">
      <Button type="primary" onClick={() => setEditing(null)}>
        Thêm chức vụ
      </Button>
      <DataTable<PositionDto>
        style={{ width: '100%' }}
        rowKey="id"
        loading={isLoading}
        dataSource={data}
        columns={[
          { title: 'Mã', dataIndex: 'code' },
          { title: 'Tên chức vụ', dataIndex: 'name' },
          {
            title: 'Trạng thái',
            dataIndex: 'active',
            render: (active: boolean) =>
              active ? <Tag color="green">Đang dùng</Tag> : <Tag>Ngừng sử dụng</Tag>,
          },
          {
            title: '',
            render: (_, position) => (
              <Button type="link" size="small" onClick={() => setEditing(position)}>
                Sửa
              </Button>
            ),
          },
        ]}
      />
      {editing !== undefined && (
        <EditModal
          title={editing ? 'Sửa chức vụ' : 'Thêm chức vụ'}
          url={
            editing
              ? { method: 'put', path: `/positions/${editing.id}` }
              : { method: 'post', path: '/positions' }
          }
          invalidate="positions"
          initialValues={editing ?? { active: true }}
          onClose={() => setEditing(undefined)}
        >
          <Form.Item name="code" label="Mã chức vụ" rules={required}>
            <Input />
          </Form.Item>
          <Form.Item name="name" label="Tên chức vụ" rules={required}>
            <Input />
          </Form.Item>
          <Form.Item name="active" label="Đang sử dụng" valuePropName="checked">
            <Switch />
          </Form.Item>
        </EditModal>
      )}
    </Flex>
  );
}

export function QualificationsTab() {
  const { data, isLoading } = useQualifications();
  const [editing, setEditing] = useState<QualificationDto | null | undefined>();

  return (
    <Flex vertical gap={12} align="start">
      <Button type="primary" onClick={() => setEditing(null)}>
        Thêm trình độ
      </Button>
      <DataTable<QualificationDto>
        style={{ width: '100%' }}
        rowKey="id"
        loading={isLoading}
        dataSource={data}
        pagination={false}
        columns={[
          { title: 'Viết tắt', dataIndex: 'name' },
          {
            title: 'Tên đầy đủ (in vào văn bản)',
            dataIndex: 'fullName',
            render: (v: string | null) => v ?? '—',
          },
          { title: 'Thứ tự', dataIndex: 'sortOrder' },
          {
            title: 'Trạng thái',
            dataIndex: 'active',
            render: (active: boolean) =>
              active ? <Tag color="green">Đang dùng</Tag> : <Tag>Ngừng sử dụng</Tag>,
          },
          {
            title: '',
            render: (_, item) => (
              <Button type="link" size="small" onClick={() => setEditing(item)}>
                Sửa
              </Button>
            ),
          },
        ]}
      />
      {editing !== undefined && (
        <EditModal
          title={editing ? 'Sửa trình độ' : 'Thêm trình độ'}
          url={
            editing
              ? { method: 'put', path: `/qualifications/${editing.id}` }
              : { method: 'post', path: '/qualifications' }
          }
          invalidate="qualifications"
          initialValues={editing ?? { active: true, sortOrder: (data?.length ?? 0) + 1 }}
          onClose={() => setEditing(undefined)}
        >
          <Form.Item
            name="name"
            label="Viết tắt (dùng trong hồ sơ, danh sách)"
            rules={required}
            extra={editing ? 'Đổi tên sẽ đổi theo ở các hồ sơ đang dùng.' : 'Ví dụ: GS.TS.'}
          >
            <Input maxLength={64} />
          </Form.Item>
          <Form.Item
            name="fullName"
            label="Tên đầy đủ, không viết tắt"
            extra="Chữ in vào văn bản. Ví dụ: Giáo sư, Tiến sĩ."
          >
            <Input maxLength={191} />
          </Form.Item>
          <Form.Item name="sortOrder" label="Thứ tự">
            <InputNumber min={0} max={999} precision={0} />
          </Form.Item>
          <Form.Item name="active" label="Đang sử dụng" valuePropName="checked">
            <Switch />
          </Form.Item>
        </EditModal>
      )}
    </Flex>
  );
}

export function MeetingTypesTab() {
  const { data, isLoading } = useMeetingTypes();
  const [editing, setEditing] = useState<MeetingTypeDto | null | undefined>();

  return (
    <Flex vertical gap={12} align="start">
      <Button type="primary" onClick={() => setEditing(null)}>
        Thêm loại hội nghị
      </Button>
      <DataTable<MeetingTypeDto>
        style={{ width: '100%' }}
        rowKey="id"
        loading={isLoading}
        dataSource={data}
        pagination={false}
        columns={[
          { title: 'Mã', dataIndex: 'code' },
          { title: 'Tên hội nghị', dataIndex: 'name' },
          {
            title: 'Tỷ lệ đồng ý tính trên',
            dataIndex: 'ratioBase',
            render: (base: MeetingTypeDto['ratioBase']) =>
              base ? VOTE_BASE_LABELS[base] : <Tag>Chưa quy định</Tag>,
          },
          { title: 'Thứ tự', dataIndex: 'sortOrder' },
          {
            title: 'Trạng thái',
            dataIndex: 'active',
            render: (active: boolean) =>
              active ? <Tag color="green">Đang dùng</Tag> : <Tag>Ngừng sử dụng</Tag>,
          },
          {
            title: '',
            render: (_, row) => (
              <Button type="link" size="small" onClick={() => setEditing(row)}>
                Sửa
              </Button>
            ),
          },
        ]}
      />
      {editing !== undefined && (
        <EditModal
          title={editing ? 'Sửa loại hội nghị' : 'Thêm loại hội nghị'}
          url={
            editing
              ? { method: 'put', path: `/meeting-types/${editing.id}` }
              : { method: 'post', path: '/meeting-types' }
          }
          invalidate="meeting-types"
          initialValues={editing ?? { active: true, sortOrder: (data?.length ?? 0) + 1 }}
          onClose={() => setEditing(undefined)}
        >
          <Form.Item name="code" label="Mã (chữ hoa, số, dấu _)" rules={required}>
            <Input maxLength={32} />
          </Form.Item>
          <Form.Item name="name" label="Tên hội nghị" rules={required}>
            <Input maxLength={191} />
          </Form.Item>
          <Form.Item
            name="ratioBase"
            label="Tỷ lệ đồng ý tính trên"
            extra="Để trống nếu chưa có quy định: người xử lý tự xác nhận kết luận."
          >
            <Select
              allowClear
              options={VOTE_BASES.map((b) => ({ value: b, label: VOTE_BASE_LABELS[b] }))}
            />
          </Form.Item>
          <Form.Item name="sortOrder" label="Thứ tự">
            <InputNumber min={0} max={999} precision={0} />
          </Form.Item>
          <Form.Item name="active" label="Đang sử dụng" valuePropName="checked">
            <Switch />
          </Form.Item>
        </EditModal>
      )}
    </Flex>
  );
}

/** Danh mục thành phần hồ sơ bổ nhiệm, bổ nhiệm lại (Điều 34 Nghị định 259/2026/NĐ-CP). */
export function ChecklistItemsTab() {
  const { data, isLoading } = useQuery({
    queryKey: ['checklist-items'],
    queryFn: () => api.get<ChecklistItemDto[]>('/checklist-items'),
  });
  const [editing, setEditing] = useState<ChecklistItemDto | null | undefined>();

  return (
    <Flex vertical gap={12} align="start">
      <Button type="primary" onClick={() => setEditing(null)}>
        Thêm thành phần hồ sơ
      </Button>
      <DataTable<ChecklistItemDto>
        style={{ width: '100%' }}
        rowKey="id"
        loading={isLoading}
        dataSource={data}
        pagination={false}
        scroll={{ x: true }}
        columns={[
          { title: 'Mã', dataIndex: 'code' },
          { title: 'Tên thành phần', dataIndex: 'name' },
          {
            title: 'Hiệu lực',
            dataIndex: 'validityMonths',
            render: (months: number | null) => (months ? `${months} tháng` : 'Không quy định'),
          },
          {
            title: 'Bổ nhiệm lại',
            dataIndex: 'optionalOnReappoint',
            render: (optional: boolean) => (optional ? 'Không bắt buộc' : 'Bắt buộc'),
          },
          { title: 'Thứ tự', dataIndex: 'sortOrder' },
          {
            title: 'Trạng thái',
            dataIndex: 'active',
            render: (active: boolean) =>
              active ? <Tag color="green">Đang dùng</Tag> : <Tag>Ngừng sử dụng</Tag>,
          },
          {
            title: '',
            render: (_, row) => (
              <Button type="link" size="small" onClick={() => setEditing(row)}>
                Sửa
              </Button>
            ),
          },
        ]}
      />
      {editing !== undefined && (
        <EditModal
          title={editing ? 'Sửa thành phần hồ sơ' : 'Thêm thành phần hồ sơ'}
          url={
            editing
              ? { method: 'put', path: `/checklist-items/${editing.id}` }
              : { method: 'post', path: '/checklist-items' }
          }
          invalidate="checklist-items"
          initialValues={editing ?? { active: true, sortOrder: (data?.length ?? 0) + 1 }}
          onClose={() => setEditing(undefined)}
        >
          <Form.Item name="code" label="Mã (chữ hoa, số, dấu _)" rules={required}>
            <Input maxLength={32} />
          </Form.Item>
          <Form.Item name="name" label="Tên thành phần" rules={required}>
            <Input maxLength={255} />
          </Form.Item>
          <Form.Item name="description" label="Ghi chú hướng dẫn">
            <Input.TextArea rows={2} maxLength={2000} />
          </Form.Item>
          <Form.Item
            name="validityMonths"
            label="Hiệu lực (tháng kể từ ngày lập)"
            extra="Để trống nếu không quy định thời hạn."
          >
            <InputNumber min={1} max={120} precision={0} />
          </Form.Item>
          <Form.Item
            name="optionalOnReappoint"
            label="Không bắt buộc khi bổ nhiệm lại"
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
          <Form.Item name="sortOrder" label="Thứ tự">
            <InputNumber min={0} max={999} precision={0} />
          </Form.Item>
          <Form.Item name="active" label="Đang sử dụng" valuePropName="checked">
            <Switch />
          </Form.Item>
        </EditModal>
      )}
    </Flex>
  );
}

export function PlanningTermsTab() {
  const { data, isLoading } = usePlanningTerms();
  const [editing, setEditing] = useState<PlanningTermDto | null | undefined>();

  return (
    <Flex vertical gap={12} align="start">
      <Button type="primary" onClick={() => setEditing(null)}>
        Thêm nhiệm kỳ quy hoạch
      </Button>
      <DataTable<PlanningTermDto>
        style={{ width: '100%' }}
        rowKey="id"
        loading={isLoading}
        dataSource={data}
        pagination={false}
        columns={[
          { title: 'Nhiệm kỳ', dataIndex: 'name' },
          { title: 'Từ năm', dataIndex: 'fromYear' },
          { title: 'Đến năm', dataIndex: 'toYear' },
          {
            title: 'Trạng thái',
            dataIndex: 'active',
            render: (active: boolean) =>
              active ? <Tag color="green">Đang dùng</Tag> : <Tag>Ngừng sử dụng</Tag>,
          },
          {
            title: '',
            render: (_, row) => (
              <Button type="link" size="small" onClick={() => setEditing(row)}>
                Sửa
              </Button>
            ),
          },
        ]}
      />
      {editing !== undefined && (
        <EditModal
          title={editing ? 'Sửa nhiệm kỳ quy hoạch' : 'Thêm nhiệm kỳ quy hoạch'}
          url={
            editing
              ? { method: 'put', path: `/planning-terms/${editing.id}` }
              : { method: 'post', path: '/planning-terms' }
          }
          invalidate="planning-terms"
          initialValues={editing ?? { active: true }}
          onClose={() => setEditing(undefined)}
        >
          <Form.Item name="name" label="Tên nhiệm kỳ (ví dụ 2025-2030)" rules={required}>
            <Input maxLength={64} />
          </Form.Item>
          <Form.Item name="fromYear" label="Từ năm" rules={required}>
            <InputNumber min={2000} max={2100} precision={0} controls={false} />
          </Form.Item>
          <Form.Item name="toYear" label="Đến năm" rules={required}>
            <InputNumber min={2000} max={2100} precision={0} controls={false} />
          </Form.Item>
          <Form.Item name="active" label="Đang sử dụng" valuePropName="checked">
            <Switch />
          </Form.Item>
        </EditModal>
      )}
    </Flex>
  );
}
