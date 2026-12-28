import { z } from 'zod';
import { MIN_RATING_YEAR } from './years.js';
import { isValidIsoDate } from './dates.js';
import { planningSchema } from './planning.js';
import { ROLE_CODES } from './roles.js';

export const PASSWORD_MIN_LENGTH = 10;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_UPLOAD_FILES = 10;
export const UPLOAD_EXTENSIONS = ['pdf', 'docx', 'jpg', 'jpeg', 'png'] as const;

const text = (max: number) =>
  z
    .string({ error: 'Bắt buộc nhập' })
    .trim()
    .min(1, 'Bắt buộc nhập')
    .max(max, `Tối đa ${max} ký tự`);
const id = z.number({ error: 'Bắt buộc chọn' }).int().positive();
export const isoDate = z
  .string({ error: 'Bắt buộc nhập' })
  .refine(isValidIsoDate, 'Ngày không hợp lệ');
const optionalDate = isoDate.nullish().transform((v) => v ?? null);

export const newPassword = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Mật khẩu tối thiểu ${PASSWORD_MIN_LENGTH} ký tự`)
  .max(128, 'Mật khẩu tối đa 128 ký tự');

export const loginSchema = z.object({
  username: text(64),
  password: z.string().min(1, 'Bắt buộc nhập').max(128),
});

export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1, 'Bắt buộc nhập').max(128), newPassword })
  .refine((v) => v.currentPassword !== v.newPassword, {
    path: ['newPassword'],
    message: 'Mật khẩu mới phải khác mật khẩu hiện tại',
  });

const userFields = {
  fullName: text(191),
  email: z.email('Email không hợp lệ').max(191),
  roleCode: z.enum(ROLE_CODES),
  unitId: id.nullish().transform((v) => v ?? null),
  managedUnitIds: z.array(id).default([]),
};
export const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[a-z0-9._-]{3,64}$/, 'Gồm 3–64 ký tự: chữ thường, số, dấu . _ -'),
  password: newPassword,
  ...userFields,
});
export const updateUserSchema = z.object({ ...userFields, active: z.boolean() });
export const resetPasswordSchema = z.object({ password: newPassword });
/** allow = null: theo quyền mặc định của vai trò. */
export const userPermissionsSchema = z.object({
  overrides: z.array(z.object({ code: z.string(), allow: z.boolean().nullable() })),
});

/** Đơn vị thuộc (khoa, phòng…), trực thuộc (trung tâm, trường có con dấu riêng…) hoặc cấp trên. */
export const UNIT_TYPES = ['MEMBER', 'AFFILIATED', 'SUPERIOR'] as const;
export type UnitType = (typeof UNIT_TYPES)[number];
export const UNIT_TYPE_LABELS: Record<UnitType, string> = {
  MEMBER: 'Đơn vị thuộc',
  AFFILIATED: 'Đơn vị trực thuộc',
  SUPERIOR: 'Đơn vị cấp trên',
};

export const unitSchema = z.object({
  name: text(191),
  shortName: text(64),
  parentId: id.nullish().transform((v) => v ?? null),
  type: z
    .enum(UNIT_TYPES)
    .nullish()
    .transform((v) => v ?? null),
});
export const positionSchema = z.object({
  code: text(32),
  name: text(191),
  active: z.boolean().default(true),
});

export const nationalId = z
  .string({ error: 'Bắt buộc nhập' })
  .trim()
  .regex(/^\d{12}$/, 'Số CCCD gồm đúng 12 chữ số');

export const GENDERS = ['MALE', 'FEMALE', 'OTHER'] as const;
export const GENDER_LABELS = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác' } as const;
export const APPOINTMENT_STATUSES = ['ACTIVE', 'ENDED'] as const;
export const APPOINTMENT_STATUS_LABELS = { ACTIVE: 'Đang giữ', ENDED: 'Đã kết thúc' } as const;
/** Mô tả thêm cho trạng thái; OTHER là nội dung chuyên viên tự nhập. */
export const APPOINTMENT_STATUS_DETAILS = ['IN_PROCESS', 'CONTINUING', 'OTHER'] as const;
export const APPOINTMENT_STATUS_DETAIL_LABELS = {
  IN_PROCESS: 'Đang thực hiện quy trình',
  CONTINUING: 'Tiếp tục thực hiện nhiệm vụ',
  OTHER: 'Khác (tự nhập)',
} as const;

/** Ngày hôm nay theo giờ Việt Nam (UTC+7), dạng YYYY-MM-DD. */
export const vietnamToday = () => vietnamDate(new Date());

/** Ngày theo giờ Việt Nam của một thời điểm, dạng YYYY-MM-DD. */
export const vietnamDate = (at: Date) =>
  new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

/**
 * Trạng thái hiển thị. Đang giữ mà chưa ghi mô tả: đã quá hạn nhiệm kỳ (chưa có quyết định mới)
 * thì tự hiện "Tiếp tục thực hiện nhiệm vụ"; chưa quá hạn mà đang có quy trình bổ nhiệm lại thì
 * tự hiện "Đang thực hiện quy trình". Trạng thái chuyên viên đã chọn luôn được giữ nguyên.
 */
export function appointmentStatusLabel(a: {
  status: (typeof APPOINTMENT_STATUSES)[number];
  statusDetail: (typeof APPOINTMENT_STATUS_DETAILS)[number] | null;
  statusText: string | null;
  processing: boolean;
  /** Ngày hết nhiệm kỳ; có thì dùng để nhận ra người đã quá hạn. */
  endDate?: string | Date | null;
  /** Ngày để so sánh, mặc định là hôm nay (giờ Việt Nam). */
  today?: string;
}): string {
  if (a.statusDetail === 'OTHER' && a.statusText) return a.statusText;
  if (a.status === 'ENDED') return APPOINTMENT_STATUS_LABELS.ENDED;
  if (a.statusDetail && a.statusDetail !== 'OTHER') {
    return APPOINTMENT_STATUS_DETAIL_LABELS[a.statusDetail];
  }
  if (a.endDate) {
    const end = typeof a.endDate === 'string' ? a.endDate : a.endDate.toISOString();
    if (end.slice(0, 10) < (a.today ?? vietnamToday())) {
      return APPOINTMENT_STATUS_DETAIL_LABELS.CONTINUING;
    }
  }
  return a.processing
    ? APPOINTMENT_STATUS_DETAIL_LABELS.IN_PROCESS
    : APPOINTMENT_STATUS_LABELS.ACTIVE;
}

export const qualificationSchema = z.object({
  name: text(64),
  /** Tên đầy đủ in vào văn bản, ví dụ "Tiến sĩ" cho "TS.". */
  fullName: z
    .string()
    .trim()
    .max(191, 'Tối đa 191 ký tự')
    .nullish()
    .transform((v) => v || null),
  sortOrder: z.number().int().min(0).max(999).default(0),
  active: z.boolean().default(true),
});

/** Xếp loại đánh giá hằng năm. */
export const RATINGS = ['HTXSNV', 'HTTNV', 'HTNV', 'KHTNV'] as const;
export const RATING_LABELS = {
  HTXSNV: 'Hoàn thành xuất sắc nhiệm vụ',
  HTTNV: 'Hoàn thành tốt nhiệm vụ',
  HTNV: 'Hoàn thành nhiệm vụ',
  KHTNV: 'Không hoàn thành nhiệm vụ',
} as const;
export type RatingCode = (typeof RATINGS)[number];

/** Ba năm đánh giá dùng trong văn bản và file Excel: ba năm liền trước năm đang xét. */
export const ratingYears = (currentYear: number): [number, number, number] => [
  currentYear - 3,
  currentYear - 2,
  currentYear - 1,
];

export const ratingColumnHeader = (year: number) => `Xếp loại năm ${year}`;

/**
 * Năm của một cột xếp loại theo tiêu đề trong file Excel; null nếu không phải cột xếp loại.
 * Nhận cả tiêu đề của mẫu cũ ("năm -2", "năm -1", "năm hiện tại") với đúng nghĩa cũ.
 */
export function ratingColumnYear(header: string, currentYear: number): number | null {
  const found = /^Xếp loại năm (\d{4})$/.exec(header);
  if (found) return Number(found[1]);
  const legacy: Record<string, number> = {
    'Xếp loại năm -2': currentYear - 2,
    'Xếp loại năm -1': currentYear - 1,
    'Xếp loại năm hiện tại': currentYear,
  };
  return legacy[header] ?? null;
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Tối đa ${max} ký tự`)
    .nullish()
    .transform((v) => v || null);

