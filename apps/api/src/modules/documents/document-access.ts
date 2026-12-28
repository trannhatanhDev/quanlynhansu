import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Actor } from '../../lib/context.js';
import { assertEditable } from '../../workflow/reappointment.js';
import { findEditable } from '../persons/persons.service.js';
import { loadCase } from '../reappointments/reappointments.service.js';

/**
 * Người dùng còn được sửa nội dung văn bản: có quyền xử lý, hồ sơ trong phạm vi, bước chưa khóa.
 * Gọi ở đầu giao dịch: quy trình bị khoá dòng nên bước không thể hoàn thành xen giữa.
 */
export async function assertDocumentEditable(
  tx: Prisma.TransactionClient,
  actor: Actor,
  document: {
    caseId: number | null;
    stepNo: number | null;
    appointment: { personId: number };
  },
): Promise<void> {
  if (!actor.permissions.has('reappointment:process')) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
  }
  if (document.caseId && document.stepNo) {
    const { row, states } = await loadCase(tx, actor, document.caseId);
    assertEditable(row.status, states, document.stepNo);
  }
  await findEditable(tx, actor, document.appointment.personId);
}
