import { describe, expect, it } from 'vitest';
import { buildLookup, looseLabel, normalizeLabel } from './lookup.js';

describe('đối chiếu tên khi nhập Excel', () => {
  const units = [
    { id: 1, shortName: 'Khoa CK', name: 'Khoa Cơ khí' },
    { id: 2, shortName: 'BM1', name: 'Bộ môn Chung' },
    { id: 3, shortName: 'BM2', name: 'Bộ môn Chung' },
  ];
  const map = buildLookup(
    units,
    (u) => u.shortName,
    (u) => u.name,
  );
  const find = (value: string) => map.get(normalizeLabel(value));

  it('nhận cả tên viết tắt và tên đầy đủ', () => {
    expect(find('khoa ck')).toBe(1);
    expect(find('  Khoa   Cơ khí ')).toBe(1);
    expect(find('Khoa Cơ khí'.normalize('NFD'))).toBe(1);
  });

  it('tên đầy đủ trùng nhiều đơn vị thì không đoán', () => {
    expect(find('Bộ môn Chung')).toBeUndefined();
    expect(find('BM2')).toBe(3);
  });

  it('trình độ bỏ qua dấu chấm và khoảng trắng, không bỏ chữ cái', () => {
    expect(looseLabel('PGS. TS.')).toBe('pgsts');
    expect(looseLabel('ThS')).not.toBe(looseLabel('Th'));
  });
});
