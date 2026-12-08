import {
  APPOINTMENT_STATUS_DETAIL_LABELS,
  APPOINTMENT_STATUS_LABELS,
  type AppointmentDto,
  GENDERS,
  GENDER_LABELS,
  addYearsToIsoDate,
  type PlanningTermDto,
  POLITICAL_THEORIES,
  POLITICAL_THEORY_LABELS,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Checkbox,
  Col,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Typography,
  type FormInstance,
} from 'antd';
import { api } from '../api/client';
import { usePositions } from '../api/hooks';
import { DateField, QualificationSelect, UnitSelect } from './fields';

const required = [{ required: true, message: 'Bắt buộc nhập' }];

const path = (prefix: string[], name: string) => [...prefix, name];

export function PersonFields({ prefix = [] }: { prefix?: string[] }) {
  return (
    <Row gutter={16}>
      <Col xs={24} md={8}>
        <Form.Item
          name={path(prefix, 'nationalId')}
          label="Số CCCD (mã viên chức)"
          rules={[...required, { pattern: /^\d{12}$/, message: 'Gồm đúng 12 chữ số' }]}
        >
          <Input maxLength={12} inputMode="numeric" autoComplete="off" />
        </Form.Item>
      </Col>
      <Col xs={24} md={10}>
        <Form.Item name={path(prefix, 'fullName')} label="Họ và tên" rules={required}>
          <Input maxLength={191} />
        </Form.Item>
      </Col>
      <Col xs={24} md={6}>
        <Form.Item name={path(prefix, 'gender')} label="Giới tính">
          <Select
            allowClear
            options={GENDERS.map((value) => ({ value, label: GENDER_LABELS[value] }))}
          />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item name={path(prefix, 'dob')} label="Ngày sinh">
          <DateField />
        </Form.Item>
      </Col>
      <Col xs={24} md={10}>
        <Form.Item name={path(prefix, 'unitId')} label="Đơn vị công tác" rules={required}>
          <UnitSelect />
        </Form.Item>
      </Col>
      <Col xs={24} md={6}>
        <Form.Item
          name={path(prefix, 'retirementDate')}
          label="Ngày nghỉ hưu"
          extra="Tự gợi ý theo ngày sinh, giới tính; sửa được."
        >
          <DateField />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item name={path(prefix, 'qualifications')} label="Trình độ (học hàm, học vị)">
          <QualificationSelect />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item
          name={path(prefix, 'jobCode')}
          label="Mã số chức danh nghề nghiệp"
          extra="Ví dụ: V.07.01.02"
        >
          <Input maxLength={32} autoComplete="off" />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item
          name={path(prefix, 'jobTitle')}
          label="Chức danh nghề nghiệp"
          extra="Ví dụ: Giảng viên cao cấp (hạng I)"
        >
          <Input maxLength={191} autoComplete="off" />
        </Form.Item>
      </Col>
      <Col xs={24}>
        <Typography.Title level={5}>Đảng, lý luận chính trị, bồi dưỡng</Typography.Title>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item name={path(prefix, 'partyMember')} valuePropName="checked" label="Đảng viên">
          <Checkbox>Là đảng viên</Checkbox>
        </Form.Item>
      </Col>
      <Form.Item noStyle dependencies={[path(prefix, 'partyMember')]}>
        {({ getFieldValue }) =>
          getFieldValue(path(prefix, 'partyMember')) && (
            <>
              <Col xs={24} md={8}>
                <Form.Item name={path(prefix, 'partyJoinDate')} label="Ngày vào Đảng">
                  <DateField />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name={path(prefix, 'partyOfficialDate')} label="Ngày chính thức">
                  <DateField />
                </Form.Item>
              </Col>
            </>
          )
        }
      </Form.Item>
      <Col xs={24} md={8}>
        <Form.Item name={path(prefix, 'politicalTheory')} label="Lý luận chính trị">
          <Select
            allowClear
            options={POLITICAL_THEORIES.map((value) => ({
              value,
              label: POLITICAL_THEORY_LABELS[value],
            }))}
          />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item
          name={path(prefix, 'foreignLanguage')}
          label="Ngoại ngữ"
          extra="Ví dụ: Tiếng Anh B2"
        >
          <Input maxLength={191} autoComplete="off" />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item
          name={path(prefix, 'informatics')}
          label="Tin học"
          extra="Ví dụ: Ứng dụng CNTT cơ bản"
        >
          <Input maxLength={191} autoComplete="off" />
        </Form.Item>
      </Col>
      <Col xs={24}>
        <Form.Item
          name={path(prefix, 'stateManagement')}
          label="Bồi dưỡng quản lý nhà nước"
          extra="Ví dụ: Chuyên viên chính; Quản lý giáo dục đại học"
        >
          <Input maxLength={191} autoComplete="off" />
        </Form.Item>
      </Col>
    </Row>
  );
}

