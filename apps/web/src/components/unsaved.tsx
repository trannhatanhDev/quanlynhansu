/** Hỏi Lưu / Bỏ / Ở lại khi rời chỗ đang nhập mà còn dữ liệu chưa lưu. */
import { Button, Modal } from 'antd';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useBlocker } from 'react-router';

export interface UnsavedSource {
  /** Tên các phần đang có dữ liệu chưa lưu; rỗng là không có gì để mất. */
  pending: () => string[];
  /** Lưu hết; ném lỗi khi dữ liệu chưa hợp lệ hoặc máy chủ từ chối. */
  save: () => Promise<void>;
  discard: () => void;
}

interface Question {
  sources: UnsavedSource[];
  labels: string[];
  proceed: () => void;
  stay?: () => void;
}

interface Registry {
  sources: Set<UnsavedSource>;
  ask: (question: Question) => void;
}

const UnsavedContext = createContext<Registry | null>(null);

const labelsOf = (sources: Iterable<UnsavedSource>) => [...sources].flatMap((s) => s.pending());

export function UnsavedProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<Question>();
  const [saving, setSaving] = useState(false);
  const [registry] = useState<Registry>(() => ({ sources: new Set(), ask: setQuestion }));

  // Đổi tab hoặc bộ lọc trong cùng trang không mất dữ liệu nên không hỏi.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      currentLocation.pathname !== nextLocation.pathname && labelsOf(registry.sources).length > 0,
  );
  const asked: Question | undefined =
    blocker.state === 'blocked'
      ? {
          sources: [...registry.sources],
          labels: labelsOf(registry.sources),
          proceed: () => blocker.proceed(),
          stay: () => blocker.reset(),
        }
      : question;

  useEffect(() => {
    // Tải lại hoặc đóng trang: trình duyệt chỉ cho hiện câu hỏi có sẵn của nó.
    const warn = (event: BeforeUnloadEvent) => {
      if (labelsOf(registry.sources).length > 0) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [registry]);

  const stay = () => {
    asked?.stay?.();
    setQuestion(undefined);
  };
  const leave = () => {
    asked?.proceed();
    setQuestion(undefined);
  };
  const save = async () => {
    if (!asked) return;
    setSaving(true);
    try {
      for (const source of asked.sources) await source.save();
      // Chờ màn hình nhận dữ liệu vừa lưu rồi mới làm việc tiếp theo.
      await new Promise((resolve) => setTimeout(resolve));
      leave();
    } catch {
      // Ô chưa hợp lệ đã báo tại chỗ, lỗi máy chủ đã hiện thông báo: ở lại để sửa.
      stay();
    } finally {
      setSaving(false);
    }
  };

  return (
    <UnsavedContext.Provider value={registry}>
      {children}
      <Modal
        keyboard={false}
        title="Còn dữ liệu chưa lưu"
        open={!!asked}
        onCancel={stay}
        closable={!saving}
        footer={[
          <Button key="stay" disabled={saving} onClick={stay}>
            Ở lại
          </Button>,
          <Button
            key="discard"
            danger
            disabled={saving}
            onClick={() => {
              asked?.sources.forEach((s) => s.discard());
              leave();
            }}
          >
            Bỏ thay đổi
          </Button>,
          <Button key="save" type="primary" loading={saving} onClick={() => void save()}>
            Lưu và tiếp tục
          </Button>,
        ]}
      >
        <p>Các phần sau đã nhập nhưng chưa lưu:</p>
        <ul>
          {asked?.labels.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      </Modal>
    </UnsavedContext.Provider>
  );
}

/** Khai báo chỗ nhập liệu; trả về hàm chỉ chạy việc tiếp theo khi không còn dữ liệu chưa lưu. */
export function useUnsaved(source: UnsavedSource) {
  const registry = useContext(UnsavedContext);
  const latest = useRef(source);
  useEffect(() => {
    latest.current = source;
  });
  const [stable] = useState<UnsavedSource>(() => ({
    pending: () => latest.current.pending(),
    save: () => latest.current.save(),
    discard: () => latest.current.discard(),
  }));
  useEffect(() => {
    registry?.sources.add(stable);
    return () => {
      registry?.sources.delete(stable);
    };
  }, [registry, stable]);

  return useCallback(
    (proceed: () => void) => {
      const labels = stable.pending();
      if (registry && labels.length > 0) registry.ask({ sources: [stable], labels, proceed });
      else proceed();
    },
    [registry, stable],
  );
}