/** Năm xếp loại: không nhận năm chưa tới (so với thời điểm kiểm tra). */
const ratingYear = z
  .number({ error: 'Bắt buộc nhập' })
  .int()
  .min(MIN_RATING_YEAR, 'Năm không hợp lệ')
  .refine((year) => year <= new Date().getFullYear(), 'Không nhập xếp loại cho năm chưa tới');

export const POLITICAL_THEORIES = ['SO_CAP', 'TRUNG_CAP', 'CAO_CAP', 'CU_NHAN'] as const;
export type PoliticalTheoryCode = (typeof POLITICAL_THEORIES)[number];
export const POLITICAL_THEORY_LABELS: Record<PoliticalTheoryCode, string> = {
  SO_CAP: 'Sơ cấp',
  TRUNG_CAP: 'Trung cấp',
  CAO_CAP: 'Cao cấp',
  CU_NHAN: 'Cử nhân',
};

export const personSchema = z
  .object({
    nationalId,
    fullName: text(191),
    gender: z
      .enum(GENDERS)
      .nullish()
      .transform((v) => v ?? null),
    dob: optionalDate,
    unitId: id,
    /** Phải có trong danh mục trình độ (máy chủ kiểm tra). */
    qualifications: z
      .string()
      .trim()
      .max(64, 'Tối đa 64 ký tự')
      .nullish()
      .transform((v) => v || null),
    retirementDate: optionalDate,
    /** Mã số chức danh nghề nghiệp, ví dụ V.07.01.02. */
    jobCode: optionalText(32),
    /** Chức danh nghề nghiệp, ví dụ Giảng viên cao cấp (hạng I). */
    jobTitle: optionalText(191),
    partyMember: z
      .boolean()
      .nullish()
      .transform((v) => v ?? false),
    /** Ngày vào Đảng (dự bị) và ngày chính thức. */
    partyJoinDate: optionalDate,
    partyOfficialDate: optionalDate,
    politicalTheory: z
      .enum(POLITICAL_THEORIES)
      .nullish()
      .transform((v) => v ?? null),
    /** Xếp loại theo năm; rating null = xoá xếp loại của năm đó. */
    ratings: z
      .array(
        z.object({
          year: ratingYear,
          rating: z
            .enum(RATINGS)
            .nullish()
            .transform((v) => v ?? null),
        }),
      )
      .max(10)
      .default([]),
  })
  .refine(
    (p) => !p.partyJoinDate || !p.partyOfficialDate || p.partyOfficialDate >= p.partyJoinDate,
    { path: ['partyOfficialDate'], message: 'Ngày chính thức không được trước ngày vào Đảng' },
  );

