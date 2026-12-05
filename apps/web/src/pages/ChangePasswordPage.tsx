import { PASSWORD_MIN_LENGTH } from '@qlns/shared';
import { Alert, Button, Form, Input, Typography } from 'antd';
import { api } from '../api/client';
import { useMe, useSave } from '../api/hooks';

interface Values {
  currentPassword: string;
  newPassword: string;
  confirm: string;
}

export function ChangePasswordPage() {
  const { data: me } = useMe();
  const [form] = Form.useForm<Values>();
  const change = useSave(
    ({ currentPassword, newPassword }: Values) =>
      api.post('/auth/change-password', { currentPassword, newPassword }),
    { success: 'Đã đổi mật khẩu.', invalidate: ['me'], onDone: () => form.resetFields() },
  );
  const required = { required: true, message: 'Bắt buộc nhập' };

  return (
    <div style={{ maxWidth: 420 }}>
      <Typography.Title level={3}>Đổi mật khẩu</Typography.Title>
      {me?.mustChangePassword && (
        <Alert
          type="warning"
          showIcon
          title="Bạn cần đổi mật khẩu trước khi tiếp tục sử dụng."
          style={{ marginBottom: 16 }}
        />
      )}
      <Form form={form} layout="vertical" onFinish={(values) => change.mutate(values)}>
        <Form.Item name="currentPassword" label="Mật khẩu hiện tại" rules={[required]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item
          name="newPassword"
          label="Mật khẩu mới"
          rules={[
            required,
            { min: PASSWORD_MIN_LENGTH, message: `Tối thiểu ${PASSWORD_MIN_LENGTH} ký tự` },
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item
          name="confirm"
          label="Nhập lại mật khẩu mới"
          dependencies={['newPassword']}
          rules={[
            required,
            ({ getFieldValue }) => ({
              validator: (_, value) =>
                !value || value === getFieldValue('newPassword')
                  ? Promise.resolve()
                  : Promise.reject(new Error('Mật khẩu nhập lại không khớp')),
            }),
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={change.isPending}>
          Đổi mật khẩu
        </Button>
      </Form>
    </div>
  );
}
