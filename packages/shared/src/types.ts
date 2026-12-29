/** Kiểu dữ liệu API trả về cho web. */
import type { RoleCode } from './roles.js';
import type {
  APPOINTMENT_STATUSES,
  APPOINTMENT_STATUS_DETAILS,
  GENDERS,
  RatingCode,
  PoliticalTheoryCode,
  UnitType,
} from './schemas.js';

export interface CurrentUser {
  id: number;
  username: string;
  fullName: string;
  roleCode: RoleCode;
  permissions: string[];
  mustChangePassword: boolean;
  /** Số năm nhiệm kỳ mặc định trong cấu hình, điền sẵn trên biểu mẫu. */
  defaultTermYears: number;
}

export interface UnitDto {
  id: number;
  name: string;
  shortName: string;
  parentId: number | null;
  type: UnitType | null;
}

export interface PositionDto {
  id: number;
  code: string;
  name: string;
  active: boolean;
}

export interface QualificationDto {
  id: number;
  name: string;
  fullName: string | null;
  sortOrder: number;
  active: boolean;
}

export interface UserDto {
  id: number;
  username: string;
  fullName: string;
  email: string;
  roleCode: RoleCode;
  unitId: number | null;
  managedUnitIds: number[];
  active: boolean;
  locked: boolean;
}

export interface UserPermissionDto {
  code: string;
  name: string;
  roleDefault: boolean;
  override: boolean | null;
  effective: boolean;
  adminOnly: boolean;
}

export interface AppointmentDto {
  id: number;
  positionId: number;
  positionName: string;
  unitId: number;
  unitName: string;
  startDate: string;
  endDate: string;
  termYears: number;
  decisionNo: string;
  termLabel: string | null;
  decisionSymbol: string | null;
  decisionDate: string;
  concurrent: boolean;
  status: (typeof APPOINTMENT_STATUSES)[number];
  statusDetail: (typeof APPOINTMENT_STATUS_DETAILS)[number] | null;
  statusText: string | null;
  statusLabel: string;
}

export interface PersonListItem {
  id: number;
  nationalId: string;
  fullName: string;
  unitName: string;
  positions: { positionName: string; unitName: string; endDate: string; statusLabel: string }[];
  qualifications: string | null;
  partyMember: boolean;
  politicalTheory: PoliticalTheoryCode | null;
  /** Chức vụ được quy hoạch; null khi người xem không có quyền xem quy hoạch. */
  plannings: { positionName: string; unitName: string; termName: string }[] | null;
  deactivated: boolean;
  /** Người xem phụ trách đơn vị công tác chính của hồ sơ. */
  inEditScope: boolean;
}

/** Những gì bị xoá kèm khi xoá hồ sơ hoặc lần bổ nhiệm. */
export interface DeleteImpact {
  appointments: number;
  cases: number;
  documents: number;
  files: number;
  /** null khi người xem không có quyền xem quy hoạch. */
  plannings: number | null;
}

export interface PersonList {
  total: number;
  items: PersonListItem[];
  /** Số người mỗi nhóm theo bộ lọc hiện tại. */
  counts: { leaders: number; staff: number };
}

export interface PersonDetail {
  id: number;
  nationalId: string;
  fullName: string;
  gender: (typeof GENDERS)[number] | null;
  dob: string | null;
  unitId: number | null;
  unitName: string | null;
  qualifications: string | null;
  retirementDate: string | null;
  jobCode: string | null;
  jobTitle: string | null;
  partyMember: boolean;
  partyJoinDate: string | null;
  partyOfficialDate: string | null;
  politicalTheory: PoliticalTheoryCode | null;
  ratings: { year: number; rating: RatingCode }[];
  deactivated: boolean;
  /** Người đang đăng nhập có phụ trách đơn vị công tác chính hay không. */
  inEditScope: boolean;
  appointments: AppointmentDto[];
}

export interface FileDto {
  id: number;
  originalName: string;
  mime: string;
  size: number;
  uploadedBy: string | null;
  createdAt: string;
}

export interface ImportRowResult {
  row: number;
  nationalId: string;
  fullName: string;
  action: 'CREATE_PERSON' | 'ADD_APPOINTMENT' | 'ERROR';
  messages: string[];
}

export interface ImportResult {
  committed: boolean;
  created: number;
  appointmentsAdded: number;
  failed: number;
  /** Số dòng đã quá hạn, bỏ trống trạng thái nên được tính là đang giữ. */
  overdueUnmarked: number;
  rows: ImportRowResult[];
}
