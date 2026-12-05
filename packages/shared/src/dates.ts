/** Ngày nghiệp vụ luôn ở dạng chuỗi YYYY-MM-DD, không kèm múi giờ. */
export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Cộng số năm; ngày 29/02 rơi vào năm thường thì lấy 28/02. */
export function addYearsToIsoDate(value: string, years: number): string {
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year + years, month, 0)).getUTCDate();
  const result = new Date(Date.UTC(year + years, month - 1, Math.min(day, lastDay)));
  return result.toISOString().slice(0, 10);
}

export function formatVietnameseDate(value: string | null | undefined): string {
  return value ? value.split('-').reverse().join('/') : '';
}
