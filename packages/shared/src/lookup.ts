/** Đối chiếu tên ghi trong file Excel với danh mục (đơn vị, chức vụ, trình độ). */

/** Bỏ khác biệt hoa thường, khoảng trắng thừa, dấu tiếng Việt dựng sẵn hay tổ hợp. */
export function normalizeLabel(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('vi');
}

/** Bỏ thêm mọi khoảng trắng và dấu chấm: "PGS. TS." là "PGS.TS". */
export function looseLabel(value: string): string {
  return normalizeLabel(value).replace(/[\s.]/g, '');
}

/**
 * Bảng tra theo mã (tên viết tắt) và theo tên đầy đủ. Mã được ưu tiên; tên đầy đủ
 * trùng ở nhiều mục thì không nhận, để không gán nhầm đơn vị.
 */
export function buildLookup<T extends { id: number }>(
  items: T[],
  codeOf: (item: T) => string,
  nameOf: (item: T) => string,
): Map<string, number> {
  const names = new Map<string, number | null>();
  for (const item of items) {
    const name = normalizeLabel(nameOf(item));
    names.set(name, names.has(name) ? null : item.id);
  }
  const result = new Map<string, number>();
  for (const [name, id] of names) if (id !== null) result.set(name, id);
  for (const item of items) result.set(normalizeLabel(codeOf(item)), item.id);
  return result;
}
