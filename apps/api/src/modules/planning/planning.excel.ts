import {
  PLANNING_STATUS_LABELS,
  isValidIsoDate,
  type PlanningImportResult,
  type PlanningImportRow,
  type PlanningPositionRow,
  type PlanningRowDto,
  type PlanningStatusCode,
  buildLookup,
  normalizeLabel,
} from '@qlns/shared';
import ExcelJS from 'exceljs';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import type { Actor } from '../../lib/context.js';
import { toDate } from '../../lib/date.js';
import { assertEditable, viewableWhere } from '../persons/persons.service.js';

const MAX_ROWS = 2000;
const SHEET = 'Quy hoạch';

const COLUMNS = [
  { key: 'nationalId', header: 'Số CCCD (*)', width: 18 },
  { key: 'position', header: 'Chức vụ quy hoạch (*, mã hoặc tên)', width: 32 },
  { key: 'unit', header: 'Đơn vị (*, tên viết tắt hoặc tên)', width: 30 },
  { key: 'term', header: 'Nhiệm kỳ quy hoạch (*)', width: 22 },
  { key: 'decisionNo', header: 'Số văn bản', width: 16 },
  { key: 'decisionSymbol', header: 'Ký hiệu', width: 16 },
  { key: 'decisionDate', header: 'Ngày ban hành (dd/mm/yyyy)', width: 24 },
  { key: 'status', header: 'Trạng thái (để trống = Đang quy hoạch)', width: 34 },
] as const;
type Key = (typeof COLUMNS)[number]['key'];

const lower = (v: string) => v.trim().toLocaleLowerCase('vi');

export async function buildImportTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(SHEET);
  sheet.columns = COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  sheet.getRow(1).font = { bold: true };
  for (const key of ['nationalId', 'decisionNo', 'decisionSymbol', 'decisionDate']) {
    sheet.getColumn(key).numFmt = '@';
  }
  sheet.addRow({
    nationalId: '001099000001',
    position: 'Trưởng khoa',
    unit: 'KHOA',
    term: '2025-2030',
    decisionNo: '15',
    decisionSymbol: 'QĐ-ĐU',
    decisionDate: '04/03/2025',
    status: PLANNING_STATUS_LABELS.PLANNED,
  });
  const note = workbook.addWorksheet('Hướng dẫn');
  note.getColumn(1).width = 100;
  [
    'Mỗi dòng là một người được quy hoạch một chức vụ trong một nhiệm kỳ quy hoạch. Dòng 2 của sheet "Quy hoạch" là ví dụ, hãy xóa trước khi nhập.',
    'Số CCCD phải là hồ sơ đã có trong hệ thống và thuộc đơn vị bạn phụ trách.',
    'Chức vụ, đơn vị, nhiệm kỳ phải có trong danh mục (viết đúng mã/tên).',
    `Trạng thái: ${Object.values(PLANNING_STATUS_LABELS).join(', ')}.`,
    `Tối đa ${MAX_ROWS} dòng. Dòng trùng (cùng người, chức vụ, đơn vị, nhiệm kỳ) hoặc lỗi bị bỏ qua, dòng hợp lệ vẫn được nhập.`,
  ].forEach((t) => note.addRow([t]));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const cellText = (cell: ExcelJS.Cell): string => {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object' && 'richText' in v)
    return v.richText
      .map((r) => r.text)
      .join('')
      .trim();
  if (typeof v === 'object' && 'text' in v) return String(v.text).trim();
  return String(v).trim();
};

/** dd/mm/yyyy, yyyy-mm-dd hoặc ô ngày của Excel thành YYYY-MM-DD; sai thì null. */
function parseDate(text: string): string | null {
  if (!text) return '';
  let iso = text;
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  if (m) iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return isValidIsoDate(iso) ? iso : null;
}

