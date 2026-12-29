import {
  APPOINTMENT_STATUS_DETAIL_LABELS,
  APPOINTMENT_STATUS_LABELS,
  GENDER_LABELS,
  POLITICAL_THEORIES,
  POLITICAL_THEORY_LABELS,
  RATINGS,
  RATING_LABELS,
  addYearsToIsoDate,
  appointmentSchema,
  formatVietnameseDate,
  isValidIsoDate,
  personSchema,
  ratingYears,
  ratingColumnHeader,
  ratingColumnYear,
  type AppointmentInput,
  type ImportResult,
  type PersonInput,
  type ImportRowResult,
  type PersonQuery,
  buildLookup,
  looseLabel,
  normalizeLabel,
  suggestRetirementDate,
  type RetirementRoadmap,
} from '@qlns/shared';
import ExcelJS from 'exceljs';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { inScope, type Actor } from '../../lib/context.js';
import { todayIso, toDate, toIso, toIsoOrNull } from '../../lib/date.js';
import { defaultTermYears } from '../../lib/settings.js';
import {
  addAppointment,
  buildWhere,
  createPersonRecord,
  retirementRoadmap,
} from './persons.service.js';

export const MAX_IMPORT_ROWS = 2000;
const SHEET = 'Hồ sơ';
const STATUS_HEADER = 'Trạng thái bổ nhiệm';

/** Thứ tự cột của file mẫu; dùng chung cho nhập và xuất. */
const COLUMNS = [
  { key: 'nationalId', header: 'Số CCCD (*)', width: 18 },
  { key: 'fullName', header: 'Họ và tên (*)', width: 28 },
  { key: 'gender', header: 'Giới tính', width: 11 },
  { key: 'dob', header: 'Ngày sinh', width: 13 },
  { key: 'unit', header: 'Đơn vị công tác (*)', width: 20 },
  { key: 'qualifications', header: 'Trình độ', width: 18 },
  { key: 'retirementDate', header: 'Ngày nghỉ hưu', width: 15 },
  { key: 'position', header: 'Mã chức vụ (*)', width: 16 },
  { key: 'appointmentUnit', header: 'Đơn vị bổ nhiệm', width: 20 },
  { key: 'startDate', header: 'Ngày bổ nhiệm (*)', width: 18 },
  { key: 'endDate', header: 'Ngày hết nhiệm kỳ', width: 19 },
  { key: 'termYears', header: 'Số năm nhiệm kỳ', width: 17 },
  { key: 'decisionNo', header: 'Số quyết định (*)', width: 20 },
  { key: 'decisionDate', header: 'Ngày ban hành QĐ (*)', width: 22 },
  { key: 'concurrent', header: 'Kiêm nhiệm', width: 13 },
  // Thêm sau nên đặt cuối: file theo mẫu cũ (không có cột này) vẫn nhập được.
  { key: 'decisionSymbol', header: 'Ký hiệu quyết định', width: 20 },
  { key: 'jobCode', header: 'Mã số chức danh', width: 18 },
  { key: 'jobTitle', header: 'Chức danh nghề nghiệp', width: 32 },
  // Tiêu đề của ba cột xếp loại ghi rõ năm, xem headerFor().
  { key: 'rating1', header: '', width: 20 },
  { key: 'rating2', header: '', width: 20 },
  { key: 'rating3', header: '', width: 20 },
  { key: 'termLabel', header: 'Nhiệm kỳ', width: 14 },
  { key: 'partyMember', header: 'Đảng viên', width: 11 },
  { key: 'partyJoinDate', header: 'Ngày vào Đảng', width: 16 },
  { key: 'partyOfficialDate', header: 'Ngày chính thức', width: 17 },
  { key: 'politicalTheory', header: 'Lý luận chính trị', width: 18 },
  { key: 'status', header: STATUS_HEADER, width: 26 },
] as const;
type ColumnKey = (typeof COLUMNS)[number]['key'];

