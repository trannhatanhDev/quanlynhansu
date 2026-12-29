import {
  formatVietnameseDate,
  type AppointmentDto,
  type DocumentDto,
  type DocumentFormDto,
  type PersonDetail,
  type TemplateDto,
  type TemplateField,
  RATINGS,
  RATING_LABELS,
  RATING_SLOTS,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Descriptions,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Spin,
  type FormInstance,
} from 'antd';
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { useCan, useSave } from '../../api/hooks';
import { DateField, QualificationInput } from '../../components/fields';
import { useMeetings } from '../reappointment/MeetingsCard';
import { DataTable } from '../../components/DataTable';
import { DocumentEditor } from './DocumentEditor';

type Values = Record<string, string | number | null | undefined>;

const appointmentLabel = (a: AppointmentDto) =>
  `${a.positionName} – ${a.unitName} (đến ${formatVietnameseDate(a.endDate)})`;

const toStrings = (values: Values) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v == null ? '' : String(v)]));

function FieldInput({ field, ...props }: { field: TemplateField; id?: string }) {
  // Học hàm, học vị: gợi ý theo danh mục, được tự nhập.
  if (field.known && field.name === 'trinh_do') return <QualificationInput {...props} />;
  if (field.known && field.name === 'ong_ba') {
    return <Select {...props} options={['Ông', 'Bà'].map((value) => ({ value, label: value }))} />;
  }
  if (field.type === 'date') return <DateField {...props} />;
  if (field.type === 'number') return <InputNumber {...props} style={{ width: '100%' }} />;
  return <Input {...props} />;
}

/** Thay "{nam_3}" trong nhãn bằng năm đang chọn. */
const labelOf = (field: TemplateField, values: Record<string, string>) =>
  field.label.replace(/\{(nam_\d)\}/g, (_, name: string) => values[name] || '…');

/** Ba năm đánh giá: đổi năm thì xếp loại lấy lại theo hồ sơ của năm đó. */
function RatingRows({
  slots,
  form,
  ratings,
}: {
  slots: readonly (typeof RATING_SLOTS)[number][];
  form: FormInstance<Values>;
  ratings: PersonDetail['ratings'];
}) {
  return (
    <Form.Item label="Kết quả đánh giá, xếp loại 3 năm">
      {slots.map((slot) => (
        <Flex key={slot.year} gap={8} style={{ marginBottom: 8 }}>
          <Form.Item name={slot.year} noStyle>
            <Input
              aria-label={`Năm đánh giá ${4 - slot.offset}`}
              addonBefore="Năm"
              maxLength={4}
              inputMode="numeric"
              style={{ width: 160, flex: 'none' }}
              onChange={(e) => {
                const found = ratings.find((r) => String(r.year) === e.target.value);
                form.setFieldValue(slot.rating, found ? RATING_LABELS[found.rating] : undefined);
              }}
            />
          </Form.Item>
          <Form.Item name={slot.rating} noStyle>
            <Select
              aria-label={`Xếp loại ${4 - slot.offset}`}
              allowClear
              placeholder="Chưa có xếp loại"
              style={{ flex: 1 }}
              options={RATINGS.map((code) => ({
                value: RATING_LABELS[code],
                label: RATING_LABELS[code],
              }))}
            />
          </Form.Item>
        </Flex>
      ))}
    </Form.Item>
  );
}

/** Mẫu áp dụng cho một bước của quy trình (gồm mẫu dùng chung). */
const forStep = (t: TemplateDto, target: { stepNo: number; caseType: string }) =>
  t.active && t.caseType === target.caseType && (t.stepNo === null || t.stepNo === target.stepNo);

/** Bước có mẫu nào đã có file để tạo văn bản hay chưa; undefined khi chưa tải xong. */
export function useStepHasTemplate(stepNo: number, caseType: string): boolean | undefined {
  const templates = useQuery({
    queryKey: ['templates'],
    queryFn: () => api.get<TemplateDto[]>('/templates'),
  });
  return templates.data?.some((t) => forStep(t, { stepNo, caseType }) && !!t.current);
}

/** Các trường thường để trống tới khi văn bản được cấp số, ký. */
const BLANK_UNTIL_ISSUED = new Set(['so_van_ban', 'ky_hieu_van_ban', 'ngay_ky', 'ngay_thang_ky']);

