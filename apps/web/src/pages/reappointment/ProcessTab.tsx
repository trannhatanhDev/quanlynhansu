import {
  ALERT_FLAG_LABELS,
  CASE_STATUS_LABELS,
  REAPPOINT_STEPS,
  stepOffset,
  SUSPENSION_REASON_LABELS,
  formatVietnameseDate,
  vietnamToday,
  type CaseDto,
  type ReappointmentDetail,
  type SuspensionDto,
} from '@qlns/shared';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Flex,
  Form,
  Input,
  Modal,
  Select,
  Steps,
  Tag,
  Typography,
} from 'antd';
import { useRef, useState, useEffect } from 'react';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { useCan, useSave } from '../../api/hooks';
import { DateField } from '../../components/fields';
import { ViewOnlyNote } from '../../components/ViewOnlyNote';
import { CloseCaseModal } from './CloseCaseModal';
import { DossierCard } from './DossierCard';
import { ReasonModal } from './ReasonModal';
import { StepNote } from './StepNote';
import { StepPanel, type StepGuard } from './StepPanel';
import { DataTable } from '../../components/DataTable';

const INVALIDATE = ['reappointment', 'reappointments', 'new-cases'];
const required = [{ required: true, message: 'Bắt buộc nhập' }];

function CaseView({
  detail,
  caseData,
  readOnly,
  navigation = false,
}: {
  detail: ReappointmentDetail;
  caseData: CaseDto;
  readOnly: boolean;
  /** Thanh chuyển bước cố định ở đáy, chỉ dùng cho quy trình đang mở. */
  navigation?: boolean;
}) {
  const can = useCan();
  const [selected, setSelected] = useState(caseData.currentStep);
  // Bước đang xem còn dữ liệu chưa lưu thì hỏi trước khi chuyển.
  const guard = useRef<StepGuard>(null);
  const select = (stepNo: number) => {
    if (stepNo === step.stepNo) return;
    if (guard.current) guard.current(() => setSelected(stepNo));
    else setSelected(stepNo);
  };
  const offset = stepOffset(caseData.type);
  // Màn hình hẹp: cuộn thanh bước để bước đang chọn luôn nằm trong khung nhìn.
  const stepsBar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = stepsBar.current;
    const item = bar?.querySelectorAll<HTMLElement>('.ant-steps-item')[selected - 1 - offset];
    if (!bar || !item) return;
    const shift = item.getBoundingClientRect().left - bar.getBoundingClientRect().left;
    bar.scrollLeft += shift - (bar.clientWidth - item.clientWidth) / 2;
  }, [selected, offset]);
  const step = caseData.steps.find((s) => s.stepNo === selected) ?? caseData.steps[0]!;
  return (
    <Flex vertical gap={16}>
      <div ref={stepsBar} style={{ overflowX: 'auto', paddingBottom: 8 }}>
        <Steps
          size="small"
          titlePlacement="vertical"
          // Màn hình hẹp vẫn giữ thanh ngang và cuộn, không tự chuyển sang dạng dọc.
          responsive={false}
          current={selected - 1 - offset}
          onChange={(index) => select(index + 1 + offset)}
          style={{ minWidth: 900 }}
          items={caseData.steps.map((s) => ({
            title: REAPPOINT_STEPS[s.stepNo - 1]!.name,
            content: (
              <StepNote
                status={s.status}
                needsReview={s.needsReview}
                missingEvidence={s.status === 'COMPLETED' && s.files.length === 0}
              />
            ),
            status: s.needsReview
              ? 'error'
              : s.status === 'COMPLETED'
                ? 'finish'
                : s.stepNo === selected
                  ? 'process'
                  : 'wait',
          }))}
        />
      </div>
      <StepPanel
        key={step.stepNo}
        detail={detail}
        caseData={caseData}
        step={step}
        readOnly={readOnly}
        guardRef={guard}
        onNavigate={navigation ? select : undefined}
      />
      <DossierCard
        caseData={caseData}
        editable={
          !readOnly &&
          (caseData.status === 'IN_PROGRESS' || caseData.status === 'COMPLETED') &&
          detail.inEditScope &&
          can('reappointment:process')
        }
      />
    </Flex>
  );
}

/** Quy trình đã hoàn thành nhưng còn bước chưa tick hoặc chưa có minh chứng. */
const isIncomplete = (c: CaseDto) =>
  c.status === 'COMPLETED' && c.steps.some((s) => s.status !== 'COMPLETED' || s.files.length === 0);

