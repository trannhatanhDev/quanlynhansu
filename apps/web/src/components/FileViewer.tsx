import { Alert, Flex, Modal, Spin } from 'antd';
import { useEffect, useState } from 'react';
import { api } from '../api/client';

const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

const extensionOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

/** File xem được ngay trên web: PDF và ảnh. DOCX phải tải về. */
export const canView = (name: string) => extensionOf(name) in TYPES;

/**
 * Xem file đã tải lên ngay trong cửa sổ. `url` là địa chỉ tải file của API (cần đăng nhập, có quyền
 * xuất file); thêm `inline=1` để nhật ký ghi là "xem" thay vì "tải về".
 */
export function FileViewer({
  url,
  name,
  onClose,
}: {
  url: string;
  name: string;
  onClose: () => void;
}) {
  const [objectUrl, setObjectUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const type = TYPES[extensionOf(name)];

  useEffect(() => {
    let created: string | undefined;
    let cancelled = false;
    api
      .blob(`${url}${url.includes('?') ? '&' : '?'}inline=1`)
      .then((blob) => {
        if (cancelled) return;
        // Gắn loại nội dung theo đuôi file đã được máy chủ kiểm tra khi tải lên.
        created = URL.createObjectURL(new Blob([blob], { type }));
        setObjectUrl(created);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [url, type]);

  return (
    <Modal
      keyboard={false}
      title={`Xem: ${name}`}
      open
      width="min(1000px, 95vw)"
      style={{ top: 10 }}
      footer={null}
      onCancel={onClose}
    >
      {error && <Alert type="error" showIcon title={error} />}
      {!objectUrl && !error && (
        <Flex justify="center" style={{ padding: 48 }}>
          <Spin />
        </Flex>
      )}
      {objectUrl && type === 'application/pdf' && (
        <iframe
          title={`Xem ${name}`}
          src={`${objectUrl}#view=FitH`}
          style={{ width: '100%', height: '80vh', border: 0 }}
        />
      )}
      {objectUrl && type?.startsWith('image/') && (
        <Flex justify="center" style={{ maxHeight: '80vh', overflow: 'auto' }}>
          <img src={objectUrl} alt={name} style={{ maxWidth: '100%' }} />
        </Flex>
      )}
    </Modal>
  );
}
