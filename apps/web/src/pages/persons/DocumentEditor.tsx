import type { DocumentDto } from '@qlns/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Flex, Modal, Spin } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';

interface EditSession {
  editorUrl: string;
  token: string;
  ttl: number;
}

const FRAME = 'qlns-word-editor';

/**
 * Sửa file Word ngay trong ứng dụng bằng Collabora Online. Lưu ghi đè file của văn bản;
 * "Lưu và xuất PDF/A" lưu rồi chuyển lại PDF/A từ nội dung vừa sửa.
 */
export function DocumentEditor({ doc, onClose }: { doc: DocumentDto; onClose: () => void }) {
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const [session, setSession] = useState<EditSession>();
  const [error, setError] = useState<string>();
  const [ready, setReady] = useState(false);
  const [modified, setModified] = useState(false);
  const [busy, setBusy] = useState<'save' | 'pdf'>();
  const frame = useRef<HTMLIFrameElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const waiting = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    api
      .post<EditSession>(`/documents/${doc.id}/edit-session`, { origin: window.location.origin })
      .then(setSession)
      .catch((e: Error) => setError(e.message));
  }, [doc.id]);

  // Mã truy cập gửi bằng form POST vào khung, không đưa lên địa chỉ.
  useEffect(() => {
    if (session) form.current?.submit();
  }, [session]);

  const post = useCallback((messageId: string, values?: unknown) => {
    frame.current?.contentWindow?.postMessage(
      JSON.stringify({ MessageId: messageId, SendTime: Date.now(), Values: values }),
      window.location.origin,
    );
  }, []);

  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        event.source !== frame.current?.contentWindow
      ) {
        return;
      }
      let data: { MessageId?: string; Values?: Record<string, unknown> };
      try {
        data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      switch (data.MessageId) {
        case 'App_LoadingStatus':
          if (data.Values?.Status === 'Frame_Ready') post('Host_PostmessageReady');
          if (data.Values?.Status === 'Document_Loaded') setReady(true);
          break;
        case 'Doc_ModifiedStatus':
          setModified(data.Values?.Modified === true);
          break;
        case 'Action_Save_Resp':
          waiting.current?.(data.Values?.success !== false);
          break;
      }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [post]);

  /** Bảo Collabora lưu rồi chờ kết quả (tối đa 30 giây). */
  const save = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => finish(false), 30_000);
        function finish(ok: boolean) {
          clearTimeout(timer);
          waiting.current = null;
          resolve(ok);
        }
        waiting.current = finish;
        post('Action_Save', { DontTerminateEdit: true, DontSaveIfUnmodified: false, Notify: true });
      }),
    [post],
  );

  const refresh = () => void client.invalidateQueries({ queryKey: ['documents'] });

  const onSave = async () => {
    setBusy('save');
    const ok = await save();
    setBusy(undefined);
    if (ok) {
      setModified(false);
      refresh();
      void message.success('Đã lưu văn bản.');
    } else void message.error('Không lưu được văn bản. Hãy thử lại.');
  };

  const onSavePdf = async () => {
    setBusy('pdf');
    try {
      if (!(await save())) throw new Error('Không lưu được văn bản. Hãy thử lại.');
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
    if (!modified) {
      refresh();
      onClose();
      return;
    }
    modal.confirm({
      title: 'Văn bản có thay đổi chưa lưu',
      content: 'Đóng bây giờ sẽ mất các thay đổi chưa lưu.',
      okText: 'Đóng, bỏ thay đổi',
      cancelText: 'Quay lại soạn thảo',
      okButtonProps: { danger: true },
      onOk: () => {
        refresh();
        onClose();
      },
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
          {session && (
            <>
              <form ref={form} method="post" action={session.editorUrl} target={FRAME}>
                <input type="hidden" name="access_token" value={session.token} />
                <input type="hidden" name="access_token_ttl" value={session.ttl} />
              </form>
              <iframe
                ref={frame}
                name={FRAME}
                title="Soạn thảo văn bản"
                allow="clipboard-read; clipboard-write"
                style={{ width: '100%', height: '100%', border: 0 }}
              />
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
