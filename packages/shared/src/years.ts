/** Ô nhập năm: chỉ giữ chữ số, tối đa 4 ký tự (áp dụng cả khi gõ và dán). */
export function cleanYearInput(value: string | undefined): string {
  return (value ?? '').replace(/\D/g, '').slice(0, 4);
}

export const MIN_RATING_YEAR = 2000;

/** Thông báo lỗi của năm xếp loại đã nhập; null nếu hợp lệ. Không nhận năm chưa tới. */
export function yearInputError(
  value: string,
  currentYear = new Date().getFullYear(),
): string | null {
  if (!/^\d{4}$/.test(value)) return 'Năm gồm đúng 4 chữ số (xxxx)';
  const year = Number(value);
  return year >= MIN_RATING_YEAR && year <= currentYear
    ? null
    : `Năm từ ${MIN_RATING_YEAR} đến ${currentYear}`;
}
