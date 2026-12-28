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
  xep_loai_nam_2: field('Xếp loại của năm {nam_3}', 'text', false),
  xep_loai_nam_1: field('Xếp loại của năm {nam_2}', 'text', false),
  xep_loai_nam_hien_tai: field('Xếp loại của năm {nam_1}', 'text', false),
  chuc_vu: field('Chức vụ'),
  don_vi: field('Đơn vị'),
  so_qd_cu: field('Số quyết định bổ nhiệm hiện tại'),
  ky_hieu_qd_cu: field('Ký hiệu quyết định bổ nhiệm hiện tại', 'text', false),
  ngay_qd_cu: field('Ngày quyết định bổ nhiệm hiện tại', 'date'),
  so_van_ban_den: field('Số văn bản đến'),
  ky_hieu_van_ban_den: field('Ký hiệu văn bản đến', 'text', false),
  ngay_van_ban_den: field('Ngày văn bản đến', 'date'),
  so_bb_dang_uy: field('Số biên bản họp Đảng ủy', 'text', false),
  ky_hieu_bb_dang_uy: field('Ký hiệu biên bản họp Đảng ủy', 'text', false),
  ngay_bb_dang_uy: field('Ngày biên bản họp Đảng ủy', 'date', false),
  nhiem_ky: field('Nhiệm kỳ (ví dụ 2025-2030)', 'text', false),
  tu_ngay: field('Từ ngày', 'date'),
  den_ngay: field('Ngày hết nhiệm kỳ', 'date'),
  thoi_han: field('Thời hạn bổ nhiệm (năm)'),
  so_van_ban: field('Số văn bản', 'text', false),
  ky_hieu_van_ban: field('Ký hiệu văn bản', 'text', false),
  nam: field('Năm (dòng "Đà Nẵng, ngày … tháng … năm …")'),
  nam_1: field('Năm liền trước năm ký', 'text', false),
  nam_2: field('Năm ký trừ 2', 'text', false),
  nam_3: field('Năm ký trừ 3', 'text', false),
  ngay_ky: field('Ngày ký', 'date', false),
  ngay_thang_ky: field('Ngày ký (dạng "ngày … tháng … năm …")', 'date', false),
  nguoi_ky: field('Người ký'),
  chuc_vu_nguoi_ky: field('Chức vụ người ký'),
  so_tt_don_vi: field('Số tờ trình phản hồi của đơn vị (bước 2)', 'text', false),
  ky_hieu_tt_don_vi: field('Ký hiệu tờ trình phản hồi của đơn vị (bước 2)', 'text', false),
  ngay_tt_don_vi: field('Ngày tờ trình phản hồi của đơn vị (bước 2)', 'date', false),
  so_cv_dhdn_b4: field('Số công văn phản hồi của đhđn (bước 4)', 'text', false),
  ky_hieu_cv_dhdn_b4: field('Ký hiệu công văn phản hồi của đhđn (bước 4)', 'text', false),
  ngay_cv_dhdn_b4: field('Ngày công văn phản hồi của đhđn (bước 4)', 'date', false),
  so_bc_tu_danh_gia: field('Số báo cáo tự đánh giá (bước 5)', 'text', false),
  ky_hieu_bc_tu_danh_gia: field('Ký hiệu báo cáo tự đánh giá (bước 5)', 'text', false),
  ngay_bc_tu_danh_gia: field('Ngày báo cáo tự đánh giá (bước 5)', 'date', false),
  so_y_kien_dang_uy: field('Số ý kiến đảng ủy (bước 7)', 'text', false),
  ky_hieu_y_kien_dang_uy: field('Ký hiệu ý kiến đảng ủy (bước 7)', 'text', false),
  ngay_y_kien_dang_uy: field('Ngày ý kiến đảng ủy (bước 7)', 'date', false),
  so_cv_dhdn_b8: field('Số công văn phản hồi của đhđn (bước 8)', 'text', false),
  ky_hieu_cv_dhdn_b8: field('Ký hiệu công văn phản hồi của đhđn (bước 8)', 'text', false),
  ngay_cv_dhdn_b8: field('Ngày công văn phản hồi của đhđn (bước 8)', 'date', false),
  so_vb_b1: field('Số văn bản đã phát hành ở bước 1', 'text', false),
  ky_hieu_vb_b1: field('Ký hiệu văn bản đã phát hành ở bước 1', 'text', false),
  ngay_vb_b1: field('Ngày văn bản đã phát hành ở bước 1', 'date', false),
  so_vb_b2: field('Số văn bản đã phát hành ở bước 2', 'text', false),
  ky_hieu_vb_b2: field('Ký hiệu văn bản đã phát hành ở bước 2', 'text', false),
  ngay_vb_b2: field('Ngày văn bản đã phát hành ở bước 2', 'date', false),
  so_vb_b3: field('Số văn bản đã phát hành ở bước 3', 'text', false),
  ky_hieu_vb_b3: field('Ký hiệu văn bản đã phát hành ở bước 3', 'text', false),
  ngay_vb_b3: field('Ngày văn bản đã phát hành ở bước 3', 'date', false),
  so_vb_b4: field('Số văn bản đã phát hành ở bước 4', 'text', false),
  ky_hieu_vb_b4: field('Ký hiệu văn bản đã phát hành ở bước 4', 'text', false),
  ngay_vb_b4: field('Ngày văn bản đã phát hành ở bước 4', 'date', false),
  so_vb_b5: field('Số văn bản đã phát hành ở bước 5', 'text', false),
  ky_hieu_vb_b5: field('Ký hiệu văn bản đã phát hành ở bước 5', 'text', false),
  ngay_vb_b5: field('Ngày văn bản đã phát hành ở bước 5', 'date', false),
  so_vb_b6: field('Số văn bản đã phát hành ở bước 6', 'text', false),
  ky_hieu_vb_b6: field('Ký hiệu văn bản đã phát hành ở bước 6', 'text', false),
  ngay_vb_b6: field('Ngày văn bản đã phát hành ở bước 6', 'date', false),
  so_vb_b7: field('Số văn bản đã phát hành ở bước 7', 'text', false),
  ky_hieu_vb_b7: field('Ký hiệu văn bản đã phát hành ở bước 7', 'text', false),
  ngay_vb_b7: field('Ngày văn bản đã phát hành ở bước 7', 'date', false),
  tu_ngay_moi: field('Từ ngày (nhiệm kỳ mới)', 'date', false),
  den_ngay_moi: field('Đến ngày (nhiệm kỳ mới)', 'date', false),
  thoi_han_moi: field('Thời hạn bổ nhiệm mới (năm)', 'text', false),
  nhiem_ky_moi: field('Nhiệm kỳ mới (ví dụ 2027-2032)', 'text', false),
  // Hội nghị của bước 5: tự điền từ dữ liệu hội nghị được chọn.
  loai_hoi_nghi: field('Loại hội nghị', 'text', false),
  thoi_gian_hop: field('Thời gian họp (giờ và ngày)', 'text', false),
  ngay_hop: field('Ngày họp', 'date', false),
  gio_hop: field('Giờ họp', 'text', false),
  dia_diem: field('Địa điểm họp', 'text', false),
  chu_tri: field('Chủ trì', 'text', false),
  thu_ky: field('Thư ký', 'text', false),
  trieu_tap: field('Số được triệu tập', 'number', false),
  co_mat: field('Số có mặt', 'number', false),
  phat_ra: field('Số phiếu phát ra', 'number', false),
  thu_ve: field('Số phiếu thu về', 'number', false),
  hop_le: field('Số phiếu hợp lệ', 'number', false),
  khong_hop_le: field('Số phiếu không hợp lệ', 'number', false),
  dong_y: field('Số phiếu đồng ý', 'number', false),
  khong_dong_y: field('Số phiếu không đồng ý', 'number', false),
  ty_le_dong_y: field('Tỷ lệ đồng ý', 'text', false),
  mau_so_ty_le: field('Mẫu số tính tỷ lệ', 'text', false),
  ket_luan_hoi_nghi: field('Kết luận (trên, đúng, dưới 50%)', 'text', false),
  so_hoi_nghi: field('Tổng số hội nghị của hồ sơ', 'number', false),
} as const;

