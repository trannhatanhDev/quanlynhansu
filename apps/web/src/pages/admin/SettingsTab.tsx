import type { AlertSettings, SignerSetting } from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Divider,
  Flex,
  Form,
  Input,
  InputNumber,
  Spin,
  Typography,
} from 'antd';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';
import { DatesField } from '../../components/fields';
import { EmailSettingsForm } from './EmailSettings';

type AlertForm = Omit<AlertSettings, 'minMonthsByTerm'> & {
  terms: { years: number; months: number }[];
};

const toForm = ({ minMonthsByTerm = {}, ...data }: AlertSettings): AlertForm => ({
  ...data,
  terms: Object.entries(minMonthsByTerm)
    .map(([years, months]) => ({ years: Number(years), months }))
    .sort((a, b) => b.years - a.years),
});

const required = [{ required: true, message: 'Bắt buộc nhập' }];

/** Tuổi nhập theo năm và tháng, lưu bằng tổng số tháng. */
function AgeField({
  value,
  onChange,
  id,
}: {
  value?: number;
  onChange?: (months: number) => void;
  id?: string;
}) {
  const years = Math.floor((value ?? 0) / 12);
  const months = (value ?? 0) % 12;
  return (
    <Flex gap={8} align="center">
      <InputNumber
        id={id}
        aria-label="Số tuổi"
        min={40}
        max={75}
        precision={0}
        value={years}
        onChange={(v) => v !== null && onChange?.(v * 12 + months)}
        style={{ width: 80 }}
      />
      tuổi
      <InputNumber
        aria-label="Số tháng"
        min={0}
        max={11}
        precision={0}
        value={months}
        onChange={(v) => v !== null && onChange?.(years * 12 + v)}
        style={{ width: 70 }}
      />
      tháng
    </Flex>
  );
}

function RoadmapFields({ who, label }: { who: 'male' | 'female'; label: string }) {
  const name = (key: string) => ['retirementRoadmap', who, key];
  return (
    <Card size="small" title={label} style={{ marginBottom: 12 }}>
      <Form.Item name={name('startYear')} label="Năm bắt đầu lộ trình" rules={required}>
        <InputNumber min={2000} max={2100} precision={0} />
      </Form.Item>
      <Form.Item name={name('legacyMonths')} label="Tuổi nghỉ hưu trước năm bắt đầu">
        <AgeField />
      </Form.Item>
      <Form.Item name={name('startMonths')} label="Tuổi nghỉ hưu của năm bắt đầu">
        <AgeField />
      </Form.Item>
      <Form.Item name={name('stepMonths')} label="Mỗi năm tăng thêm (tháng)" rules={required}>
        <InputNumber min={0} max={12} precision={0} />
      </Form.Item>
      <Form.Item
        name={name('maxMonths')}
        label="Tuổi nghỉ hưu tối đa"
        dependencies={[name('legacyMonths'), name('startMonths')]}
        rules={[
          ({ getFieldValue }) => ({
            validator: (_, max: number) =>
              getFieldValue(name('legacyMonths')) <= getFieldValue(name('startMonths')) &&
              getFieldValue(name('startMonths')) <= max
                ? Promise.resolve()
                : Promise.reject(new Error('Phải tăng dần: trước lộ trình ≤ năm bắt đầu ≤ tối đa')),
          }),
        ]}
      >
        <AgeField />
      </Form.Item>
    </Card>
  );
}