/**
 * Gợi ý ngày nghỉ hưu khi đổi ngày sinh hoặc giới tính, trừ khi người dùng đã tự nhập ngày nghỉ hưu.
 * prefix: đường dẫn tới nhóm trường của người (rỗng ở form sửa).
 */
export async function suggestRetirement(
  form: FormInstance,
  changed: Record<string, unknown>,
  prefix: string[] = [],
  /** Form sửa: không ghi đè ngày nghỉ hưu đã có. */
  onlyIfEmpty = false,
) {
  const own = prefix.reduce<unknown>(
    (v, key) => (v as Record<string, unknown> | undefined)?.[key],
    changed,
  );
  if (!own || !('dob' in (own as object) || 'gender' in (own as object))) return;
  const dob = form.getFieldValue(path(prefix, 'dob'));
  const gender = form.getFieldValue(path(prefix, 'gender'));
  if (!dob || !gender || form.isFieldTouched(path(prefix, 'retirementDate'))) return;
  if (onlyIfEmpty && form.getFieldValue(path(prefix, 'retirementDate'))) return;
  const { date } = await api.get<{ date: string | null }>(
    `/persons/retirement-date?dob=${dob}&gender=${gender}`,
  );
  if (date) form.setFieldValue(path(prefix, 'retirementDate'), date);
}

/** Gợi ý ngày hết nhiệm kỳ = ngày bổ nhiệm + số năm; người dùng vẫn sửa được. */
export function suggestEndDate(
  form: FormInstance,
  changed: Record<string, unknown>,
  prefix: string[] = [],
) {
  const values = (prefix.length ? changed[prefix[0]!] : changed) as
    Record<string, unknown> | undefined;
  if (!values) return;
  const startDate = form.getFieldValue(path(prefix, 'startDate'));
  const termYears = form.getFieldValue(path(prefix, 'termYears'));
  if (startDate && termYears && ('startDate' in values || 'termYears' in values)) {
    form.setFieldValue(path(prefix, 'endDate'), addYearsToIsoDate(startDate, termYears));
  }
  // Nhiệm kỳ gợi ý = năm bắt đầu - năm hết nhiệm kỳ, trừ khi người dùng đã tự nhập.
  const endDate = form.getFieldValue(path(prefix, 'endDate'));
  const touched = form.isFieldTouched(path(prefix, 'termLabel'));
  if (
    !touched &&
    startDate &&
    endDate &&
    ('startDate' in values || 'termYears' in values || 'endDate' in values)
  ) {
    form.setFieldValue(
      path(prefix, 'termLabel'),
      `${startDate.slice(0, 4)}-${endDate.slice(0, 4)}`,
    );
  }
}

export function AppointmentFields({
  prefix = [],
  withStatus = false,
  currentPositionId,
}: {
  prefix?: string[];
  withStatus?: boolean;
  currentPositionId?: number;
}) {
  const { data: positions = [] } = usePositions();
  return (
    <Row gutter={16}>
      <Col xs={24} md={12}>
        <Form.Item name={path(prefix, 'positionId')} label="Chức vụ" rules={required}>
          <Select
            showSearch={{ optionFilterProp: 'label' }}
            options={positions
              .filter((p) => p.active || p.id === currentPositionId)
              .map((p) => ({ value: p.id, label: p.name }))}
          />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name={path(prefix, 'unitId')} label="Đơn vị bổ nhiệm" rules={required}>
          <UnitSelect />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item name={path(prefix, 'startDate')} label="Ngày bổ nhiệm" rules={required}>
          <DateField />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item name={path(prefix, 'termYears')} label="Số năm nhiệm kỳ" rules={required}>
          <InputNumber min={1} max={10} precision={0} style={{ width: '100%' }} />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item name={path(prefix, 'endDate')} label="Ngày hết nhiệm kỳ" rules={required}>
          <DateField />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item
          name={path(prefix, 'termLabel')}
          label="Nhiệm kỳ"
          extra="Ví dụ: 2025-2030. Tự gợi ý theo ngày, sửa được."
        >
          <Input maxLength={32} autoComplete="off" />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item name={path(prefix, 'decisionNo')} label="Số quyết định" rules={required}>
          <Input maxLength={64} />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item name={path(prefix, 'decisionSymbol')} label="Ký hiệu văn bản">
          <Input maxLength={64} />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item
          name={path(prefix, 'decisionDate')}
          label="Ngày ban hành quyết định"
          rules={required}
        >
          <DateField />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name={path(prefix, 'concurrent')} valuePropName="checked">
          <Checkbox>Chức vụ kiêm nhiệm</Checkbox>
        </Form.Item>
      </Col>
      {withStatus && <StatusFields />}
    </Row>
  );
}

