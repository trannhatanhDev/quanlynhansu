import {
  CASE_STATUS_LABELS,
  REAPPOINT_STEPS,
  STEP_STATUS_LABELS,
  SUSPENSION_REASON_LABELS,
  formatVietnameseDate,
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
  Radio,
  Select,
  Steps,
  Tag,
} from 'antd';
import { useState } from 'react';
import { api } from '../../api/client';
import { useCan, useSave } from '../../api/hooks';
import { DateField } from '../../components/fields';
import { ReasonModal } from './ReasonModal';
import { StepPanel } from './StepPanel';
import { DataTable } from '../../components/DataTable';

const INVALIDATE = ['reappointment', 'reappointments'];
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
  const [selected, setSelected] = useState(caseData.currentStep);
  const step = caseData.steps.find((s) => s.stepNo === selected) ?? caseData.steps[0]!;
  return (
    <Flex vertical gap={16}>
      <div style={{ overflowX: 'auto' }}>
        <Steps
          size="small"
          titlePlacement="vertical"
          current={selected - 1}
          onChange={(index) => setSelected(index + 1)}
          style={{ minWidth: 900 }}
          items={caseData.steps.map((s) => ({
            title: REAPPOINT_STEPS[s.stepNo - 1]!.name,
            content: s.needsReview
              ? 'Cần rà soát'
              : s.status === 'COMPLETED' && s.files.length === 0
                ? 'Thiếu minh chứng'
                : STEP_STATUS_LABELS[s.status],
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
        onNavigate={navigation ? setSelected : undefined}
      />
    </Flex>
  );
}

/** Quy trình đã hoàn thành nhưng còn bước chưa tick hoặc chưa có minh chứng. */
const isIncomplete = (c: CaseDto) =>
  c.status === 'COMPLETED' && c.steps.some((s) => s.status !== 'COMPLETED' || s.files.length === 0);

function StopModal({ caseData, onClose }: { caseData: CaseDto; onClose: () => void }) {
  const [mode, setMode] = useState<'SUSPEND' | 'TERMINATE'>(
    caseData.status === 'SUSPENDED' ? 'TERMINATE' : 'SUSPEND',
  );
  const stop = useSave(
    (reason: string) => api.post(`/reappointments/cases/${caseData.id}/stop`, { mode, reason }),
    { success: 'Đã dừng hồ sơ.', invalidate: INVALIDATE, onDone: onClose },
  );
  return (
    <ReasonModal
      title="Tạm dừng / Hoàn thành"
      loading={stop.isPending}
      onCancel={onClose}
      onSubmit={(reason) => stop.mutate(reason)}
    >
      <Radio.Group
        style={{ marginBottom: 12 }}
        value={mode}
        onChange={(e) => setMode(e.target.value)}
        options={[
          {
            value: 'SUSPEND',
            label: 'Tạm dừng (mở tiếp được)',
            disabled: caseData.status === 'SUSPENDED',
          },
          { value: 'TERMINATE', label: 'Kết thúc hồ sơ' },
        ]}
      />
    </ReasonModal>
  );
}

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
  const [stopping, setStopping] = useState(false);
  const [resuming, setResuming] = useState(false);
  // undefined: đóng; null: thêm mới
  const [suspension, setSuspension] = useState<SuspensionDto | null | undefined>();
  const { current, eligibility } = detail;
  const processor = can('reappointment:process') && detail.inEditScope;
  const stopper = can('reappointment:reopen') && detail.inEditScope;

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
              Bước 1 phải xong trước ngày <b>{formatVietnameseDate(current.notifyDue)}</b>
            </span>
            {stopper && (
              <Flex gap={8}>
                {current.status === 'SUSPENDED' && (
                  <Button onClick={() => setResuming(true)}>Mở tiếp</Button>
                )}
                <Button color="green" variant="solid" onClick={() => setStopping(true)}>
                  Tạm dừng / Hoàn thành
                </Button>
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
      ) : (
        <Card title="Chưa có quy trình">
          <Flex vertical gap={12} align="start">
            {eligibility.blockers.map((text) => (
              <Alert key={text} type="error" showIcon title={text} />
            ))}
            {eligibility.warnings.map((text) => (
              <Alert key={text} type="warning" showIcon title={text} />
            ))}
            {processor && (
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
        extra={processor && <Button onClick={() => setSuspension(null)}>Ghi tạm hoãn</Button>}
      >
        <DataTable<SuspensionDto>
          size="small"
          rowKey="id"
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
      {stopping && current && <StopModal caseData={current} onClose={() => setStopping(false)} />}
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
