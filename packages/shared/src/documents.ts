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
  ong_ba: field('Xưng hô (học hàm, học vị)'),
  ngay_sinh: field('Ngày sinh', 'date'),
  trinh_do: field('Trình độ (học hàm, học vị)'),
  chuc_vu: field('Chức vụ'),
  don_vi: field('Đơn vị'),
  so_qd_cu: field('Số quyết định bổ nhiệm hiện tại'),
  ky_hieu_qd_cu: field('Ký hiệu quyết định bổ nhiệm hiện tại', 'text', false),
  ngay_qd_cu: field('Ngày quyết định bổ nhiệm hiện tại', 'date'),
  so_van_ban_den: field('Số văn bản đến'),
  ky_hieu_van_ban_den: field('Ký hiệu văn bản đến', 'text', false),
  ngay_van_ban_den: field('Ngày văn bản đến', 'date'),
  tu_ngay: field('Từ ngày', 'date'),
  den_ngay: field('Đến ngày', 'date'),
  thoi_han: field('Thời hạn bổ nhiệm (năm)'),
  so_van_ban: field('Số văn bản', 'text', false),
  ky_hieu_van_ban: field('Ký hiệu văn bản', 'text', false),
  ngay_ky: field('Ngày ký', 'date', false),
  ngay_thang_ky: field('Ngày ký (dạng "ngày … tháng … năm …")', 'date', false),
  nguoi_ky: field('Người ký'),
  chuc_vu_nguoi_ky: field('Chức vụ người ký'),
} as const;

export type KnownField = keyof typeof FIELD_DICTIONARY;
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
  number: string | null;
  symbol: string | null;
  date: string | null;
  fileName: string;
  createdBy: string;
  createdAt: string;
}
