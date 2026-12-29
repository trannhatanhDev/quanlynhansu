import {
  PASSWORD_MIN_LENGTH,
  ROLE_CODES,
  ROLE_NAMES,
  type RoleCode,
  type UserDto,
  type UserPermissionDto,
} from '@qlns/shared';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Drawer, Flex, Form, Input, Modal, Select, Switch, Tag } from 'antd';
import { useState } from 'react';
import { api } from '../../api/client';
import { useSave } from '../../api/hooks';
import { UnitSelect } from '../../components/fields';
import { DataTable } from '../../components/DataTable';
import { RowMenu } from '../../components/RowMenu';

const required = { required: true, message: 'Bắt buộc nhập' };
const passwordRules = [
  required,
  { min: PASSWORD_MIN_LENGTH, message: `Tối thiểu ${PASSWORD_MIN_LENGTH} ký tự` },
];

function UserModal({ user, onClose }: { user: UserDto | null; onClose: () => void }) {
  const [form] = Form.useForm();
  const save = useSave(
    (values: unknown) => (user ? api.put(`/users/${user.id}`, values) : api.post('/users', values)),
    { success: 'Đã lưu tài khoản.', invalidate: ['users', 'me'], onDone: onClose },
  );
  return (
    <Modal
      keyboard={false}
      title={user ? `Sửa tài khoản ${user.username}` : 'Thêm tài khoản'}
      open
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Lưu"
      confirmLoading={save.isPending}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={user ?? { roleCode: 'SPECIALIST', managedUnitIds: [] }}
        onFinish={(values) => save.mutate(values)}
      >
        {!user && (
          <>
            <Form.Item name="username" label="Tên đăng nhập" rules={[required]}>
              <Input autoComplete="off" />
            </Form.Item>
            <Form.Item
              name="password"
              label="Mật khẩu ban đầu"
              rules={passwordRules}
              extra="Người dùng phải đổi ở lần đăng nhập đầu."
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          </>
        )}
        <Form.Item name="fullName" label="Họ và tên" rules={[required]}>
          <Input />
        </Form.Item>
        <Form.Item
          name="email"
          label="Email"
          rules={[required, { type: 'email', message: 'Email không hợp lệ' }]}
        >
          <Input />
        </Form.Item>
        <Form.Item
          name="roleCode"
          label="Vai trò"
          rules={[required]}
          extra={user ? 'Đổi vai trò sẽ xoá các quyền chỉnh riêng.' : undefined}
        >
          <Select options={ROLE_CODES.map((value) => ({ value, label: ROLE_NAMES[value] }))} />
        </Form.Item>
        <Form.Item name="unitId" label="Đơn vị công tác">
          <UnitSelect />
        </Form.Item>
        <Form.Item
          name="managedUnitIds"
          label="Đơn vị phụ trách"
          extra="Gồm cả các đơn vị con. Quản trị viên luôn thấy toàn bộ."
        >
          <UnitSelect multiple />
        </Form.Item>
        {user && (
          <Form.Item name="active" label="Hoạt động" valuePropName="checked">
            <Switch />
          </Form.Item>
        )}
      </Form>
    </Modal>
  );
}

function PasswordModal({ user, onClose }: { user: UserDto; onClose: () => void }) {
  const [form] = Form.useForm();
  const save = useSave((values: unknown) => api.post(`/users/${user.id}/reset-password`, values), {
    success: 'Đã đặt lại mật khẩu.',
    invalidate: ['users'],
    onDone: onClose,
  });
  return (
    <Modal
      keyboard={false}
      title={`Đặt lại mật khẩu ${user.username}`}
      open
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Đặt lại"
      confirmLoading={save.isPending}
    >
      <Form form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
        <Form.Item name="password" label="Mật khẩu tạm" rules={passwordRules}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function PermissionDrawer({ user, onClose }: { user: UserDto; onClose: () => void }) {
  const url = `/users/${user.id}/permissions`;
  const { data, isLoading } = useQuery({
    queryKey: ['user-permissions', user.id],
    queryFn: () => api.get<UserPermissionDto[]>(url),
  });
  const save = useSave(
    (override: { code: string; allow: boolean | null }) => api.put(url, { overrides: [override] }),
    { success: 'Đã cập nhật quyền.', invalidate: ['user-permissions', 'me'] },
  );
  const isAdmin = user.roleCode === 'ADMIN';

  return (
    <Drawer title={`Quyền của ${user.fullName}`} open onClose={onClose} size={640}>
      {isAdmin && <Alert type="info" showIcon title="Quản trị viên luôn có toàn bộ quyền." />}
      <DataTable<UserPermissionDto>
        rowKey="code"
        size="small"
        loading={isLoading || save.isPending}
        dataSource={data}
        pagination={false}
        columns={[
          {
            title: 'Chức năng, thao tác',
            render: (_, p) => (
              <>
                {p.name} {p.override !== null && <Tag color="orange">Chỉnh riêng</Tag>}
              </>
            ),
          },
          {
            title: 'Được phép',
            width: 110,
            render: (_, p) => (
              <Switch
                aria-label={p.name}
                checked={p.effective}
                disabled={isAdmin || p.adminOnly}
                // Trùng mặc định của vai trò thì bỏ phần chỉnh riêng.
                onChange={(allow) =>
                  save.mutate({ code: p.code, allow: allow === p.roleDefault ? null : allow })
                }
              />
            ),
          },
        ]}
      />
    </Drawer>
  );
}

export function UsersTab() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<UserDto[]>('/users'),
  });
  const [editing, setEditing] = useState<UserDto | null | undefined>();
  const [resetting, setResetting] = useState<UserDto>();
  const [permissions, setPermissions] = useState<UserDto>();

  return (
    <Flex vertical gap={12} align="start">
      <Button type="primary" onClick={() => setEditing(null)}>
        Thêm tài khoản
      </Button>
      {error && <Alert type="error" showIcon title={error.message} />}
      <DataTable<UserDto>
        style={{ width: '100%' }}
        rowKey="id"
        loading={isLoading}
        dataSource={data}
        scroll={{ x: true }}
        columns={[
          { title: 'Tên đăng nhập', dataIndex: 'username' },
          { title: 'Họ và tên', dataIndex: 'fullName', minWidth: 170 },
          { title: 'Email', dataIndex: 'email' },
          { title: 'Vai trò', dataIndex: 'roleCode', render: (r: RoleCode) => ROLE_NAMES[r] },
          {
            title: 'Trạng thái',
            render: (_, u) =>
              !u.active ? (
                <Tag color="red">Đã khoá</Tag>
              ) : u.locked ? (
                <Tag color="orange">Tạm khoá do sai mật khẩu</Tag>
              ) : (
                <Tag color="green">Hoạt động</Tag>
              ),
          },
          {
            title: '',
            render: (_, u) => (
              <Flex gap={4}>
                <Button type="link" size="small" onClick={() => setEditing(u)}>
                  Sửa
                </Button>
                <Button type="link" size="small" onClick={() => setPermissions(u)}>
                  Phân quyền
                </Button>
                <RowMenu
                  subject={u.fullName}
                  actions={[
                    { key: 'reset', label: 'Đặt lại mật khẩu', onClick: () => setResetting(u) },
                  ]}
                />
              </Flex>
            ),
          },
        ]}
      />
      {editing !== undefined && <UserModal user={editing} onClose={() => setEditing(undefined)} />}
      {resetting && <PasswordModal user={resetting} onClose={() => setResetting(undefined)} />}
      {permissions && (
        <PermissionDrawer user={permissions} onClose={() => setPermissions(undefined)} />
      )}
    </Flex>
  );
}
