import type { AlertSettings, SignerSetting } from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Divider, Form, Input, InputNumber, Select, Spin, Typography } from 'antd';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';
import { EmailSettingsForm } from './EmailSettings';

function AlertSettingsForm() {
  const { data, error } = useQuery({
    queryKey: ['alert-settings'],
    queryFn: () => api.get<AlertSettings>('/settings/alerts'),
  });
  const save = useSave((values: AlertSettings) => api.put('/settings/alerts', values), {
    success: 'Đã lưu cấu hình cảnh báo.',
    invalidate: ['alert-settings', 'dashboard'],
  });
  const runJob = useSave(() => api.post<{ created: number }>('/dashboard/run-alert-job'), {
    success: 'Đã chạy job cảnh báo.',
    invalidate: ['notifications'],
  });
  if (error) return <Alert type="error" showIcon title={error.message} />;
  if (!data) return <Spin />;
  return (
    <>
      <Typography.Title level={5}>Cảnh báo hết nhiệm kỳ</Typography.Title>
      <Typography.Paragraph type="secondary">
        Phải đối chiếu quy định trước khi dùng thật. Mức khẩn không nhỏ hơn 90 ngày và các mức giảm
        dần. Job chạy tự động mỗi 6 giờ khi máy chủ chạy.
      </Typography.Paragraph>
      <Form layout="vertical" initialValues={data} onFinish={(values) => save.mutate(values)}>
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
          extra="Gõ ngày dạng YYYY-MM-DD rồi Enter, ví dụ 2027-01-01."
        >
          <Select mode="tags" tokenSeparators={[',', ' ']} open={false} placeholder="2027-01-01" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={save.isPending}>
          Lưu cấu hình cảnh báo
        </Button>
        <Button
          style={{ marginLeft: 8 }}
          loading={runJob.isPending}
          onClick={() => runJob.mutate(undefined)}
        >
          Chạy job cảnh báo ngay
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
