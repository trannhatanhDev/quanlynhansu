import type { DeleteImpact } from '@qlns/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Modal, Spin } from 'antd';
import { cloneElement, useState, type ReactElement } from 'react';
import { api } from '../api/client';

interface Props {
  /** Địa chỉ bản ghi: DELETE để xoá, GET .../delete-preview để xem trước. */
  url: string;
  title: string;
  success: string;
  onDeleted?: () => void;
  /** Nút mở hộp xác nhận. */
  children: ReactElement<{ onClick?: () => void }>;
}

const describe = (impact: DeleteImpact) =>
  [
    [impact.appointments, 'lần bổ nhiệm'],
    [impact.cases, 'quy trình bổ nhiệm lại'],
    [impact.documents, 'văn bản đã tạo'],
    [impact.plannings ?? 0, 'mục quy hoạch'],
    [impact.files, 'file đính kèm'],
  ]
    .filter(([count]) => Number(count) > 0)
    .map(([count, label]) => `${count} ${label}`);

/** Nút xoá: cho xem những gì bị xoá kèm rồi mới thực hiện. */
export function DeleteButton({ url, title, success, onDeleted, children }: Props) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const preview = useQuery({
    queryKey: ['delete-preview', url],
    queryFn: () => api.get<DeleteImpact>(`${url}/delete-preview`),
    enabled: open,
    gcTime: 0,
    retry: false,
  });
  const items = preview.data ? describe(preview.data) : [];

  const remove = async () => {
    setBusy(true);
    try {
      await api.delete(url);
      setOpen(false);
      void message.success(success);
      // Nhiều trang dùng dữ liệu này (danh sách, dashboard, quy hoạch...). Khi sắp rời
      // trang của bản ghi vừa xoá thì chỉ đánh dấu cũ, không tải lại (sẽ báo 404).
      await client.invalidateQueries({
        predicate: (query) => query.queryKey[0] !== 'delete-preview',
        refetchType: onDeleted ? 'none' : 'active',
      });
      onDeleted?.();
    } catch (error) {
      void message.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {cloneElement(children, { onClick: () => setOpen(true) })}
      <Modal
        keyboard={false}
        open={open}
        title={title}
        okText="Xoá"
        cancelText="Hủy"
        okButtonProps={{ danger: true, disabled: !preview.data }}
        confirmLoading={busy}
        onOk={() => void remove()}
        onCancel={() => setOpen(false)}
        destroyOnHidden
      >
        {preview.error ? (
          <Alert type="error" showIcon title={preview.error.message} />
        ) : !preview.data ? (
          <Spin />
        ) : items.length > 0 ? (
          <>
            Sẽ xoá kèm:
            <ul>
              {items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </>
        ) : (
          <p>Không có dữ liệu nào khác bị xoá kèm.</p>
        )}
        <p>Trong ứng dụng không có chức năng khôi phục.</p>
      </Modal>
    </>
  );
}
