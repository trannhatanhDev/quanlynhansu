import { EMAIL_AUTO_FREQUENCIES, type EmailSettings as EmailSettingsDto } from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Form, InputNumber, Select, Spin, Switch, Typography } from 'antd';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';

export function EmailSettingsForm() {
  const { data, error } = useQuery({
    queryKey: ['email-settings'],
    queryFn: () => api.get<EmailSettingsDto>('/email-reports/settings'),
  });
  const save = useSave(
    (values: Omit<EmailSettingsDto, 'mailerReady'>) => api.put('/email-reports/settings', values),
    { success: 'Đã lưu cấu hình email.', invalidate: ['email-settings'] },
  );
  const test = useSave(() => api.post<{ to: string }>('/email-reports/test'), {
    success: 'Đã gửi thư thử tới email của tài khoản bạn.',
  });
  if (error) return <Alert type="error" showIcon title={error.message} />;
  if (!data) return <Spin />;
  return (
    <>
      <Typography.Title level={5}>Email cảnh báo thời hạn bổ nhiệm</Typography.Title>
      <Alert
        style={{ marginBottom: 12 }}
        type={data.mailerReady ? 'success' : 'warning'}
        showIcon
        title={
          data.mailerReady
            ? 'Máy chủ thư (SMTP) đã được cấu hình.'
            : 'Chưa cấu hình máy chủ thư: đặt SMTP_HOST, SMTP_USER, SMTP_PASSWORD, MAIL_FROM trong file .env trên máy chủ rồi khởi động lại API.'
        }
      />
      <Form
        layout="vertical"
        initialValues={data}
        onFinish={(values) =>
          save.mutate({
            autoEnabled: values.autoEnabled,
            autoFrequency: values.autoFrequency,
            resendBlockMinutes: values.resendBlockMinutes,
          })
        }
      >
        <Form.Item
          name="autoEnabled"
          label="Tự động gửi cho Lãnh đạo"
          valuePropName="checked"
          extra="Mỗi Lãnh đạo nhận một thư riêng, chỉ gồm đơn vị mình phụ trách, và chỉ khi có hồ sơ cần cảnh báo. Gửi sau 7 giờ sáng."
        >
          <Switch />
        </Form.Item>
        <Form.Item name="autoFrequency" label="Tần suất">
          <Select
            style={{ width: 200 }}
            options={Object.entries(EMAIL_AUTO_FREQUENCIES).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        </Form.Item>
        <Form.Item
          name="resendBlockMinutes"
          label="Chặn gửi lặp khi bấm tay (phút, 0 = không chặn)"
        >
          <InputNumber min={0} max={1440} precision={0} />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={save.isPending}>
          Lưu cấu hình email
        </Button>
        <Button
          style={{ marginLeft: 8 }}
          disabled={!data.mailerReady}
          loading={test.isPending}
          onClick={() => test.mutate(undefined)}
        >
          Gửi thử cho tôi
        </Button>
      </Form>
    </>
  );
}