/** Cột thêm sau: file theo mẫu cũ không có các cột này vẫn nhập được. */
const OPTIONAL_KEYS: ColumnKey[] = [
  'decisionSymbol',
  'jobCode',
  'jobTitle',
  'rating1',
  'rating2',
  'rating3',
  'termLabel',
  'partyMember',
  'partyJoinDate',
  'partyOfficialDate',
  'politicalTheory',
  'status',
];
/** Để trống hết các cột này: chỉ tạo hồ sơ viên chức, không có lần bổ nhiệm. */
const APPOINTMENT_KEYS: ColumnKey[] = [
  'position',
  'appointmentUnit',
  'startDate',
  'endDate',
  'decisionNo',
  'decisionSymbol',
  'decisionDate',
  'termLabel',
  'status',
];
/** Theo thứ tự cột, năm cũ nhất trước. */
const RATING_KEYS = ['rating1', 'rating2', 'rating3'] as const;

const currentYear = () => Number(todayIso().slice(0, 4));

function headerFor(column: (typeof COLUMNS)[number]): string {
  const i = (RATING_KEYS as readonly string[]).indexOf(column.key);
  return i < 0 ? column.header : ratingColumnHeader(ratingYears(currentYear())[i]!);
}

const DATE_KEYS: ColumnKey[] = [
  'dob',
  'retirementDate',
  'startDate',
  'endDate',
  'decisionDate',
  'partyJoinDate',
  'partyOfficialDate',
];

/** Cột đánh số ở đầu file xuất; file mẫu không có. Khi nhập lại thì bỏ qua cột này. */
const INDEX_HEADER = 'STT';

function addDataSheet(workbook: ExcelJS.Workbook, numbered = false) {
  const sheet = workbook.addWorksheet(SHEET, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    ...(numbered ? [{ key: 'index', header: INDEX_HEADER, width: 6 }] : []),
    ...COLUMNS.map((c) => ({ key: c.key, header: headerFor(c), width: c.width })),
  ];
  sheet.getRow(1).font = { bold: true };
  // Định dạng chữ để không mất số 0 ở đầu CCCD và không bị đổi kiểu ngày.
  for (const key of ['nationalId', 'decisionNo', 'decisionSymbol', 'termLabel', ...DATE_KEYS])
    sheet.getColumn(key).numFmt = '@';
  return sheet;
}

const toBuffer = async (workbook: ExcelJS.Workbook) =>
  Buffer.from(await workbook.xlsx.writeBuffer());