export function CreateDocumentModal({
  person,
  onClose,
  caseTarget,
  initialMeetingId,
}: {
  person: PersonDetail;
  onClose: () => void;
  /** Hội nghị chọn sẵn khi tạo biên bản từ dòng hội nghị. */
  initialMeetingId?: number;
  /** Tạo từ một bước quy trình: cố định lần bổ nhiệm, chỉ liệt kê mẫu của bước. */
  caseTarget?: {
    caseId: number;
    stepNo: number;
    appointmentId: number;
    caseType: 'REAPPOINT' | 'NEW';
  };
}) {
  const [form] = Form.useForm<Values>();
  const [appointmentId, setAppointmentId] = useState(
    caseTarget?.appointmentId ?? person.appointments.find((a) => a.status === 'ACTIVE')?.id,
  );
  const [templateId, setTemplateId] = useState<number>();
  const [meetingId, setMeetingId] = useState(initialMeetingId);
  const meetings = useMeetings(caseTarget?.caseId ?? 0);
  // Khác null: đang ở bước xem lại.
  const [review, setReview] = useState<Record<string, string> | null>(null);

  const templates = useQuery({
    queryKey: ['templates'],
    queryFn: () => api.get<TemplateDto[]>('/templates'),
  });
  const draft = useQuery({
    queryKey: ['document-form', appointmentId, templateId, caseTarget, meetingId],
    queryFn: () =>
      api.get<DocumentFormDto>(
        `/documents/form?appointmentId=${appointmentId}&templateId=${templateId}${
          caseTarget ? `&caseId=${caseTarget.caseId}&stepNo=${caseTarget.stepNo}` : ''
        }${meetingId ? `&meetingId=${meetingId}` : ''}`,
      ),
    enabled: !!appointmentId && !!templateId,
    staleTime: 0,
    gcTime: 0,
  });

  const create = useSave(
    (values: Record<string, string>) =>
      api.post<{ id: number }>('/documents', {
        appointmentId,
        templateId,
        values,
        caseId: caseTarget?.caseId,
        stepNo: caseTarget?.stepNo,
        meetingId: draft.data?.needsMeeting ? meetingId : undefined,
      }),
    { success: 'Đã tạo văn bản.', invalidate: ['documents', 'reappointment'], onDone: onClose },
  );

  const fields = draft.data?.fields.filter((f) => f.list === null) ?? [];
  const needsMeeting = !!draft.data?.needsMeeting;
  // Cặp (năm, xếp loại) mà mẫu dùng đủ cả hai.
  const names = new Set(fields.map((f) => f.name));
  const slots = RATING_SLOTS.filter((s) => names.has(s.year) && names.has(s.rating));
  const inSlots = new Set<string>(slots.flatMap((s) => [s.year, s.rating]));
  const firstRatingField = fields.find((f) => inSlots.has(f.name))?.name;
  const missingMeeting = needsMeeting && !meetingId;
  // Trường không bắt buộc còn trống: vẫn xuất được nhưng phải nhắc, câu văn sẽ bị hụt.
  const blanks = review
    ? fields.filter((f) => !review[f.name]?.trim() && !BLANK_UNTIL_ISSUED.has(f.name))
    : [];

  return (
    <Modal
      keyboard={false}
      title={review ? 'Xem lại trước khi xuất' : 'Tạo văn bản'}
      open
      width={760}
      // Form dài: đặt sát mép trên (cách 10px) để thấy được nhiều ô hơn.
      style={{ top: 10 }}
      onCancel={onClose}
      footer={
        review
          ? [
              <Button key="back" onClick={() => setReview(null)}>
                Quay lại sửa
              </Button>,
              <Button
                key="create"
                type="primary"
                loading={create.isPending}
                onClick={() => create.mutate(review)}
              >
                Xuất {draft.data?.format === 'XLSX' ? 'Excel' : 'Word'}
              </Button>,
            ]
          : [
              <Button key="close" onClick={onClose}>
                Đóng
              </Button>,
              <Button
                key="next"
                type="primary"
                disabled={!draft.data || missingMeeting}
                onClick={() => form.submit()}
              >
                Xem lại
              </Button>,
            ]
      }
    >
      {review && blanks.length > 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title={`Còn ${blanks.length} trường để trống, chỗ đó trong văn bản sẽ không có chữ`}
          description={blanks.map((f) => labelOf(f, review)).join('; ')}
        />
      )}
      {review ? (
        <Descriptions
          column={1}
          size="small"
          bordered
          items={fields.map((f) => ({
            key: f.name,
            label: labelOf(f, review),
            children:
              f.type === 'date'
                ? formatVietnameseDate(review[f.name]) || '(để trống)'
                : review[f.name] || '(để trống)',
          }))}
        />
      ) : null}

      <div style={{ display: review ? 'none' : undefined }}>
        <Form layout="vertical">
          <Form.Item label="Lần bổ nhiệm">
            <Select
              aria-label="Lần bổ nhiệm"
              disabled={!!caseTarget}
              value={appointmentId}
              onChange={setAppointmentId}
              options={
                caseTarget?.caseType === 'NEW' &&
                !person.appointments.some((a) => a.id === appointmentId)
                  ? [{ value: caseTarget.appointmentId, label: 'Hồ sơ bổ nhiệm mới' }]
                  : person.appointments.map((a) => ({ value: a.id, label: appointmentLabel(a) }))
              }
            />
          </Form.Item>
          <Form.Item label="Mẫu văn bản">
            <Select
              aria-label="Mẫu văn bản"
              placeholder="Chọn mẫu"
              loading={templates.isLoading}
              value={templateId}
              onChange={setTemplateId}
              options={templates.data
                ?.filter((t) => (caseTarget ? forStep(t, caseTarget) : t.active))
                .map((t) => ({
                  value: t.id,
                  label: `${t.code} – ${t.name}${t.current ? '' : ' (chưa có file mẫu)'}`,
                  disabled: !t.current,
                }))}
            />
          </Form.Item>
        </Form>

        {draft.error && <Alert type="error" showIcon title={draft.error.message} />}
        {needsMeeting && (
          <Form layout="vertical">
            <Form.Item label="Hội nghị" required>
              <Select
                aria-label="Hội nghị"
                placeholder="Chọn hội nghị mà văn bản nói tới"
                value={meetingId}
                onChange={setMeetingId}
                options={(meetings.data ?? []).map((m) => ({
                  value: m.id,
                  label: `${m.typeName}${m.heldAt ? ` – ${formatVietnameseDate(m.heldAt.slice(0, 10))}` : ''}`,
                }))}
              />
            </Form.Item>
          </Form>
        )}
        {draft.data && !missingMeeting && (
          <Form
            key={`${appointmentId}-${templateId}-${meetingId ?? ''}`}
            form={form}
            layout="vertical"
            initialValues={Object.fromEntries(
              Object.entries(draft.data.values).map(([k, v]) => [k, v || undefined]),
            )}
            onFinish={(values) => setReview(toStrings(values))}
          >
            {fields.map((f) => {
              // Ô năm và ô xếp loại của năm đó nằm chung một dòng.
              if (f.name === firstRatingField) {
                return (
                  <RatingRows key="ratings" slots={slots} form={form} ratings={person.ratings} />
                );
              }
              if (inSlots.has(f.name)) return null;
              return (
                <Form.Item
                  key={f.name}
                  name={f.name}
                  label={labelOf(f, draft.data.values)}
                  rules={f.required ? [{ required: true, message: 'Bắt buộc nhập' }] : []}
                >
                  <FieldInput field={f} />
                </Form.Item>
              );
            })}
          </Form>
        )}
      </div>
    </Modal>
  );
}

