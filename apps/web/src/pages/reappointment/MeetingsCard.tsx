import {
  VOTE_BASE_LABELS,
  VOTE_CONCLUSIONS,
  VOTE_CONCLUSION_LABELS,
  VOTE_FIELDS,
  agreeRatio,
  conclusionMismatch,
  conclusionWarning,
  formatRatio,
  formatVietnameseDate,
  suggestConclusion,
  validateVotes,
  type MeetingDto,
  type MeetingTypeDto,
  type PersonListItem,
  type VoteConclusionCode,
  type VoteFigures,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';
import { DataTable } from '../../components/DataTable';
import { RowMenu } from '../../components/RowMenu';

const INVALIDATE = ['meetings', 'reappointment', 'reappointments'];
const TIME_FORMAT = 'YYYY-MM-DDTHH:mm';

export const useMeetingTypes = () =>
  useQuery({
    queryKey: ['meeting-types'],
    queryFn: () => api.get<MeetingTypeDto[]>('/meeting-types'),
  });

export const useMeetings = (caseId: number) =>
  useQuery({
    queryKey: ['meetings', caseId],
    queryFn: () => api.get<MeetingDto[]>(`/meetings?caseId=${caseId}`),
  });

const heldText = (heldAt: string | null) => {
  if (!heldAt) return '';
  const [date = '', time = ''] = heldAt.split('T');
  return `${time} ${formatVietnameseDate(date)}`;
};

function ConclusionTag({ meeting }: { meeting: MeetingDto }) {
  const conclusion = meeting.vote?.conclusion;
  if (!meeting.vote) return <Tag>Chưa nhập số liệu</Tag>;
  if (!conclusion) return <Tag color="orange">Chưa xác nhận kết luận</Tag>;
  const mismatch = conclusionMismatch(meeting.vote, meeting.ratioBase);
  return (
    <>
      <Tag color={conclusion === 'ABOVE_HALF' && !mismatch ? 'green' : 'red'}>
        {VOTE_CONCLUSION_LABELS[conclusion]}
      </Tag>
      {mismatch && (
        <div className="muted">
          Khác tỷ lệ phiếu. Lý do: {meeting.vote.conclusionNote ?? 'chưa ghi'}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Chọn người từ hồ sơ cá nhân
// ---------------------------------------------------------------------------

interface PersonOption {
  value: number;
  label: string;
}

/** Chọn một hoặc nhiều người từ hồ sơ cá nhân (tìm theo họ tên, đủ 12 số CCCD). */
export function PersonSelect({
  value,
  onChange,
  multiple,
  ...rest
}: {
  id?: string;
  value?: PersonOption | PersonOption[];
  onChange?: (value: PersonOption | PersonOption[] | undefined) => void;
  multiple?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const found = useQuery({
    queryKey: ['person-pick', debounced],
    queryFn: () =>
      api.get<{ items: PersonListItem[] }>(
        `/persons?pageSize=20${debounced ? `&q=${encodeURIComponent(debounced)}` : ''}`,
      ),
    staleTime: 30_000,
  });
  const options = (found.data?.items ?? []).map((p) => ({
    value: p.id,
    label: p.fullName,
    unit: p.unitName,
  }));
  const select = (
    <Select
      {...rest}
      labelInValue
      allowClear
      showSearch={{ filterOption: false, onSearch: setSearch }}
      mode={multiple ? 'multiple' : undefined}
      placeholder="Gõ họ tên để tìm trong hồ sơ cá nhân"
      loading={found.isFetching}
      value={value as never}
      onChange={(next: unknown) => onChange?.(next as PersonOption | PersonOption[] | undefined)}
      options={options}
      optionRender={(option) => (
        <>
          {option.data.label}{' '}
          <Typography.Text type="secondary">
            {(option.data as { unit: string }).unit}
          </Typography.Text>
        </>
      )}
      notFoundContent="Không tìm thấy hồ sơ"
    />
  );
  if (!multiple) return select;
  // Ô chọn nhiều người coi phím Tab như Enter: đang trỏ vào người vừa chọn thì bỏ chọn người đó.
  // Chặn lại để Tab chỉ chuyển sang ô kế tiếp.
  return (
    <div onKeyDownCapture={(event) => event.key === 'Tab' && event.stopPropagation()}>{select}</div>
  );
}

// ---------------------------------------------------------------------------
// Thông tin hội nghị
// ---------------------------------------------------------------------------

interface MeetingFormValues {
  meetingTypeId: number;
  heldAt: dayjs.Dayjs | null;
  location?: string;
  chair?: string;
  secretary?: string;
  participants: PersonOption[];
  board: { person?: PersonOption; role?: string }[];
}

function MeetingModal({
  caseId,
  meeting,
  onClose,
}: {
  caseId: number;
  meeting: MeetingDto | null;
  onClose: () => void;
}) {
  const types = useMeetingTypes();
  const [form] = Form.useForm<MeetingFormValues>();
  const save = useSave(
    (values: MeetingFormValues) => {
      const body = {
        meetingTypeId: values.meetingTypeId,
        heldAt: values.heldAt ? values.heldAt.format(TIME_FORMAT) : null,
        location: values.location,
        chair: values.chair,
        secretary: values.secretary,
        participants: (values.participants ?? []).map((p) => ({ personId: p.value })),
        board: (values.board ?? [])
          .filter((row) => row.person)
          .map((row) => ({ personId: row.person!.value, role: row.role })),
      };
      return meeting
        ? api.put(`/meetings/${meeting.id}`, body)
        : api.post('/meetings', { caseId, ...body });
    },
    {
      success: meeting ? 'Đã cập nhật hội nghị.' : 'Đã thêm hội nghị.',
      invalidate: INVALIDATE,
      onDone: onClose,
    },
  );
  const options = (types.data ?? [])
    .filter((t) => t.active || t.id === meeting?.meetingTypeId)
    .map((t) => ({
      value: t.id,
      label: `${t.name} (tỷ lệ tính trên ${t.ratioBase ? VOTE_BASE_LABELS[t.ratioBase].toLowerCase() : 'chưa quy định'})`,
    }));
  const initial: Partial<MeetingFormValues> = meeting
    ? {
        meetingTypeId: meeting.meetingTypeId,
        heldAt: meeting.heldAt ? dayjs(meeting.heldAt) : null,
        location: meeting.location ?? undefined,
        chair: meeting.chair ?? undefined,
        secretary: meeting.secretary ?? undefined,
        participants: meeting.participants.map((p) => ({ value: p.personId, label: p.name })),
        board: meeting.board.map((p) => ({
          person: { value: p.personId, label: p.name },
          role: p.role ?? undefined,
        })),
      }
    : { participants: [], board: [] };

  return (
    <Modal
      keyboard={false}
      title={meeting ? 'Sửa hội nghị' : 'Thêm hội nghị'}
      open
      width={760}
      onCancel={onClose}
      okText="Lưu"
      cancelText="Đóng"
      confirmLoading={save.isPending}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={initial}
        onFinish={(values) => save.mutate(values)}
      >
        <Form.Item
          name="meetingTypeId"
          label="Loại hội nghị (theo Kế hoạch)"
          rules={[{ required: true, message: 'Bắt buộc chọn' }]}
        >
          <Select aria-label="Loại hội nghị" loading={types.isLoading} options={options} />
        </Form.Item>
        <Flex gap={12} wrap>
          <Form.Item name="heldAt" label="Thời gian" style={{ flex: 1, minWidth: 220 }}>
            <DatePicker
              showTime={{ format: 'HH:mm' }}
              format="DD/MM/YYYY HH:mm"
              placeholder="ngày/tháng/năm giờ:phút"
              style={{ width: '100%' }}
            />
          </Form.Item>
          <Form.Item name="location" label="Địa điểm" style={{ flex: 1, minWidth: 220 }}>
            <Input maxLength={255} />
          </Form.Item>
        </Flex>
        <Flex gap={12} wrap>
          <Form.Item name="chair" label="Chủ trì" style={{ flex: 1, minWidth: 220 }}>
            <Input maxLength={191} />
          </Form.Item>
          <Form.Item name="secretary" label="Thư ký" style={{ flex: 1, minWidth: 220 }}>
            <Input maxLength={191} />
          </Form.Item>
        </Flex>
        <Form.Item name="participants" label="Thành phần tham dự">
          <PersonSelect multiple />
        </Form.Item>
        <Typography.Text>Ban kiểm phiếu</Typography.Text>
        <Form.List name="board">
          {(rows, { add, remove }) => (
            <Flex vertical gap={8} style={{ marginTop: 8 }}>
              {rows.map((row) => (
                <Flex key={row.key} gap={8} align="start">
                  <Form.Item
                    name={[row.name, 'person']}
                    rules={[{ required: true, message: 'Chọn người' }]}
                    style={{ flex: 2, margin: 0 }}
                  >
                    <PersonSelect />
                  </Form.Item>
                  <Form.Item name={[row.name, 'role']} style={{ flex: 1, margin: 0 }}>
                    <Input maxLength={64} placeholder="Vai trò (Trưởng ban, Thành viên)" />
                  </Form.Item>
                  <Button onClick={() => remove(row.name)}>Bỏ</Button>
                </Flex>
              ))}
              <div>
                <Button onClick={() => add({})}>Thêm người vào ban kiểm phiếu</Button>
              </div>
            </Flex>
          )}
        </Form.List>
      </Form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Số liệu phiếu
// ---------------------------------------------------------------------------

type VoteFormValues = Partial<VoteFigures> & {
  conclusion?: VoteConclusionCode;
  conclusionNote?: string | null;
};

function VoteModal({ meeting, onClose }: { meeting: MeetingDto; onClose: () => void }) {
  const [form] = Form.useForm<VoteFormValues>();
  const values = Form.useWatch([], form) as VoteFormValues | undefined;
  const save = useSave((body: object) => api.put(`/meetings/${meeting.id}/vote`, body), {
    success: 'Đã lưu số liệu phiếu.',
    invalidate: INVALIDATE,
    onDone: onClose,
  });

  const figures = useMemo(() => {
    const complete = VOTE_FIELDS.every(({ key }) => typeof values?.[key] === 'number');
    return complete ? (values as VoteFigures) : null;
  }, [values]);
  const errors = figures ? validateVotes(figures, meeting.ratioBase) : [];
  const ratio = figures ? agreeRatio(figures, meeting.ratioBase) : null;
  const suggested =
    figures && !errors.length ? suggestConclusion(figures, meeting.ratioBase) : null;
  const warning = conclusionWarning(values?.conclusion ?? null);
  const mismatch = !!suggested && !!values?.conclusion && values.conclusion !== suggested;

  return (
    <Modal
      keyboard={false}
      title={`Số liệu phiếu: ${meeting.typeName}`}
      open
      width={720}
      onCancel={onClose}
      okText="Lưu"
      cancelText="Đóng"
      confirmLoading={save.isPending}
      okButtonProps={{ disabled: errors.length > 0 }}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={meeting.vote ?? undefined}
        onFinish={(body) => save.mutate(body)}
      >
        <Flex gap={12} wrap>
          {VOTE_FIELDS.map(({ key, label }) => (
            <Form.Item
              key={key}
              name={key}
              label={label}
              rules={[{ required: true, message: 'Bắt buộc nhập' }]}
              style={{ width: 150 }}
            >
              <InputNumber min={0} precision={0} style={{ width: '100%' }} />
            </Form.Item>
          ))}
        </Flex>
        {errors.length > 0 && (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 12 }}
            title={
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            }
          />
        )}
        {figures && !errors.length && (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            title={
              meeting.ratioBase
                ? `Tỷ lệ đồng ý: ${formatRatio(ratio)} (tính trên ${VOTE_BASE_LABELS[meeting.ratioBase].toLowerCase()}). Gợi ý: ${
                    suggested ? VOTE_CONCLUSION_LABELS[suggested] : 'chưa tính được'
                  }.`
                : 'Loại hội nghị này chưa quy định mẫu số tính tỷ lệ, hãy tự xác nhận kết luận.'
            }
          />
        )}
        <Form.Item
          name="conclusion"
          label="Kết luận (xác nhận của người xử lý)"
          rules={[{ required: true, message: 'Bắt buộc xác nhận' }]}
        >
          <Radio.Group
            options={VOTE_CONCLUSIONS.map((c) => ({ value: c, label: VOTE_CONCLUSION_LABELS[c] }))}
          />
        </Form.Item>
        {suggested && values?.conclusion !== suggested && (
          <Button size="small" onClick={() => form.setFieldValue('conclusion', suggested)}>
            Dùng kết luận gợi ý: {VOTE_CONCLUSION_LABELS[suggested]}
          </Button>
        )}
        {mismatch && (
          <Form.Item
            name="conclusionNote"
            label="Lý do kết luận khác với tỷ lệ tính từ số phiếu"
            rules={[{ required: true, whitespace: true, message: 'Bắt buộc ghi lý do' }]}
            style={{ marginTop: 12 }}
          >
            <Input.TextArea rows={2} maxLength={500} />
          </Form.Item>
        )}
        {warning && <Alert type="warning" showIcon style={{ marginTop: 12 }} title={warning} />}
      </Form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Danh sách hội nghị của hồ sơ
// ---------------------------------------------------------------------------

export function MeetingsCard({
  caseId,
  editable,
  canExport,
  hasTemplate,
  onCreateDocument,
}: {
  caseId: number;
  editable: boolean;
  canExport: boolean;
  /** Bước đã có mẫu văn bản dùng được. */
  hasTemplate: boolean;
  /** Mở hộp thoại tạo biên bản cho một hội nghị. */
  onCreateDocument: (meetingId: number) => void;
}) {
  const meetings = useMeetings(caseId);
  const [editing, setEditing] = useState<MeetingDto | null | undefined>();
  const [voting, setVoting] = useState<MeetingDto>();
  const remove = useSave((id: number) => api.delete(`/meetings/${id}`), {
    success: 'Đã xoá hội nghị.',
    invalidate: INVALIDATE,
  });
  const exportExcel = useSave(() =>
    api.download(`/meetings/export?caseId=${caseId}`, 'Tong hop ket qua hoi nghi.xlsx'),
  );
  const rows = meetings.data ?? [];
  const concerns = rows.filter((m) => m.vote?.conclusion && m.vote.conclusion !== 'ABOVE_HALF');

  return (
    <Card
      size="small"
      title="Hội nghị, kiểm phiếu (theo Kế hoạch)"
      extra={
        <Space>
          {canExport && (
            <Button
              disabled={rows.length === 0}
              loading={exportExcel.isPending}
              onClick={() => exportExcel.mutate()}
            >
              Xuất kết quả ra Excel
            </Button>
          )}
          {editable && (
            <Button type="primary" onClick={() => setEditing(null)}>
              Thêm hội nghị
            </Button>
          )}
        </Space>
      }
    >
      {concerns.length > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title={`${concerns.length} hội nghị có tỷ lệ đồng ý không vượt quá 50%, cần xem xét theo quy định.`}
        />
      )}
      <DataTable<MeetingDto>
        size="small"
        rowKey="id"
        loading={meetings.isLoading}
        dataSource={rows}
        pagination={false}
        scroll={{ x: true }}
        emptyLine="Chưa có hội nghị. Thêm các hội nghị theo Kế hoạch."
        columns={[
          { title: 'Hội nghị', dataIndex: 'typeName', minWidth: 200 },
          { title: 'Thời gian', render: (_, m) => heldText(m.heldAt) },
          { title: 'Địa điểm', dataIndex: 'location' },
          {
            title: 'Có mặt / triệu tập',
            render: (_, m) => (m.vote ? `${m.vote.present} / ${m.vote.summoned}` : ''),
          },
          { title: 'Đồng ý', render: (_, m) => m.vote?.agree ?? '' },
          {
            title: 'Tỷ lệ',
            render: (_, m) => (m.vote ? formatRatio(agreeRatio(m.vote, m.ratioBase)) : ''),
          },
          { title: 'Kết luận', render: (_, m) => <ConclusionTag meeting={m} /> },
          {
            title: '',
            render: (_, m) =>
              editable && (
                <Flex align="center">
                  <Button type="link" size="small" onClick={() => setVoting(m)}>
                    Số liệu phiếu
                  </Button>
                  <Button
                    type="link"
                    size="small"
                    disabled={!hasTemplate}
                    onClick={() => onCreateDocument(m.id)}
                  >
                    Tạo biên bản
                  </Button>
                  <RowMenu
                    subject={m.typeName}
                    actions={[
                      { key: 'edit', label: 'Sửa', onClick: () => setEditing(m) },
                      {
                        key: 'delete',
                        label: 'Xoá',
                        danger: true,
                        confirm: 'Xoá hội nghị này?',
                        onClick: () => remove.mutate(m.id),
                      },
                    ]}
                  />
                </Flex>
              ),
          },
        ]}
      />
      {editing !== undefined && (
        <MeetingModal caseId={caseId} meeting={editing} onClose={() => setEditing(undefined)} />
      )}
      {voting && <VoteModal meeting={voting} onClose={() => setVoting(undefined)} />}
    </Card>
  );
}
