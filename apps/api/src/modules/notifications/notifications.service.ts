import { ALERT_FLAG_LABELS, ALERT_LEVEL_LABELS, formatVietnameseDate } from '@qlns/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { todayIso } from '../../lib/date.js';
import { expandUnits } from '../auth/access.js';
import type { Actor } from '../../lib/context.js';
import { alertRows } from '../dashboard/dashboard.service.js';

const NOTIFY_ROLES = ['MANAGER', 'SPECIALIST'] as const;

/**
 * Tạo thông báo trong app cho người phụ trách đơn vị. Chạy lại nhiều lần không tạo trùng
 * (khoá chống trùng theo người, lần bổ nhiệm, mức, cờ và ngày hết nhiệm kỳ).
 */
export async function runAlertJob(prisma: PrismaClient, today = todayIso()) {
  const [users, units] = await Promise.all([
    prisma.user.findMany({
      where: { active: true, deletedAt: null, role: { code: { in: [...NOTIFY_ROLES] } } },
      include: { managedUnits: true },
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

let timer: NodeJS.Timeout | undefined;

/** Chạy khi API khởi động rồi mỗi 6 giờ; khoá chống trùng nên chạy lặp là an toàn. */
export function startAlertScheduler(prisma: PrismaClient) {
  const run = () => runAlertJob(prisma).catch((error) => console.error('Job cảnh báo lỗi:', error));
  setTimeout(run, 15_000).unref();
  timer = setInterval(run, 6 * 60 * 60 * 1000);
  timer.unref();
}
