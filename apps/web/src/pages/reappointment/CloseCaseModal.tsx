import {
  DECISION_STEP,
  OUTPUT_MISSING_WARNING,
  decisionDateWarnings,
  formatVietnameseDate,
  newTermWarnings,
  suggestTermEnd,
  vietnamDate,
  vietnamToday,
  type CaseDto,
  type ReappointmentDetail,
} from '@qlns/shared';
import { Alert, Col, Form, Input, InputNumber, Modal, Radio, Row } from 'antd';
import { useState } from 'react';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';
import { DateField } from '../../components/fields';
import { HoldingPicker } from './HoldingPicker';

type Mode = 'SUSPEND' | 'TERMINATE' | 'COMPLETE';

const INVALIDATE = ['reappointment', 'reappointments', 'new-cases'];
const required = [{ required: true, whitespace: true, message: 'Bắt buộc nhập' }];
const chosen = [{ required: true, message: 'Bắt buộc nhập' }];

/** Tạm dừng, kết thúc hoặc hoàn thành hồ sơ; hoàn thành thì tạo lần bổ nhiệm mới. */
export function CloseCaseModal({
  detail,
  caseData,
  canStop,
  canComplete,
  onClose,
}: {
  detail: ReappointmentDetail;
  caseData: CaseDto;
  canStop: boolean;
  canComplete: boolean;
  onClose: () => void;
}) {
  const suspended = caseData.status === 'SUSPENDED';
  const [mode, setMode] = useState<Mode>(
    !canStop ? 'COMPLETE' : suspended ? 'TERMINATE' : 'SUSPEND',
  );
  const [form] = Form.useForm();
  const isNew = caseData.type === 'NEW';
  const [endIds, setEndIds] = useState<number[]>([]);
  const completing = mode === 'COMPLETE';
  const decision = caseData.steps.find((s) => s.stepNo === DECISION_STEP)!;
  // Quyết định, nhiệm kỳ mới nhập ngay trong hộp thoại nên cảnh báo tính lại theo ô đang nhập.
  const dateWarnings = (date?: string | null, endDate?: string | null) => [
    ...(date
      ? decisionDateWarnings(
          date,
          vietnamToday(),
          vietnamDate(new Date(caseData.createdAt)),
          isNew ? null : detail.endDate,
        )
      : []),
    ...(endDate ? newTermWarnings(endDate, detail.retirementDate) : []),
  ];
  const stale = [
    OUTPUT_MISSING_WARNING,
    ...dateWarnings(decision.output.date, caseData.newTerm?.endDate),
  ];
  const typedDate = Form.useWatch('date', form) as string | undefined;
  const typedEnd = Form.useWatch('endDate', form) as string | undefined;
  const warnings = [
    ...decision.warnings.filter((w) => !stale.includes(w)),
    ...dateWarnings(typedDate, typedEnd),
  ];
  const refused = caseData.steps.some((s) => s.input.result === 'DISAGREE');

  const save = useSave(
    ({ reason, ...values }: Record<string, unknown>) =>
      completing
        ? api.post(`/reappointments/cases/${caseData.id}/complete`, {
            ...values,
            note: reason ?? '',
            appointConfirm: true,
            endIds,
          })
        : api.post(`/reappointments/cases/${caseData.id}/stop`, { mode, reason }),
    {
      success: completing
        ? 'Đã hoàn thành hồ sơ và ghi nhận nhiệm kỳ mới.'
        : mode === 'SUSPEND'
          ? 'Đã tạm dừng hồ sơ.'
          : 'Đã kết thúc hồ sơ.',
      invalidate: INVALIDATE,
      onDone: onClose,
    },
  );

  // Gợi ý ngày hết nhiệm kỳ và nhiệm kỳ theo ngày quyết định; vẫn sửa được.
  const suggest = (changed: Record<string, unknown>) => {
    if (!('date' in changed) && !('termYears' in changed)) return;
    const { date, termYears } = form.getFieldsValue();
    if (!date || !termYears) return;
    const end = suggestTermEnd(date, termYears, detail.retirementDate);
    form.setFieldsValue({ endDate: end, termLabel: `${date.slice(0, 4)}-${end.slice(0, 4)}` });
  };

  const options = [
    ...(canStop
      ? [
          { value: 'SUSPEND', label: 'Tạm dừng (mở tiếp được)', disabled: suspended },
          { value: 'TERMINATE', label: 'Kết thúc hồ sơ (không bổ nhiệm)' },
        ]
      : []),
    ...(canComplete
      ? [
          {
            value: 'COMPLETE',
            label: `Hoàn thành hồ sơ (${isNew ? 'bổ nhiệm' : 'bổ nhiệm lại'})`,
            disabled: suspended || refused,
          },
        ]
      : []),
  ];

  return (
    <Modal
      keyboard={false}
      title="Tạm dừng / Hoàn thành"
      open
      onCancel={onClose}
      okText={completing ? 'Xác nhận, tạo lần bổ nhiệm mới' : 'Xác nhận'}
      confirmLoading={save.isPending}
      onOk={() => form.submit()}
    >
      <Radio.Group
        vertical
        style={{ marginBottom: 12 }}
        value={mode}
        onChange={(e) => setMode(e.target.value)}
        options={options}
      />
      {canComplete && suspended && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          title="Muốn hoàn thành hồ sơ đang tạm dừng thì mở tiếp hồ sơ trước."
        />
      )}
      {canComplete && refused && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title="Có bước ghi cấp trên không đồng ý nên không hoàn thành được hồ sơ."
        />
      )}
      <Form
        form={form}
        name="close-case"
        layout="vertical"
        initialValues={{
          number: decision.output.number ?? undefined,
          symbol: decision.output.symbol ?? undefined,
          date: decision.output.date ?? undefined,
          termYears: caseData.newTerm?.termYears ?? 5,
          endDate: caseData.newTerm?.endDate,
          termLabel: caseData.newTerm?.termLabel ?? undefined,
        }}
        onValuesChange={suggest}
        onFinish={(values) => save.mutate(values)}
      >
        {completing && (
          <>
            {isNew && (
              <HoldingPicker holdings={detail.holdings} value={endIds} onChange={setEndIds} />
            )}
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              title={
                isNew
                  ? 'Nhiệm kỳ bắt đầu từ ngày quyết định.'
                  : `Lần bổ nhiệm hiện tại (đến ${formatVietnameseDate(detail.endDate)}) sẽ kết thúc. Nhiệm kỳ mới bắt đầu từ ngày quyết định.`
              }
            />
            <Row gutter={12}>
              <Col xs={24} sm={12}>
                <Form.Item name="number" label="Số quyết định" rules={required}>
                  <Input maxLength={64} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="symbol" label="Ký hiệu">
                  <Input maxLength={64} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="date" label="Ngày quyết định" rules={chosen}>
                  <DateField />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="termYears" label="Thời hạn (năm)" rules={chosen}>
                  <InputNumber min={1} max={10} precision={0} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="endDate" label="Ngày hết nhiệm kỳ" rules={chosen}>
                  <DateField />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="termLabel" label="Nhiệm kỳ (vd 2027-2032)">
                  <Input maxLength={32} />
                </Form.Item>
              </Col>
            </Row>
            {warnings.length > 0 && (
              <ul>
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </>
        )}
        {(!completing || warnings.length > 0) && (
          <Form.Item name="reason" label="Lý do" rules={required}>
            <Input.TextArea rows={3} placeholder="Ghi lý do (bắt buộc)" />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}
