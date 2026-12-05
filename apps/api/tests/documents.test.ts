import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';
import { renderDocx, scanDocx } from '../src/documents/docx.js';
import { describeFields } from '../src/documents/placeholders.js';
import { formatValues } from '../src/documents/values.js';
import { renderXlsx, scanXlsx, shiftFormula } from '../src/documents/xlsx.js';
import { makeDocx, textOf } from './helpers/office.js';

const CV01 = readFileSync(fileURLToPath(new URL('../../../samples/CV01.docx', import.meta.url)));

describe('Word', () => {
  it('nhận trường bị Word tách thành nhiều đoạn, giữ định dạng, không còn placeholder', () => {
    const template = makeDocx(
      '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Ông {ho_</w:t></w:r><w:r><w:t>ten}.</w:t></w:r></w:p>',
    );
    expect(scanDocx(template).scalars).toEqual(['ho_ten']);
    const output = renderDocx(template, { ho_ten: 'Nguyễn <A> & B' });
    expect(textOf(output)).toContain('Ông Nguyễn <A> & B.');
    expect(new PizZip(output).files['word/document.xml']!.asText()).toContain('<w:b/>');
  });

  it('bảng lặp', () => {
    const template = makeDocx(
      '<w:p><w:r><w:t>{#danh_sach}</w:t></w:r></w:p><w:p><w:r><w:t>{ten}</w:t></w:r></w:p><w:p><w:r><w:t>{/danh_sach}</w:t></w:r></w:p>',
    );
    expect(scanDocx(template).lists).toEqual({ danh_sach: ['ten'] });
    expect(textOf(renderDocx(template, { danh_sach: [{ ten: 'Một' }, { ten: 'Hai' }] }))).toBe(
      'MộtHai',
    );
  });

  it('từ chối sai cú pháp, tên trường lạ ký tự, chèn XML thô và macro', () => {
    const paragraph = (text: string) => makeDocx(`<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`);
    expect(() => scanDocx(paragraph('{ho_ten'))).toThrow(/sai cú pháp/);
    expect(() => scanDocx(paragraph('{Họ tên}'))).toThrow(/không hợp lệ/);
    expect(() => scanDocx(paragraph('{@xml}'))).toThrow(/@/);
    const macro = new PizZip(paragraph('x'));
    macro.file('word/vbaProject.bin', 'x');
    expect(() => scanDocx(macro.generate({ type: 'nodebuffer' }))).toThrow(/macro/);
  });

  it('CV01 thật: đủ 8 trường, xuất ra không còn placeholder', () => {
    const scan = scanDocx(CV01);
    expect([...scan.scalars].sort()).toEqual([
      'chuc_vu',
      'den_ngay',
      'don_vi',
      'ho_ten',
      'ngay_qd_cu',
      'so_qd_cu',
      'thoi_han',
      'trinh_do',
    ]);
    const fields = describeFields(scan);
    expect(fields.every((f) => f.known)).toBe(true);
    const data = formatValues(fields, {
      ho_ten: 'Nguyễn Văn Mẫu',
      trinh_do: 'PGS. TS.',
      chuc_vu: 'Trưởng khoa',
      don_vi: 'Khoa Mẫu',
      so_qd_cu: '12/QĐ-ĐHSPKT',
      ngay_qd_cu: '2022-01-05',
      den_ngay: '2027-01-10',
      thoi_han: '05',
    });
    const text = textOf(renderDocx(CV01, data));
    expect(text).not.toMatch(/[{}]/);
    expect(text).toContain('PGS. TS. Nguyễn Văn Mẫu');
    expect(text).toContain('ngày 05/01/2022');
    expect(text).toContain('Đến hết ngày 10/01/2027');
  });
});

describe('giá trị form', () => {
  const fields = describeFields({
    scalars: ['ho_ten', 'so_van_ban', 'ngay_thang_ky', 'ghi_chu_them'],
    lists: {},
  });

  it('chặn và liệt kê trường bắt buộc còn thiếu; số văn bản được để trống', () => {
    expect(() => formatValues(fields, {})).toThrow(/Họ và tên, ghi_chu_them/);
  });

  it('định dạng dòng ngày ký', () => {
    const base = { ho_ten: 'A', ghi_chu_them: 'x' };
    expect(formatValues(fields, { ...base, ngay_thang_ky: '2026-01-05' }).ngay_thang_ky).toBe(
      'ngày 05 tháng 01 năm 2026',
    );
    expect(formatValues(fields, base).ngay_thang_ky).toMatch(/^ngày\s+tháng\s+năm\s+$/);
  });
});

describe('Excel', () => {
  async function makeTemplate() {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('TH');
    sheet.mergeCells('A1:C1');
    sheet.getCell('A1').value = 'Tổng hợp của {don_vi}';
    sheet.addRow(['STT', 'Hội nghị', 'Đồng ý']);
    sheet.addRow(['{#ds}{stt}', '{ten}', '{dong_y}{/ds}']);
    sheet.getCell('C3').border = { bottom: { style: 'thick' } };
    sheet.getRow(3).height = 30;
    sheet.getCell('A4').value = 'Tổng cộng';
    sheet.mergeCells('A4:B4');
    sheet.getCell('C4').value = { formula: 'SUM(C3:C3)' };
    sheet.getCell('A6').value = 'Người lập: {nguoi_ky}';
    sheet.pageSetup = { orientation: 'landscape', printArea: 'A1:C6' };
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  it('quét trường và bảng lặp', async () => {
    const scan = await scanXlsx(await makeTemplate());
    expect(scan.scalars.sort()).toEqual(['don_vi', 'nguoi_ky']);
    expect(scan.lists).toEqual({ ds: ['stt', 'ten', 'dong_y'] });
  });

  it('lặp dòng, giữ ô gộp, định dạng, thiết lập in; công thức tổng bao đủ dòng thêm', async () => {
    const output = await renderXlsx(
      await makeTemplate(),
      {
        don_vi: 'Khoa Mẫu',
        nguoi_ky: 'Người Ký',
        ds: [
          { stt: '1', ten: 'Cán bộ chủ chốt', dong_y: '10' },
          { stt: '2', ten: 'Cấp ủy', dong_y: '5' },
          { stt: '3', ten: 'Lãnh đạo', dong_y: '3' },
        ],
      },
      new Set(['dong_y']),
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(output as unknown as ExcelJS.Buffer);
    const sheet = workbook.getWorksheet('TH')!;
    expect(sheet.getCell('A1').value).toBe('Tổng hợp của Khoa Mẫu');
    expect([3, 4, 5].map((r) => sheet.getCell(`B${r}`).value)).toEqual([
      'Cán bộ chủ chốt',
      'Cấp ủy',
      'Lãnh đạo',
    ]);
    expect(sheet.getCell('C5').value).toBe(3);
    expect(sheet.getCell('C5').border?.bottom?.style).toBe('thick');
    expect(sheet.getRow(5).height).toBe(30);
    expect(sheet.getCell('C6').formula).toBe('SUM(C3:C5)');
    expect(sheet.model.merges.sort()).toEqual(['A1:C1', 'A6:B6']);
    expect(sheet.getCell('A8').value).toBe('Người lập: Người Ký');
    expect(sheet.pageSetup.orientation).toBe('landscape');
    expect(sheet.pageSetup.printArea).toBe('A1:C8');
  });

  it('dịch tham chiếu công thức', () => {
    expect(shiftFormula('SUM(C3:C3)+A9+$B$2&"A9"', 3, 2)).toBe('SUM(C3:C5)+A11+$B$2&"A9"');
  });
});
