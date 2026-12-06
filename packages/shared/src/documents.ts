/** Từ điển trường trộn văn bản (CLAUDE.md mục 6) và kiểu dữ liệu liên quan. */
import { z } from 'zod';

export const FIELD_TYPES = ['text', 'date', 'number'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: 'Chữ',
  date: 'Ngày',
  number: 'Số',
};

export interface TemplateField {
  name: string;
  label: string;
  type: FieldType;
  required: boolean;
  /** false: trường ngoài từ điển, người import khai báo, người tạo văn bản nhập tay. */
  known: boolean;
  /** Tên bảng lặp chứa trường; null = trường đơn. */
  list: string | null;
}

const field = (label: string, type: FieldType = 'text', required = true) => ({
  label,
  type,
  required,
});

export const FIELD_DICTIONARY = {
  ho_ten: field('Họ và tên'),
  ong_ba: field('Ông / Bà'),
  ngay_sinh: field('Ngày sinh', 'date'),
  trinh_do: field('Trình độ (học hàm, học vị)'),
  ma_so_chuc_danh: field('Mã số chức danh nghề nghiệp', 'text', false),
  chuc_danh_nghe_nghiep: field('Chức danh nghề nghiệp', 'text', false),
  xep_loai_nam_2: field('Xếp loại năm -2', 'text', false),
  xep_loai_nam_1: field('Xếp loại năm -1', 'text', false),
  xep_loai_nam_hien_tai: field('Xếp loại năm hiện tại', 'text', false),
  chuc_vu: field('Chức vụ'),
  don_vi: field('Đơn vị'),
  so_qd_cu: field('Số quyết định bổ nhiệm hiện tại'),
  ky_hieu_qd_cu: field('Ký hiệu quyết định bổ nhiệm hiện tại', 'text', false),
  ngay_qd_cu: field('Ngày quyết định bổ nhiệm hiện tại', 'date'),
  so_van_ban_den: field('Số văn bản đến'),
  ky_hieu_van_ban_den: field('Ký hiệu văn bản đến', 'text', false),
  ngay_van_ban_den: field('Ngày văn bản đến', 'date'),
  nhiem_ky: field('Nhiệm kỳ (ví dụ 2025-2030)', 'text', false),
  tu_ngay: field('Từ ngày', 'date'),
  den_ngay: field('Đến ngày', 'date'),
  thoi_han: field('Thời hạn bổ nhiệm (năm)'),
  so_van_ban: field('Số văn bản', 'text', false),
  ky_hieu_van_ban: field('Ký hiệu văn bản', 'text', false),
  nam: field('Năm (dòng "Đà Nẵng, ngày … tháng … năm …")'),
  nam_1: field('Năm -1 (năm liền trước)', 'text', false),
  nam_2: field('Năm -2', 'text', false),
  nam_3: field('Năm -3', 'text', false),
  ngay_ky: field('Ngày ký', 'date', false),
  ngay_thang_ky: field('Ngày ký (dạng "ngày … tháng … năm …")', 'date', false),
  nguoi_ky: field('Người ký'),
  chuc_vu_nguoi_ky: field('Chức vụ người ký'),
} as const;

export type KnownField = keyof typeof FIELD_DICTIONARY;

