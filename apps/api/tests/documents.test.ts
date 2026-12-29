import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';
import { renderDocx, scanDocx } from '../src/documents/docx.js';
import { assertListsSupported, describeFields } from '../src/documents/placeholders.js';
import { sameOfficeContent } from '../src/documents/same-content.js';
import { formatValues } from '../src/documents/values.js';
import { renderXlsx, scanXlsx, shiftFormula } from '../src/documents/xlsx.js';
import { makeCv01, makeDocx, textOf } from './helpers/office.js';

const CV01 = makeCv01();

describe('So nội dung file Office', () => {
  const file = (text: string, editedAt: string) => {
    const zip = new PizZip(makeDocx(`<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`));
    zip.file('docProps/core.xml', `<sua-luc>${editedAt}</sua-luc>`);
    return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
  };

  it('chỉ khác giờ sửa thì coi là giống; khác chữ hoặc file hỏng thì coi là khác', () => {
    expect(sameOfficeContent(file('Một', '08:00'), file('Một', '09:00'))).toBe(true);
    expect(sameOfficeContent(file('Một', '08:00'), file('Hai', '08:00'))).toBe(false);
    expect(sameOfficeContent(file('Một', '08:00'), Buffer.from('PK hỏng'))).toBe(false);
  });
});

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

  it('mẫu CV01 giả: đủ 8 trường, xuất ra không còn placeholder', () => {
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
    // Từ tháng 3 bỏ số 0 ở tháng, ngày vẫn 2 chữ số.
    const sign = (iso: string) =>
      formatValues(fields, { ...base, ngay_thang_ky: iso }).ngay_thang_ky;
    expect(sign('2026-02-28')).toBe('ngày 28 tháng 02 năm 2026');
    expect(sign('2026-03-05')).toBe('ngày 05 tháng 3 năm 2026');
    expect(sign('2026-12-01')).toBe('ngày 01 tháng 12 năm 2026');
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

describe('ngày dạng dd/m/yyyy', () => {
  it('tháng 01, 02 giữ số 0; từ tháng 3 bỏ số 0', () => {
    const fields = describeFields({ scalars: ['ngay_ky'], lists: {} });
    const out = (iso: string) => formatValues(fields, { ngay_ky: iso }).ngay_ky;
    expect(out('2026-01-09')).toBe('09/01/2026');
    expect(out('2026-02-10')).toBe('10/02/2026');
    expect(out('2026-03-09')).toBe('09/3/2026');
    expect(out('2026-09-30')).toBe('30/9/2026');
    expect(out('2026-10-05')).toBe('05/10/2026');
  });
});

describe('bảng lặp của bước 5', () => {
  const cell = (text: string) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
  const table = (...rows: string[]) =>
    `<w:tbl>${rows.map((r) => `<w:tr>${r}</w:tr>`).join('')}</w:tbl>`;

  it('dòng bảng Word lặp theo số hội nghị', () => {
    const template = makeDocx(
      table(
        cell('Hội nghị') + cell('Đồng ý'),
        cell('{#hoi_nghi}{loai_hoi_nghi}') + cell('{dong_y}{/hoi_nghi}'),
      ),
    );
    const scan = scanDocx(template);
    expect(scan.lists).toEqual({ hoi_nghi: ['loai_hoi_nghi', 'dong_y'] });
    const output = renderDocx(template, {
      hoi_nghi: [
        { loai_hoi_nghi: 'Cán bộ chủ chốt', dong_y: '15' },
        { loai_hoi_nghi: 'Lãnh đạo', dong_y: '6' },
      ],
    });
    expect(textOf(output)).toBe('Hội nghịĐồng ýCán bộ chủ chốt15Lãnh đạo6');
    expect(new PizZip(output).files['word/document.xml']!.asText().match(/<w:tr>/g)).toHaveLength(
      3,
    );
  });

  it('chỉ nhận bảng và cột có trong từ điển', () => {
    expect(() =>
      assertListsSupported({ scalars: [], lists: { hoi_nghi: ['stt', 'dong_y'] } }),
    ).not.toThrow();
    expect(() => assertListsSupported({ scalars: [], lists: { danh_sach: ['ten'] } })).toThrow(
      /chưa được hỗ trợ/,
    );
    expect(() => assertListsSupported({ scalars: [], lists: { hoi_nghi: ['ten_la'] } })).toThrow(
      /không có cột/,
    );
  });

  it('cột của bảng lặp thuộc từ điển, trường bảng lặp không bắt người dùng nhập', () => {
    const fields = describeFields({
      scalars: ['ho_ten'],
      lists: { thanh_phan: ['stt', 'ho_ten'] },
    });
    expect(fields.filter((f) => f.list !== null).every((f) => f.known && !f.required)).toBe(true);
    expect(formatValues(fields, { ho_ten: 'A' })).toEqual({ ho_ten: 'A' });
  });
});

describe('mẫu giả của bước 5 trong samples/', () => {
  const sample = (name: string) =>
    readFileSync(fileURLToPath(new URL(`../../../samples/${name}`, import.meta.url)));

  it('BB05_HN, BB05_KP: mọi trường đều trong từ điển và xuất ra không còn placeholder', () => {
    for (const name of ['BB05_HN.docx', 'BB05_KP.docx']) {
      const scan = scanDocx(sample(name));
      assertListsSupported(scan);
      const fields = describeFields(scan);
      expect(
        fields.filter((f) => !f.known),
        name,
      ).toEqual([]);
      const data: Record<string, string | Record<string, string>[]> = {};
      for (const f of fields) if (f.list === null) data[f.name] = 'X';
      data.thanh_phan = [{ stt: '1', ho_ten: 'A', chuc_vu: 'B', vai_tro: 'C' }];
      data.ban_kiem_phieu = [{ stt: '1', ho_ten: 'A', chuc_vu: 'B', vai_tro: 'C' }];
      expect(textOf(renderDocx(sample(name), data)), name).not.toMatch(/[{}]/);
    }
  });

  it('TH05: bảng lặp hoi_nghi, công thức tổng bao đủ dòng', async () => {
    const scan = await scanXlsx(sample('TH05.xlsx'));
    assertListsSupported(scan);
    expect(describeFields(scan).filter((f) => !f.known)).toEqual([]);
    const item = (n: number) => ({
      stt: String(n),
      loai_hoi_nghi: `HN ${n}`,
      thoi_gian_hop: '',
      trieu_tap: '10',
      co_mat: '9',
      phat_ra: '9',
      thu_ve: '9',
      hop_le: '9',
      khong_hop_le: '0',
      dong_y: '7',
      khong_dong_y: '2',
      ty_le_dong_y: '77,78%',
      ket_luan_hoi_nghi: 'Trên 50%',
    });
    const output = await renderXlsx(
      sample('TH05.xlsx'),
      { hoi_nghi: [item(1), item(2), item(3)], ho_ten: 'A', so_hoi_nghi: '3' },
      new Set([
        'stt',
        'trieu_tap',
        'co_mat',
        'phat_ra',
        'thu_ve',
        'hop_le',
        'khong_hop_le',
        'dong_y',
        'khong_dong_y',
      ]),
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(output as unknown as ExcelJS.Buffer);
    const sheet = workbook.getWorksheet('TH05')!;
    expect(sheet.getCell('J8').formula).toBe('SUM(J5:J7)');
    expect(sheet.getCell('A8').value).toBe('Tổng');
  });
});

describe('mẫu giả của bước 6–8 trong samples/', () => {
  const sample = (name: string) =>
    readFileSync(fileURLToPath(new URL(`../../../samples/${name}`, import.meta.url)));

  it('TT06, TT07, QD08: mọi trường đều trong từ điển', () => {
    for (const name of ['TT06.docx', 'TT07.docx', 'QD08.docx']) {
      const scan = scanDocx(sample(name));
      assertListsSupported(scan);
      expect(
        describeFields(scan).filter((f) => !f.known),
        name,
      ).toEqual([]);
    }
    expect(scanDocx(sample('TT06.docx')).lists).toHaveProperty('hoi_nghi');
  });
});