/** Văn bản đến của từng bước (số, ký hiệu, ngày) và hậu tố tên trường tương ứng. */
export const INPUT_DOC_KEYS: Record<number, string> = {
  2: 'tt_don_vi',
  3: 'bb_dang_uy',
  4: 'cv_dhdn_b4',
  5: 'bc_tu_danh_gia',
  7: 'y_kien_dang_uy',
  8: 'cv_dhdn_b8',
};

/**
 * Ba năm đánh giá in trong văn bản: ba năm liền trước năm ký. Mỗi cặp là ô năm và ô xếp loại
 * của đúng năm đó. Tên trường xếp loại giữ như cũ để các mẫu đã tải lên vẫn dùng được.
 */
export const RATING_SLOTS = [
  { year: 'nam_3', rating: 'xep_loai_nam_2', offset: 3 },
  { year: 'nam_2', rating: 'xep_loai_nam_1', offset: 2 },
  { year: 'nam_1', rating: 'xep_loai_nam_hien_tai', offset: 1 },
] as const;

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
    source: 'Xếp loại của năm {nam_3} (in tên đầy đủ); chưa có thì để trống',
    example: 'Hoàn thành tốt nhiệm vụ',
  },
  xep_loai_nam_1: {
    group: 'Hồ sơ cá nhân',
    source: 'Xếp loại của năm {nam_2} (in tên đầy đủ); chưa có thì để trống',
    example: 'Hoàn thành xuất sắc nhiệm vụ',
  },
  xep_loai_nam_hien_tai: {
    group: 'Hồ sơ cá nhân',
    source: 'Xếp loại của năm {nam_1} (in tên đầy đủ); chưa có thì để trống',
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
  so_bb_dang_uy: {
    group: 'Biên bản họp Đảng ủy (bước 3)',
    source:
      'Số văn bản đến ghi ở bước 3 (Biên bản họp Đảng ủy) của quy trình; chỉ tự điền khi tạo từ quy trình',
    example: '12',
  },
  ky_hieu_bb_dang_uy: {
    group: 'Biên bản họp Đảng ủy (bước 3)',
    source: 'Ký hiệu văn bản đến ghi ở bước 3 của quy trình',
    example: 'BB-ĐU',
  },
  ngay_bb_dang_uy: {
    group: 'Biên bản họp Đảng ủy (bước 3)',
    source: 'Ngày văn bản đến ghi ở bước 3 của quy trình',
    example: '05/3/2026',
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
    source: 'Ô Ban hành văn bản của bước; tạo ngoài quy trình thì nhập tay',
    example: '67',
  },
  ky_hieu_van_ban: {
    group: 'Văn bản đi của bước',
    source: 'Ô Ban hành văn bản của bước; tạo ngoài quy trình thì nhập tay',
    example: 'KH-TCHC',
  },
  ngay_ky: {
    group: 'Văn bản đi của bước',
    source: 'Ô Ban hành văn bản của bước; tạo ngoài quy trình thì nhập tay',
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
  so_tt_don_vi: {
    group: 'Văn bản đến của các bước',
    source:
      'Số văn bản đến ghi ở bước 2 (Tờ trình phản hồi của đơn vị); chỉ tự điền khi tạo từ quy trình',
    example: '45',
  },
  ky_hieu_tt_don_vi: {
    group: 'Văn bản đến của các bước',
    source:
      'Ký hiệu văn bản đến ghi ở bước 2 (Tờ trình phản hồi của đơn vị); chỉ tự điền khi tạo từ quy trình',
    example: 'CV-ĐHĐN',
  },
  ngay_tt_don_vi: {
    group: 'Văn bản đến của các bước',
    source:
      'Ngày văn bản đến ghi ở bước 2 (Tờ trình phản hồi của đơn vị); chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_cv_dhdn_b4: {
    group: 'Văn bản đến của các bước',
    source:
      'Số văn bản đến ghi ở bước 4 (Công văn phản hồi của ĐHĐN); chỉ tự điền khi tạo từ quy trình',
    example: '45',
  },
  ky_hieu_cv_dhdn_b4: {
    group: 'Văn bản đến của các bước',
    source:
      'Ký hiệu văn bản đến ghi ở bước 4 (Công văn phản hồi của ĐHĐN); chỉ tự điền khi tạo từ quy trình',
    example: 'CV-ĐHĐN',
  },
  ngay_cv_dhdn_b4: {
    group: 'Văn bản đến của các bước',
    source:
      'Ngày văn bản đến ghi ở bước 4 (Công văn phản hồi của ĐHĐN); chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_bc_tu_danh_gia: {
    group: 'Văn bản đến của các bước',
    source: 'Số văn bản đến ghi ở bước 5 (Báo cáo tự đánh giá); chỉ tự điền khi tạo từ quy trình',
    example: '45',
  },
  ky_hieu_bc_tu_danh_gia: {
    group: 'Văn bản đến của các bước',
    source:
      'Ký hiệu văn bản đến ghi ở bước 5 (Báo cáo tự đánh giá); chỉ tự điền khi tạo từ quy trình',
    example: 'CV-ĐHĐN',
  },
  ngay_bc_tu_danh_gia: {
    group: 'Văn bản đến của các bước',
    source: 'Ngày văn bản đến ghi ở bước 5 (Báo cáo tự đánh giá); chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_y_kien_dang_uy: {
    group: 'Văn bản đến của các bước',
    source: 'Số văn bản đến ghi ở bước 7 (Ý kiến Đảng ủy); chỉ tự điền khi tạo từ quy trình',
    example: '45',
  },
  ky_hieu_y_kien_dang_uy: {
    group: 'Văn bản đến của các bước',
    source: 'Ký hiệu văn bản đến ghi ở bước 7 (Ý kiến Đảng ủy); chỉ tự điền khi tạo từ quy trình',
    example: 'CV-ĐHĐN',
  },
  ngay_y_kien_dang_uy: {
    group: 'Văn bản đến của các bước',
    source: 'Ngày văn bản đến ghi ở bước 7 (Ý kiến Đảng ủy); chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_cv_dhdn_b8: {
    group: 'Văn bản đến của các bước',
    source:
      'Số văn bản đến ghi ở bước 8 (Công văn phản hồi của ĐHĐN); chỉ tự điền khi tạo từ quy trình',
    example: '45',
  },
  ky_hieu_cv_dhdn_b8: {
    group: 'Văn bản đến của các bước',
    source:
      'Ký hiệu văn bản đến ghi ở bước 8 (Công văn phản hồi của ĐHĐN); chỉ tự điền khi tạo từ quy trình',
    example: 'CV-ĐHĐN',
  },
  ngay_cv_dhdn_b8: {
    group: 'Văn bản đến của các bước',
    source:
      'Ngày văn bản đến ghi ở bước 8 (Công văn phản hồi của ĐHĐN); chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_vb_b1: {
    group: 'Văn bản đi của các bước trước',
    source: 'Số văn bản đã phát hành ghi ở bước 1; chỉ tự điền khi tạo từ quy trình',
    example: '120',
  },
  ky_hieu_vb_b1: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ký hiệu văn bản đã phát hành ghi ở bước 1; chỉ tự điền khi tạo từ quy trình',
    example: 'TB-TCHC',
  },
  ngay_vb_b1: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ngày văn bản đã phát hành ghi ở bước 1; chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_vb_b2: {
    group: 'Văn bản đi của các bước trước',
    source: 'Số văn bản đã phát hành ghi ở bước 2; chỉ tự điền khi tạo từ quy trình',
    example: '120',
  },
  ky_hieu_vb_b2: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ký hiệu văn bản đã phát hành ghi ở bước 2; chỉ tự điền khi tạo từ quy trình',
    example: 'TB-TCHC',
  },
  ngay_vb_b2: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ngày văn bản đã phát hành ghi ở bước 2; chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_vb_b3: {
    group: 'Văn bản đi của các bước trước',
    source: 'Số văn bản đã phát hành ghi ở bước 3; chỉ tự điền khi tạo từ quy trình',
    example: '120',
  },
  ky_hieu_vb_b3: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ký hiệu văn bản đã phát hành ghi ở bước 3; chỉ tự điền khi tạo từ quy trình',
    example: 'TB-TCHC',
  },
  ngay_vb_b3: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ngày văn bản đã phát hành ghi ở bước 3; chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_vb_b4: {
    group: 'Văn bản đi của các bước trước',
    source: 'Số văn bản đã phát hành ghi ở bước 4; chỉ tự điền khi tạo từ quy trình',
    example: '120',
  },
  ky_hieu_vb_b4: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ký hiệu văn bản đã phát hành ghi ở bước 4; chỉ tự điền khi tạo từ quy trình',
    example: 'TB-TCHC',
  },
  ngay_vb_b4: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ngày văn bản đã phát hành ghi ở bước 4; chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_vb_b5: {
    group: 'Văn bản đi của các bước trước',
    source: 'Số văn bản đã phát hành ghi ở bước 5; chỉ tự điền khi tạo từ quy trình',
    example: '120',
  },
  ky_hieu_vb_b5: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ký hiệu văn bản đã phát hành ghi ở bước 5; chỉ tự điền khi tạo từ quy trình',
    example: 'TB-TCHC',
  },
  ngay_vb_b5: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ngày văn bản đã phát hành ghi ở bước 5; chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_vb_b6: {
    group: 'Văn bản đi của các bước trước',
    source: 'Số văn bản đã phát hành ghi ở bước 6; chỉ tự điền khi tạo từ quy trình',
    example: '120',
  },
  ky_hieu_vb_b6: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ký hiệu văn bản đã phát hành ghi ở bước 6; chỉ tự điền khi tạo từ quy trình',
    example: 'TB-TCHC',
  },
  ngay_vb_b6: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ngày văn bản đã phát hành ghi ở bước 6; chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  so_vb_b7: {
    group: 'Văn bản đi của các bước trước',
    source: 'Số văn bản đã phát hành ghi ở bước 7; chỉ tự điền khi tạo từ quy trình',
    example: '120',
  },
  ky_hieu_vb_b7: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ký hiệu văn bản đã phát hành ghi ở bước 7; chỉ tự điền khi tạo từ quy trình',
    example: 'TB-TCHC',
  },
  ngay_vb_b7: {
    group: 'Văn bản đi của các bước trước',
    source: 'Ngày văn bản đã phát hành ghi ở bước 7; chỉ tự điền khi tạo từ quy trình',
    example: '05/3/2026',
  },
  tu_ngay_moi: {
    group: 'Nhiệm kỳ mới (bước 8)',
    source: 'Ngày quyết định (ngày ký) của bước 8',
    example: '05/3/2027',
  },
  den_ngay_moi: {
    group: 'Nhiệm kỳ mới (bước 8)',
    source: 'Nhiệm kỳ mới nhập ở bước 8; chưa nhập thì lấy từ ngày cộng thời hạn',
    example: '05/3/2032',
  },
  thoi_han_moi: {
    group: 'Nhiệm kỳ mới (bước 8)',
    source: 'Nhiệm kỳ mới nhập ở bước 8; chưa nhập thì lấy thời hạn hiện tại',
    example: '05',
  },
  nhiem_ky_moi: {
    group: 'Nhiệm kỳ mới (bước 8)',
    source: 'Nhiệm kỳ mới nhập ở bước 8; chưa nhập thì lấy năm bắt đầu - năm kết thúc',
    example: '2027-2032',
  },
  loai_hoi_nghi: {
    group: 'Hội nghị (bước 5)',
    source: 'Hội nghị được chọn khi tạo văn bản',
    example: 'Hội nghị cán bộ chủ chốt',
  },
  thoi_gian_hop: {
    group: 'Hội nghị (bước 5)',
    source: 'Giờ và ngày họp của hội nghị',
    example: '08 giờ 30 phút, ngày 05/3/2026',
  },
  ngay_hop: { group: 'Hội nghị (bước 5)', source: 'Ngày họp của hội nghị', example: '05/3/2026' },
  gio_hop: {
    group: 'Hội nghị (bước 5)',
    source: 'Giờ họp của hội nghị',
    example: '08 giờ 30 phút',
  },
  dia_diem: {
    group: 'Hội nghị (bước 5)',
    source: 'Địa điểm họp của hội nghị',
    example: 'Phòng họp A',
  },
  chu_tri: { group: 'Hội nghị (bước 5)', source: 'Chủ trì của hội nghị', example: 'Nguyễn Văn A' },
  thu_ky: { group: 'Hội nghị (bước 5)', source: 'Thư ký của hội nghị', example: 'Trần Thị B' },
  trieu_tap: { group: 'Hội nghị (bước 5)', source: 'Số liệu phiếu của hội nghị', example: '20' },
  co_mat: { group: 'Hội nghị (bước 5)', source: 'Số liệu phiếu của hội nghị', example: '18' },
  phat_ra: { group: 'Hội nghị (bước 5)', source: 'Số liệu phiếu của hội nghị', example: '18' },
  thu_ve: { group: 'Hội nghị (bước 5)', source: 'Số liệu phiếu của hội nghị', example: '18' },
  hop_le: { group: 'Hội nghị (bước 5)', source: 'Số liệu phiếu của hội nghị', example: '17' },
  khong_hop_le: { group: 'Hội nghị (bước 5)', source: 'Số liệu phiếu của hội nghị', example: '1' },
  dong_y: { group: 'Hội nghị (bước 5)', source: 'Số liệu phiếu của hội nghị', example: '15' },
  khong_dong_y: {
    group: 'Hội nghị (bước 5)',
    source: 'Số liệu phiếu của hội nghị',
    example: '2',
  },
  ty_le_dong_y: {
    group: 'Hội nghị (bước 5)',
    source: 'Số đồng ý chia mẫu số của loại hội nghị',
    example: '83,33%',
  },
  mau_so_ty_le: {
    group: 'Hội nghị (bước 5)',
    source: 'Quản trị → Loại hội nghị',
    example: 'số có mặt',
  },
  ket_luan_hoi_nghi: {
    group: 'Hội nghị (bước 5)',
    source: 'Kết luận người xử lý đã xác nhận',
    example: 'Trên 50%',
  },
  so_hoi_nghi: {
    group: 'Hội nghị (bước 5)',
    source: 'Số hội nghị đã tạo cho hồ sơ',
    example: '3',
  },
  chuc_vu_nguoi_ky: {
    group: 'Người ký',
    source: 'Quản trị → Cấu hình → Người ký',
    example: 'Hiệu trưởng',
  },
};
/** Bảng lặp do hệ thống điền: người dùng không nhập, mẫu dùng {#ten}...{/ten}. */
const MEMBER_FIELDS = {
  stt: field('Số thứ tự', 'number', false),
  ho_ten: field('Họ và tên', 'text', false),
  chuc_vu: field('Chức vụ', 'text', false),
  vai_tro: field('Vai trò', 'text', false),
} as const;

