import type { SignerSetting } from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Spin, Typography } from 'antd';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';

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
    </div>
  );
}