function SuspensionModal({
  appointmentId,
  suspension,
  onClose,
}: {
  appointmentId: number;
  suspension: SuspensionDto | null;
  onClose: () => void;
}) {
  const [form] = Form.useForm();
  const save = useSave(
    (values: object) =>
      suspension
        ? api.put(`/reappointments/suspensions/${suspension.id}`, values)
        : api.post(`/reappointments/appointments/${appointmentId}/suspensions`, values),
    { success: 'Đã lưu.', invalidate: INVALIDATE, onDone: onClose },
  );
  return (
    <Modal
      keyboard={false}
      title="Tạm hoãn"
      open
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={save.isPending}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={suspension ?? {}}
        onFinish={(values) => save.mutate(values)}
      >
        <Form.Item name="reasonType" label="Trường hợp" rules={required}>
          <Select
            options={Object.entries(SUSPENSION_REASON_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        </Form.Item>
        <Form.Item name="reason" label="Lý do cụ thể" rules={required}>
          <Input.TextArea rows={2} />
        </Form.Item>
        <Form.Item name="fromDate" label="Từ ngày" rules={required}>
          <DateField />
        </Form.Item>
        <Form.Item name="toDate" label="Đến ngày" extra="Để trống nếu chưa xác định.">
          <DateField />
        </Form.Item>
      </Form>
    </Modal>
  );
}

export function ProcessTab({ detail }: { detail: ReappointmentDetail }) {
  const can = useCan();
  const [opening, setOpening] = useState(false);
  const [closing, setClosing] = useState<'complete' | 'stop'>();
  const [resuming, setResuming] = useState(false);
  // undefined: đóng; null: thêm mới
  const [suspension, setSuspension] = useState<SuspensionDto | null | undefined>();
  const { current, eligibility } = detail;
  const processor = can('reappointment:process') && detail.inEditScope;
  const stopper = can('reappointment:reopen') && detail.inEditScope;
  // Đúng ngày hạn vẫn còn kịp; qua ngày hạn mà chưa phát hành mới là trễ.
  const notice = current?.steps.find((s) => s.stepNo === 1)?.status;
  const noticeLate =
    !!current?.notifyDue &&
    notice !== 'ISSUED' &&
    notice !== 'COMPLETED' &&
    vietnamToday() > current.notifyDue;

  const open = useSave(
    (note: string) =>
      api.post(`/reappointments/appointments/${detail.appointmentId}/open`, { note }),
    { success: 'Đã mở quy trình.', invalidate: INVALIDATE, onDone: () => setOpening(false) },
  );
  const resume = useSave(
    (reason: string) => api.post(`/reappointments/cases/${current!.id}/resume`, { reason }),
    { success: 'Đã mở tiếp hồ sơ.', invalidate: INVALIDATE, onDone: () => setResuming(false) },
  );

  return (
    <Flex vertical gap={16}>
      {!detail.inEditScope && (can('reappointment:process') || can('reappointment:reopen')) && (
        <ViewOnlyNote />
      )}
      {current ? (
        <>
          {current.status === 'SUSPENDED' && (
            <Alert type="warning" showIcon title={`Hồ sơ đang tạm dừng: ${current.stopReason}`} />
          )}
          {current.openNote && (
            <Alert type="info" showIcon title={`Lý do mở quy trình: ${current.openNote}`} />
          )}
          <Flex gap={8} wrap justify="space-between" align="center">
            <span>
              {current.notifyDue && (
                <Flex gap={8} wrap align="center">
                  <Typography.Text type={noticeLate ? 'danger' : undefined}>
                    Bước 1 phải xong chậm nhất ngày <b>{formatVietnameseDate(current.notifyDue)}</b>
                  </Typography.Text>
                  {noticeLate && <Tag color="red">{ALERT_FLAG_LABELS.NOTICE_LATE}</Tag>}
                </Flex>
              )}
            </span>
            {(stopper || (processor && current.status === 'IN_PROGRESS')) && (
              <Flex gap={8} wrap>
                {stopper && current.status === 'SUSPENDED' && (
                  <Button onClick={() => setResuming(true)}>Mở tiếp</Button>
                )}
                {stopper && (
                  <Button danger onClick={() => setClosing('stop')}>
                    {current.status === 'SUSPENDED' ? 'Kết thúc hồ sơ' : 'Tạm dừng / Kết thúc'}
                  </Button>
                )}
                {processor && current.status === 'IN_PROGRESS' && (
                  <Button type="primary" ghost onClick={() => setClosing('complete')}>
                    Hoàn thành hồ sơ
                  </Button>
                )}
              </Flex>
            )}
          </Flex>
          <CaseView
            key={current.id}
            detail={detail}
            caseData={current}
            readOnly={false}
            navigation
          />
        </>
      ) : detail.ended ? (
        <Alert
          type="info"
          showIcon
          title="Lần bổ nhiệm này đã kết thúc."
          action={
            detail.successor && (
              <Link to={`/bo-nhiem-lai/${detail.successor.appointmentId}`}>
                Xem nhiệm kỳ hiện tại (đến {formatVietnameseDate(detail.successor.endDate)})
              </Link>
            )
          }
        />
      ) : (
        <Card title="Chưa có quy trình">
          <Flex vertical gap={12} align="start">
            {eligibility.blockers.map((text) => (
              <Alert key={text} type="error" showIcon title={text} />
            ))}
            {eligibility.warnings.map((text) => (
              <Alert key={text} type="warning" showIcon title={text} />
            ))}
            {processor && detail.caseType === 'REAPPOINT' && (
              <Button
                type="primary"
                disabled={eligibility.blockers.length > 0}
                loading={open.isPending}
                onClick={() => (eligibility.warnings.length ? setOpening(true) : open.mutate(''))}
              >
                Mở quy trình bổ nhiệm lại
              </Button>
            )}
          </Flex>
        </Card>
      )}

      <Card
        size="small"
        title="Tạm hoãn"
        extra={
          processor &&
          !detail.ended && <Button onClick={() => setSuspension(null)}>Ghi tạm hoãn</Button>
        }
      >
        <DataTable<SuspensionDto>
          size="small"
          rowKey="id"
          emptyLine="Chưa ghi tạm hoãn lần nào"
          dataSource={detail.suspensions}
          pagination={false}
          scroll={{ x: true }}
          columns={[
            {
              title: 'Trường hợp',
              dataIndex: 'reasonType',
              render: (t: SuspensionDto['reasonType']) => SUSPENSION_REASON_LABELS[t],
            },
            { title: 'Lý do', dataIndex: 'reason' },
            { title: 'Từ ngày', dataIndex: 'fromDate', render: formatVietnameseDate },
            { title: 'Đến ngày', dataIndex: 'toDate', render: formatVietnameseDate },
            {
              title: '',
              render: (_, row) =>
                processor && (
                  <Button type="link" size="small" onClick={() => setSuspension(row)}>
                    Sửa
                  </Button>
                ),
            },
          ]}
        />
      </Card>

      {detail.previous.length > 0 && (
        <Collapse
          defaultActiveKey={detail.previous.filter(isIncomplete).map((c) => c.id)}
          items={detail.previous.map((c) => ({
            key: c.id,
            label: `Quy trình mở ngày ${new Date(c.createdAt).toLocaleDateString('vi-VN')} – ${CASE_STATUS_LABELS[c.status]}${c.stopReason ? `: ${c.stopReason}` : ''}`,
            extra: isIncomplete(c) && <Tag color="orange">Còn thiếu hồ sơ</Tag>,
            children: <CaseView detail={detail} caseData={c} readOnly={c.status !== 'COMPLETED'} />,
          }))}
        />
      )}

      {opening && (
        <ReasonModal
          title="Mở quy trình bổ nhiệm lại"
          loading={open.isPending}
          onCancel={() => setOpening(false)}
          onSubmit={(note) => open.mutate(note)}
        >
          {eligibility.warnings.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </ReasonModal>
      )}
      {closing && current && (
        <CloseCaseModal
          detail={detail}
          caseData={current}
          completing={closing === 'complete'}
          onClose={() => setClosing(undefined)}
        />
      )}
      {resuming && (
        <ReasonModal
          title="Mở tiếp hồ sơ"
          loading={resume.isPending}
          onCancel={() => setResuming(false)}
          onSubmit={(reason) => resume.mutate(reason)}
        />
      )}
      {suspension !== undefined && (
        <SuspensionModal
          appointmentId={detail.appointmentId}
          suspension={suspension}
          onClose={() => setSuspension(undefined)}
        />
      )}
    </Flex>
  );
}