export async function buildTemplate(prisma: PrismaClient): Promise<Buffer> {
  const qualifications = await prisma.qualification.findMany({
    where: { deletedAt: null, active: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
  const [units, positions] = await Promise.all([
    prisma.unit.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } }),
    prisma.position.findMany({
      where: { deletedAt: null, active: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  const workbook = new ExcelJS.Workbook();
  addDataSheet(workbook);

  const guide = workbook.addWorksheet('Hướng dẫn');
  guide.getColumn(1).width = 100;
  guide.addRows(
    [
      'Mỗi dòng là một lần bổ nhiệm. Một người có nhiều lần bổ nhiệm thì lặp lại số CCCD ở nhiều dòng.',
      'Cột có dấu (*) là bắt buộc. Số CCCD gồm đúng 12 chữ số.',
      'Viên chức chưa giữ chức vụ: để trống toàn bộ cột bổ nhiệm (mã chức vụ, ngày, quyết định, nhiệm kỳ).',
      'Đảng viên: Có hoặc Không. Lý luận chính trị: Sơ cấp, Trung cấp, Cao cấp, Cử nhân.',
      'Ngày nhập dạng ngày/tháng/năm, ví dụ 05/12/2026.',
      'Đơn vị ghi tên viết tắt hoặc tên đầy đủ, chức vụ ghi mã hoặc tên (xem sheet "Danh mục").',
      'Bỏ trống "Đơn vị bổ nhiệm": lấy đơn vị công tác. Bỏ trống "Số năm nhiệm kỳ": 5 năm.',
      `Trạng thái bổ nhiệm: ${STATUS_VALUES.map((s) => s.label).join(', ')}. Bỏ trống: lần mới nhất của cùng chức vụ, đơn vị là đang giữ.`,
      'Chức vụ đã thôi giữ thì phải ghi "Đã kết thúc", nếu không hệ thống tính là đang giữ và báo quá hạn.',
      'Bỏ trống "Ngày hết nhiệm kỳ": ngày bổ nhiệm cộng số năm nhiệm kỳ.',
      'Ngày nghỉ hưu: để trống thì hệ thống tự tính theo ngày sinh và giới tính (Nam, Nữ).',
      'Trình độ: chọn trong sheet "Danh mục" hoặc để trống.',
      'Giới tính: Nam, Nữ hoặc Khác. Kiêm nhiệm: Có hoặc Không.',
      'Ba cột xếp loại (năm ghi trên tiêu đề): HTXSNV, HTTNV, HTNV, KHTNV (hoặc ghi đủ tên) hoặc để trống.',
      'Người đã có trong hệ thống: thông tin cá nhân không bị ghi đè, chỉ thêm lần bổ nhiệm mới.',
    ].map((line) => [line]),
  );

  const catalog = workbook.addWorksheet('Danh mục');
  catalog.columns = [
    { header: 'Mã chức vụ', width: 16 },
    { header: 'Chức vụ', width: 30 },
    { header: '', width: 4 },
    { header: 'Đơn vị (viết tắt)', width: 20 },
    { header: 'Tên đơn vị', width: 40 },
    { header: '', width: 4 },
    { header: 'Trình độ', width: 16 },
  ];
  catalog.getRow(1).font = { bold: true };
  for (let i = 0; i < Math.max(units.length, positions.length, qualifications.length); i++) {
    catalog.addRow([
      positions[i]?.code ?? '',
      positions[i]?.name ?? '',
      '',
      units[i]?.shortName ?? '',
      units[i]?.name ?? '',
      '',
      qualifications[i]?.name ?? '',
    ]);
  }
  return toBuffer(workbook);
}

function cellText(cell: ExcelJS.Cell): string {
  const { value } = cell;
  if (value instanceof Date) return toIso(value);
  return cell.text.trim();
}

/** Nhận ô kiểu ngày của Excel hoặc chuỗi ngày/tháng/năm. */
function parseDate(raw: string): string {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (!match) return raw;
  const [, day = '', month = '', year = ''] = match;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/** Năm và tiêu đề của từng cột xếp loại trong file đang đọc. */
type RatingColumns = { year: number | null; header: string }[];
type RawRow = Record<ColumnKey, string> & { row: number; ratingColumns: RatingColumns };

async function readRows(buffer: Buffer): Promise<RawRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new AppError(400, 'INVALID_FILE', 'Không đọc được file. Hãy dùng file .xlsx theo mẫu.');
  }
  const sheet = workbook.getWorksheet(SHEET) ?? workbook.worksheets[0];
  // File xuất từ hệ thống có thêm cột STT ở đầu.
  const first = sheet?.getRow(1).getCell(1).text.trim() === INDEX_HEADER ? 2 : 1;
  const headers = COLUMNS.map((_, i) =>
    sheet
      ?.getRow(1)
      .getCell(i + first)
      .text.trim(),
  );
  // Cột trạng thái tìm theo tiêu đề: file theo mẫu cũ có thể có cột đã bỏ ở đúng vị trí này.
  let statusColumn = 0;
  sheet?.getRow(1).eachCell((cell, column) => {
    if (cell.text.trim() === STATUS_HEADER) statusColumn = column;
  });
  const isRating = (key: ColumnKey) => (RATING_KEYS as readonly string[]).includes(key);
  const headerOk = (c: (typeof COLUMNS)[number], text = '') => {
    if (c.key === 'status') return true;
    if (!text) return OPTIONAL_KEYS.includes(c.key);
    return isRating(c.key) ? ratingColumnYear(text, currentYear()) !== null : text === c.header;
  };
  if (!sheet || COLUMNS.some((c, i) => !headerOk(c, headers[i]))) {
    throw new AppError(
      400,
      'INVALID_TEMPLATE',
      'Dòng tiêu đề không đúng file mẫu. Hãy tải lại mẫu.',
    );
  }
  // Năm lấy theo tiêu đề trong file, không theo ngày nhập.
  const ratingColumns: RatingColumns = RATING_KEYS.map((key) => {
    const header = headers[COLUMNS.findIndex((c) => c.key === key)] ?? '';
    return { header, year: ratingColumnYear(header, currentYear()) };
  });
  const rows: RawRow[] = [];
  sheet.eachRow((excelRow, row) => {
    if (row === 1) return;
    const values = Object.fromEntries(
      COLUMNS.map((c, i) => {
        const column = c.key === 'status' ? statusColumn : i + first;
        const text = column ? cellText(excelRow.getCell(column)) : '';
        return [c.key, DATE_KEYS.includes(c.key) ? parseDate(text) : text];
      }),
    ) as Record<ColumnKey, string>;
    if (Object.values(values).some(Boolean)) rows.push({ ...values, row, ratingColumns });
  });
  if (rows.length === 0) throw new AppError(400, 'EMPTY_FILE', 'File không có dòng dữ liệu.');
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new AppError(400, 'TOO_MANY_ROWS', `Mỗi lần nhập tối đa ${MAX_IMPORT_ROWS} dòng.`);
  }
  return rows;
}

interface Catalog {
  units: Map<string, number>;
  positions: Map<string, number>;
  /** Khoá đã bỏ dấu chấm, khoảng trắng -> tên trong danh mục. */
  qualifications: Map<string, string>;
  retirement: RetirementRoadmap;
  defaultTermYears: number;
}

const key = (value: string) => value.toLocaleLowerCase('vi');

const GENDER_BY_LABEL = new Map(
  Object.entries(GENDER_LABELS).map(([code, label]) => [key(label), code]),
);

/** Giá trị cột "Trạng thái bổ nhiệm"; bỏ trống thì hệ thống tự xác định. */
const STATUS_VALUES = [
  { label: APPOINTMENT_STATUS_LABELS.ACTIVE, status: 'ACTIVE', statusDetail: null },
  {
    label: APPOINTMENT_STATUS_DETAIL_LABELS.IN_PROCESS,
    status: 'ACTIVE',
    statusDetail: 'IN_PROCESS',
  },
  {
    label: APPOINTMENT_STATUS_DETAIL_LABELS.CONTINUING,
    status: 'ACTIVE',
    statusDetail: 'CONTINUING',
  },
  { label: APPOINTMENT_STATUS_LABELS.ENDED, status: 'ENDED', statusDetail: null },
] as const;

const headerOf = (name: string) =>
  COLUMNS.find((c) => c.key === name)?.header.replace(' (*)', '') ?? name;

type ParsedRow =
  { person: PersonInput; appointment: AppointmentInput | null } | { errors: string[] };

function parseRow(raw: RawRow, catalog: Catalog): ParsedRow {
  const errors: string[] = [];
  const lookup = (map: Map<string, number>, value: string, label: string) => {
    const id = map.get(normalizeLabel(value));
    if (!value) errors.push(`${label}: Bắt buộc nhập`);
    else if (id === undefined) errors.push(`${label} "${value}" không có trong danh mục`);
    return id ?? 1;
  };
  const unitId = lookup(catalog.units, raw.unit, 'Đơn vị công tác');
  const holds = APPOINTMENT_KEYS.some((column) => raw[column]);
  const positionId = holds ? lookup(catalog.positions, raw.position, 'Chức vụ') : 1;
  const appointmentUnitId = raw.appointmentUnit
    ? lookup(catalog.units, raw.appointmentUnit, 'Đơn vị bổ nhiệm')
    : unitId;

  let gender: string | null = null;
  if (raw.gender) {
    gender = GENDER_BY_LABEL.get(key(raw.gender)) ?? null;
    if (!gender) errors.push('Giới tính phải là Nam, Nữ hoặc Khác');
  }
  const concurrentText = key(raw.concurrent);
  if (!['', 'có', 'không'].includes(concurrentText))
    errors.push('Kiêm nhiệm phải là Có hoặc Không');

  const statusValue = STATUS_VALUES.find((s) => key(s.label) === key(raw.status));
  if (raw.status && !statusValue) {
    errors.push(
      `Trạng thái bổ nhiệm phải là ${STATUS_VALUES.map((s) => s.label).join(', ')} hoặc để trống`,
    );
  }

  const termYears = raw.termYears ? Number(raw.termYears) : catalog.defaultTermYears;
  const endDate =
    raw.endDate ||
    (isValidIsoDate(raw.startDate) && Number.isInteger(termYears)
      ? addYearsToIsoDate(raw.startDate, termYears)
      : '');

  const qualification = raw.qualifications
    ? catalog.qualifications.get(looseLabel(raw.qualifications))
    : undefined;
  if (raw.qualifications && !qualification) {
    errors.push(`Trình độ "${raw.qualifications}" không có trong danh mục`);
  }

  const ratings = RATING_KEYS.flatMap((column, i) => {
    const text = raw[column].trim();
    const { year, header } = raw.ratingColumns[i]!;
    if (!text || year === null) return [];
    const code = RATINGS.find((c) => key(c) === key(text) || key(RATING_LABELS[c]) === key(text));
    if (!code) {
      errors.push(`${header}: phải là HTXSNV, HTTNV, HTNV hoặc KHTNV`);
      return [];
    }
    return [{ year, rating: code }];
  });

  const partyText = key(raw.partyMember);
  if (!['', 'có', 'không'].includes(partyText)) errors.push('Đảng viên phải là Có hoặc Không');
  const politicalTheory = POLITICAL_THEORIES.find(
    (code) => key(POLITICAL_THEORY_LABELS[code]) === key(raw.politicalTheory),
  );
  if (raw.politicalTheory && !politicalTheory) {
    errors.push('Lý luận chính trị phải là Sơ cấp, Trung cấp, Cao cấp hoặc Cử nhân');
  }

  const person = personSchema.safeParse({
    // Có ngày vào Đảng mà bỏ trống cột Đảng viên thì hiểu là đảng viên.
    partyMember:
      partyText === 'có' || (partyText === '' && !!(raw.partyJoinDate || raw.partyOfficialDate)),
    partyJoinDate: raw.partyJoinDate || null,
    partyOfficialDate: raw.partyOfficialDate || null,
    politicalTheory: politicalTheory ?? null,
    jobCode: raw.jobCode || null,
    jobTitle: raw.jobTitle || null,
    ratings,
    nationalId: raw.nationalId,
    fullName: raw.fullName,
    gender,
    dob: raw.dob || null,
    unitId,
    qualifications: qualification ?? null,
    // Bỏ trống thì tính như gợi ý trên form; đã ghi thì giữ nguyên.
    retirementDate:
      raw.retirementDate ||
      suggestRetirementDate(
        raw.dob,
        gender as Parameters<typeof suggestRetirementDate>[1],
        catalog.retirement,
      ),
  });
  const appointment = holds
    ? appointmentSchema.safeParse({
        positionId,
        unitId: appointmentUnitId,
        startDate: raw.startDate,
        endDate,
        termYears,
        decisionNo: raw.decisionNo,
        decisionSymbol: raw.decisionSymbol,
        termLabel: raw.termLabel || null,
        decisionDate: raw.decisionDate,
        concurrent: concurrentText === 'có',
        status: statusValue?.status,
        statusDetail: statusValue?.statusDetail,
      })
    : null;
  for (const result of [person, appointment]) {
    for (const issue of result?.error?.issues ?? []) {
      errors.push(`${headerOf(String(issue.path[0]))}: ${issue.message}`);
    }
  }
  return errors.length === 0 && person.success && (appointment === null || appointment.success)
    ? { person: person.data, appointment: appointment?.data ?? null }
    : { errors };
}

async function importRow(
  tx: Prisma.TransactionClient,
  actor: Actor,
  parsed: Extract<ParsedRow, { person: unknown }>,
): Promise<Pick<ImportRowResult, 'action' | 'messages'>> {
  const { person, appointment } = parsed;
  const found = { nationalId: person.nationalId, deletedAt: null };
  const existing = await tx.person.findFirst({ where: found });
  if (!existing) {
    try {
      await createPersonRecord(tx, actor, person, appointment);
    } catch (error) {
      // Đã tạo hồ sơ mà không tạo được lần bổ nhiệm: huỷ cả lần nhập, không để hồ sơ dở dang.
      if (await tx.person.findFirst({ where: found })) {
        throw new Error('Nhập dở dang một dòng', { cause: error });
      }
      throw error;
    }
    return { action: 'CREATE_PERSON', messages: [] };
  }
  if (!inScope(actor, existing.unitId)) {
    throw new AppError(403, 'OUT_OF_SCOPE', 'Số CCCD đã có ở hồ sơ ngoài phạm vi bạn phụ trách.');
  }
  if (existing.deactivatedAt) {
    throw new AppError(409, 'DEACTIVATED', 'Hồ sơ đã ngừng sử dụng.');
  }
  // Tên khác nhau thường là gõ nhầm CCCD, không được gắn nhầm người.
  if (key(existing.fullName) !== key(person.fullName)) {
    throw new AppError(409, 'NAME_MISMATCH', 'Họ tên không khớp hồ sơ đang có số CCCD này.');
  }
  if (!appointment) {
    throw new AppError(
      409,
      'DUPLICATE',
      'Hồ sơ đã có trong hệ thống, dòng này không có lần bổ nhiệm để thêm.',
    );
  }
  await addAppointment(tx, existing.id, appointment);
  return { action: 'ADD_APPOINTMENT', messages: ['Thông tin cá nhân giữ nguyên, không ghi đè.'] };
}

const OVERDUE_NOTE =
  'Đã quá ngày hết nhiệm kỳ mà bỏ trống "Trạng thái bổ nhiệm": hệ thống tính là đang giữ. Nếu đã thôi giữ, ghi "Đã kết thúc".';

/**
 * Dòng bỏ trống trạng thái, đã quá hạn và sau khi nhập cả file vẫn là "đang giữ": không tự đoán,
 * báo để người nhập xác định.
 */
async function noteOverdue(
  tx: Prisma.TransactionClient,
  pending: { result: ImportRowResult; nationalId: string; appointment: AppointmentInput }[],
): Promise<number> {
  let count = 0;
  for (const { result, nationalId, appointment } of pending) {
    const held = await tx.appointment.findFirst({
      where: {
        person: { nationalId, deletedAt: null },
        positionId: appointment.positionId,
        unitId: appointment.unitId,
        startDate: toDate(appointment.startDate),
        status: 'ACTIVE',
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!held) continue;
    result.messages.push(OVERDUE_NOTE);
    count++;
  }
  return count;
}

class DryRun extends Error {}

/**
 * Xem trước và nhập thật chạy cùng một đoạn xử lý; xem trước thì huỷ transaction.
 * Dòng lỗi được bỏ qua, dòng hợp lệ vẫn nhập.
 */
export async function importPersons(
  prisma: PrismaClient,
  actor: Actor,
  buffer: Buffer,
  commit: boolean,
): Promise<ImportResult> {
  const rawRows = await readRows(buffer);
  const [units, positions, qualifications] = await Promise.all([
    prisma.unit.findMany({ where: { deletedAt: null } }),
    prisma.position.findMany({ where: { deletedAt: null, active: true } }),
    prisma.qualification.findMany({ where: { deletedAt: null, active: true } }),
  ]);
  const catalog: Catalog = {
    units: buildLookup(
      units,
      (u) => u.shortName,
      (u) => u.name,
    ),
    positions: buildLookup(
      positions,
      (p) => p.code,
      (p) => p.name,
    ),
    qualifications: new Map(qualifications.map((q) => [looseLabel(q.name), q.name])),
    retirement: await retirementRoadmap(prisma),
    defaultTermYears: await defaultTermYears(prisma),
  };

  const rows: ImportRowResult[] = [];
  let overdueUnmarked = 0;
  try {
    await prisma.$transaction(
      async (tx) => {
        // Khoá các hồ sơ có sẵn trước khi đọc, để thao tác tay cùng lúc không tạo lần trùng.
        await tx.$queryRaw`SELECT id FROM persons WHERE national_id IN (${Prisma.join(rawRows.map((r) => r.nationalId))}) ORDER BY id FOR UPDATE`;
        const pending: Parameters<typeof noteOverdue>[1] = [];
        for (const raw of rawRows) {
          const base = { row: raw.row, nationalId: raw.nationalId, fullName: raw.fullName };
          const parsed = parseRow(raw, catalog);
          if ('errors' in parsed) {
            rows.push({ ...base, action: 'ERROR', messages: parsed.errors });
            continue;
          }
          // Lỗi nghiệp vụ của một dòng luôn phát sinh trước khi ghi nên bỏ qua được dòng đó.
          try {
            const result = { ...base, ...(await importRow(tx, actor, parsed)) };
            rows.push(result);
            const { appointment, person } = parsed;
            if (appointment && !appointment.status && appointment.endDate < todayIso()) {
              pending.push({ result, nationalId: person.nationalId, appointment });
            }
          } catch (error) {
            if (!(error instanceof AppError)) throw error;
            rows.push({ ...base, action: 'ERROR', messages: [error.message] });
          }
        }
        overdueUnmarked = await noteOverdue(tx, pending);
        if (!commit) throw new DryRun();
        await audit(tx, {
          userId: actor.userId,
          action: 'import',
          resource: 'person',
          detail: { rows: rows.length, failed: rows.filter((r) => r.action === 'ERROR').length },
          ip: actor.ip,
        });
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  } catch (error) {
    if (!(error instanceof DryRun)) throw error;
  }

  const count = (action: ImportRowResult['action']) =>
    rows.filter((r) => r.action === action).length;
  return {
    committed: commit,
    created: count('CREATE_PERSON'),
    appointmentsAdded: count('ADD_APPOINTMENT'),
    failed: count('ERROR'),
    overdueUnmarked,
    rows,
  };
}

export async function exportPersons(
  prisma: PrismaClient,
  actor: Actor,
  query: PersonQuery,
): Promise<Buffer> {
  const persons = await prisma.person.findMany({
    where: await buildWhere(prisma, actor, query),
    include: {
      unit: true,
      ratings: true,
      appointments: {
        where: { deletedAt: null, status: 'ACTIVE' },
        include: { position: true, unit: true },
      },
    },
    orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
  });

  const exportYears = ratingYears(currentYear());
  const workbook = new ExcelJS.Workbook();
  const sheet = addDataSheet(workbook, true);
  const date = (value: Date | null) => formatVietnameseDate(toIsoOrNull(value));
  // Đánh số theo dòng: người kiêm nhiệm có nhiều dòng.
  let index = 0;
  for (const p of persons) {
    const base = {
      nationalId: p.nationalId,
      fullName: p.fullName,
      gender: p.gender ? GENDER_LABELS[p.gender] : '',
      dob: date(p.dob),
      unit: p.unit?.shortName ?? '',
      qualifications: p.qualifications ?? '',
      retirementDate: date(p.retirementDate),
      jobCode: p.jobCode ?? '',
      jobTitle: p.jobTitle ?? '',
      partyMember: p.partyMember ? 'Có' : 'Không',
      partyJoinDate: date(p.partyJoinDate),
      partyOfficialDate: date(p.partyOfficialDate),
      politicalTheory: p.politicalTheory ? POLITICAL_THEORY_LABELS[p.politicalTheory] : '',
      ...Object.fromEntries(
        RATING_KEYS.map((column, i) => [
          column,
          p.ratings.find((r) => r.year === exportYears[i])?.rating ?? '',
        ]),
      ),
    };
    if (p.appointments.length === 0) sheet.addRow({ ...base, index: ++index });
    for (const a of p.appointments) {
      sheet.addRow({
        ...base,
        index: ++index,
        position: a.position.code,
        appointmentUnit: a.unit.shortName,
        startDate: date(a.startDate),
        endDate: date(a.endDate),
        termYears: a.termYears,
        decisionNo: a.decisionNo,
        decisionSymbol: a.decisionSymbol ?? '',
        termLabel: a.termLabel ?? '',
        decisionDate: date(a.decisionDate),
        concurrent: a.concurrent ? 'Có' : 'Không',
        // Nội dung tự nhập ("Khác") không nhập lại được từ Excel nên ghi là đang giữ.
        status:
          STATUS_VALUES.find((s) => s.status === 'ACTIVE' && s.statusDetail === a.statusDetail)
            ?.label ?? APPOINTMENT_STATUS_LABELS.ACTIVE,
      });
    }
  }
  await audit(prisma, {
    userId: actor.userId,
    action: 'export',
    resource: 'person',
    detail: { count: persons.length },
    ip: actor.ip,
  });
  return toBuffer(workbook);
}
