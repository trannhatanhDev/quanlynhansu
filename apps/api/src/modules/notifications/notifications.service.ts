import {
  ALERT_FLAG_LABELS,
  ALERT_LEVEL_LABELS,
  DOSSIER_STATE_LABELS,
  formatVietnameseDate,
  type RoleCode,
} from '@qlns/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { todayIso } from '../../lib/date.js';
import { expandUnits, resolvePermissions } from '../auth/access.js';
import { listByPosition, resolveTerm } from '../planning/planning.overview.js';
import type { Actor } from '../../lib/context.js';
import { alertRows, dossierCases } from '../dashboard/dashboard.service.js';
import { viewableWhere } from '../persons/persons.service.js';

/**
 * Thông báo người dùng còn được xem: phạm vi đơn vị hoặc quyền có thể đã bị thu hồi sau khi
 * thông báo được tạo.
 */
export function visibleNotifications(actor: Actor): Prisma.NotificationWhereInput {
  const base = {
    userId: actor.userId,
    deletedAt: null,
    ...(!actor.permissions.has('reappointment:view') && { NOT: { type: DOSSIER } }),
  };
  if (actor.unitScope === null) return base;
  const gaps = actor.permissions.has('planning:view')
    ? // Khoá chống trùng của cảnh báo quy hoạch kết thúc bằng mã đơn vị.
      [...actor.unitScope].map((id) => ({
        type: PLANNING_GAP,
        dedupeKey: { endsWith: `:${id}` },
      }))
    : [];
  return {
    ...base,
    OR: [
      { appointmentId: null, type: { not: PLANNING_GAP } },
      { appointment: { person: viewableWhere(actor) } },
      ...gaps,
    ],
  };
}

const PLANNING_GAP = 'PLANNING_GAP';
const DOSSIER = 'DOSSIER';
const NOTIFY_ROLES = ['MANAGER', 'SPECIALIST'] as const;

/**
 * Tạo thông báo trong app cho người phụ trách đơn vị. Chạy lại nhiều lần không tạo trùng
 * (khoá chống trùng theo người, lần bổ nhiệm, mức, cờ và ngày hết nhiệm kỳ).
 */
export async function runAlertJob(prisma: PrismaClient, today = todayIso()) {
  const [users, units] = await Promise.all([
    prisma.user.findMany({
      where: { active: true, deletedAt: null, role: { code: { in: [...NOTIFY_ROLES] } } },
      include: {
        // Đơn vị đã thu hồi được xoá mềm, không còn thuộc phạm vi.
        managedUnits: { where: { deletedAt: null } },
        role: {
          include: {
            permissions: { where: { allow: true, deletedAt: null }, include: { permission: true } },
          },
        },
        permissions: { where: { deletedAt: null }, include: { permission: true } },
      },
    }),
    prisma.unit.findMany({ where: { deletedAt: null }, select: { id: true, parentId: true } }),
  ]);
  // Tạo thông báo theo từng người: dùng phạm vi đơn vị của người đó.
  let created = 0;
  for (const user of users) {
    const scope = expandUnits(
      user.managedUnits.map((m) => m.unitId),
      units,
    );
    const actor = {
      userId: user.id,
      unitScope: scope,
    } as unknown as Actor;
    const rows = await alertRows(prisma, actor, {}, today);
    created += await planningGapNotifications(prisma, user, actor);
    created += await dossierNotifications(prisma, user, actor, today);
    for (const row of rows) {
      const keys: { key: string; title: string }[] = [];
      if (row.level) {
        keys.push({
          key: `level:${row.level}`,
          title: `${ALERT_LEVEL_LABELS[row.level]}: ${row.fullName}`,
        });
      }
      for (const flag of row.flags) {
        keys.push({ key: `flag:${flag}`, title: `${ALERT_FLAG_LABELS[flag]}: ${row.fullName}` });
      }
      for (const { key, title } of keys) {
        const dedupeKey = `${key}:${row.appointmentId}:${row.endDate}`;
        const exists = await prisma.notification.findUnique({
          where: { userId_dedupeKey: { userId: user.id, dedupeKey } },
        });
        if (exists) continue;
        await prisma.notification.create({
          data: {
            userId: user.id,
            appointmentId: row.appointmentId,
            type: key.startsWith('level') ? 'DEADLINE' : 'FLAG',
            title,
            content: `${row.positionName}, ${row.unitName}. Hết nhiệm kỳ ${formatVietnameseDate(row.endDate)}, còn ${row.daysLeft} ngày.`,
            link: `/bo-nhiem-lai/${row.appointmentId}`,
            dedupeKey,
          },
        });
        created++;
      }
    }
  }
  return { users: users.length, created };
}