async function readRows(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new AppError(400, 'INVALID_FILE', 'Không đọc được file. Hãy dùng file .xlsx theo mẫu.');
  }
  const sheet = workbook.getWorksheet(SHEET) ?? workbook.worksheets[0];
  if (!sheet) throw new AppError(400, 'INVALID_FILE', 'File không có dữ liệu.');
  const rows: ({ row: number } & Record<Key, string>)[] = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const values = Object.fromEntries(
      COLUMNS.map((c, i) => [c.key, cellText(row.getCell(i + 1))]),
    ) as Record<Key, string>;
    if (Object.values(values).every((v) => v === '')) return;
    rows.push({ row: number, ...values });
  });
  if (rows.length > MAX_ROWS) {
    throw new AppError(400, 'TOO_MANY_ROWS', `Tối đa ${MAX_ROWS} dòng mỗi lần nhập.`);
  }
  return rows;
}

class DryRun extends Error {}

const IMPORT_TRANSACTION = { timeout: 60_000, maxWait: 10_000 };

/** Xem trước và nhập thật chạy cùng một đoạn xử lý; xem trước thì huỷ transaction. */
export async function importPlannings(
  prisma: PrismaClient,
  actor: Actor,
  buffer: Buffer,
  commit: boolean,
): Promise<PlanningImportResult> {
  const raw = await readRows(buffer);
  const [positions, units, terms] = await Promise.all([
    prisma.position.findMany({ where: { deletedAt: null, active: true } }),
    prisma.unit.findMany({ where: { deletedAt: null } }),
    prisma.planningTerm.findMany({ where: { deletedAt: null, active: true } }),
  ]);
  const positionMap = buildLookup(
    positions,
    (p) => p.code,
    (p) => p.name,
  );
  const unitMap = buildLookup(
    units,
    (u) => u.shortName,
    (u) => u.name,
  );
  const termMap = buildLookup(
    terms,
    (t) => t.name,
    (t) => t.name,
  );
  const statusMap = new Map(
    (Object.entries(PLANNING_STATUS_LABELS) as [PlanningStatusCode, string][]).map(
      ([code, label]) => [lower(label), code],
    ),
  );

  const results: PlanningImportRow[] = [];
  const created: Prisma.PlanningCreateManyInput[] = [];
  const planningKey = (p: {
    personId: number;
    positionId: number;
    unitId: number;
    termId: number;
  }) => [p.personId, p.positionId, p.unitId, p.termId].join(':');
  try {
    await prisma.$transaction(async (tx) => {
      // Nạp một lần hồ sơ và quy hoạch đã có, không truy vấn từng dòng (tối đa 2.000 dòng).
      const people = await tx.person.findMany({
        where: {
          AND: [viewableWhere(actor), { nationalId: { in: raw.map((r) => r.nationalId) } }],
        },
        select: { id: true, nationalId: true, unitId: true, deactivatedAt: true },
      });
      const personMap = new Map(people.map((p) => [p.nationalId, p]));
      const existing = await tx.planning.findMany({
        where: { personId: { in: people.map((p) => p.id) }, deletedAt: null },
        select: { personId: true, positionId: true, unitId: true, termId: true },
      });
      const taken = new Set(existing.map(planningKey));
      for (const r of raw) {
        const base = { row: r.row, nationalId: r.nationalId };
        const errors: string[] = [];
        const positionId = positionMap.get(normalizeLabel(r.position));
        const unitId = unitMap.get(normalizeLabel(r.unit));
        const termId = termMap.get(normalizeLabel(r.term));
        const date = parseDate(r.decisionDate);
        const status = r.status ? statusMap.get(lower(r.status)) : 'PLANNED';
        if (!/^\d{12}$/.test(r.nationalId)) errors.push('Số CCCD gồm đúng 12 chữ số');
        if (!positionId) errors.push(`Chức vụ "${r.position}" không có trong danh mục`);
        if (!unitId) errors.push(`Đơn vị "${r.unit}" không có trong danh mục`);
        if (!termId) errors.push(`Nhiệm kỳ quy hoạch "${r.term}" không có hoặc đã ngừng dùng`);
        if (date === null) errors.push('Ngày ban hành không hợp lệ');
        if (!status) errors.push(`Trạng thái "${r.status}" không hợp lệ`);
        if (r.decisionNo.length > 64 || r.decisionSymbol.length > 64)
          errors.push('Số, ký hiệu tối đa 64 ký tự');
        if (errors.length || !positionId || !unitId || !termId || !status) {
          results.push({ ...base, action: 'ERROR', messages: errors });
          continue;
        }
        try {
          const person = personMap.get(r.nationalId);
          // Không có hoặc ngoài phạm vi thì cùng báo "không tìm thấy" (không lộ hồ sơ tồn tại).
          if (!person) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy hồ sơ có số CCCD này');
          assertEditable(actor, person);
          const key = planningKey({ personId: person.id, positionId, unitId, termId });
          if (taken.has(key)) {
            throw new AppError(409, 'DUPLICATE', 'Đã có quy hoạch này trong hồ sơ');
          }
          taken.add(key);
          created.push({
            personId: person.id,
            positionId,
            unitId,
            termId,
            decisionNo: r.decisionNo || null,
            decisionSymbol: r.decisionSymbol || null,
            decisionDate: date ? toDate(date) : null,
            status,
          });
          results.push({ ...base, action: 'CREATE', messages: [] });
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          results.push({ ...base, action: 'ERROR', messages: [error.message] });
        }
      }
      await tx.planning.createMany({ data: created });
      if (!commit) throw new DryRun();
      await audit(tx, {
        userId: actor.userId,
        action: 'import',
        resource: 'planning',
        detail: {
          rows: results.length,
          created: results.filter((x) => x.action === 'CREATE').length,
        },
        ip: actor.ip,
      });
    }, IMPORT_TRANSACTION);
  } catch (error) {
    if (!(error instanceof DryRun)) throw error;
  }
  return {
    committed: commit,
    created: results.filter((x) => x.action === 'CREATE').length,
    failed: results.filter((x) => x.action === 'ERROR').length,
    rows: results,
  };
}

