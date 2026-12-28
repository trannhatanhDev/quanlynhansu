/**
 * Xoá mềm hồ sơ cá nhân hoặc một lần bổ nhiệm, kèm mọi dữ liệu phát sinh từ đó.
 * File trên đĩa được giữ nguyên.
 */
import type { DeleteImpact } from '@qlns/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { inScope, type Actor } from '../../lib/context.js';
import { findEditable, findViewable, lockPerson, syncHistory } from './persons.service.js';

type Db = Prisma.TransactionClient;

const ids = (rows: { id: number }[]) => rows.map((r) => r.id);

/** Gom những gì sẽ bị xoá. personId có giá trị khi xoá cả hồ sơ. */
async function collect(db: Db, appointmentIds: number[], personId?: number) {
  const cases = await db.case.findMany({
    where: {
      deletedAt: null,
      // Gồm cả quy trình đã sinh ra lần bổ nhiệm bị xoá.
      OR: [
        { appointmentId: { in: appointmentIds } },
        { resultAppointmentId: { in: appointmentIds } },
      ],
    },
    select: { id: true, steps: { select: { id: true, externalDocs: { select: { id: true } } } } },
  });
  const caseIds = ids(cases);
  const steps = cases.flatMap((c) => c.steps);
  const documents = await db.document.findMany({
    where: {
      deletedAt: null,
      OR: [{ appointmentId: { in: appointmentIds } }, { caseId: { in: caseIds } }],
    },
    select: { id: true, fileId: true, pdfFileId: true },
  });
  const plannings = personId
    ? await db.planning.findMany({ where: { personId, deletedAt: null }, select: { id: true } })
    : [];
  const files = await db.storedFile.findMany({
    where: {
      deletedAt: null,
      OR: [
        { ownerType: 'APPOINTMENT', ownerId: { in: appointmentIds } },
        { ownerType: 'CASE_STEP', ownerId: { in: ids(steps) } },
        { ownerType: 'EXTERNAL_DOC', ownerId: { in: ids(steps.flatMap((s) => s.externalDocs)) } },
        { ownerType: 'PLANNING', ownerId: { in: ids(plannings) } },
        { id: { in: documents.flatMap((d) => [d.fileId, d.pdfFileId ?? 0]) } },
        ...(personId ? [{ ownerType: 'PERSON' as const, ownerId: personId }] : []),
      ],
    },
    select: { id: true },
  });
  return {
    appointmentIds,
    caseIds,
    documentIds: ids(documents),
    planningIds: ids(plannings),
    fileIds: ids(files),
  };
}
type Target = Awaited<ReturnType<typeof collect>>;

const impactOf = (actor: Actor, target: Target): DeleteImpact => ({
  appointments: target.appointmentIds.length,
  cases: target.caseIds.length,
  documents: target.documentIds.length,
  files: target.fileIds.length,
  // Quy hoạch là dữ liệu nhạy cảm: không có quyền xem thì không cho biết.
  plannings: actor.permissions.has('planning:view') ? target.planningIds.length : null,
});

async function softDelete(db: Db, target: Target) {
  const deletedAt = new Date();
  const mark = (list: number[]) => ({ where: { id: { in: list } }, data: { deletedAt } });
  await db.appointment.updateMany(mark(target.appointmentIds));
  await db.case.updateMany(mark(target.caseIds));
  await db.document.updateMany(mark(target.documentIds));
  await db.planning.updateMany(mark(target.planningIds));
  await db.storedFile.updateMany(mark(target.fileIds));
  const ofAppointments = {
    where: { appointmentId: { in: target.appointmentIds }, deletedAt: null },
    data: { deletedAt },
  };
  await db.caseSuspension.updateMany(ofAppointments);
  await db.notification.updateMany(ofAppointments);
  await db.positionHistory.updateMany({
    where: { sourceAppointmentId: { in: target.appointmentIds }, deletedAt: null },
    data: { deletedAt },
  });
}

/** Người xoá phải phụ trách đơn vị công tác chính; hồ sơ đã ngừng sử dụng vẫn xoá được. */
async function personTarget(db: Db, actor: Actor, personId: number) {
  const person = await findViewable(db, actor, personId);
  if (!inScope(actor, person.unitId)) {
    throw new AppError(
      403,
      'OUT_OF_SCOPE',
      'Chỉ người phụ trách đơn vị công tác chính mới được xoá hồ sơ này.',
    );
  }
  // Gồm cả lần dự kiến của hồ sơ bổ nhiệm mới (không nằm trong person.appointments).
  const appointments = await db.appointment.findMany({
    where: { personId, deletedAt: null },
    select: { id: true },
  });
  return collect(db, ids(appointments), personId);
}

async function appointmentTarget(db: Db, actor: Actor, personId: number, appointmentId: number) {
  const person = await findEditable(db, actor, personId);
  const appointment = person.appointments.find((a) => a.id === appointmentId);
  if (!appointment) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy lần bổ nhiệm.');
  return { appointment, target: await collect(db, [appointmentId]) };
}

export async function previewDeletePerson(
  prisma: PrismaClient,
  actor: Actor,
  personId: number,
): Promise<DeleteImpact> {
  return impactOf(actor, await personTarget(prisma, actor, personId));
}

export async function previewDeleteAppointment(
  prisma: PrismaClient,
  actor: Actor,
  personId: number,
  appointmentId: number,
): Promise<DeleteImpact> {
  const { target } = await appointmentTarget(prisma, actor, personId, appointmentId);
  return impactOf(actor, target);
}

export async function deletePerson(
  prisma: PrismaClient,
  actor: Actor,
  personId: number,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const target = await personTarget(tx, actor, personId);
    await softDelete(tx, target);
    const deletedAt = new Date();
    await tx.positionHistory.updateMany({
      where: { personId, deletedAt: null },
      data: { deletedAt },
    });
    await tx.person.update({ where: { id: personId }, data: { deletedAt } });
    await audit(tx, {
      userId: actor.userId,
      action: 'delete',
      resource: 'person',
      resourceId: personId,
      detail: { ...target },
      ip: actor.ip,
    });
  });
}

export async function deleteAppointment(
  prisma: PrismaClient,
  actor: Actor,
  personId: number,
  appointmentId: number,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockPerson(tx, personId);
    const { appointment, target } = await appointmentTarget(tx, actor, personId, appointmentId);
    await softDelete(tx, target);
    // Xoá lần đang giữ thì lần trước đó cùng chức vụ, đơn vị trở lại "đang giữ".
    if (appointment.status === 'ACTIVE') {
      const same = {
        personId,
        positionId: appointment.positionId,
        unitId: appointment.unitId,
        deletedAt: null,
      };
      if (!(await tx.appointment.findFirst({ where: { ...same, status: 'ACTIVE' } }))) {
        const previous = await tx.appointment.findFirst({
          // Lần dự kiến của hồ sơ bổ nhiệm mới chưa bao giờ được giữ.
          where: {
            ...same,
            status: { not: 'PROPOSED' },
            startDate: { lt: appointment.startDate },
          },
          orderBy: { startDate: 'desc' },
        });
        if (previous) {
          await tx.appointment.update({ where: { id: previous.id }, data: { status: 'ACTIVE' } });
          await syncHistory(tx, previous.id);
        }
      }
    }
    await audit(tx, {
      userId: actor.userId,
      action: 'delete',
      resource: 'appointment',
      resourceId: appointmentId,
      detail: { ...target },
      ip: actor.ip,
    });
  });
}
