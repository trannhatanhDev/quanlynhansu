/**
 * Giá trị khởi tạo cho bảng settings (CLAUDE.md mục 4.4, 4.5, 4.6).
 * Phải đối chiếu văn bản gốc trước khi dùng thật.
 */
export const DEFAULT_SETTINGS = [
  {
    key: 'alert.levels_days',
    value: { prepare: 180, notify: 120, urgent: 90 },
    description: 'Mức cảnh báo hết nhiệm kỳ (ngày)',
  },
  {
    key: 'reappointment.notify_due_days',
    value: 90,
    description: 'Bước 1 phải xong trước ngày hết nhiệm kỳ (ngày)',
  },
  {
    key: 'reappointment.decision_due_working_days',
    value: 1,
    description: 'Quyết định ban hành trước ngày hết hạn (ngày làm việc)',
  },
  {
    key: 'retirement.min_months_by_term',
    value: { '5': 24, '3': 18 },
    description: 'Số tháng tối thiểu đến tuổi nghỉ hưu theo nhiệm kỳ (năm)',
  },
  {
    key: 'appointment.new_min_months',
    value: 60,
    description: 'Bổ nhiệm mới: cảnh báo khi còn dưới số tháng này đến tuổi nghỉ hưu',
  },
  {
    key: 'retirement.age_roadmap',
    value: {
      male: { legacyMonths: 720, startYear: 2021, startMonths: 723, stepMonths: 3, maxMonths: 744 },
      female: {
        legacyMonths: 660,
        startYear: 2021,
        startMonths: 664,
        stepMonths: 4,
        maxMonths: 720,
      },
    },
    description:
      'Lộ trình tuổi nghỉ hưu (tháng): gợi ý ngày nghỉ hưu theo ngày sinh, giới tính (NĐ 135/2020/NĐ-CP)',
  },
  {
    key: 'alert.holidays',
    value: [] as string[],
    description: 'Ngày nghỉ lễ (YYYY-MM-DD) không tính là ngày làm việc khi xét hạn quyết định',
  },
  { key: 'appointment.default_term_years', value: 5, description: 'Số năm nhiệm kỳ mặc định' },
  {
    key: 'email_report.resend_block_minutes',
    value: 5,
    description: 'Chặn gửi lặp email báo cáo (phút)',
  },
  {
    key: 'email_report.auto_enabled',
    value: false,
    description: 'Tự động gửi email cảnh báo cho Lãnh đạo',
  },
  {
    key: 'email_report.auto_frequency',
    value: 'DAILY',
    description: 'Tần suất gửi tự động: DAILY hoặc WEEKLY (thứ Hai)',
  },
  {
    key: 'document.signer',
    value: { name: '', title: '' },
    description: 'Người ký mặc định của văn bản',
  },
] as const;

/** Số năm nhiệm kỳ dùng khi cấu hình chưa có hoặc sai. */
export const DEFAULT_TERM_YEARS = 5;
