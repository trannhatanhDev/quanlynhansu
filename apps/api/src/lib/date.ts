/** Chuyển giữa cột DATE của MySQL (00:00 UTC) và chuỗi YYYY-MM-DD. */
export function toDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

export function toDateOrNull(value: string | null): Date | null {
  return value ? toDate(value) : null;
}

export function toIso(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function toIsoOrNull(value: Date | null): string | null {
  return value ? toIso(value) : null;
}

/** Ngày hôm nay theo giờ Việt Nam. */
export function todayIso(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
}
