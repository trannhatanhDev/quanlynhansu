import {
  GENDER_LABELS,
  PLANNING_STATUS_LABELS,
  RATINGS,
  RATING_LABELS,
  formatVietnameseDate,
  type AppointmentDto,
  type PersonDetail,
  type PlanningDto,
  type RatingCode,
  cleanYearInput,
  yearInputError,
  POLITICAL_THEORY_LABELS,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Flex,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Spin,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { api } from '../../api/client';
import { useCan, useDefaultTermYears, useSave } from '../../api/hooks';
import {
  AppointmentFields,
  fromStatusValues,
  toStatusValues,
  PersonFields,
  suggestEndDate,
  suggestRetirement,
} from '../../components/person-forms';
import { TimelineView } from '../dashboard/TimelineView';
import { PlanningModal } from '../../components/planning';
import { DocumentsPanel } from './DocumentsPanel';
import { FilesPanel } from './FilesPanel';
import { DataTable } from '../../components/DataTable';
import { DeleteButton } from '../../components/DeleteButton';
import { ViewOnlyNote } from '../../components/ViewOnlyNote';

function EditPersonModal({ person, onClose }: { person: PersonDetail; onClose: () => void }) {
  const [form] = Form.useForm();
  const save = useSave((values: unknown) => api.put(`/persons/${person.id}`, values), {
    success: 'Đã lưu hồ sơ.',
    invalidate: ['person', 'persons'],
    onDone: onClose,
  });
  return (
    <Modal
      keyboard={false}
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
        initialValues={person}
        onValuesChange={(changed) => void suggestRetirement(form, changed, [], true)}
        onFinish={(values) => save.mutate(values)}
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
  const termYears = useDefaultTermYears();
  const base = `/persons/${personId}/appointments`;
  const save = useSave(
    (values: unknown) =>
      appointment ? api.put(`${base}/${appointment.id}`, values) : api.post(base, values),
    { success: 'Đã lưu.', invalidate: ['person', 'persons'], onDone: onClose },
  );
  return (
    <Modal
      keyboard={false}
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
        initialValues={{
          ...(appointment ?? { termYears, concurrent: false }),
          ...toStatusValues(appointment),
        }}
        onValuesChange={(changed) => suggestEndDate(form, changed)}
        onFinish={(values) => save.mutate(fromStatusValues(values))}
      >
        <AppointmentFields withStatus currentPositionId={appointment?.positionId} />
      </Form>
    </Modal>
  );
}

/** Quy hoạch chức vụ của người này (chỉ người có quyền xem quy hoạch). */
function PlanningCard({ personId, editable }: { personId: number; editable: boolean }) {
  // undefined: đóng; null: thêm mới
  const [editing, setEditing] = useState<PlanningDto | null | undefined>();
  const { data, isLoading } = useQuery({
    queryKey: ['plannings', personId],
    queryFn: () => api.get<PlanningDto[]>(`/plannings?personId=${personId}`),
  });
  const remove = useSave((id: number) => api.delete(`/plannings/${id}`), {
    success: 'Đã xoá quy hoạch.',
    invalidate: ['plannings'],
  });
  return (
    <Card
      title="Quy hoạch chức vụ"
      extra={editable && <Button onClick={() => setEditing(null)}>Thêm quy hoạch</Button>}
    >
      <DataTable<PlanningDto>
        size="small"
        rowKey="id"
        loading={isLoading}
        dataSource={data}
        pagination={false}
        scroll={{ x: true }}
        emptyLine="Chưa có thông tin quy hoạch"
        columns={[
          { title: 'Chức vụ quy hoạch', dataIndex: 'positionName' },
          { title: 'Đơn vị', dataIndex: 'unitName' },
          { title: 'Nhiệm kỳ', dataIndex: 'termName' },
          {
            title: 'Văn bản',
            render: (_, p) =>
              [p.decisionNo, p.decisionSymbol].filter(Boolean).join('/') +
              (p.decisionDate ? ` ngày ${formatVietnameseDate(p.decisionDate)}` : ''),
          },
          {
            title: 'Trạng thái',
            dataIndex: 'status',
            render: (status: PlanningDto['status']) => (
              <Tag
                color={status === 'REMOVED' ? 'red' : status === 'APPOINTED' ? 'green' : undefined}
              >
                {PLANNING_STATUS_LABELS[status]}
              </Tag>
            ),
          },
          {
            title: '',
            render: (_, p) =>
              editable && (
                <>
                  <Button type="link" size="small" onClick={() => setEditing(p)}>
                    Sửa
                  </Button>
                  <Popconfirm title="Xoá quy hoạch này?" onConfirm={() => remove.mutate(p.id)}>
                    <Button type="link" size="small" danger>
                      Xoá
                    </Button>
                  </Popconfirm>
                </>
              ),
          },
        ]}
      />
      {editing !== undefined && (
        <PlanningModal
          personId={personId}
          planning={editing}
          onClose={() => setEditing(undefined)}
        />
      )}
    </Card>
  );
}

/** Xếp loại hằng năm: chỉ nhập Năm và Xếp loại; hệ thống giữ lịch sử mọi năm. */
function RatingsCard({ person, editable }: { person: PersonDetail; editable: boolean }) {
  const [form] = Form.useForm<{ year: string; rating: RatingCode }>();
  const save = useSave(
    (entry: { year: number; rating: RatingCode }) =>
      api.put(`/persons/${person.id}/ratings`, entry),
    {
      success: 'Đã lưu xếp loại.',
      invalidate: ['person', 'persons'],
      onDone: () => form.resetFields(),
    },
  );
  const remove = useSave((year: number) => api.delete(`/persons/${person.id}/ratings/${year}`), {
    success: 'Đã xoá xếp loại.',
    invalidate: ['person', 'persons'],
  });
  const rows = [...person.ratings].sort((x, y) => y.year - x.year);
  const exists = (year?: string) => rows.some((r) => String(r.year) === year);

  return (
    <Card title="Lịch sử đánh giá xếp loại hằng năm">
      {editable && (
        <Form
          form={form}
          layout="inline"
          onFinish={(values) => save.mutate({ year: Number(values.year), rating: values.rating })}
          style={{ marginBottom: 12, rowGap: 8 }}
        >
          <Form.Item
            name="year"
            label="Năm"
            // Chỉ nhận chữ số: ký tự khác bị bỏ ngay khi gõ hoặc dán.
            normalize={(value: string) => cleanYearInput(value)}
            rules={[
              { required: true, message: 'Nhập năm' },
              {
                validator: (_, value?: string) => {
                  const error = value ? yearInputError(value) : null;
                  return error ? Promise.reject(new Error(error)) : Promise.resolve();
                },
              },
            ]}
          >
            <Input
              maxLength={4}
              inputMode="numeric"
              placeholder="xxxx"
              autoComplete="off"
              style={{ width: 90 }}
            />
          </Form.Item>
          <Form.Item
            name="rating"
            label="Xếp loại"
            rules={[{ required: true, message: 'Chọn xếp loại' }]}
          >
            <Select
              style={{ width: 280 }}
              placeholder="Chọn xếp loại"
              options={RATINGS.map((value) => ({
                value,
                label: `${value} – ${RATING_LABELS[value]}`,
              }))}
            />
          </Form.Item>
          <Form.Item shouldUpdate noStyle>
            {() => (
              <Button type="primary" htmlType="submit" loading={save.isPending}>
                {exists(form.getFieldValue('year')) ? 'Cập nhật' : 'Thêm'}
              </Button>
            )}
          </Form.Item>
        </Form>
      )}
      <DataTable<PersonDetail['ratings'][number]>
        size="small"
        rowKey="year"
        dataSource={rows}
        pagination={false}
        emptyLine="Chưa có xếp loại nào"
        columns={[
          { title: 'Năm', dataIndex: 'year', width: 100 },
          {
            title: 'Xếp loại',
            dataIndex: 'rating',
            render: (rating: RatingCode) => `${rating} – ${RATING_LABELS[rating]}`,
          },
          {
            title: '',
            width: 160,
            render: (_, row) =>
              editable && (
                <>
                  <Button
                    type="link"
                    size="small"
                    onClick={() =>
                      form.setFieldsValue({ year: String(row.year), rating: row.rating })
                    }
                  >
                    Sửa
                  </Button>
                  <Popconfirm
                    title={`Xoá xếp loại năm ${row.year}?`}
                    onConfirm={() => remove.mutate(row.year)}
                  >
                    <Button type="link" size="small" danger>
                      Xoá
                    </Button>
                  </Popconfirm>
                </>
              ),
          },
        ]}
      />
    </Card>
  );
}

export function PersonDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const back = `/ho-so${(location.state as { from?: string } | null)?.from ?? ''}`;
  return (
    <Flex vertical gap={16}>
      <Link to={back}>← Danh sách CBVC</Link>
      <PersonProfile id={id} />
    </Flex>
  );
}

/** Dùng cả ở trang hồ sơ và tab "Thông tin cá nhân" của bổ nhiệm lại. */
export function PersonProfile({ id }: { id: string }) {
  const can = useCan();
  const navigate = useNavigate();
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
          {can('person:delete') && person.inEditScope && (
            <DeleteButton
              url={`/persons/${person.id}`}
              title={`Xoá hồ sơ của ${person.fullName}?`}
              success="Đã xoá hồ sơ."
              onDeleted={() => navigate('/ho-so')}
            >
              <Button danger>Xoá hồ sơ</Button>
            </DeleteButton>
          )}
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

      {!person.inEditScope &&
        (can('person:write') || can('person:delete') || can('person:deactivate')) && (
          <ViewOnlyNote />
        )}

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
            {
              key: 'party',
              label: 'Đảng viên',
              children: person.partyMember
                ? [
                    'Có',
                    person.partyJoinDate && `vào Đảng ${date(person.partyJoinDate)}`,
                    person.partyOfficialDate && `chính thức ${date(person.partyOfficialDate)}`,
                  ]
                    .filter(Boolean)
                    .join(', ')
                : 'Không',
            },
            {
              key: 'theory',
              label: 'Lý luận chính trị',
              children: person.politicalTheory
                ? POLITICAL_THEORY_LABELS[person.politicalTheory]
                : '—',
            },
          ]}
        />
      </Card>

      <RatingsCard person={person} editable={editable} />

      {can('dashboard:view') && (
        <Card title="Quá trình giữ chức vụ">
          <TimelineView personId={person.id} editable={editable} />
        </Card>
      )}

      {can('planning:view') && (
        <PlanningCard personId={person.id} editable={editable && can('planning:write')} />
      )}

      <Card
        title="Lịch sử bổ nhiệm"
        extra={editable && <Button onClick={() => setAppointment(null)}>Thêm lần bổ nhiệm</Button>}
      >
        <DataTable<AppointmentDto>
          rowKey="id"
          size="small"
          emptyLine="Chưa có lần bổ nhiệm nào"
          dataSource={person.appointments}
          pagination={false}
          scroll={{ x: true }}
          columns={[
            {
              title: 'Chức vụ',
              minWidth: 160,
              render: (_, a) => (
                <>
                  {a.positionName} {a.concurrent && <Tag>Kiêm nhiệm</Tag>}
                </>
              ),
            },
            { title: 'Đơn vị', dataIndex: 'unitName', minWidth: 160 },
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
              render: (_, a) => (
                <Tag color={a.status === 'ACTIVE' ? 'green' : undefined}>{a.statusLabel}</Tag>
              ),
            },
            {
              title: '',
              render: (_, a) =>
                editable && (
                  <>
                    <Button type="link" size="small" onClick={() => setAppointment(a)}>
                      Sửa
                    </Button>
                    {can('person:delete') && (
                      <DeleteButton
                        url={`/persons/${person.id}/appointments/${a.id}`}
                        title={`Xoá lần bổ nhiệm ${a.positionName} từ ngày ${date(a.startDate)}?`}
                        success="Đã xoá lần bổ nhiệm."
                      >
                        <Button type="link" size="small" danger>
                          Xoá
                        </Button>
                      </DeleteButton>
                    )}
                  </>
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
