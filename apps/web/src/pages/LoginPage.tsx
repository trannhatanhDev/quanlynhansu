import type { LoginInput } from '@qlns/shared';
import { Button, Card, Flex, Form, Input, Typography } from 'antd';
import { api } from '../api/client';
import { useSave } from '../api/hooks';

export function LoginPage() {
  const login = useSave((input: LoginInput) => api.post('/auth/login', input), {
    invalidate: ['me'],
  });

  return (
    <Flex justify="center" align="center" className="login">
      <Card style={{ width: '100%', maxWidth: 380 }}>
        <img className="login-mark" src="/logo.png" alt="Logo Trường" />
        <Typography.Title level={3} style={{ textAlign: 'center' }}>
          Quản lý bổ nhiệm
        </Typography.Title>
        <Form layout="vertical" onFinish={(values: LoginInput) => login.mutate(values)}>
          <Form.Item
            name="username"
            label="Tên đăng nhập"
            rules={[{ required: true, message: 'Bắt buộc nhập' }]}
          >
            <Input autoComplete="username" autoFocus />
          </Form.Item>
          <Form.Item
            name="password"
            label="Mật khẩu"
            rules={[{ required: true, message: 'Bắt buộc nhập' }]}
          >
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={login.isPending}>
            Đăng nhập
          </Button>
        </Form>
      </Card>
    </Flex>
  );
}