/** Một xếp loại của một năm; nhập lại cùng năm thì thay xếp loại cũ. */
export const ratingEntrySchema = z.object({
  year: ratingYear,
  rating: z.enum(RATINGS, { error: 'Bắt buộc chọn' }),
});

export const appointmentSchema = z
  .object({
    positionId: id,
    unitId: id,
    startDate: isoDate,
    endDate: isoDate,
    termYears: z.number().int().min(1, 'Từ 1 đến 10 năm').max(10, 'Từ 1 đến 10 năm').default(5),
    decisionNo: text(64),
    /** Nhiệm kỳ ghi trong văn bản, ví dụ 2025-2030; trống thì lấy năm bắt đầu - năm kết thúc. */
    termLabel: optionalText(32),
    decisionSymbol: z
      .string()
      .trim()
      .max(64, 'Tối đa 64 ký tự')
      .nullish()
      .transform((v) => v || null),
    decisionDate: isoDate,
    concurrent: z.boolean().default(false),
    status: z.enum(APPOINTMENT_STATUSES).optional(),
    statusDetail: z
      .enum(APPOINTMENT_STATUS_DETAILS)
      .nullish()
      .transform((v) => v ?? null),
    statusText: optionalText(191),
  })
  .refine((v) => v.endDate > v.startDate, {
    path: ['endDate'],
    message: 'Ngày hết nhiệm kỳ phải sau ngày bổ nhiệm',
  })
  .refine((v) => v.statusDetail !== 'OTHER' || !!v.statusText, {
    path: ['statusText'],
    message: 'Nhập nội dung trạng thái',
  })
  // Hai mô tả dựng sẵn chỉ dành cho lần đang giữ; chữ tự nhập chỉ đi với "Khác".
  .transform((v) => ({
    ...v,
    statusDetail: v.status === 'ENDED' && v.statusDetail !== 'OTHER' ? null : v.statusDetail,
    statusText: v.statusDetail === 'OTHER' ? v.statusText : null,
  }));

export const createPersonSchema = z.object({
  person: personSchema,
  /** Bỏ trống với viên chức chưa giữ chức vụ. */
  appointment: appointmentSchema.nullish().transform((v) => v ?? null),
  /** Quy hoạch nhập kèm (cần quyền thêm, sửa quy hoạch). */
  planning: planningSchema.nullish().transform((v) => v ?? null),
});

export const personQuerySchema = z.object({
  q: z.string().trim().max(191).optional(),
  unitId: z.coerce.number().int().positive().optional(),
  positionId: z.coerce.number().int().positive().optional(),
  state: z.enum(['active', 'deactivated']).default('active'),
  /** leaders: đang giữ chức vụ; staff: viên chức chưa giữ chức vụ. */
  group: z.enum(['all', 'leaders', 'staff']).default('all'),
  /** Chỉ người đang trong quy hoạch (cần quyền xem quy hoạch). */
  planned: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type UnitInput = z.infer<typeof unitSchema>;
export type PositionInput = z.infer<typeof positionSchema>;
export type PersonInput = z.infer<typeof personSchema>;
export type AppointmentInput = z.infer<typeof appointmentSchema>;
export type PersonQuery = z.infer<typeof personQuerySchema>;