export async function exportPlannings(
  byPerson: PlanningRowDto[],
  byPosition: PlanningPositionRow[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const people = workbook.addWorksheet('Theo người');
  people.addRow([
    'STT',
    'Họ và tên',
    'Chức vụ quy hoạch',
    'Đơn vị',
    'Nhiệm kỳ',
    'Số văn bản',
    'Ký hiệu',
    'Ngày ban hành',
    'Trạng thái',
  ]).font = { bold: true };
  for (const [i, p] of byPerson.entries()) {
    people.addRow([
      i + 1,
      p.fullName,
      p.positionName,
      p.unitName,
      p.termName,
      p.decisionNo ?? '',
      p.decisionSymbol ?? '',
      p.decisionDate ? p.decisionDate.split('-').reverse().join('/') : '',
      PLANNING_STATUS_LABELS[p.status],
    ]);
  }
  const positions = workbook.addWorksheet('Theo chức vụ');
  positions.addRow([
    'STT',
    'Chức vụ',
    'Đơn vị',
    'Người đang giữ',
    'Người kế cận (quy hoạch)',
    'Cảnh báo',
  ]).font = {
    bold: true,
  };
  for (const [i, row] of byPosition.entries()) {
    positions.addRow([
      i + 1,
      row.positionName,
      row.unitName,
      row.holders.map((h) => h.fullName).join('; '),
      [
        ...row.successors.map((s) => `${s.fullName} (${PLANNING_STATUS_LABELS[s.status]})`),
        ...(row.hiddenSuccessors ? [`${row.hiddenSuccessors} người ngoài phạm vi`] : []),
      ].join('; '),
      row.gap ? 'Chưa có người kế cận' : '',
    ]);
  }
  for (const sheet of [people, positions]) {
    sheet.columns.forEach((c, i) => (c.width = i === 0 ? 6 : 28));
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
