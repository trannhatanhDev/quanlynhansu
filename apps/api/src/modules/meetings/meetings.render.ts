/** Đổi dữ liệu hội nghị thành giá trị điền vào mẫu văn bản và bảng xuất Excel. */
import {
  VOTE_BASE_LABELS,
  VOTE_CONCLUSION_LABELS,
  agreeRatio,
  formatRatio,
  type MeetingDto,
  type MemberDto,
} from '@qlns/shared';
import { formatDate } from '../../documents/values.js';

const num = (value: number | undefined) => (value === undefined ? '' : String(value));

/** "08 giờ 30 phút" từ HH:mm. */
export function hourText(time: string): string {
  const [hour = '', minute = ''] = time.split(':');
  return minute === '00' ? `${hour} giờ` : `${hour} giờ ${minute} phút`;
}

/** Các trường đơn của một hội nghị. */
export function meetingValues(m: MeetingDto): Record<string, string> {
  const [date = '', time = ''] = (m.heldAt ?? '').split('T');
  const gio = time ? hourText(time) : '';
  const vote = m.vote;
  return {
    loai_hoi_nghi: m.typeName,
    thoi_gian_hop: date ? `${gio ? `${gio}, ` : ''}ngày ${formatDate('ngay_hop', date)}` : '',
    ngay_hop: date,
    gio_hop: gio,
    dia_diem: m.location ?? '',
    chu_tri: m.chair ?? '',
    thu_ky: m.secretary ?? '',
    trieu_tap: num(vote?.summoned),
    co_mat: num(vote?.present),
    phat_ra: num(vote?.issued),
    thu_ve: num(vote?.collected),
    hop_le: num(vote?.valid),
    khong_hop_le: num(vote?.invalid),
    dong_y: num(vote?.agree),
    khong_dong_y: num(vote?.disagree),
    ty_le_dong_y: vote ? formatRatio(agreeRatio(vote, m.ratioBase)) : '',
    mau_so_ty_le: m.ratioBase ? VOTE_BASE_LABELS[m.ratioBase].toLowerCase() : '',
    ket_luan_hoi_nghi: vote?.conclusion ? VOTE_CONCLUSION_LABELS[vote.conclusion] : '',
  };
}

export const memberRows = (members: MemberDto[]): Record<string, string>[] =>
  members.map((p, index) => ({
    stt: String(index + 1),
    ho_ten: p.name,
    chuc_vu: p.position,
    vai_tro: p.role ?? '',
  }));

/** Bảng tổng hợp: mỗi hội nghị một dòng. */
export function meetingRows(meetings: MeetingDto[]): Record<string, string>[] {
  return meetings.map((m, index) => {
    const v = meetingValues(m);
    return {
      stt: String(index + 1),
      loai_hoi_nghi: v.loai_hoi_nghi!,
      thoi_gian_hop: v.thoi_gian_hop!,
      dia_diem: v.dia_diem!,
      trieu_tap: v.trieu_tap!,
      co_mat: v.co_mat!,
      phat_ra: v.phat_ra!,
      thu_ve: v.thu_ve!,
      hop_le: v.hop_le!,
      khong_hop_le: v.khong_hop_le!,
      dong_y: v.dong_y!,
      khong_dong_y: v.khong_dong_y!,
      ty_le_dong_y: v.ty_le_dong_y!,
      ket_luan_hoi_nghi: v.ket_luan_hoi_nghi!,
    };
  });
}