function AlertSettingsForm() {
  const { data, error } = useQuery({
    queryKey: ['alert-settings'],
    queryFn: () => api.get<AlertSettings>('/settings/alerts'),
  });
  const save = useSave(
    ({ terms, ...values }: AlertForm) =>
      api.put('/settings/alerts', {
        ...values,
        minMonthsByTerm: Object.fromEntries(terms.map((t) => [String(t.years), t.months])),
      }),
    {
      success: 'Đã lưu cấu hình cảnh báo.',
      invalidate: ['alert-settings', 'dashboard', 'me', 'reappointments', 'reappointment'],
    },
  );
  const runJob = useSave(() => api.post<{ created: number }>('/dashboard/run-alert-job'), {
    success: 'Đã rà soát cảnh báo.',
    invalidate: ['notifications'],
  });
  if (error) return <Alert type="error" showIcon title={error.message} />;
  if (!data) return <Spin />;
  return (
    <>
      <Typography.Title level={5}>Cảnh báo, thời hạn và tuổi nghỉ hưu</Typography.Title>
      <Typography.Paragraph type="secondary">
        Phải đối chiếu quy định trước khi dùng thật. Mức khẩn không nhỏ hơn 90 ngày và các mức giảm
        dần. Hệ thống tự rà soát và tạo thông báo mỗi 6 giờ.
      </Typography.Paragraph>
      <Form
        layout="vertical"
        initialValues={toForm(data)}
        onFinish={(values) => save.mutate(values)}
      >
        <Form.Item name={['levels', 'prepare']} label="Mức chuẩn bị (ngày trước hết nhiệm kỳ)">
          <InputNumber min={0} max={1000} precision={0} />
        </Form.Item>
        <Form.Item name={['levels', 'notify']} label="Mức sắp đến hạn thông báo (ngày)">
          <InputNumber min={0} max={1000} precision={0} />
        </Form.Item>
        <Form.Item name={['levels', 'urgent']} label="Mức khẩn (ngày, không nhỏ hơn 90)">
          <InputNumber min={90} max={1000} precision={0} />
        </Form.Item>
        <Form.Item name="notifyDueDays" label="Bước 1 phải xong trước hết nhiệm kỳ (ngày)">
          <InputNumber min={0} max={1000} precision={0} />
        </Form.Item>
        <Form.Item name="decisionWorkingDays" label="Quyết định ban hành trước hạn (ngày làm việc)">
          <InputNumber min={0} max={30} precision={0} />
        </Form.Item>
        <Form.Item
          name="defaultTermYears"
          label="Số năm nhiệm kỳ mặc định (điền sẵn khi nhập hồ sơ, sửa được từng hồ sơ)"
          rules={required}
        >
          <InputNumber min={1} max={10} precision={0} />
        </Form.Item>
        <Form.Item
          label="Bổ nhiệm lại: số tháng tối thiểu từ ngày hết nhiệm kỳ đến ngày nghỉ hưu"
          extra="Còn ít hơn số tháng này thì thuộc diện kéo dài, không mở quy trình. Nhiệm kỳ không có trong bảng thì chỉ cảnh báo khi mở."
        >
          <Form.List name="terms">
            {(fields, { add, remove }) => (
              <Flex vertical gap={8} align="start">
                {fields.map((field) => (
                  <Flex key={field.key} gap={8} align="baseline">
                    Nhiệm kỳ
                    <Form.Item
                      name={[field.name, 'years']}
                      noStyle
                      rules={[
                        ...required,
                        ({ getFieldValue }) => ({
                          validator: (_, years: number) =>
                            (getFieldValue('terms') as AlertForm['terms']).filter(
                              (t) => t?.years === years,
                            ).length > 1
                              ? Promise.reject(new Error('Nhiệm kỳ này đã có trong bảng'))
                              : Promise.resolve(),
                        }),
                      ]}
                    >
                      <InputNumber
                        aria-label="Số năm nhiệm kỳ"
                        min={1}
                        max={10}
                        precision={0}
                        style={{ width: 70 }}
                      />
                    </Form.Item>
                    năm: ít nhất
                    <Form.Item name={[field.name, 'months']} noStyle rules={required}>
                      <InputNumber
                        aria-label="Số tháng tối thiểu"
                        min={0}
                        max={240}
                        precision={0}
                        style={{ width: 80 }}
                      />
                    </Form.Item>
                    tháng
                    <Button type="link" danger size="small" onClick={() => remove(field.name)}>
                      Bỏ
                    </Button>
                  </Flex>
                ))}
                {fields.length < 10 && (
                  <Button size="small" onClick={() => add()}>
                    + Thêm nhiệm kỳ
                  </Button>
                )}
              </Flex>
            )}
          </Form.List>
        </Form.Item>
        <Form.Item
          label="Tuổi nghỉ hưu theo lộ trình"
          extra="Chỉ dùng để gợi ý ngày nghỉ hưu khi thêm, sửa hồ sơ hoặc nhập Excel. Ngày nghỉ hưu đã lưu trong hồ sơ không tự đổi."
        >
          <RoadmapFields who="male" label="Nam" />
          <RoadmapFields who="female" label="Nữ" />
        </Form.Item>
        <Form.Item
          name="newMinMonths"
          label="Bổ nhiệm mới: cảnh báo khi còn dưới số tháng này đến tuổi nghỉ hưu"
        >
          <InputNumber min={0} max={240} precision={0} />
        </Form.Item>
        <Form.Item
          name="minSuccessors"
          label="Số người kế cận tối thiểu cho mỗi chức vụ (cảnh báo khi thiếu, 0 = không cảnh báo)"
        >
          <InputNumber min={0} max={20} precision={0} />
        </Form.Item>
        <Form.Item
          name="holidays"
          label="Ngày nghỉ lễ (không tính là ngày làm việc)"
          extra="Chọn từng ngày để thêm vào danh sách; bấm × để bỏ."
        >
          <DatesField />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={save.isPending}>
          Lưu cấu hình cảnh báo
        </Button>
        <Button
          style={{ marginLeft: 8 }}
          loading={runJob.isPending}
          onClick={() => runJob.mutate(undefined)}
        >
          Rà soát cảnh báo ngay
        </Button>
      </Form>
    </>
  );
}

export function SettingsTab() {
  const { data, error } = useQuery({
    queryKey: ['signer'],
    queryFn: () => api.get<SignerSetting>('/settings/signer'),
  });
  const save = useSave((values: SignerSetting) => api.put('/settings/signer', values), {
    success: 'Đã lưu cấu hình.',
    invalidate: ['signer'],
  });

  if (error) return <Alert type="error" showIcon title={error.message} />;
  if (!data) return <Spin />;

  return (
    <div style={{ maxWidth: 480 }}>
      <Typography.Title level={5}>Người ký mặc định</Typography.Title>
      <Typography.Paragraph type="secondary">
        Điền cho trường {'{nguoi_ky}'} và {'{chuc_vu_nguoi_ky}'} trong mẫu; sửa được khi tạo từng
        văn bản.
      </Typography.Paragraph>
      <Form layout="vertical" initialValues={data} onFinish={(values) => save.mutate(values)}>
        <Form.Item name="title" label="Chức vụ người ký">
          <Input placeholder="HIỆU TRƯỞNG" />
        </Form.Item>
        <Form.Item name="name" label="Họ và tên người ký">
          <Input />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={save.isPending}>
          Lưu
        </Button>
      </Form>
      <Divider />
      <AlertSettingsForm />
      <Divider />
      <EmailSettingsForm />
    </div>
  );
}