function PdfPreview({ doc, onClose }: { doc: DocumentDto; onClose: () => void }) {
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let objectUrl: string | undefined;
    let cancelled = false;
    api
      .blob(`/documents/${doc.id}/pdf?inline=1`)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [doc.id]);
  return (
    <Modal
      keyboard={false}
      title={`Xem trước PDF/A: ${doc.templateCode}`}
      open
      width="min(1000px, 95vw)"
      footer={null}
      onCancel={onClose}
    >
      {error && <Alert type="error" showIcon title={error} />}
      {!url && !error && (
        <Flex justify="center" style={{ padding: 48 }}>
          <Spin />
        </Flex>
      )}
      {url && (
        <iframe
          title="Xem trước PDF/A"
          src={`${url}#view=FitH`}
          style={{ width: '100%', height: '75vh', border: 0 }}
        />
      )}
    </Modal>
  );
}

/** Danh sách văn bản đã tạo, kèm tải bản gốc, chuyển và tải PDF/A. */
export function DocumentTable({
  documents,
  loading,
  canConvert,
}: {
  documents: DocumentDto[] | undefined;
  loading: boolean;
  /** Người dùng được chuyển PDF/A văn bản này (có quyền sửa hồ sơ). */
  canConvert: boolean;
}) {
  const can = useCan();
  const [previewing, setPreviewing] = useState<DocumentDto>();
  const [editing, setEditing] = useState<DocumentDto>();
  const download = useSave((d: DocumentDto) => api.download(`/documents/${d.id}/file`, d.fileName));
  const downloadPdf = useSave((d: DocumentDto) =>
    api.download(`/documents/${d.id}/pdf`, d.fileName.replace(/\.[^.]+$/, '.pdf')),
  );
  const convert = useSave((d: DocumentDto) => api.post(`/documents/${d.id}/pdf`), {
    success: 'Đã chuyển sang PDF/A.',
    invalidate: ['documents'],
  });

  return (
    <>
      <DataTable<DocumentDto>
        size="small"
        rowKey="id"
        loading={loading}
        emptyLine="Chưa có văn bản"
        dataSource={documents}
        scroll={{ x: true }}
        pagination={{ pageSize: 10, hideOnSinglePage: true }}
        columns={[
          { title: 'Mẫu', render: (_, d) => `${d.templateCode} (v${d.version})` },
          { title: 'Tên mẫu', dataIndex: 'templateName', minWidth: 200 },
          { title: 'Số văn bản', dataIndex: 'number' },
          { title: 'Ký hiệu', dataIndex: 'symbol' },
          { title: 'Ngày ký', dataIndex: 'date', render: formatVietnameseDate },
          { title: 'Người tạo', dataIndex: 'createdBy' },
          {
            title: 'Thời điểm',
            dataIndex: 'createdAt',
            render: (value: string) => new Date(value).toLocaleString('vi-VN'),
          },
          {
            title: 'Bản Word, Excel',
            render: (_, d) => (
              <Flex gap={4}>
                {canConvert && can('reappointment:process') && d.fileName.endsWith('.docx') && (
                  <Button type="link" size="small" onClick={() => setEditing(d)}>
                    Soạn thảo
                  </Button>
                )}
                {can('file:export') && (
                  <Button
                    type="link"
                    size="small"
                    loading={download.isPending && download.variables?.id === d.id}
                    onClick={() => download.mutate(d)}
                  >
                    Tải về
                  </Button>
                )}
              </Flex>
            ),
          },
          {
            title: 'PDF/A (trình ký số)',
            render: (_, d) =>
              d.hasPdf ? (
                <Flex gap={4}>
                  <Button type="link" size="small" onClick={() => setPreviewing(d)}>
                    Xem trước
                  </Button>
                  {can('file:export') && (
                    <Button
                      type="link"
                      size="small"
                      loading={downloadPdf.isPending && downloadPdf.variables?.id === d.id}
                      onClick={() => downloadPdf.mutate(d)}
                    >
                      Tải PDF/A
                    </Button>
                  )}
                </Flex>
              ) : (
                canConvert &&
                can('reappointment:process') && (
                  <Button
                    size="small"
                    loading={convert.isPending && convert.variables?.id === d.id}
                    onClick={() => convert.mutate(d)}
                  >
                    Chuyển PDF/A
                  </Button>
                )
              ),
          },
        ]}
      />
      {editing && <DocumentEditor doc={editing} onClose={() => setEditing(undefined)} />}
      {previewing && <PdfPreview doc={previewing} onClose={() => setPreviewing(undefined)} />}
    </>
  );
}

/** Văn bản đã tạo của hồ sơ. Việc tạo văn bản đi chỉ thực hiện trong các bước của quy trình. */
export function DocumentsPanel({ person, editable }: { person: PersonDetail; editable: boolean }) {
  const { data, isLoading } = useQuery({
    queryKey: ['documents', person.id],
    queryFn: () => api.get<DocumentDto[]>(`/documents?personId=${person.id}`),
  });

  return <DocumentTable documents={data} loading={isLoading} canConvert={editable} />;
}
