/** Kiểm tra giá trị form và đổi sang chữ để điền vào mẫu. */
import { isValidIsoDate, type TemplateField } from '@qlns/shared';
import { AppError } from '../lib/app-error.js';

const parts = (iso: string) => iso.split('-') as [string, string, string];

/** Quy ước văn bản hành chính: ngày luôn 2 chữ số; tháng 01, 02 giữ số 0, từ tháng 3 bỏ số 0. */
const monthText = (month: string) => (Number(month) >= 3 ? String(Number(month)) : month);

function formatDate(name: string, iso: string): string {
  if (name === 'ngay_thang_ky') {
    // Chưa có ngày ký thì chừa chỗ để ghi tay.
    if (!iso) return 'ngày      tháng      năm      ';
    const [year, month, day] = parts(iso);
    return `ngày ${day} tháng ${monthText(month)} năm ${year}`;
  }
  if (!iso) return '';
  const [year, month, day] = parts(iso);
  return `${day}/${monthText(month)}/${year}`;
}

export function formatValues(
  fields: TemplateField[],
  values: Record<string, string>,
): Record<string, string> {
  const missing: string[] = [];
  const invalid: string[] = [];
  const result: Record<string, string> = {};
  for (const field of fields) {
    if (field.list !== null) {
      throw new AppError(
        400,
        'LIST_NOT_SUPPORTED',
        `Mẫu có bảng lặp "${field.list}", dữ liệu cho bảng lặp sẽ được hỗ trợ ở giai đoạn P4.`,
      );
    }
    const value = (values[field.name] ?? '').trim();
    if (!value && field.required) missing.push(field.label);
    if (value && field.type === 'date' && !isValidIsoDate(value)) invalid.push(field.label);
    if (value && field.type === 'number' && !/^-?\d+(\.\d+)?$/.test(value)) {
      invalid.push(field.label);
    }
    result[field.name] =
      field.type === 'date' && !invalid.includes(field.label)
        ? formatDate(field.name, value)
        : value;
  }
  if (missing.length) {
    throw new AppError(400, 'MISSING_FIELDS', `Còn thiếu trường bắt buộc: ${missing.join(', ')}.`);
  }
  if (invalid.length) {
    throw new AppError(400, 'INVALID_FIELDS', `Giá trị không hợp lệ: ${invalid.join(', ')}.`);
  }
  return result;
}