export const LIST_DICTIONARY = {
  thanh_phan: { label: 'Thành phần dự hội nghị', fields: MEMBER_FIELDS },
  ban_kiem_phieu: { label: 'Ban kiểm phiếu', fields: MEMBER_FIELDS },
  hoi_nghi: {
    label: 'Các hội nghị của hồ sơ (bảng tổng hợp)',
    fields: {
      stt: field('Số thứ tự', 'number', false),
      loai_hoi_nghi: field('Loại hội nghị', 'text', false),
      thoi_gian_hop: field('Thời gian họp', 'text', false),
      dia_diem: field('Địa điểm họp', 'text', false),
      trieu_tap: field('Số được triệu tập', 'number', false),
      co_mat: field('Số có mặt', 'number', false),
      phat_ra: field('Số phiếu phát ra', 'number', false),
      thu_ve: field('Số phiếu thu về', 'number', false),
      hop_le: field('Số phiếu hợp lệ', 'number', false),
      khong_hop_le: field('Số phiếu không hợp lệ', 'number', false),
      dong_y: field('Số phiếu đồng ý', 'number', false),
      khong_dong_y: field('Số phiếu không đồng ý', 'number', false),
      ty_le_dong_y: field('Tỷ lệ đồng ý', 'text', false),
      ket_luan_hoi_nghi: field('Kết luận', 'text', false),
    },
  },
} as const;
export type KnownList = keyof typeof LIST_DICTIONARY;
export const isKnownList = (name: string): name is KnownList =>
  Object.hasOwn(LIST_DICTIONARY, name);
