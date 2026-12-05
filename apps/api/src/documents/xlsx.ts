/**
 * Trộn mẫu Excel: {truong} trong ô; bảng lặp theo dòng, đánh dấu {#ds} và {/ds} trên cùng một dòng.
 * Chèn dòng được tự xử lý (ô gộp, định dạng, công thức, vùng in) vì exceljs không dịch các phần này.
 * Giới hạn: chưa dịch định dạng có điều kiện, vùng đặt tên và công thức tham chiếu sang sheet khác.
 */
import ExcelJS from 'exceljs';
import { openOfficeZip, type RenderData } from './docx.js';
import { assertFieldName, templateError, type ScanResult } from './placeholders.js';

const TOKEN = /\{([#/]?)([^{}]*)\}/g;

async function load(buffer: Buffer): Promise<ExcelJS.Workbook> {
  openOfficeZip(buffer, 'xl/workbook.xml');
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw templateError('Không đọc được file Excel.');
  }
  return workbook;
}

/** Nội dung chữ của ô (kể cả ô định dạng nhiều kiểu); ô công thức, số, ngày trả null. */
function cellString(cell: ExcelJS.Cell): string | null {
  const { value } = cell;
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'richText' in value) {
    return value.richText.map((r) => r.text).join('');
  }
  return null;
}

/** Ô gộp lặp lại giá trị ở mọi ô con nên chỉ xử lý ô gốc. */
function eachTextCell(row: ExcelJS.Row, visit: (cell: ExcelJS.Cell, text: string) => void) {
  row.eachCell((cell) => {
    if (cell.isMerged && cell.master.address !== cell.address) return;
    const text = cellString(cell);
    if (text?.includes('{')) visit(cell, text);
  });
}

interface RowTags {
  list: string | null;
  names: string[];
}

function rowTags(row: ExcelJS.Row): RowTags {
  const names: string[] = [];
  const opened: string[] = [];
  const closed: string[] = [];
  eachTextCell(row, (_cell, text) => {
    for (const [, mark, name = ''] of text.matchAll(TOKEN)) {
      assertFieldName(name);
      if (mark === '#') opened.push(name);
      else if (mark === '/') closed.push(name);
      else names.push(name);
    }
  });
  if (opened.length === 0 && closed.length === 0) return { list: null, names };
  if (opened.length !== 1 || closed.length !== 1 || opened[0] !== closed[0]) {
    throw templateError(
      `Dòng ${row.number}: bảng lặp phải mở {#ten} và đóng {/ten} trên cùng một dòng.`,
    );
  }
  return { list: opened[0]!, names };
}

export async function scanXlsx(buffer: Buffer): Promise<ScanResult> {
  const workbook = await load(buffer);
  const scalars = new Set<string>();
  const lists: Record<string, Set<string>> = {};
  for (const sheet of workbook.worksheets) {
    sheet.eachRow((row) => {
      const { list, names } = rowTags(row);
      const target = list ? (lists[list] ??= new Set()) : scalars;
      for (const name of names) target.add(name);
    });
  }
  return {
    scalars: [...scalars],
    lists: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, [...v]])),
  };
}

