export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: { path: string; message: string }[] = [],
  ) {
    super(message);
  }
}

let onUnauthenticated = () => {};
export function setUnauthenticatedHandler(handler: () => void) {
  onUnauthenticated = handler;
}

async function send(method: string, url: string, body?: unknown): Promise<Response> {
  const isForm = body instanceof FormData;
  const response = await fetch(`/api${url}`, {
    method,
    headers: {
      'X-Requested-With': 'qlns',
      ...(body !== undefined && !isForm && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  if (response.ok) return response;

  const payload = await response.json().catch(() => null);
  const error = payload?.error;
  if (response.status === 401 && error?.code === 'UNAUTHENTICATED') onUnauthenticated();
  const detail = error?.fields?.map((f: { message: string }) => f.message).join('; ');
  throw new ApiError(
    response.status,
    error?.code ?? 'ERROR',
    [error?.message ?? 'Không kết nối được máy chủ.', detail].filter(Boolean).join(' '),
    error?.fields,
  );
}

async function json<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await send(method, url, body);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const api = {
  get: <T>(url: string) => json<T>('GET', url),
  post: <T = void>(url: string, body?: unknown) => json<T>('POST', url, body),
  put: <T = void>(url: string, body?: unknown) => json<T>('PUT', url, body),
  delete: (url: string) => json<void>('DELETE', url),
  /** Lấy file qua API (có kiểm tra quyền) để xem trước. */
  async blob(url: string) {
    return (await send('GET', url)).blob();
  },
  /** Tải file qua API (có kiểm tra quyền) rồi lưu xuống máy. */
  async download(url: string, filename: string) {
    const blob = await (await send('GET', url)).blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  },
};