/** Một ô chọn "Trạng thái" trên form, gộp từ status và statusDetail của API. */
const STATUS_OPTIONS = [
  { value: 'ACTIVE', label: APPOINTMENT_STATUS_LABELS.ACTIVE },
  { value: 'IN_PROCESS', label: APPOINTMENT_STATUS_DETAIL_LABELS.IN_PROCESS },
  { value: 'CONTINUING', label: APPOINTMENT_STATUS_DETAIL_LABELS.CONTINUING },
  { value: 'ENDED', label: APPOINTMENT_STATUS_LABELS.ENDED },
  { value: 'OTHER', label: APPOINTMENT_STATUS_DETAIL_LABELS.OTHER },
];

export const toStatusValues = (a: AppointmentDto | null) => ({
  statusChoice: a?.statusDetail ?? a?.status ?? 'ACTIVE',
  statusText: a?.statusText,
  stillHolding: a ? a.status === 'ACTIVE' : true,
});

export function fromStatusValues({
  statusChoice,
  stillHolding,
  ...values
}: Record<string, unknown>) {
  if (statusChoice === 'ACTIVE' || statusChoice === 'ENDED') {
    return { ...values, status: statusChoice, statusDetail: null };
  }
  const ended = statusChoice === 'OTHER' && !stillHolding;
  return { ...values, status: ended ? 'ENDED' : 'ACTIVE', statusDetail: statusChoice };
}

function StatusFields() {
  const choice = Form.useWatch<string | undefined>('statusChoice');
  return (
    <>
      <Col xs={24} md={12}>
        <Form.Item
          name="statusChoice"
          label="Trạng thái"
          rules={required}
          extra={
            choice === 'ACTIVE' &&
            'Khi đang có quy trình bổ nhiệm lại, trạng thái tự hiện "Đang thực hiện quy trình".'
          }
        >
          <Select options={STATUS_OPTIONS} />
        </Form.Item>
      </Col>
      {choice === 'OTHER' && (
        <Col xs={24}>
          <Form.Item name="statusText" label="Nội dung trạng thái" rules={required}>
            <Input maxLength={191} autoComplete="off" />
          </Form.Item>
          <Form.Item name="stillHolding" valuePropName="checked">
            <Checkbox>Vẫn đang giữ chức vụ (còn theo dõi hạn nhiệm kỳ)</Checkbox>
          </Form.Item>
        </Col>
      )}
    </>
  );
}

export const usePlanningTerms = () =>
  useQuery({
    queryKey: ['planning-terms'],
    queryFn: () => api.get<PlanningTermDto[]>('/planning-terms'),
  });

/** Thông tin quy hoạch: chức vụ, đơn vị, nhiệm kỳ quy hoạch, số, ký hiệu, ngày ban hành văn bản. */
export function PlanningFields({ prefix = [] }: { prefix?: string[] }) {
  const { data: positions = [] } = usePositions();
  const { data: terms = [] } = usePlanningTerms();
  return (
    <Row gutter={16}>
      <Col xs={24} md={12}>
        <Form.Item name={path(prefix, 'positionId')} label="Chức vụ quy hoạch" rules={required}>
          <Select
            showSearch={{ optionFilterProp: 'label' }}
            options={positions.filter((p) => p.active).map((p) => ({ value: p.id, label: p.name }))}
          />
        </Form.Item>
      </Col>
      <Col xs={24} md={12}>
        <Form.Item name={path(prefix, 'unitId')} label="Đơn vị quy hoạch" rules={required}>
          <UnitSelect />
        </Form.Item>
      </Col>
      <Col xs={24} md={8}>
        <Form.Item name={path(prefix, 'termId')} label="Nhiệm kỳ quy hoạch" rules={required}>
          <Select
            placeholder="Chọn nhiệm kỳ"
            options={terms.filter((t) => t.active).map((t) => ({ value: t.id, label: t.name }))}
          />
        </Form.Item>
      </Col>
      <Col xs={24} md={6}>
        <Form.Item name={path(prefix, 'decisionNo')} label="Số văn bản">
          <Input maxLength={64} autoComplete="off" />
        </Form.Item>
      </Col>
      <Col xs={24} md={5}>
        <Form.Item name={path(prefix, 'decisionSymbol')} label="Ký hiệu">
          <Input maxLength={64} autoComplete="off" />
        </Form.Item>
      </Col>
      <Col xs={24} md={5}>
        <Form.Item name={path(prefix, 'decisionDate')} label="Ngày ban hành">
          <DateField />
        </Form.Item>
      </Col>
    </Row>
  );
}
