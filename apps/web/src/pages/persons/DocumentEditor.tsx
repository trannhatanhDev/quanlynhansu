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
/** Chữ vừa gõ cần một khoảng ngắn để trình soạn thảo báo "có thay đổi". */
const SETTLE_MS = 400;
/** Thời gian chờ tối đa để trình soạn thảo gửi hết thay đổi về máy chủ. */
const SYNC_WAIT_MS = 15_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
  /** Có thay đổi chưa ghi vào file của văn bản. */
  const [unsaved, setUnsaved] = useState(false);
  /** Trình soạn thảo còn thay đổi chưa gửi về máy chủ soạn thảo. */
  const sending = useRef(false);
  /** Số lần thay đổi, để biết người dùng có gõ thêm trong lúc đang lưu hay không. */
  const edits = useRef(0);
  const [busy, setBusy] = useState<'save' | 'pdf' | 'close'>();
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
            onDocumentStateChange: (event: { data: boolean }) => {
              sending.current = event.data;
              if (event.data) {
                edits.current += 1;
                setUnsaved(true);
              }
            },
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

  /**
   * Lưu ngay bản đang sửa; chờ máy chủ ghi xong. Phải đợi trình soạn thảo gửi hết chữ vừa gõ,
   * nếu không máy chủ soạn thảo báo "không có gì để lưu" và bản lưu thiếu phần cuối.
   */
  const save = async () => {
    await sleep(SETTLE_MS);
    const deadline = Date.now() + SYNC_WAIT_MS;
    while (sending.current) {
      if (Date.now() > deadline) {
        throw new Error('Trình soạn thảo chưa gửi xong thay đổi nên chưa lưu được. Hãy thử lại.');
      }
      await sleep(100);
    }
    const saved = edits.current;
    await api.post(`/documents/${doc.id}/force-save`);
    if (edits.current === saved) setUnsaved(false);
  };

  const onSave = async () => {
    setBusy('save');
    try {
      await save();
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
      await api.post(`/documents/${doc.id}/pdf`);
      refresh();
      void message.success('Đã lưu và xuất PDF/A.');
    } catch (e) {
      void message.error((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };

  /** Đóng thì tự lưu phần còn lại, để danh sách văn bản hiện đúng ngay (bản PDF/A cũ đã bỏ). */
  const close = async () => {
    const finish = () => {
      refresh();
      onClose();
    };
    if (!unsaved) return finish();
    setBusy('close');
    try {
      await save();
      void message.success('Đã lưu văn bản.');
      return finish();
    } catch {
      // Không lưu được: hỏi người dùng bên dưới.
    } finally {
      setBusy(undefined);
    }
    modal.confirm({
      title: 'Chưa lưu được văn bản',
      content:
        'Nếu đóng bây giờ, hệ thống chỉ giữ các thay đổi gần nhất mà trình soạn thảo kịp tự lưu.',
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
      onCancel={() => !busy && void close()}
      footer={
        <Flex justify="space-between" align="center">
          <span style={{ opacity: 0.65 }}>
            {unsaved ? 'Có thay đổi chưa lưu.' : 'Mọi thay đổi đã được lưu.'}
          </span>
          <Flex gap={8}>
            <Button disabled={!!busy} loading={busy === 'close'} onClick={() => void close()}>
              Đóng
            </Button>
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
