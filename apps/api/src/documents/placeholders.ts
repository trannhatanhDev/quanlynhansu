import { FIELD_DICTIONARY, isKnownField, type TemplateField } from '@qlns/shared';
import { AppError } from '../lib/app-error.js';

/** Một trường trơn hoặc một bảng lặp cùng các trường bên trong. */
export interface ScanResult {
  scalars: string[];
  lists: Record<string, string[]>;
}

export const FIELD_NAME = /^[a-z0-9_]+$/;

export function templateError(message: string): AppError {
  return new AppError(400, 'INVALID_TEMPLATE', message);
}

export function assertFieldName(name: string): void {
  if (!FIELD_NAME.test(name)) {
    throw templateError(
      `Trường "{${name.slice(0, 60)}}" không hợp lệ. Tên trường chỉ gồm chữ thường không dấu, số và dấu _.`,
    );
  }
}

/** Danh sách trường của mẫu; giữ khai báo của phiên bản trước cho trường ngoài từ điển. */
export function describeFields(scan: ScanResult, previous: TemplateField[] = []): TemplateField[] {
  const describe = (name: string, list: string | null): TemplateField => {
    if (list === null && isKnownField(name)) {
      return { name, ...FIELD_DICTIONARY[name], known: true, list };
    }
    const old = previous.find((f) => f.name === name && f.list === list && !f.known);
    return old ?? { name, label: name, type: 'text', required: true, known: false, list };
  };
  return [
    ...scan.scalars.map((name) => describe(name, null)),
    ...Object.entries(scan.lists).flatMap(([list, names]) => names.map((n) => describe(n, list))),
  ];
}