export const isKnownListField = (list: string, name: string): boolean =>
  isKnownList(list) && Object.hasOwn(LIST_DICTIONARY[list].fields, name);

/** Trường lấy dữ liệu từ một hội nghị cụ thể, chọn khi tạo văn bản. */
export const MEETING_SCALARS: readonly string[] = [
  'loai_hoi_nghi',
  'thoi_gian_hop',
  'ngay_hop',
  'gio_hop',
  'dia_diem',
  'chu_tri',
  'thu_ky',
  'trieu_tap',
  'co_mat',
  'phat_ra',
  'thu_ve',
  'hop_le',
  'khong_hop_le',
  'dong_y',
  'khong_dong_y',
  'ty_le_dong_y',
  'mau_so_ty_le',
  'ket_luan_hoi_nghi',
];

/** Mẫu nói về một hội nghị (biên bản) chứ không phải cả hồ sơ (bảng tổng hợp). */
export const templateNeedsMeeting = (fields: TemplateField[]): boolean =>
  fields.some(
    (f) =>
      (f.list === null && MEETING_SCALARS.includes(f.name)) ||
      f.list === 'thanh_phan' ||
      f.list === 'ban_kiem_phieu',
  );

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
  caseType: z.enum(['REAPPOINT', 'NEW']).default('REAPPOINT'),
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
  /** Hội nghị mà văn bản nói tới (mẫu biên bản của bước 5). */
  meetingId: z.number().int().positive().optional(),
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
  caseType: 'REAPPOINT' | 'NEW';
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
  /** Mẫu nói về một hội nghị: người tạo phải chọn hội nghị. */
  needsMeeting: boolean;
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

