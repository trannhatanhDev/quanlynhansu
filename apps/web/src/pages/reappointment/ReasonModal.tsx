import { Input, Modal } from 'antd';
import { useState, type ReactNode } from 'react';

export function ReasonModal({
  title,
  loading,
  onCancel,
  onSubmit,
  children,
}: {
  title: string;
  loading?: boolean;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState('');
  return (
    <Modal
      keyboard={false}
      title={title}
      open
      onCancel={onCancel}
      okText="Xác nhận"
      okButtonProps={{ disabled: !reason.trim() }}
      confirmLoading={loading}
      onOk={() => onSubmit(reason.trim())}
    >
      {children}
      <Input.TextArea
        aria-label="Lý do"
        placeholder="Ghi lý do (bắt buộc)"
        rows={3}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </Modal>
  );
}
