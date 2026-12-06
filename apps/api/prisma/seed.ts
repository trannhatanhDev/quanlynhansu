/**
 * Seed chạy lại được: chỉ tạo bản ghi còn thiếu, không ghi đè dữ liệu đã chỉnh
 * (quyền, mật khẩu, cấu hình). Dữ liệu demo đều là dữ liệu GIẢ.
 */
import '../src/config/load-env.js';
import {
  DEFAULT_SETTINGS,
  PERMISSIONS,
  ROLE_CODES,
  ROLE_NAMES,
  defaultPermissionsFor,
  type RoleCode,
} from '@qlns/shared';
import argon2 from 'argon2';
import { z } from 'zod';
import { createPrismaClient } from '../src/lib/prisma.js';

const password = z.string().min(10, 'tối thiểu 10 ký tự');
const env = z
  .object({
    NODE_ENV: z.string().default('development'),
    DATABASE_URL: z.string(),
    SEED_ADMIN_PASSWORD: password,
    SEED_USER_PASSWORD: z.string().optional(),
    SEED_DEMO_DATA: z.enum(['true', 'false']).default('false'),
  })
  .parse(process.env);

const prisma = createPrismaClient(env.DATABASE_URL);

const TEMPLATES = [
  ['CV01', 'Công văn thông báo hết thời hạn bổ nhiệm', 'Công văn', 1],
  ['TT02', 'Tờ trình gửi Đảng ủy Trường', 'Tờ trình', 2],
  ['TT03', 'Tờ trình gửi ĐHĐN', 'Tờ trình', 3],
  ['KH04', 'Kế hoạch bổ nhiệm lại', 'Kế hoạch', 4],
  ['BB05_HN', 'Biên bản hội nghị', 'Biên bản', 5],
  ['BB05_KP', 'Biên bản kiểm phiếu', 'Biên bản', 5],
  ['TH05', 'Bảng tổng hợp kết quả', 'Bảng tổng hợp', 5],
  ['TT06', 'Tờ trình xin ý kiến Đảng ủy Trường', 'Tờ trình', 6],
  ['TT07', 'Tờ trình đề nghị ĐHĐN phê duyệt', 'Tờ trình', 7],
  ['QD08', 'Quyết định bổ nhiệm lại', 'Quyết định', 8],
] as const;

// Mẫu số tính tỷ lệ đồng ý: hội nghị (a) và ý kiến cấp ủy (b) trên số có mặt, (c) trên số triệu tập.
const MEETING_TYPES = [
  ['KEY_STAFF', 'Hội nghị cán bộ chủ chốt', 'PRESENT'],
  ['PARTY_COMMITTEE', 'Ý kiến cấp ủy bằng văn bản', 'PRESENT'],
  ['LEADERSHIP', 'Hội nghị tập thể lãnh đạo', 'SUMMONED'],
] as const;

async function seedRolesAndPermissions() {
  for (const code of ROLE_CODES) {
    await prisma.role.upsert({
      where: { code },
      update: {},
      create: { code, name: ROLE_NAMES[code] },
    });
  }
  for (const { resource, action, name } of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { resource_action: { resource, action } },
      update: { name },
      create: { resource, action, name },
    });
  }
  for (const code of ROLE_CODES) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code } });
    for (const { resource, action } of defaultPermissionsFor(code)) {
      const permission = await prisma.permission.findUniqueOrThrow({
        where: { resource_action: { resource, action } },
      });
      const key = { roleId: role.id, permissionId: permission.id };
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: key },
        update: {},
        create: key,
      });
    }
  }
}

async function seedCatalogs() {
  for (const { key, value, description } of DEFAULT_SETTINGS) {
    await prisma.setting.upsert({
      where: { key },
      update: {},
      create: { key, value, description },
    });
  }
  for (const [code, name, docType, stepNo] of TEMPLATES) {
    await prisma.template.upsert({
      where: { code },
      update: {},
      create: { code, name, docType, stepNo },
    });
  }
  for (const [index, [code, name, ratioBase]] of MEETING_TYPES.entries()) {
    await prisma.meetingType.upsert({
      where: { code },
      update: {},
      create: { code, name, ratioBase, sortOrder: index + 1 },
    });
  }
}

async function ensureUser(
  username: string,
  fullName: string,
  roleCode: RoleCode,
  plainPassword: string,
) {
  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) return existing;
  const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
  return prisma.user.create({
    data: {
      username,
      fullName,
      email: `${username}@example.test`,
      passwordHash: await argon2.hash(plainPassword),
      roleId: role.id,
    },
  });
}

async function ensureUnit(name: string, shortName: string, parentId: number | null) {
  const existing = await prisma.unit.findFirst({ where: { shortName } });
  return existing ?? prisma.unit.create({ data: { name, shortName, parentId } });
}

