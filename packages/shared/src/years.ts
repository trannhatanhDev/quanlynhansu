/** Ô nhập năm: chỉ giữ chữ số, tối đa 4 ký tự (áp dụng cả khi gõ và dán). */
export function cleanYearInput(value: string | undefined): string {
  return (value ?? '').replace(/\D/g, '').slice(0, 4);
}

/** Thông báo lỗi của năm đã nhập; null nếu hợp lệ. */
export function yearInputError(value: string): string | null {
  if (!/^\d{4}$/.test(value)) return 'Năm gồm đúng 4 chữ số (xxxx)';
  const year = Number(value);
  return year >= 2000 && year <= 2100 ? null : 'Năm từ 2000 đến 2100';
}