const REFERENCE =
  /(?<![A-Za-z0-9_!'.])(\$?[A-Z]{1,3}\$?)(\d+)(?::(\$?[A-Z]{1,3}\$?)(\d+))?(?![\d(A-Za-z_])/g;

/** Dịch tham chiếu khi chèn `added` dòng ngay sau dòng `loopRow`; vùng chứa dòng lặp được nới ra. */
export function shiftFormula(formula: string, loopRow: number, added: number): string {
  // Bỏ qua phần nằm trong dấu nháy kép.
  return formula
    .split('"')
    .map((part, index) =>
      index % 2
        ? part
        : part.replace(
            REFERENCE,
            (_m, col1: string, row1: string, col2?: string, row2?: string) => {
              const start = Number(row1) > loopRow ? Number(row1) + added : Number(row1);
              if (!col2) return `${col1}${start}`;
              const end = Number(row2) >= loopRow ? Number(row2) + added : Number(row2);
              return `${col1}${start}:${col2}${end}`;
            },
          ),
    )
    .join('"');
}

interface Range {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

function insertRows(sheet: ExcelJS.Worksheet, loopRow: number, added: number) {
  const merges: Range[] = (sheet.model.merges ?? []).map((address) => {
    const [a, b = a] = address.split(':') as [string, string?];
    const first = sheet.getCell(a);
    const last = sheet.getCell(b);
    return {
      top: Number(first.row),
      left: Number(first.col),
      bottom: Number(last.row),
      right: Number(last.col),
    };
  });
  for (const m of merges) sheet.unMergeCells(m.top, m.left, m.bottom, m.right);

  // Dịch các dòng phía dưới, làm từ dưới lên để không ghi đè.
  const lastRow = sheet.rowCount;
  const columns = sheet.columnCount;
  const copy = (from: number, to: number) => {
    const source = sheet.getRow(from);
    const target = sheet.getRow(to);
    target.height = source.height;
    for (let c = 1; c <= columns; c++) {
      const a = source.getCell(c);
      const b = target.getCell(c);
      b.value = a.value;
      b.style = structuredClone(a.style);
    }
  };
  for (let r = lastRow; r > loopRow; r--) copy(r, r + added);
  for (let i = 1; i <= added; i++) copy(loopRow, loopRow + i);

  for (const m of merges) {
    if (m.top > loopRow) {
      sheet.mergeCells(m.top + added, m.left, m.bottom + added, m.right);
    } else if (m.top === loopRow && m.bottom === loopRow) {
      for (let i = 0; i <= added; i++) sheet.mergeCells(loopRow + i, m.left, loopRow + i, m.right);
    } else {
      const bottom = m.bottom >= loopRow ? m.bottom + added : m.bottom;
      sheet.mergeCells(m.top, m.left, bottom, m.right);
    }
  }

  sheet.eachRow((row) => {
    // Các dòng lặp mới giữ công thức tương đối của chính dòng đó.
    const offset = row.number > loopRow && row.number <= loopRow + added ? row.number - loopRow : 0;
    row.eachCell((cell) => {
      const value = cell.value;
      if (!value || typeof value !== 'object' || !('formula' in value) || !value.formula) return;
      const formula = offset
        ? value.formula.replace(
            new RegExp(`(?<![A-Za-z0-9_!'.])([A-Z]{1,3})${loopRow}(?![\\d(A-Za-z_])`, 'g'),
            `$1${loopRow + offset}`,
          )
        : shiftFormula(value.formula, loopRow, added);
      cell.value = { formula };
    });
  });

  const area = sheet.pageSetup.printArea;
  if (area) sheet.pageSetup.printArea = shiftFormula(area, loopRow, added);
}

function fill(row: ExcelJS.Row, lookup: (name: string) => string, numbers: Set<string>) {
  eachTextCell(row, (cell, text) => {
    const whole = /^\{([a-z0-9_]+)\}$/.exec(text.replace(/\{[#/][^{}]*\}/g, '').trim());
    // Ô chỉ chứa một trường kiểu số thì ghi dạng số để công thức tính được.
    if (whole && numbers.has(whole[1]!)) {
      const raw = lookup(whole[1]!);
      cell.value = raw === '' ? null : Number(raw);
      return;
    }
    cell.value = text.replace(TOKEN, (_m, mark: string, name: string) =>
      mark ? '' : lookup(name),
    );
  });
}

export async function renderXlsx(
  template: Buffer,
  data: RenderData,
  numberFields: Set<string> = new Set(),
): Promise<Buffer> {
  const workbook = await load(template);
  const scalar = (name: string) => {
    const value = data[name];
    return typeof value === 'string' ? value : '';
  };
  for (const sheet of workbook.worksheets) {
    const loops: { row: number; list: string }[] = [];
    sheet.eachRow((row, number) => {
      const { list } = rowTags(row);
      if (list) loops.push({ row: number, list });
    });
    // Xử lý từ dưới lên để số dòng của bảng phía trên không đổi.
    const expanded: { row: number; added: number; items: Record<string, string>[] }[] = [];
    for (const loop of loops.reverse()) {
      const items = (data[loop.list] as Record<string, string>[] | undefined) ?? [];
      const added = Math.max(items.length - 1, 0);
      if (added > 0) insertRows(sheet, loop.row, added);
      for (const done of expanded) done.row += added;
      expanded.push({ row: loop.row, added, items });
    }
    const loopRows = new Set<number>();
    for (const { row, added, items } of expanded) {
      for (let i = 0; i <= added; i++) {
        loopRows.add(row + i);
        fill(sheet.getRow(row + i), (name) => items[i]?.[name] ?? '', numberFields);
      }
    }
    sheet.eachRow((row, number) => {
      if (!loopRows.has(number)) fill(row, scalar, numberFields);
    });
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
