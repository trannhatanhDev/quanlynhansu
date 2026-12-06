import {
  APPOINTMENT_STATUS_LABELS,
  GENDER_LABELS,
  RATING_LABELS,
  formatVietnameseDate,
  type AppointmentDto,
  type PersonDetail,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Flex,
  Form,
  Modal,
  Popconfirm,
  Spin,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { api } from '../../api/client';
import { useCan, useSave } from '../../api/hooks';
import {
  AppointmentFields,
  PersonFields,
  currentRatingYears,
  suggestEndDate,
  withRatingValues,
  withRatingYears,
} from '../../components/person-forms';
import { DocumentsPanel } from './DocumentsPanel';
import { FilesPanel } from './FilesPanel';

function EditPersonModal({ person, onClose }: { person: PersonDetail; onClose: () => void }) {
  const [form] = Form.useForm();
  const save = useSave((values: unknown) => api.put(`/persons/${person.id}`, values), {
    success: 'Đã lưu hồ sơ.',
    invalidate: ['person', 'persons'],
    onDone: onClose,
  });
  return (
    <Modal
      title="Sửa thông tin cá nhân"
      open
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={save.isPending}
      width={800}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={withRatingValues(person)}
        onFinish={(values) => save.mutate(withRatingYears(values, person.ratings))}
      >
        <PersonFields />
      </Form>
    </Modal>
  );
}

function AppointmentModal({
  personId,
  appointment,
  onClose,
}: {
  personId: number;
  appointment: AppointmentDto | null;
  onClose: () => void;
}) {
  const [form] = Form.useForm();
  const base = `/persons/${personId}/appointments`;
  const save = useSave(
    (values: unknown) =>
      appointment ? api.put(`${base}/${appointment.id}`, values) : api.post(base, values),
    { success: 'Đã lưu.', invalidate: ['person', 'persons'], onDone: onClose },
  );
  return (
    <Modal
      title={appointment ? 'Sửa lần bổ nhiệm' : 'Thêm lần bổ nhiệm'}
      open
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={save.isPending}
      width={800}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={appointment ?? { termYears: 5, concurrent: false }}
        onValuesChange={(changed) => suggestEndDate(form, changed)}
        onFinish={(values) => save.mutate(values)}
      >
        <AppointmentFields withStatus={!!appointment} currentPositionId={appointment?.positionId} />
      </Form>
    </Modal>
  );
}

export function PersonDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const back = `/ho-so${(location.state as { from?: string } | null)?.from ?? ''}`;
  return (
    <Flex vertical gap={16}>
      <Link to={back}>← Danh sách hồ sơ</Link>
      <PersonProfile id={id} />
    </Flex>
  );
}

