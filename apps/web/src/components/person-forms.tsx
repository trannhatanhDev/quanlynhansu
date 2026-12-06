import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_STATUS_LABELS,
  GENDERS,
  GENDER_LABELS,
  RATINGS,
  RATING_LABELS,
  addYearsToIsoDate,
  ratingYears,
  type PersonDetail,
} from '@qlns/shared';
import { Checkbox, Col, Form, Input, InputNumber, Row, Select, type FormInstance } from 'antd';
import { usePositions } from '../api/hooks';
import { DateField, QualificationSelect, UnitSelect } from './fields';

const required = [{ required: true, message: 'Bắt buộc nhập' }];

const path = (prefix: string[], name: string) => [...prefix, name];

/** Ba năm hiển thị: năm -2, năm -1, năm hiện tại. */
export const currentRatingYears = () => ratingYears(new Date().getFullYear());

/** Giá trị ban đầu của ô xếp loại: mỗi năm một phần tử, theo thứ tự năm -2, -1, hiện tại. */
export function withRatingValues<T extends { ratings: PersonDetail['ratings'] }>(person: T) {
  return {
    ...person,
    ratings: currentRatingYears().map((year) => ({
      year,
      rating: person.ratings.find((r) => r.year === year)?.rating,
    })),
  };
}

/** Bổ sung năm cho các ô xếp loại trước khi gửi lên máy chủ; ô để trống là xoá xếp loại năm đó. */
export function withRatingYears<T extends { ratings?: { rating?: string | null }[] }>(person: T) {
  const years = currentRatingYears();
  return {
    ...person,
    ratings: years.map((year, i) => ({ year, rating: person.ratings?.[i]?.rating ?? null })),
  };
}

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
        <Form.Item name={path(prefix, 'retirementDate')} label="Ngày nghỉ hưu">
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
      {currentRatingYears().map((year, index) => (
        <Col xs={24} md={8} key={year}>
          <Form.Item
            name={[...prefix, 'ratings', index, 'rating']}
            label={`Đánh giá xếp loại năm ${year}`}
          >
            <Select
              allowClear
              popupMatchSelectWidth={false}
              placeholder="Chưa có"
              options={RATINGS.map((value) => ({
                value,
                label: `${value} – ${RATING_LABELS[value]}`,
              }))}
            />
          </Form.Item>
        </Col>
      ))}
    </Row>
  );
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
      {withStatus && (
        <Col xs={24} md={12}>
          <Form.Item name={path(prefix, 'status')} label="Trạng thái" rules={required}>
            <Select
              options={APPOINTMENT_STATUSES.map((value) => ({
                value,
                label: APPOINTMENT_STATUS_LABELS[value],
              }))}
            />
          </Form.Item>
        </Col>
      )}
    </Row>
  );
}
