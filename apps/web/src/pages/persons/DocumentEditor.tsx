import type { DocumentDto } from '@qlns/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Flex, Modal, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';

interface EditSession {
  scriptUrl: string;
  config: Record<string, unknown>;
}

interface DocEditor {
  destroyEditor: () => void;
}

declare global {
  interface Window {
    DocsAPI?: {
      DocEditor: new (id: string, config: Record<string, unknown>) => DocEditor;
    };
  }
}

const HOLDER = 'qlns-word-editor';

/** Nạp script của trình soạn thảo một lần cho cả trang. */
function loadScript(src: string): Promise<void> {
  if (window.DocsAPI) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Không tải được trình soạn thảo. Hãy thử lại sau.'));
    document.head.append(script);
  });
}

/**
 * Sửa file Word ngay trong ứng dụng bằng ONLYOFFICE Document Server. Lưu ghi đè file của văn bản;
 * "Lưu và xuất PDF/A" lưu rồi chuyển lại PDF/A từ nội dung vừa sửa.
 */
export function DocumentEditor({ doc, onClose }: { doc: DocumentDto; onClose: () => void }) {
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const [error, setError] = useState<string>();
  const [ready, setReady] = useState(false);
  const [modified, setModified] = useState(false);
  const [busy, setBusy] = useState<'save' | 'pdf'>();
  const editor = useRef<DocEditor>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const session = await api.post<EditSession>(`/documents/${doc.id}/edit-session`);
        await loadScript(session.scriptUrl);
        if (cancelled || !window.DocsAPI) return;
        editor.current = new window.DocsAPI.DocEditor(HOLDER, {
          ...session.config,
          width: '100%',
          height: '100%',
          events: {
            onAppReady: () => setReady(true),
            onDocumentStateChange: (event: { data: boolean }) => setModified(event.data),
            onError: (event: { data?: { errorDescription?: string } }) =>
              setError(event.data?.errorDescription ?? 'Trình soạn thảo gặp lỗi.'),
          },
        });
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
      editor.current?.destroyEditor();
      editor.current = null;
    };
  }, [doc.id]);

  const refresh = () => void client.invalidateQueries({ queryKey: ['documents'] });

  /** Lưu ngay bản đang sửa; chờ máy chủ ghi xong. */
  const save = () => api.post(`/documents/${doc.id}/force-save`);

  const onSave = async () => {
    setBusy('save');
    try {
      await save();
      setModified(false);
      refresh();
      void message.success('Đã lưu văn bản.');
    } catch (e) {
      void message.error((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };

  const onSavePdf = async () => {
    setBusy('pdf');
    try {
      await save();
      setModified(false);
      await api.post(`/documents/${doc.id}/pdf`);
      refresh();
      void message.success('Đã lưu và xuất PDF/A.');
    } catch (e) {
      void message.error((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };

  const close = () => {
    const finish = () => {
      refresh();
      onClose();
    };
    if (!modified) return finish();
    modal.confirm({
      title: 'Văn bản có thay đổi chưa lưu',
      content:
        'Bấm "Lưu" trước khi đóng. Nếu đóng bây giờ, hệ thống vẫn giữ các thay đổi gần nhất mà trình soạn thảo kịp tự lưu.',
      okText: 'Đóng',
      cancelText: 'Quay lại soạn thảo',
      onOk: finish,
    });
  };

  return (
    <Modal
      open
      keyboard={false}
      maskClosable={false}
      centered
      title={`Soạn thảo: ${doc.fileName}`}
      width="min(1280px, 96vw)"
      onCancel={close}
      footer={
        <Flex justify="space-between" align="center">
          <span style={{ opacity: 0.65 }}>
            {modified ? 'Có thay đổi chưa lưu.' : 'Chưa có thay đổi.'}
          </span>
          <Flex gap={8}>
            <Button onClick={close}>Đóng</Button>
            <Button disabled={!ready || !!busy} loading={busy === 'save'} onClick={onSave}>
              Lưu
            </Button>
            <Button
              type="primary"
              disabled={!ready || !!busy}
              loading={busy === 'pdf'}
              onClick={onSavePdf}
            >
              Lưu và xuất PDF/A
            </Button>
          </Flex>
        </Flex>
      }
    >
      {error && <Alert type="error" showIcon title={error} />}
      {!error && (
        <div style={{ position: 'relative', height: '72vh' }}>
          {!ready && (
            <Flex justify="center" align="center" style={{ position: 'absolute', inset: 0 }}>
              <Spin tip="Đang mở trình soạn thảo…" />
            </Flex>
          )}
          <div id={HOLDER} style={{ height: '100%' }} />
        </div>
      )}
    </Modal>
  );
}
