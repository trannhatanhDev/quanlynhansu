import {
  DECISION_STEP,
  LAST_AVAILABLE_STEP,
  MAX_UPLOAD_BYTES,
  REAPPOINT_STEPS,
  stepOffset,
  stepsOf,
  STEP_STATUS_LABELS,
  UPLOAD_EXTENSIONS,
  suggestTermEnd,
  formatVietnameseDate,
  type CaseDto,
  type CaseStepDto,
  type DocumentDto,
  type PersonDetail,
  type StepPartCode,
  type ReappointmentDetail,
  type StepFileDto,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
  type FormInstance,
} from 'antd';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { FileViewer, canView } from '../../components/FileViewer';
import { api } from '../../api/client';
import { useCan, useDefaultTermYears, useMe, useSave } from '../../api/hooks';
import { DateField } from '../../components/fields';
import { useUnsaved } from '../../components/unsaved';
import { Icon } from '../../layout/icons';
import { CreateDocumentModal, DocumentTable, useStepHasTemplate } from '../persons/DocumentsPanel';
import { HoldingPicker } from './HoldingPicker';
import { MeetingsCard } from './MeetingsCard';
import { ReasonModal } from './ReasonModal';
import { DataTable } from '../../components/DataTable';

/** Một phần việc của bước: số thứ tự ở cột trái nối với phần kế tiếp bằng đường dọc. */
function Section({
  n,
  done,
  skipped,
  last,
  children,
}: {
  n: number;
  /** Người xử lý đã tick Hoàn thành: hiện dấu tick xanh thay cho số. */
  done?: boolean;
  /** Đã chọn Bỏ qua: số trên nền xám. */
  skipped?: boolean;
  last?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div style={{ display: 'flex', gap: 14 }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <span
          style={{
            width: 28,
            height: 28,
            borderRadius: '50%',
            background: done ? '#17a679' : skipped ? '#6b7489' : '#316aff',
            color: '#fff',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flex: 'none',
          }}
        >
          {done ? <Icon name="check" size={18} /> : n}
        </span>
        {!last && <span style={{ flex: 1, width: 2, background: '#dfe3ec', margin: '4px 0' }} />}
      </div>
      <div style={{ flex: 1, minWidth: 0, paddingBottom: last ? 0 : 20 }}>{children}</div>
    </div>
  );
}

/** Ô có giá trị điền sẵn: mờ, không sửa được cho đến khi bấm biểu tượng sửa ngay tại ô. */
function LockedInput({
  value,
  onChange,
  disabled,
  defaultValue,
}: {
  value?: string;
  defaultValue: string;
  onChange?: (v: string) => void;
  disabled?: boolean;
}) {
  const [clicked, setClicked] = useState(false);
  // Đã có ký hiệu khác mặc định (bấm Sửa dòng đã lưu) thì mở sẵn.
  const unlocked = clicked || (!!value && value !== defaultValue);
  return (
    <Input
      maxLength={64}
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
      readOnly={!unlocked}
      disabled={disabled}
      style={unlocked ? undefined : { color: '#8c94a8', background: '#f5f6fa' }}
      autoFocus={unlocked}
      suffix={
        !unlocked && !disabled ? (
          <Tooltip title="Sửa ký hiệu">
            <Button
              type="text"
              size="small"
              aria-label="Sửa ký hiệu"
              icon={<Icon name="edit" size={16} />}
              onClick={() => setClicked(true)}
            />
          </Tooltip>
        ) : undefined
      }
    />
  );
}

/** Checkbox Hoàn thành / Bỏ qua của một mục con; bỏ qua bắt buộc ghi lý do, mọi thay đổi đều vào nhật ký. */
function PartToggle({
  base,
  step,
  part,
  hasData,
  disabled,
}: {
  base: string;
  step: CaseStepDto;
  part: StepPartCode;
  /** Đã nhập hoặc tải lên nhưng chưa tick thì nhắc, không coi là xong. */
  hasData: boolean;
  disabled: boolean;
}) {
  const current = step.parts[part];
  const [skipping, setSkipping] = useState(false);
  const save = useSave(
    (body: { state: 'DONE' | 'SKIPPED' | null; note?: string }) =>
      api.put(`${base}/parts/${part}`, body),
    { success: 'Đã ghi nhận.', invalidate: INVALIDATE, onDone: () => setSkipping(false) },
  );
  return (
    <Flex gap={12} align="center" wrap>
      {!current && hasData && <Tag color="blue">Đã có dữ liệu</Tag>}
      {current && (
        <Tooltip
          title={`${current.by ?? ''} lúc ${new Date(current.at).toLocaleString('vi-VN')}${
            current.note ? `. Lý do: ${current.note}` : ''
          }`}
        >
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {current.by}
          </Typography.Text>
        </Tooltip>
      )}
      <Checkbox
        checked={current?.state === 'DONE'}
        disabled={disabled || save.isPending}
        onChange={(e) => save.mutate({ state: e.target.checked ? 'DONE' : null })}
      >
        Hoàn thành
      </Checkbox>
      <Checkbox
        checked={current?.state === 'SKIPPED'}
        disabled={disabled || save.isPending}
        onChange={(e) => (e.target.checked ? setSkipping(true) : save.mutate({ state: null }))}
      >
        Bỏ qua
      </Checkbox>
      {skipping && (
        <ReasonModal
          title="Bỏ qua, không xử lý mục này"
          loading={save.isPending}
          onCancel={() => setSkipping(false)}
          onSubmit={(note) => save.mutate({ state: 'SKIPPED', note })}
        />
      )}
    </Flex>
  );
}

const INVALIDATE = ['reappointment', 'reappointments', 'documents', 'new-cases'];

/** Chạy việc tiếp theo ngay, hoặc hỏi trước nếu bước còn dữ liệu chưa lưu. */
export type StepGuard = (proceed: () => void) => void;

type FormValues = Record<string, unknown>;

/** So giá trị các ô với bản đã lưu; ô trống, null và chưa nhập là như nhau. */
const differs = (values: FormValues, saved: object) =>
  Object.entries(values).some(([k, v]) => (v ?? '') !== ((saved as FormValues)[k] ?? ''));

export function StepPanel({
  detail,
  caseData,
  step,
  readOnly,
  guardRef,
  onNavigate,
}: {
  detail: ReappointmentDetail;
  caseData: CaseDto;
  step: CaseStepDto;
  readOnly: boolean;
  guardRef?: Ref<StepGuard>;
  /** Chuyển sang xem bước khác; không truyền thì không hiện thanh chuyển bước. */
  onNavigate?: (stepNo: number) => void;
}) {
  const can = useCan();
  const definition = REAPPOINT_STEPS[step.stepNo - 1]!;
  // Số bước hiển thị: bổ nhiệm mới đánh số từ 1.
  const offset = stepOffset(caseData.type);
  const shownNo = step.stepNo - offset;
  const total = stepsOf(caseData.type).length;
  const base = `/reappointments/cases/${caseData.id}/steps/${step.stepNo}`;
  // Quy trình đã hoàn thành vẫn bổ sung được hồ sơ của các bước.
  const closed = caseData.status === 'COMPLETED';
  const open = !readOnly && (caseData.status === 'IN_PROGRESS' || closed) && detail.inEditScope;
  const available = step.stepNo <= LAST_AVAILABLE_STEP;
  // Minh chứng tải thêm được cả khi bước đã tick Hoàn thành.
  const attachable = open && available && can('reappointment:process');
  const editable = attachable && step.status !== 'COMPLETED';
  const me = useMe();
  const defaultYears = useDefaultTermYears();
  // Bước 8 đã hoàn thành đã tạo lần bổ nhiệm mới: chỉ quản trị viên mở lại (hoàn tác lần bổ nhiệm đó).
  const adminReopen =
    step.stepNo === DECISION_STEP &&
    caseData.status === 'COMPLETED' &&
    step.status === 'COMPLETED' &&
    me.data?.roleCode === 'ADMIN';
  const canReopen =
    adminReopen ||
    (open &&
      !(closed && step.stepNo === DECISION_STEP) &&
      step.status === 'COMPLETED' &&
      can('reappointment:reopen'));

  const [confirming, setConfirming] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [creating, setCreating] = useState(false);
  const hasTemplate = useStepHasTemplate(step.stepNo, caseData.type);
  // Tạo biên bản cho một hội nghị (bước 5).
  const [meetingId, setMeetingId] = useState<number>();
  const goNext = useRef(false);

  const [inputForm] = Form.useForm();
  // Đổi khóa sau khi lưu để ô ký hiệu điền sẵn khóa lại.
  const [inputKey, setInputKey] = useState(0);
  const defaultSymbol = definition.defaultSymbol;
  const saveInput = useSave((values: object) => api.put(`${base}/input`, values), {
    success: 'Đã lưu văn bản đầu vào.',
    invalidate: INVALIDATE,
    // Dữ liệu đã lưu hiện ở dòng bên dưới nên xoá các ô để nhập tiếp.
    onDone: () => {
      inputForm.resetFields();
      setInputKey((k) => k + 1);
    },
  });
  const outputForm = useRef<FormInstance>(null);
  const termForm = useRef<FormInstance>(null);
  const issue = useSave((values: object) => api.put(`${base}/output`, values), {
    success: 'Đã ghi nhận phát hành.',
    invalidate: INVALIDATE,
  });
  const saveTerm = useSave(
    (values: object) => api.put(`/reappointments/cases/${caseData.id}/new-term`, values),
    { success: 'Đã lưu nhiệm kỳ mới.', invalidate: INVALIDATE },
  );
  const upload = useSave(
    (files: File[]) => {
      const body = new FormData();
      for (const file of files) body.append('files', file);
      return api.post(`${base}/files`, body);
    },
    { success: 'Đã tải lên.', invalidate: INVALIDATE },
  );
  const uploadInput = useSave(
    (file: File) => {
      const body = new FormData();
      body.append('files', file);
      return api.post(`${base}/input/file`, body);
    },
    { success: 'Đã tải lên bản đã ký.', invalidate: INVALIDATE },
  );
  const deleteInput = useSave(() => api.delete(`${base}/input`), {
    success: 'Đã xoá văn bản đầu vào.',
    invalidate: INVALIDATE,
  });
  const removeInput = useSave(() => api.delete(`${base}/input/file`), {
    success: 'Đã xoá file.',
    invalidate: INVALIDATE,
  });
  const remove = useSave((id: number) => api.delete(`/reappointments/files/${id}`), {
    success: 'Đã xoá file.',
    invalidate: INVALIDATE,
  });
  const [viewing, setViewing] = useState<{ url: string; name: string }>();
  const download = useSave((f: StepFileDto) =>
    api.download(`/reappointments/files/${f.id}`, f.originalName),
  );
  const complete = useSave(
    (confirmation: {
      confirm: boolean;
      note: string;
      appointConfirm?: boolean;
      endIds?: number[];
    }) => api.post(`${base}/complete`, confirmation),
    {
      success: `Đã hoàn thành bước ${shownNo}.`,
      invalidate: INVALIDATE,
      onDone: () => {
        setConfirming(false);
        // Bấm "Sang bước" khi chưa tick: hoàn thành xong thì chuyển bước.
        if (goNext.current) onNavigate?.(step.stepNo + 1);
        goNext.current = false;
      },
    },
  );
  const reviewed = useSave(() => api.post(`${base}/reviewed`), {
    success: 'Đã đánh dấu rà soát.',
    invalidate: INVALIDATE,
  });
  const reopen = useSave((reason: string) => api.post(`${base}/reopen`, { reason }), {
    success: 'Đã mở lại bước.',
    invalidate: INVALIDATE,
    onDone: () => setReopening(false),
  });

  const documents = useQuery({
    queryKey: ['documents', 'step', caseData.id, step.stepNo],
    queryFn: () => api.get<DocumentDto[]>(`/documents?caseId=${caseData.id}&stepNo=${step.stepNo}`),
  });

  const person = useQuery({
    queryKey: ['person', String(detail.personId)],
    queryFn: () => api.get<PersonDetail>(`/persons/${detail.personId}`),
    enabled: creating,
  });

  const hasPrev = shownNo > 1;
  const hasNext = step.stepNo < REAPPOINT_STEPS.length;
  const completed = step.status === 'COMPLETED';
  // Đã phát hành, có minh chứng, cấp trên không từ chối: sang bước sau sẽ tự tick Hoàn thành.
  const ready =
    editable &&
    step.status === 'ISSUED' &&
    step.files.length > 0 &&
    step.input.result !== 'DISAGREE';
  const nextHint = !hasNext
    ? ''
    : `${ready ? 'Tick Hoàn thành bước này, sang ' : ''}Bước ${shownNo + 1}: ${REAPPOINT_STEPS[step.stepNo]!.name}`;

  // Ký hiệu và kết quả điền sẵn không tính là đã nhập.
  const inputFilled = (values: FormValues) =>
    Object.entries(values).some(
      ([k, v]) =>
        v !== undefined &&
        v !== null &&
        v !== '' &&
        !(k === 'symbol' && v === defaultSymbol) &&
        !(k === 'result' && v === 'AGREE'),
    );
  const outputInitial = definition.defaultOutputSymbol
    ? { ...step.output, symbol: step.output.symbol || definition.defaultOutputSymbol }
    : step.output;
  const termInitial = caseData.newTerm ?? { termYears: defaultYears };

  const inputDirty = () => {
    if (!editable || !definition.input) return false;
    const values = inputForm.getFieldsValue() as FormValues;
    return inputFilled(values) && differs(values, step.input);
  };
  const dirty = (form: FormInstance | null, saved: object) =>
    editable && !!form && differs(form.getFieldsValue() as FormValues, saved);
  const outputDirty = () => dirty(outputForm.current, outputInitial);
  const termDirty = () => dirty(termForm.current, termInitial);

  const guard = useUnsaved({
    pending: () => [
      ...(inputDirty() ? [`Bước ${shownNo}: văn bản đầu vào`] : []),
      ...(outputDirty()
        ? [
            `Bước ${shownNo}: số, ngày văn bản ban hành${
              step.output.date ? '' : ' (lưu sẽ đánh dấu đã phát hành)'
            }`,
          ]
        : []),
      ...(termDirty() ? [`Bước ${shownNo}: nhiệm kỳ mới`] : []),
    ],
    save: async () => {
      // Kiểm tra mọi ô trước để không lưu dở dang một phần.
      const input = inputDirty() ? ((await inputForm.validateFields()) as object) : null;
      const output = outputDirty()
        ? ((await outputForm.current!.validateFields()) as object)
        : null;
      const term = termDirty() ? ((await termForm.current!.validateFields()) as object) : null;
      if (input) await saveInput.mutateAsync(input);
      if (output) await issue.mutateAsync(output);
      if (term) await saveTerm.mutateAsync(term);
    },
    discard: () => {
      if (definition.input) inputForm.resetFields();
      outputForm.current?.resetFields();
      termForm.current?.resetFields();
    },
  });
  useImperativeHandle(guardRef, () => guard, [guard]);

  const goToNext = () => {
    if (ready) {
      goNext.current = true;
      tick();
    } else onNavigate?.(step.stepNo + 1);
  };

  const tick = () => {
    if (step.stepNo === DECISION_STEP || step.warnings.length) setConfirming(true);
    else complete.mutate({ confirm: false, note: '' });
  };

  // Hoàn thành sẽ khoá các ô của bước nên hỏi trước; sau khi lưu phải dùng dữ liệu mới nhất.
  const actions = useRef({ goToNext, tick });
  useEffect(() => {
    actions.current = { goToNext, tick };
  });

  let sectionNo = 0;
  const next = () => ++sectionNo;
  const partState = (part: StepPartCode) => ({
    done: step.parts[part]?.state === 'DONE',
    skipped: step.parts[part]?.state === 'SKIPPED',
  });

  return (
    <Flex vertical gap={16}>
      <Flex gap={8} align="center" wrap>
        <Typography.Title level={4} style={{ margin: 0 }}>
          Bước {shownNo}: {definition.name}
        </Typography.Title>
        <Tag color={step.status === 'COMPLETED' ? 'green' : undefined}>
          {STEP_STATUS_LABELS[step.status]}
        </Tag>
        {step.needsReview && <Tag color="red">Cần rà soát</Tag>}
        {completed && step.files.length === 0 && <Tag color="orange">Thiếu minh chứng</Tag>}
      </Flex>

      {!available && (
        <Alert type="info" showIcon title="Bước này sẽ được xây dựng ở giai đoạn P4, P5." />
      )}
      {step.doneBy && step.doneAt && (
        <Typography.Text type="secondary">
          {step.doneBy} tick Hoàn thành lúc {new Date(step.doneAt).toLocaleString('vi-VN')}
        </Typography.Text>
      )}
      {step.note && <Alert type="warning" showIcon title={step.note} />}

      <div>
        {definition.input && (
          <Section n={next()} {...partState('INPUT')}>
            <Card
              size="small"
              title={`Văn bản đầu vào: ${definition.input}`}
              extra={
                <PartToggle
                  base={base}
                  step={step}
                  part="INPUT"
                  hasData={!!(step.input.number || step.input.date || step.inputFile)}
                  disabled={!editable}
                />
              }
            >
              <Form
                form={inputForm}
                key={inputKey}
                name="step-input"
                layout="inline"
                initialValues={{
                  ...(defaultSymbol && { symbol: defaultSymbol }),
                  // Mặc định Đồng ý; chuyên viên đổi nếu cấp trên không đồng ý.
                  ...(definition.hasResult && { result: 'AGREE' }),
                }}
                disabled={!editable}
                onFinish={(values) => {
                  if (inputFilled(values as FormValues)) saveInput.mutate(values);
                }}
                style={{ rowGap: 8 }}
              >
                <Form.Item name="number" label="Số văn bản đến">
                  <Input maxLength={64} />
                </Form.Item>
                <Form.Item name="symbol" label="Ký hiệu văn bản">
                  {defaultSymbol ? (
                    <LockedInput disabled={!editable} key={inputKey} defaultValue={defaultSymbol} />
                  ) : (
                    <Input maxLength={64} />
                  )}
                </Form.Item>
                <Form.Item name="date" label="Ngày văn bản đến">
                  <DateField />
                </Form.Item>
                {definition.hasResult && (
                  <Form.Item name="result" label="Kết quả">
                    <Radio.Group
                      options={[
                        { value: 'AGREE', label: 'Đồng ý' },
                        { value: 'DISAGREE', label: 'Không đồng ý' },
                      ]}
                    />
                  </Form.Item>
                )}
                {editable && (
                  <Button htmlType="submit" loading={saveInput.isPending}>
                    Lưu
                  </Button>
                )}
              </Form>
              {(step.input.number || step.input.date) && (
                <Table
                  size="small"
                  style={{ marginTop: 12 }}
                  rowKey="key"
                  pagination={false}
                  scroll={{ x: true }}
                  dataSource={[{ key: 'input' }]}
                  columns={[
                    { title: 'Văn bản', render: () => definition.input },
                    { title: 'Số', render: () => step.input.number },
                    { title: 'Ký hiệu', render: () => step.input.symbol },
                    {
                      title: 'Ngày',
                      render: () => step.input.date && formatVietnameseDate(step.input.date),
                    },
                    ...(definition.hasResult
                      ? [
                          {
                            title: 'Kết quả',
                            render: () =>
                              step.input.result === 'AGREE'
                                ? 'Đồng ý'
                                : step.input.result === 'DISAGREE'
                                  ? 'Không đồng ý'
                                  : '',
                          },
                        ]
                      : []),
                    {
                      title: 'Bản đã ký',
                      render: () =>
                        step.inputFile ? (
                          <Flex gap={4} align="center" wrap>
                            <span>{step.inputFile.originalName}</span>
                            {can('file:export') && canView(step.inputFile.originalName) && (
                              <Button
                                type="link"
                                size="small"
                                onClick={() =>
                                  setViewing({
                                    url: `${base}/input/file`,
                                    name: step.inputFile!.originalName,
                                  })
                                }
                              >
                                Xem
                              </Button>
                            )}
                            {can('file:export') && (
                              <Button
                                type="link"
                                size="small"
                                onClick={() =>
                                  api.download(`${base}/input/file`, step.inputFile!.originalName)
                                }
                              >
                                Tải về
                              </Button>
                            )}
                            {editable && (
                              <Popconfirm
                                title="Xoá file này?"
                                onConfirm={() => removeInput.mutate()}
                              >
                                <Button type="link" size="small" danger>
                                  Xoá
                                </Button>
                              </Popconfirm>
                            )}
                          </Flex>
                        ) : (
                          <Typography.Text type="secondary">Chưa tải lên</Typography.Text>
                        ),
                    },
                    {
                      title: '',
                      render: () =>
                        editable && (
                          <Flex gap={4} wrap>
                            <Upload
                              showUploadList={false}
                              accept={UPLOAD_EXTENSIONS.map((e) => `.${e}`).join(',')}
                              beforeUpload={(file) => {
                                uploadInput.mutate(file);
                                return false;
                              }}
                            >
                              <Button type="primary" size="small" loading={uploadInput.isPending}>
                                {step.inputFile ? 'Thay file đã ký' : 'Tải file đã ký lên'}
                              </Button>
                            </Upload>
                            <Button
                              size="small"
                              onClick={() =>
                                inputForm.setFieldsValue({
                                  ...step.input,
                                  date: step.input.date ?? undefined,
                                })
                              }
                            >
                              Sửa
                            </Button>
                            <Popconfirm
                              title="Xoá văn bản đầu vào này?"
                              onConfirm={() => deleteInput.mutate()}
                            >
                              <Button size="small" danger>
                                Xoá
                              </Button>
                            </Popconfirm>
                          </Flex>
                        ),
                    },
                  ]}
                />
              )}
              {step.input.result === 'DISAGREE' && (
                <Alert
                  type="error"
                  showIcon
                  style={{ marginTop: 12 }}
                  title="Cấp trên không đồng ý. Người có quyền dừng hồ sơ chọn tạm dừng hoặc kết thúc."
                />
              )}
            </Card>
          </Section>
        )}

        {step.stepNo === 5 && (
          <Section n={next()} done={completed}>
            <MeetingsCard
              caseId={caseData.id}
              editable={editable}
              canExport={can('file:export')}
              hasTemplate={!!hasTemplate}
              onCreateDocument={(id) => {
                setMeetingId(id);
                setCreating(true);
              }}
            />
          </Section>
        )}

        {(editable || (documents.data?.length ?? 0) > 0) && (
          <Section n={next()} {...partState('DRAFT')}>
            <Card
              size="small"
              title="Soạn văn bản của bước"
              extra={
                <PartToggle
                  base={base}
                  step={step}
                  part="DRAFT"
                  hasData={(documents.data?.length ?? 0) > 0}
                  disabled={!editable}
                />
              }
            >
              {editable && (
                <Flex align="center" gap={8} wrap>
                  <Button
                    disabled={!hasTemplate}
                    onClick={() => {
                      setMeetingId(undefined);
                      setCreating(true);
                    }}
                  >
                    Tạo văn bản của bước
                  </Button>
                  {hasTemplate === false && (
                    <span className="muted">
                      Bước này chưa có mẫu văn bản. Quản trị nhập mẫu ở Quản trị → Mẫu văn bản.
                    </span>
                  )}
                </Flex>
              )}
              {(documents.data?.length ?? 0) > 0 && (
                <div style={{ marginTop: editable ? 12 : 0 }}>
                  <DocumentTable
                    documents={documents.data}
                    loading={documents.isLoading}
                    canConvert={open && detail.inEditScope}
                  />
                </div>
              )}
            </Card>
          </Section>
        )}

        {step.stepNo === DECISION_STEP && (
          <Section n={next()} done={completed}>
            <NewTermCard
              retirementDate={detail.retirementDate}
              formRef={termForm}
              save={saveTerm.mutate}
              saving={saveTerm.isPending}
              caseData={caseData}
              step={step}
              editable={editable}
            />
          </Section>
        )}

        <Section n={next()} {...partState('OUTPUT')}>
          <Card
            size="small"
            title={definition.outputTitle ?? 'Ban hành văn bản'}
            extra={
              <PartToggle
                base={base}
                step={step}
                part="OUTPUT"
                hasData={!!step.output.date}
                disabled={!editable}
              />
            }
          >
            <Form
              key={JSON.stringify(step.output)}
              ref={outputForm}
              name="step-output"
              layout="inline"
              disabled={!editable}
              initialValues={outputInitial}
              onFinish={(values) => issue.mutate(values)}
              style={{ rowGap: 8 }}
            >
              <Form.Item
                name="number"
                label="Số văn bản"
                rules={[{ required: true, message: 'Bắt buộc nhập' }]}
              >
                <Input maxLength={64} />
              </Form.Item>
              <Form.Item name="symbol" label="Ký hiệu văn bản">
                {definition.defaultOutputSymbol ? (
                  <LockedInput disabled={!editable} defaultValue={definition.defaultOutputSymbol} />
                ) : (
                  <Input maxLength={64} />
                )}
              </Form.Item>
              <Form.Item
                name="date"
                label="Ngày văn bản"
                rules={[{ required: true, message: 'Bắt buộc nhập' }]}
              >
                <DateField />
              </Form.Item>
              {editable && (
                <Button htmlType="submit" loading={issue.isPending}>
                  Đánh dấu đã phát hành
                </Button>
              )}
            </Form>
          </Card>
        </Section>

        <Section n={next()} {...partState('EVIDENCE')}>
          <Card
            size="small"
            title="Minh chứng (gồm bản đã ký)"
            extra={
              <PartToggle
                base={base}
                step={step}
                part="EVIDENCE"
                hasData={step.files.length > 0}
                disabled={!editable}
              />
            }
          >
            {attachable && (
              <Flex gap={8} align="center" wrap style={{ marginBottom: 12 }}>
                <Upload
                  multiple
                  showUploadList={false}
                  accept={UPLOAD_EXTENSIONS.map((e) => `.${e}`).join(',')}
                  beforeUpload={(file, list) => {
                    if (file === list[0]) upload.mutate(list);
                    return false;
                  }}
                >
                  <Button loading={upload.isPending}>Tải file lên</Button>
                </Upload>
                <Typography.Text type="secondary">
                  PDF, DOCX, JPG, PNG; mỗi file tối đa {MAX_UPLOAD_BYTES / 1024 / 1024} MB.
                </Typography.Text>
              </Flex>
            )}
            <DataTable<StepFileDto>
              size="small"
              rowKey="id"
              emptyLine="Chưa có file"
              dataSource={step.files}
              pagination={false}
              scroll={{ x: true }}
              columns={[
                { title: 'Tên file', dataIndex: 'originalName' },
                { title: 'Người tải lên', dataIndex: 'uploadedBy' },
                {
                  title: 'Thời điểm',
                  dataIndex: 'createdAt',
                  render: (value: string) => new Date(value).toLocaleString('vi-VN'),
                },
                {
                  title: '',
                  render: (_, file) => (
                    <Flex gap={4}>
                      {can('file:export') && canView(file.originalName) && (
                        <Button
                          type="link"
                          size="small"
                          onClick={() =>
                            setViewing({
                              url: `/reappointments/files/${file.id}`,
                              name: file.originalName,
                            })
                          }
                        >
                          Xem
                        </Button>
                      )}
                      {can('file:export') && (
                        <Button type="link" size="small" onClick={() => download.mutate(file)}>
                          Tải về
                        </Button>
                      )}
                      {editable && (
                        <Popconfirm title="Xoá file này?" onConfirm={() => remove.mutate(file.id)}>
                          <Button type="link" size="small" danger>
                            Xoá
                          </Button>
                        </Popconfirm>
                      )}
                    </Flex>
                  ),
                },
              ]}
            />
          </Card>
        </Section>

        <Section n={next()} done={completed} last>
          <Flex gap={12} align="center" wrap>
            <Checkbox
              checked={step.status === 'COMPLETED'}
              disabled={!editable || step.input.result === 'DISAGREE'}
              onChange={() => {
                goNext.current = false;
                guard(() => actions.current.tick());
              }}
            >
              Hoàn thành
            </Checkbox>
            <Typography.Text type="secondary">Căn cứ để tick: {definition.basis}.</Typography.Text>
            {attachable && step.files.length === 0 && (
              <Typography.Text type="warning">
                Chưa có file minh chứng, có thể bổ sung sau.
              </Typography.Text>
            )}
            {canReopen && (
              <Button danger onClick={() => setReopening(true)}>
                Mở lại bước
              </Button>
            )}
            {open && !closed && step.needsReview && completed && (
              <Button onClick={() => reviewed.mutate(undefined)}>Đã rà soát</Button>
            )}
          </Flex>
        </Section>
      </div>

      {confirming && step.stepNo === DECISION_STEP && (
        <DecisionModal
          detail={detail}
          caseData={caseData}
          step={step}
          loading={complete.isPending}
          onCancel={() => setConfirming(false)}
          onConfirm={(note, endIds) =>
            complete.mutate({
              confirm: step.warnings.length > 0,
              note,
              appointConfirm: true,
              endIds,
            })
          }
        />
      )}
      {confirming && step.stepNo !== DECISION_STEP && (
        <ConfirmModal
          warnings={step.warnings}
          loading={complete.isPending}
          onCancel={() => {
            goNext.current = false;
            setConfirming(false);
          }}
          onConfirm={(note) => complete.mutate({ confirm: true, note })}
        />
      )}
      {reopening && (
        <ReasonModal
          title={`Mở lại bước ${shownNo}`}
          loading={reopen.isPending}
          onCancel={() => setReopening(false)}
          onSubmit={(reason) => reopen.mutate(reason)}
        />
      )}
      {viewing && (
        <FileViewer url={viewing.url} name={viewing.name} onClose={() => setViewing(undefined)} />
      )}
      {creating && person.data && (
        <CreateDocumentModal
          person={person.data}
          onClose={() => setCreating(false)}
          initialMeetingId={meetingId}
          caseTarget={{
            caseId: caseData.id,
            stepNo: step.stepNo,
            appointmentId: caseData.appointmentId,
            caseType: caseData.type,
          }}
        />
      )}
      {onNavigate && (
        <>
          {/* Chừa chỗ để thanh cố định ở đáy không che nội dung. */}
          <div style={{ height: 56 }} />
          <Flex
            justify="space-between"
            align="center"
            gap={12}
            style={{
              position: 'fixed',
              bottom: 0,
              right: 0,
              left: 'var(--sider-width, 0px)',
              zIndex: 12,
              padding: '10px 24px',
              background: '#fff',
              borderTop: '1px solid #f0f0f0',
              boxShadow: '0 -2px 8px rgba(0, 0, 0, 0.08)',
            }}
          >
            {hasPrev ? (
              <Tooltip title={`Bước ${shownNo - 1}: ${REAPPOINT_STEPS[step.stepNo - 2]!.name}`}>
                <Button onClick={() => onNavigate(step.stepNo - 1)}>← Về bước {shownNo - 1}</Button>
              </Tooltip>
            ) : (
              <span />
            )}
            <Typography.Text type="secondary">
              Bước {shownNo}/{total}
            </Typography.Text>
            {hasNext ? (
              <Tooltip title={nextHint}>
                <Button
                  type="primary"
                  loading={complete.isPending}
                  onClick={() => guard(() => actions.current.goToNext())}
                >
                  Sang bước {shownNo + 1} →
                </Button>
              </Tooltip>
            ) : (
              <span />
            )}
          </Flex>
        </>
      )}
      {step.status !== 'NOT_STARTED' && step.output.date && (
        <Typography.Text type="secondary">
          Đã phát hành: {[step.output.number, step.output.symbol].filter(Boolean).join('/')} ngày{' '}
          {formatVietnameseDate(step.output.date)}
        </Typography.Text>
      )}
    </Flex>
  );
}

/** Nhiệm kỳ mới: từ ngày lấy theo ngày quyết định; nhập thời hạn, ngày hết nhiệm kỳ, nhiệm kỳ. */
function NewTermCard({
  formRef,
  save,
  saving,
  caseData,
  retirementDate,
  step,
  editable,
}: {
  retirementDate: string | null;
  formRef: Ref<FormInstance>;
  save: (values: object) => void;
  saving: boolean;
  caseData: CaseDto;
  step: CaseStepDto;
  editable: boolean;
}) {
  const [form] = Form.useForm();
  const defaultYears = useDefaultTermYears();
  const decisionDate = step.output.date;
  const initial = caseData.newTerm ?? {
    termYears: defaultYears,
    endDate: undefined,
    termLabel: undefined,
  };
  // Gợi ý ngày hết nhiệm kỳ và nhiệm kỳ theo ngày quyết định; vẫn sửa được.
  const suggest = (changed: Record<string, unknown>) => {
    const years = form.getFieldValue('termYears');
    if (!decisionDate || !years || !('termYears' in changed)) return;
    const end = suggestTermEnd(decisionDate, years, retirementDate);
    form.setFieldsValue({
      endDate: end,
      termLabel: `${decisionDate.slice(0, 4)}-${end.slice(0, 4)}`,
    });
  };
  return (
    <Card
      size="small"
      title="Nhiệm kỳ mới (tạo lần bổ nhiệm khi hoàn thành bước)"
      extra={
        caseData.newTerm && step.status !== 'COMPLETED' && <Tag color="blue">Đã có dữ liệu</Tag>
      }
    >
      <Typography.Paragraph type="secondary">
        Ngày bắt đầu nhiệm kỳ mới lấy theo ngày quyết định:{' '}
        <b>
          {decisionDate
            ? formatVietnameseDate(decisionDate)
            : 'chưa ghi ngày quyết định ở mục Ban hành văn bản'}
        </b>
        .
      </Typography.Paragraph>
      <Form
        key={JSON.stringify(caseData.newTerm)}
        form={form}
        ref={formRef}
        name="new-term"
        layout="inline"
        disabled={!editable}
        initialValues={initial}
        onValuesChange={suggest}
        onFinish={(values) => save(values)}
        style={{ rowGap: 8 }}
      >
        <Form.Item
          name="termYears"
          label="Thời hạn (năm)"
          rules={[{ required: true, message: 'Nhập số năm' }]}
        >
          <InputNumber min={1} max={10} precision={0} />
        </Form.Item>
        <Form.Item
          name="endDate"
          label="Hết nhiệm kỳ"
          rules={[{ required: true, message: 'Chọn ngày' }]}
        >
          <DateField />
        </Form.Item>
        <Form.Item name="termLabel" label="Nhiệm kỳ (vd 2027-2032)">
          <Input maxLength={32} style={{ width: 130 }} />
        </Form.Item>
        {editable && (
          <Button htmlType="submit" loading={saving}>
            Lưu
          </Button>
        )}
      </Form>
    </Card>
  );
}

/** Xác nhận trước khi hoàn thành bước 8: việc này tạo lần bổ nhiệm mới và kết thúc lần hiện tại. */
function DecisionModal({
  detail,
  caseData,
  step,
  loading,
  onCancel,
  onConfirm,
}: {
  detail: ReappointmentDetail;
  caseData: CaseDto;
  step: CaseStepDto;
  loading: boolean;
  onCancel: () => void;
  onConfirm: (note: string, endIds: number[]) => void;
}) {
  const [note, setNote] = useState('');
  const isNew = caseData.type === 'NEW';
  const [endIds, setEndIds] = useState<number[]>([]);
  const term = caseData.newTerm;
  const missing = !step.output.number || !step.output.date || !term;
  const needNote = step.warnings.length > 0;
  return (
    <Modal
      keyboard={false}
      title={isNew ? 'Xác nhận bổ nhiệm' : 'Xác nhận bổ nhiệm lại'}
      open
      onCancel={onCancel}
      okText="Xác nhận, tạo lần bổ nhiệm mới"
      okButtonProps={{ disabled: missing || (needNote && !note.trim()) }}
      confirmLoading={loading}
      onOk={() => onConfirm(note.trim(), endIds)}
    >
      {missing ? (
        <Alert
          type="error"
          showIcon
          title="Cần ghi số, ngày quyết định (mục Ban hành văn bản) và nhập nhiệm kỳ mới trước khi hoàn thành bước."
        />
      ) : (
        <>
          {isNew ? (
            <HoldingPicker holdings={detail.holdings} value={endIds} onChange={setEndIds} />
          ) : (
            <Typography.Paragraph>
              Hoàn thành bước này sẽ <b>kết thúc lần bổ nhiệm hiện tại</b> (nhiệm kỳ đến{' '}
              {formatVietnameseDate(detail.endDate)}) từ ngày quyết định và{' '}
              <b>tạo lần bổ nhiệm mới</b> trong lịch sử:
            </Typography.Paragraph>
          )}
          <Descriptions
            size="small"
            column={1}
            bordered
            items={[
              { key: 'p', label: 'Người', children: detail.fullName },
              {
                key: 'pos',
                label: 'Chức vụ',
                children: `${detail.positionName} – ${detail.unitName}`,
              },
              {
                key: 'd',
                label: 'Quyết định',
                children: `${[step.output.number, step.output.symbol].filter(Boolean).join('/')} ngày ${formatVietnameseDate(step.output.date)}`,
              },
              { key: 's', label: 'Từ ngày', children: formatVietnameseDate(step.output.date) },
              { key: 'e', label: 'Đến ngày', children: formatVietnameseDate(term!.endDate) },
              { key: 'y', label: 'Thời hạn', children: `${term!.termYears} năm` },
              { key: 'l', label: 'Nhiệm kỳ', children: term!.termLabel ?? '—' },
            ]}
          />
          {needNote && (
            <>
              <ul>
                {step.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
              <Input.TextArea
                aria-label="Lý do"
                placeholder="Ghi lý do (bắt buộc)"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </>
          )}
        </>
      )}
    </Modal>
  );
}

function ConfirmModal({
  warnings,
  loading,
  onCancel,
  onConfirm,
}: {
  warnings: string[];
  loading: boolean;
  onCancel: () => void;
  onConfirm: (note: string) => void;
}) {
  const [note, setNote] = useState('');
  return (
    <Modal
      keyboard={false}
      title="Còn thiếu dữ liệu"
      open
      onCancel={onCancel}
      okText="Vẫn hoàn thành"
      okButtonProps={{ disabled: !note.trim() }}
      confirmLoading={loading}
      onOk={() => onConfirm(note.trim())}
    >
      <ul>
        {warnings.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
      <Input.TextArea
        aria-label="Lý do"
        placeholder="Ghi lý do (bắt buộc)"
        rows={3}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
    </Modal>
  );
}