/** Nguồn dữ liệu và ví dụ của từng trường, để hiện ở trang từ điển trong Quản trị. */
export const FIELD_NOTES: Record<KnownField, { group: string; source: string; example: string }> = {
  ho_ten: { group: 'Hồ sơ cá nhân', source: 'Hồ sơ cá nhân', example: 'Nguyễn Văn A' },
  ong_ba: {
    group: 'Hồ sơ cá nhân',
    source: 'Giới tính của hồ sơ: Nam là Ông, Nữ là Bà; giới tính khác hoặc trống thì chọn tay',
    example: 'Ông',
  },
  trinh_do: { group: 'Hồ sơ cá nhân', source: 'Ô Trình độ của hồ sơ', example: 'TS.' },
  ngay_sinh: { group: 'Hồ sơ cá nhân', source: 'Hồ sơ cá nhân', example: '05/12/1975' },
  ma_so_chuc_danh: { group: 'Hồ sơ cá nhân', source: 'Hồ sơ cá nhân', example: 'V.07.01.02' },
  chuc_danh_nghe_nghiep: {
    group: 'Hồ sơ cá nhân',
    source: 'Hồ sơ cá nhân',
    example: 'Giảng viên cao cấp (hạng I)',
  },
  xep_loai_nam_2: {
    group: 'Hồ sơ cá nhân',
    source: 'Xếp loại của năm hiện tại trừ 2 (in tên đầy đủ); chưa có thì để trống',
    example: 'Hoàn thành tốt nhiệm vụ',
  },
  xep_loai_nam_1: {
    group: 'Hồ sơ cá nhân',
    source: 'Xếp loại của năm hiện tại trừ 1 (in tên đầy đủ); chưa có thì để trống',
    example: 'Hoàn thành xuất sắc nhiệm vụ',
  },
  xep_loai_nam_hien_tai: {
    group: 'Hồ sơ cá nhân',
    source: 'Xếp loại của năm hiện tại (in tên đầy đủ); chưa có thì để trống',
    example: 'Hoàn thành nhiệm vụ',
  },
  chuc_vu: { group: 'Lần bổ nhiệm', source: 'Lần bổ nhiệm được chọn', example: 'Trưởng khoa' },
  don_vi: { group: 'Lần bổ nhiệm', source: 'Đơn vị của lần bổ nhiệm', example: 'Khoa Công nghệ' },
  so_qd_cu: { group: 'Lần bổ nhiệm', source: 'Số quyết định của lần bổ nhiệm', example: '123' },
  ky_hieu_qd_cu: {
    group: 'Lần bổ nhiệm',
    source: 'Ký hiệu quyết định của lần bổ nhiệm',
    example: 'QĐ-ĐHSP',
  },
  ngay_qd_cu: {
    group: 'Lần bổ nhiệm',
    source: 'Ngày ban hành quyết định của lần bổ nhiệm',
    example: '01/9/2022',
  },
  nhiem_ky: {
    group: 'Lần bổ nhiệm',
    source: 'Ô Nhiệm kỳ của lần bổ nhiệm; để trống thì lấy năm bắt đầu và năm hết nhiệm kỳ',
    example: '2025-2030',
  },
  tu_ngay: { group: 'Lần bổ nhiệm', source: 'Ngày bổ nhiệm', example: '01/9/2022' },
  den_ngay: { group: 'Lần bổ nhiệm', source: 'Ngày hết nhiệm kỳ', example: '31/8/2027' },
  thoi_han: { group: 'Lần bổ nhiệm', source: 'Số năm nhiệm kỳ, luôn 2 chữ số', example: '05' },
  so_van_ban_den: {
    group: 'Văn bản đến của bước',
    source: 'Ô Văn bản đầu vào của bước (chỉ khi tạo từ bước)',
    example: '45',
  },
  ky_hieu_van_ban_den: {
    group: 'Văn bản đến của bước',
    source: 'Ô Văn bản đầu vào của bước (chỉ khi tạo từ bước)',
    example: 'TTr-ĐHSP',
  },
  ngay_van_ban_den: {
    group: 'Văn bản đến của bước',
    source: 'Ô Văn bản đầu vào của bước (chỉ khi tạo từ bước)',
    example: '20/11/2026',
  },
  so_van_ban: {
    group: 'Văn bản đi của bước',
    source: 'Ô Phát hành của bước; tạo ngoài quy trình thì nhập tay',
    example: '67',
  },
  ky_hieu_van_ban: {
    group: 'Văn bản đi của bước',
    source: 'Ô Phát hành của bước; tạo ngoài quy trình thì nhập tay',
    example: 'KH-TCHC',
  },
  ngay_ky: {
    group: 'Văn bản đi của bước',
    source: 'Ô Phát hành của bước; tạo ngoài quy trình thì nhập tay',
    example: '01/12/2026',
  },
  nam: {
    group: 'Văn bản đi của bước',
    source: 'Năm của Ngày ký; chưa có ngày ký thì lấy năm hiện tại. Sửa được trên form',
    example: '2026',
  },
  nam_1: {
    group: 'Văn bản đi của bước',
    source: 'Năm của {nam} trừ 1; sửa được trên form',
    example: '2025',
  },
  nam_2: {
    group: 'Văn bản đi của bước',
    source: 'Năm của {nam} trừ 2; sửa được trên form',
    example: '2024',
  },
  nam_3: {
    group: 'Văn bản đi của bước',
    source: 'Năm của {nam} trừ 3; sửa được trên form',
    example: '2023',
  },
  ngay_thang_ky: {
    group: 'Văn bản đi của bước',
    source: 'Cùng nguồn với Ngày ký; để trống thì chừa chỗ ghi tay',
    example: 'ngày 01 tháng 12 năm 2026',
  },
  nguoi_ky: {
    group: 'Người ký',
    source: 'Quản trị → Cấu hình → Người ký',
    example: 'Nguyễn Văn B',
  },
  chuc_vu_nguoi_ky: {
    group: 'Người ký',
    source: 'Quản trị → Cấu hình → Người ký',
    example: 'Hiệu trưởng',
  },
};
export const isKnownField = (name: string): name is KnownField =>
  Object.hasOwn(FIELD_DICTIONARY, name);