function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function addYears(date: Date, years: number): Date {
  const result = new Date(date);
  result.setUTCFullYear(result.getUTCFullYear() + years);
  return result;
}

/** Ngày hôm nay theo giờ Việt Nam, lưu dạng 00:00 UTC cho cột DATE. */
function todayInVietnam(): Date {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  return new Date(`${iso}T00:00:00Z`);
}

async function seedDemoData() {
  const userPassword = password.parse(env.SEED_USER_PASSWORD);
  const manager = await ensureUser('truongphong', 'Lãnh đạo Mẫu', 'MANAGER', userPassword);
  const specialist = await ensureUser('chuyenvien', 'Chuyên viên Mẫu', 'SPECIALIST', userPassword);

  const school = await ensureUnit('Trường Mẫu', 'TM', null);
  const faculty = await ensureUnit('Khoa Mẫu', 'KM', school.id);
  const office = await ensureUnit('Phòng Mẫu', 'PM', school.id);

  // Gán đơn vị gốc: phạm vi phụ trách gồm cả đơn vị con.
  for (const user of [manager, specialist]) {
    const key = { userId: user.id, unitId: school.id };
    await prisma.userUnit.upsert({ where: { userId_unitId: key }, update: {}, create: key });
  }

  const positions = new Map<string, number>();
  for (const [code, name] of [
    ['TK', 'Trưởng khoa'],
    ['PTK', 'Phó Trưởng khoa'],
    ['TP', 'Trưởng phòng'],
    ['PTP', 'Phó Trưởng phòng'],
  ] as const) {
    const position = await prisma.position.upsert({
      where: { code },
      update: {},
      create: { code, name },
    });
    positions.set(code, position.id);
  }

  const today = todayInVietnam();
  // [họ tên, giới tính, chức vụ, đơn vị, số ngày còn lại, tuổi]
  const people = [
    ['Nguyễn Văn Mẫu A', 'MALE', 'TK', faculty.id, -15, 50],
    ['Trần Thị Mẫu B', 'FEMALE', 'PTK', faculty.id, 45, 44],
    ['Lê Văn Mẫu C', 'MALE', 'TP', office.id, 90, 47],
    ['Phạm Thị Mẫu D', 'FEMALE', 'PTP', office.id, 120, 39],
    ['Hoàng Văn Mẫu E', 'MALE', 'PTK', faculty.id, 180, 42],
    ['Võ Thị Mẫu F', 'FEMALE', 'PTP', office.id, 400, 36],
    // Gần tuổi nghỉ hưu, dùng để thử quy tắc diện kéo dài.
    ['Đặng Văn Mẫu G', 'MALE', 'TK', faculty.id, 100, 61],
  ] as const;

  for (const [index, [fullName, gender, positionCode, unitId, daysLeft, age]] of people.entries()) {
    if (await prisma.person.findFirst({ where: { fullName } })) continue;

    const dob = addYears(today, -age);
    const endDate = addDays(today, daysLeft);
    const startDate = addYears(endDate, -5);
    const positionId = positions.get(positionCode)!;
    const nearRetirement = age >= 60;

    await prisma.$transaction(async (tx) => {
      const person = await tx.person.create({
        data: {
          nationalId: String(index + 1).padStart(12, '0'),
          fullName,
          gender,
          dob,
          unitId,
          qualifications: 'ThS',
          retirementDate: nearRetirement ? addDays(endDate, 365) : addYears(dob, 62),
        },
      });
      const appointment = await tx.appointment.create({
        data: {
          personId: person.id,
          positionId,
          unitId,
          startDate,
          endDate,
          decisionNo: `QĐ-GIA-${String(index + 1).padStart(3, '0')}`,
          decisionDate: startDate,
        },
      });
      await tx.positionHistory.create({
        data: {
          personId: person.id,
          positionId,
          unitId,
          fromDate: startDate,
          sourceAppointmentId: appointment.id,
        },
      });
    });
  }
}

async function main() {
  const demo = env.SEED_DEMO_DATA === 'true';
  if (demo && env.NODE_ENV === 'production') {
    throw new Error('Không được tạo dữ liệu giả trên môi trường production.');
  }
  await seedRolesAndPermissions();
  await seedCatalogs();
  await ensureUser('admin', 'Quản trị hệ thống', 'ADMIN', env.SEED_ADMIN_PASSWORD);
  if (demo) await seedDemoData();

  console.log('Seed xong:', {
    users: await prisma.user.count(),
    rolePermissions: await prisma.rolePermission.count(),
    templates: await prisma.template.count(),
    persons: await prisma.person.count(),
    appointments: await prisma.appointment.count(),
  });
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