/** Dùng cả ở trang hồ sơ và tab "Thông tin cá nhân" của bổ nhiệm lại. */
export function PersonProfile({ id }: { id: string }) {
  const can = useCan();
  const [editing, setEditing] = useState(false);
  // undefined: đóng; null: thêm mới
  const [appointment, setAppointment] = useState<AppointmentDto | null | undefined>();

  const { data: person, error } = useQuery({
    queryKey: ['person', id],
    queryFn: () => api.get<PersonDetail>(`/persons/${id}`),
    retry: false,
  });
  const toggle = useSave(
    (action: 'deactivate' | 'reactivate') => api.post(`/persons/${id}/${action}`),
    { success: 'Đã cập nhật trạng thái.', invalidate: ['person', 'persons'] },
  );

  if (error) return <Alert type="error" showIcon title={error.message} />;
  if (!person) return <Spin />;

  const editable = can('person:write') && person.inEditScope && !person.deactivated;
  const date = formatVietnameseDate;

  return (
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="center" wrap gap={8}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {person.fullName} {person.deactivated && <Tag>Ngừng sử dụng</Tag>}
        </Typography.Title>
        <Flex gap={8}>
          {editable && <Button onClick={() => setEditing(true)}>Sửa thông tin</Button>}
          {can('person:deactivate') && person.inEditScope && (
            <Popconfirm
              title={person.deactivated ? 'Sử dụng lại hồ sơ này?' : 'Ngừng sử dụng hồ sơ này?'}
              onConfirm={() => toggle.mutate(person.deactivated ? 'reactivate' : 'deactivate')}
            >
              <Button danger={!person.deactivated}>
                {person.deactivated ? 'Sử dụng lại' : 'Ngừng sử dụng'}
              </Button>
            </Popconfirm>
          )}
        </Flex>
      </Flex>

      <Card title="Thông tin cá nhân">
        <Descriptions
          column={{ xs: 1, md: 2 }}
          items={[
            { key: 'nid', label: 'Số CCCD', children: person.nationalId },
            {
              key: 'gender',
              label: 'Giới tính',
              children: person.gender ? GENDER_LABELS[person.gender] : '—',
            },
            { key: 'dob', label: 'Ngày sinh', children: date(person.dob) || '—' },
            { key: 'unit', label: 'Đơn vị công tác', children: person.unitName ?? '—' },
            {
              key: 'qual',
              label: 'Trình độ (học hàm, học vị)',
              children: person.qualifications ?? '—',
            },
            { key: 'ret', label: 'Ngày nghỉ hưu', children: date(person.retirementDate) || '—' },
            { key: 'jobCode', label: 'Mã số chức danh', children: person.jobCode ?? '—' },
            { key: 'jobTitle', label: 'Chức danh nghề nghiệp', children: person.jobTitle ?? '—' },
            ...currentRatingYears().map((year) => {
              const rating = person.ratings.find((r) => r.year === year)?.rating;
              return {
                key: `rating${year}`,
                label: `Đánh giá xếp loại năm ${year}`,
                children: rating ? `${rating} – ${RATING_LABELS[rating]}` : '—',
              };
            }),
          ]}
        />
      </Card>

      <Card
        title="Lịch sử bổ nhiệm"
        extra={editable && <Button onClick={() => setAppointment(null)}>Thêm lần bổ nhiệm</Button>}
      >
        <Table<AppointmentDto>
          rowKey="id"
          size="small"
          dataSource={person.appointments}
          pagination={false}
          scroll={{ x: true }}
          columns={[
            {
              title: 'Chức vụ',
              render: (_, a) => (
                <>
                  {a.positionName} {a.concurrent && <Tag>Kiêm nhiệm</Tag>}
                </>
              ),
            },
            { title: 'Đơn vị', dataIndex: 'unitName' },
            { title: 'Từ ngày', dataIndex: 'startDate', render: date },
            { title: 'Hết nhiệm kỳ', dataIndex: 'endDate', render: date },
            { title: 'Nhiệm kỳ', dataIndex: 'termLabel', render: (v: string | null) => v ?? '—' },
            {
              title: 'Quyết định',
              render: (_, a) =>
                `${[a.decisionNo, a.decisionSymbol].filter(Boolean).join('/')} ngày ${date(a.decisionDate)}`,
            },
            {
              title: 'Trạng thái',
              dataIndex: 'status',
              render: (status: AppointmentDto['status']) => (
                <Tag color={status === 'ACTIVE' ? 'green' : undefined}>
                  {APPOINTMENT_STATUS_LABELS[status]}
                </Tag>
              ),
            },
            {
              title: '',
              render: (_, a) =>
                editable && (
                  <Button type="link" size="small" onClick={() => setAppointment(a)}>
                    Sửa
                  </Button>
                ),
            },
          ]}
        />
      </Card>

      {can('reappointment:view') && (
        <Card title="Văn bản đã tạo">
          <DocumentsPanel
            person={person}
            editable={can('reappointment:process') && person.inEditScope && !person.deactivated}
          />
        </Card>
      )}

      <Card title="File hồ sơ minh chứng">
        <FilesPanel personId={person.id} editable={editable} />
      </Card>

      {editing && <EditPersonModal person={person} onClose={() => setEditing(false)} />}
      {appointment !== undefined && (
        <AppointmentModal
          personId={person.id}
          appointment={appointment}
          onClose={() => setAppointment(undefined)}
        />
      )}
    </Flex>
  );
}