const text = (max: number) =>
  z
    .string({ error: 'Bắt buộc nhập' })
    .trim()
    .min(1, 'Bắt buộc nhập')
    .max(max, `Tối đa ${max} ký tự`);

export const templateInfoSchema = z.object({
  name: text(255),
  docType: text(64),
  stepNo: z.number().int().min(1).max(8).nullable(),
  active: z.boolean().default(true),
});

export const newTemplateSchema = templateInfoSchema.extend({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9_]{2,32}$/, 'Mã gồm 2–32 ký tự: chữ hoa, số, dấu _'),
});

export const templateFieldsSchema = z.object({
  fields: z.array(
    z.object({
      name: z.string(),
      label: text(191),
      type: z.enum(FIELD_TYPES),
      required: z.boolean(),
    }),
  ),
});

export const createDocumentSchema = z.object({
  appointmentId: z.number().int().positive(),
  templateId: z.number().int().positive(),
  /** Có khi tạo từ một bước của quy trình. */
  caseId: z.number().int().positive().optional(),
  stepNo: z.number().int().min(1).max(8).optional(),
  values: z.record(z.string(), z.string().max(5000)),
});

export const signerSchema = z.object({
  name: z.string().trim().max(191),
  title: z.string().trim().max(191),
});

export type SignerSetting = z.infer<typeof signerSchema>;
export type TemplateInfoInput = z.infer<typeof templateInfoSchema>;

export interface TemplateDto {
  id: number;
  code: string;
  name: string;
  docType: string;
  stepNo: number | null;
  active: boolean;
  current: { version: number; format: 'DOCX' | 'XLSX'; fields: TemplateField[] } | null;
}

export interface TemplateVersionDto {
  id: number;
  version: number;
  format: 'DOCX' | 'XLSX';
  fileName: string;
  createdAt: string;
  fields: TemplateField[];
}

export interface DocumentFormDto {
  templateCode: string;
  templateName: string;
  version: number;
  format: 'DOCX' | 'XLSX';
  fields: TemplateField[];
  /** Giá trị tự điền; ngày dạng YYYY-MM-DD. */
  values: Record<string, string>;
}

export interface DocumentDto {
  id: number;
  templateCode: string;
  templateName: string;
  version: number;
  stepNo: number | null;
  number: string | null;
  symbol: string | null;
  date: string | null;
  /** Đã chuyển sang PDF/A. */
  hasPdf: boolean;
  fileName: string;
  createdBy: string;
  createdAt: string;
}