const QUALIFICATION_NAMES: Record<string, string> = {
  GS: 'Giáo sư',
  PGS: 'Phó giáo sư',
  TSKH: 'Tiến sĩ khoa học',
  TS: 'Tiến sĩ',
  THS: 'Thạc sĩ',
  CN: 'Cử nhân',
  KS: 'Kỹ sư',
  BS: 'Bác sĩ',
  CKI: 'Bác sĩ chuyên khoa I',
  CKII: 'Bác sĩ chuyên khoa II',
  NCS: 'Nghiên cứu sinh',
};

/**
 * Tên đầy đủ khi in vào văn bản: lấy theo danh mục; danh mục chưa ghi thì "PGS.TS." thành
 * "Phó giáo sư, Tiến sĩ"; có phần lạ thì giữ nguyên.
 */
export function expandQualification(
  text: string,
  catalog: readonly { name: string; fullName: string | null }[] = [],
): string {
  const listed = catalog.find((q) => q.name === text)?.fullName;
  if (listed) return listed;
  const tokens = text.split(/[.,;/\s]+/).filter(Boolean);
  const names = tokens.map((t) => QUALIFICATION_NAMES[t.toUpperCase()]);
  return tokens.length > 0 && names.every(Boolean) ? names.join(', ') : text;
}