interface JobUser {
  id: number;
  role: { code: string; permissions: { permission: { resource: string; action: string } }[] };
  permissions: { allow: boolean; permission: { resource: string; action: string } }[];
}

const permissionsOf = (user: JobUser) =>
  resolvePermissions(
    user.role.code as RoleCode,
    user.role.permissions.map((rp) => `${rp.permission.resource}:${rp.permission.action}`),
    user.permissions.map((up) => ({
      code: `${up.permission.resource}:${up.permission.action}`,
      allow: up.allow,
    })),
  );

/**
 * Giấy tờ hết hoặc sắp hết hiệu lực trong hồ sơ đang xử lý (Điều 34): mỗi giấy tờ báo một lần cho mỗi
 * tình trạng, thay giấy mới (đổi ngày lập) thì theo dõi lại. Thành phần còn thiếu chỉ xem ở dashboard:
 * hồ sơ mới mở luôn thiếu nên báo sẽ thành nhiễu.
 */
async function dossierNotifications(
  prisma: PrismaClient,
  user: JobUser,
  actor: Actor,
  today: string,
): Promise<number> {
  if (!permissionsOf(user).has('reappointment:view')) return 0;
  let created = 0;
  for (const { row, items } of await dossierCases(prisma, actor, {}, today)) {
    for (const item of items) {
      if (item.state !== 'EXPIRED' && item.state !== 'EXPIRING') continue;
      const dedupeKey = `dossier:${item.state}:${row.id}:${item.itemId}:${item.validUntil}`;
      const exists = await prisma.notification.findUnique({
        where: { userId_dedupeKey: { userId: user.id, dedupeKey } },
      });
      if (exists) continue;
      const { person, position, unit } = row.appointment;
      await prisma.notification.create({
        data: {
          userId: user.id,
          appointmentId: row.appointmentId,
          type: DOSSIER,
          title: `Giấy tờ ${DOSSIER_STATE_LABELS[item.state].toLowerCase()}: ${person.fullName}`,
          content: `${item.name}, hiệu lực đến ${formatVietnameseDate(item.validUntil!)}. Hồ sơ ${position.name}, ${unit.name}.`,
          link: `/${row.type === 'NEW' ? 'bo-nhiem-moi' : 'bo-nhiem-lai'}/${row.appointmentId}`,
          dedupeKey,
        },
      });
      created++;
    }
  }
  return created;
}

/** Cảnh báo chức vụ chưa có người kế cận: chỉ gửi người có quyền xem quy hoạch, trong phạm vi đơn vị. */
async function planningGapNotifications(
  prisma: PrismaClient,
  user: JobUser,
  actor: Actor,
): Promise<number> {
  if (!permissionsOf(user).has('planning:view')) return 0;
  const termId = await resolveTerm(prisma, undefined);
  if (!termId) return 0;
  const term = await prisma.planningTerm.findUnique({ where: { id: termId } });
  let created = 0;
  const positions = await listByPosition(prisma, actor, { termId });
  // Chưa có dữ liệu quy hoạch nào trong nhiệm kỳ thì chưa dùng tính năng này: không cảnh báo hàng loạt.
  if (positions.every((r) => r.successors.length + r.hiddenSuccessors === 0)) return 0;
  for (const row of positions.filter((r) => r.gap)) {
    const dedupeKey = `planning-gap:${termId}:${row.positionId}:${row.unitId}`;
    const exists = await prisma.notification.findUnique({
      where: { userId_dedupeKey: { userId: user.id, dedupeKey } },
    });
    if (exists) continue;
    await prisma.notification.create({
      data: {
        userId: user.id,
        type: PLANNING_GAP,
        title: `Chưa có người kế cận: ${row.positionName}, ${row.unitName}`,
        content: `Nhiệm kỳ quy hoạch ${term?.name ?? ''}: chức vụ đang có người giữ nhưng chưa có người được quy hoạch.`,
        link: '/quy-hoach',
        dedupeKey,
      },
    });
    created++;
  }
  return created;
}

let timer: NodeJS.Timeout | undefined;

/** Chạy khi API khởi động rồi mỗi 6 giờ; khoá chống trùng nên chạy lặp là an toàn. */
export function startAlertScheduler(prisma: PrismaClient) {
  const run = () => runAlertJob(prisma).catch((error) => console.error('Job cảnh báo lỗi:', error));
  setTimeout(run, 15_000).unref();
  timer = setInterval(run, 6 * 60 * 60 * 1000);
  timer.unref();
}
