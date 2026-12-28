/**
 * Test hồi quy cho các lỗi tìm thấy khi kiểm thử trước lúc chạy thật: lộ dữ liệu ngoài phạm vi,
 * sai lịch sử bổ nhiệm, số liệu phiếu vô lý, nhập Excel lịch sử.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import argon2 from 'argon2';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPrismaClient } from '../../src/lib/prisma.js';
import type { MailMessage } from '../../src/mailer/mailer.js';
import { processQueue } from '../../src/mailer/queue.js';
import { signJwt } from '../../src/modules/documents/editor.js';
import { runAlertJob } from '../../src/modules/notifications/notifications.service.js';
import { makeDocx, textOf } from '../helpers/office.js';
import { REGRESSION_DATABASE, testDatabaseUrl } from './database.js';

const PASSWORD = 'MatKhauTest123';
const SECRET = 'khoa-thu';
const prisma = createPrismaClient(testDatabaseUrl(REGRESSION_DATABASE));
const sent: MailMessage[] = [];
const mailer = { send: async (m: MailMessage) => void sent.push(m) };

type Agent = ReturnType<typeof request.agent>;
let app: ReturnType<typeof createApp>;
let storageDir: string;
let documentServer: Server;
let editedFile: Buffer = Buffer.alloc(0);
/** Việc Document Server giả làm sau khi nhận lệnh forcesave. */
let onForceSave: () => Promise<unknown> = async () => undefined;
let admin: Agent;
let specialist: Agent;
let manager: Agent;
const unit = { school: 0, faculty: 0, office: 0, outside: 0 };
const position = { dean: 0, head: 0 };

/** Ngày cách hôm nay (giờ Việt Nam) một số ngày. */
const day = (offset: number) =>
  new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

async function addUser(username: string, roleCode: string, unitIds: number[]) {
  const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
  const user = await prisma.user.create({
    data: {
      username,
      fullName: username,
      email: `${username}@example.test`,
      passwordHash: await argon2.hash(PASSWORD),
      roleId: role.id,
      mustChangePassword: false,
      managedUnits: { create: unitIds.map((unitId) => ({ unitId })) },
    },
  });
  return user.id;
}

async function login(username: string) {
  const agent = request.agent(app).set('X-Requested-With', 'qlns');
  await agent.post('/api/auth/login').send({ username, password: PASSWORD }).expect(204);
  return agent;
}

let sequence = 0;
const nextNationalId = () => String(700_000_000_000 + ++sequence);

const appointment = (extra: object = {}) => ({
  positionId: position.dean,
  unitId: unit.faculty,
  startDate: '2022-01-10',
  endDate: day(60),
  decisionNo: '1',
  decisionDate: '2022-01-05',
  ...extra,
});

async function addPerson(
  held: object | null = {},
  { unitId = unit.faculty, fullName = 'Người Thử' } = {},
) {
  const res = await specialist
    .post('/api/persons')
    .send({
      person: { nationalId: nextNationalId(), fullName, unitId },
      appointment: held && appointment(held),
    })
    .expect(201);
  return { id: res.body.id as number, appointmentId: res.body.appointments[0]?.id as number };
}

const openCase = async (appointmentId: number) =>
  (
    await specialist
      .post(`/api/reappointments/appointments/${appointmentId}/open`)
      .send({ note: 'thử' })
      .expect(201)
  ).body.id as number;

async function openNewCase(personId: number, positionId: number, unitId: number) {
  const res = await specialist
    .post('/api/reappointments/new')
    .send({ personId, positionId, unitId, note: 'thử' })
    .expect(201);
  const appointmentId = res.body.appointmentId as number;
  const row = await prisma.case.findFirstOrThrow({ where: { appointmentId } });
  return { appointmentId, caseId: row.id };
}

const complete = (caseId: number, extra: object = {}) =>
  specialist.post(`/api/reappointments/cases/${caseId}/complete`).send({
    number: '9',
    date: day(0),
    termYears: 5,
    endDate: day(1800),
    appointConfirm: true,
    note: 'thử',
    ...extra,
  });

const reopenDecision = (caseId: number) =>
  admin.post(`/api/reappointments/cases/${caseId}/steps/8/reopen`).send({ reason: 'thử' });

const caseOf = (id: number) => prisma.case.findUniqueOrThrow({ where: { id } });
const statuses = async (personId: number) =>
  (
    await prisma.appointment.findMany({
      where: { personId, deletedAt: null },
      orderBy: { id: 'asc' },
    })
  ).map((a) => a.status);

const binary = (agent: Agent, url: string) =>
  agent
    .get(url)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    })
    .expect(200);

beforeAll(async () => {
  documentServer = createServer((req, res) => {
    if (req.method === 'POST') {
      req.resume();
      res.setHeader('Content-Type', 'application/json').end('{"error":0}');
      setTimeout(() => void onForceSave(), 20);
      return;
    }
    res.end(editedFile);
  });
  await new Promise<void>((done) => documentServer.listen(0, '127.0.0.1', done));
  const { port } = documentServer.address() as { port: number };
  storageDir = await mkdtemp(join(tmpdir(), 'qlns-regression-'));
  app = createApp({
    pingDatabase: async () => {},
    context: {
      prisma,
      storageDir,
      cookieSecure: false,
      mailer,
      editor: {
        baseUrl: 'http://web',
        internalUrl: `http://127.0.0.1:${port}`,
        jwtSecret: SECRET,
      },
    },
  });
  const addUnit = async (name: string, parentId: number | null = null) =>
    (await prisma.unit.create({ data: { name, shortName: name, parentId } })).id;
  unit.school = await addUnit('TRUONG');
  unit.faculty = await addUnit('KHOA', unit.school);
  unit.office = await addUnit('PHONG', unit.school);
  unit.outside = await addUnit('NGOAI');
  const addPosition = async (code: string, name: string) =>
    (await prisma.position.create({ data: { code, name } })).id;
  position.dean = await addPosition('TK', 'Trưởng khoa');
  position.head = await addPosition('TP', 'Trưởng phòng');
  await addUser('chuyenvien', 'SPECIALIST', [unit.school]);
  await addUser('quanly', 'MANAGER', [unit.school]);
  await prisma.user.update({ where: { username: 'admin' }, data: { mustChangePassword: false } });
  admin = await login('admin');
  specialist = await login('chuyenvien');
  manager = await login('quanly');
}, 60_000);

afterAll(async () => {
  documentServer.close();
  await prisma.$disconnect();
  await rm(storageDir, { recursive: true, force: true });
});

describe('phạm vi dữ liệu', () => {
  it('thu hồi đơn vị phụ trách: không nhận thêm thông báo, không còn thấy thông báo cũ', async () => {
    await addPerson({ endDate: day(30) }, { fullName: 'Hồ Sơ Của Khoa' });
    const userId = await addUser('chuyendonvi', 'SPECIALIST', [unit.faculty]);
    const agent = await login('chuyendonvi');
    await runAlertJob(prisma);
    const before = (await agent.get('/api/notifications').expect(200)).body;
    expect(before.unread).toBeGreaterThan(0);

    await admin
      .put(`/api/users/${userId}`)
      .send({
        fullName: 'chuyendonvi',
        email: 'chuyendonvi@example.test',
        roleCode: 'SPECIALIST',
        active: true,
        managedUnitIds: [unit.outside],
      })
      .expect((res) => expect(res.status).toBeLessThan(300));
    expect((await agent.get('/api/notifications').expect(200)).body).toMatchObject({
      unread: 0,
      items: [],
    });

    await prisma.notification.deleteMany({ where: { userId } });
    await runAlertJob(prisma);
    expect(await prisma.notification.count({ where: { userId } })).toBe(0);
  });

  it('email báo cáo: mỗi Lãnh đạo một thư, chỉ có số liệu đơn vị mình phụ trách', async () => {
    await addPerson({ endDate: day(20) }, { fullName: 'Người Khoa' });
    await addPerson(
      { positionId: position.head, unitId: unit.office, endDate: day(20) },
      { unitId: unit.office, fullName: 'Người Phòng' },
    );
    const facultyLead = await addUser('ldkhoa', 'MANAGER', [unit.faculty]);
    const officeLead = await addUser('ldphong', 'MANAGER', [unit.office]);
    await addUser('ldtrong', 'MANAGER', []);
    // ADMIN có toàn phạm vi nhưng người không phụ trách đơn vị nào thì không có gì để nhận.
    const preview = (await admin.get('/api/email-reports/preview').expect(200)).body;
    const names = preview.recipients.map((r: { fullName: string }) => r.fullName);
    expect(names).toEqual(expect.arrayContaining(['ldkhoa', 'ldphong', 'quanly']));
    expect(names).not.toContain('ldtrong');

    const res = await specialist
      .post('/api/email-reports')
      .send({ recipientIds: [facultyLead, officeLead] })
      .expect(201);
    expect(res.body.ids).toHaveLength(2);
    for (let i = 0; i < 50 && sent.length < 2; i++) {
      await processQueue({ prisma, mailer });
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(sent).toHaveLength(2);
    const mailTo = (name: string) => sent.find((m) => m.to.includes(`${name}@example.test`))!;
    for (const [name, own, other] of [
      ['ldkhoa', 'Người Khoa', 'Người Phòng'],
      ['ldphong', 'Người Phòng', 'Người Khoa'],
    ] as const) {
      const mail = mailTo(name);
      expect(mail.to).toHaveLength(1);
      expect(mail.html).toContain(own);
      expect(mail.html).not.toContain(other);
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(mail.attachments![0]!.content as never);
      const cells = JSON.stringify(book.worksheets.map((s) => s.getSheetValues()));
      expect(cells).toContain(own);
      expect(cells).not.toContain(other);
    }
  });

  it('lịch sử gửi email: chỉ thấy thư trong phạm vi của mình', async () => {
    await addUser('cvngoai', 'SPECIALIST', [unit.outside]);
    const recipients = async (agent: Agent) =>
      (await agent.get('/api/email-reports').expect(200)).body
        .flatMap((l: { recipients: { fullName: string }[] }) => l.recipients)
        .map((r: { fullName: string }) => r.fullName)
        .sort();
    expect(await recipients(await login('cvngoai'))).toEqual([]);
    expect(await recipients(await login('ldkhoa'))).toEqual(['ldkhoa']);
    // Người gửi, người phụ trách cấp trên và ADMIN thấy cả hai.
    for (const agent of [specialist, manager, admin]) {
      expect(await recipients(agent)).toEqual(['ldkhoa', 'ldphong']);
    }
  });
});

describe('soạn thảo văn bản khi bước đã khóa', () => {
  let templateId: number;
  beforeAll(async () => {
    const res = await admin
      .post('/api/templates')
      .field('info', JSON.stringify({ code: 'THU1', name: 'Thử', docType: 'Thử', stepNo: 1 }))
      .attach('files', makeDocx('<w:p><w:r><w:t>{ho_ten}</w:t></w:r></w:p>'), 'mau.docx');
    templateId = res.body.id;
  });

  async function openEditor() {
    const person = await addPerson();
    const caseId = await openCase(person.appointmentId);
    const document = await specialist
      .post('/api/documents')
      .send({
        appointmentId: person.appointmentId,
        templateId,
        caseId,
        stepNo: 1,
        values: { ho_ten: 'Bản gốc' },
      })
      .expect(201);
    const documentId = document.body.id as number;
    const session = await specialist.post(`/api/documents/${documentId}/edit-session`).expect(200);
    const url = new URL(session.body.config.editorConfig.callbackUrl);
    const save = async (text: string, status = 2) => {
      editedFile = makeDocx(`<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`);
      const body = { token: signJwt({ status, url: 'http://x/moi.docx' }, SECRET) };
      return (
        await request(app)
          .post(url.pathname + url.search)
          .send(body)
          .expect(200)
      ).body;
    };
    const content = async () =>
      textOf((await binary(manager, `/api/documents/${documentId}/file`)).body);
    const finishStep = () =>
      specialist
        .post(`/api/reappointments/cases/${caseId}/steps/1/complete`)
        .send({ confirm: true, note: 'thử' })
        .expect(204);
    return { documentId, save, content, finishStep };
  }

  it('hoàn thành bước: ghi nốt bản đang mở, sau đó mọi bản sửa bị từ chối và có nhật ký', async () => {
    const { documentId, save, content, finishStep } = await openEditor();
    onForceSave = () => save('Sửa trước khi khóa', 6);
    await finishStep();
    onForceSave = async () => undefined;
    expect(await content()).toBe('Sửa trước khi khóa');

    expect(await save('Sửa sau khi khóa')).toEqual({ error: 1 });
    expect(await content()).toBe('Sửa trước khi khóa');
    const rejected = await prisma.auditLog.count({
      where: { action: 'edit_rejected', resourceId: String(documentId) },
    });
    expect(rejected).toBe(1);
  });

  it('khóa tài khoản hoặc thu hồi đơn vị thì phiên đang mở không lưu được nữa', async () => {
    const { save, content } = await openEditor();
    const where = { username: 'chuyenvien' };
    await prisma.user.update({ where, data: { active: false } });
    expect(await save('Tài khoản đã khóa', 6)).toEqual({ error: 1 });
    await prisma.user.update({ where, data: { active: true } });

    const user = await prisma.user.findUniqueOrThrow({ where });
    const managed = { where: { userId: user.id } };
    await prisma.userUnit.updateMany({ ...managed, data: { deletedAt: new Date() } });
    expect(await save('Đã thu hồi đơn vị', 6)).toEqual({ error: 1 });
    await prisma.userUnit.updateMany({ ...managed, data: { deletedAt: null } });

    expect(await content()).toBe('Bản gốc');
    expect(await save('Còn quyền')).toEqual({ error: 0 });
    expect(await content()).toBe('Còn quyền');
  });
});

describe('một lần bổ nhiệm chỉ có một quy trình', () => {
  it('nhiều người bấm mở cùng lúc: chỉ một yêu cầu thành công', async () => {
    for (let round = 0; round < 3; round++) {
      const { appointmentId } = await addPerson();
      const results = await Promise.all(
        [1, 2, 3, 4].map(() =>
          specialist
            .post(`/api/reappointments/appointments/${appointmentId}/open`)
            .send({ note: 'thử' }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
      expect(await prisma.case.count({ where: { appointmentId } })).toBe(1);
    }
  });
});

describe('mở lại bước Quyết định', () => {
  it('bị chặn khi lần bổ nhiệm mới đang có quy trình; kết thúc quy trình đó thì mở lại được', async () => {
    const person = await addPerson();
    const first = await openCase(person.appointmentId);
    await complete(first).expect(204);
    const resultId = (await caseOf(first)).resultAppointmentId!;
    const second = await openCase(resultId);

    const refused = await reopenDecision(first).expect(409);
    expect(refused.body.error.code).toBe('DECISION_IN_USE');
    expect(await statuses(person.id)).toEqual(['ENDED', 'ACTIVE']);
    expect((await caseOf(first)).status).toBe('COMPLETED');

    await manager
      .post(`/api/reappointments/cases/${second}/stop`)
      .send({ mode: 'TERMINATE', reason: 'thử' })
      .expect(204);
    await reopenDecision(first).expect(204);
    expect(await statuses(person.id)).toEqual(['ACTIVE']);
  });

  it('bị chặn khi đã có quyết định sau; mở lại theo thứ tự ngược thì được', async () => {
    const person = await addPerson();
    const first = await openCase(person.appointmentId);
    await complete(first, { date: day(-1) }).expect(204);
    const second = await openCase((await caseOf(first)).resultAppointmentId!);
    await complete(second, { date: day(1), endDate: day(1900) }).expect(204);

    await reopenDecision(first).expect(409);
    expect(await statuses(person.id)).toEqual(['ENDED', 'ENDED', 'ACTIVE']);
    await reopenDecision(second).expect(204);
    expect(await statuses(person.id)).toEqual(['ENDED', 'ACTIVE']);
  });

  it('bổ nhiệm mới: chặn khi đã bổ nhiệm lại chức vụ vừa tạo', async () => {
    const person = await addPerson();
    const draft = await openNewCase(person.id, position.head, unit.office);
    await complete(draft.caseId, { date: day(-1) }).expect(204);
    await complete(await openCase(draft.appointmentId), { date: day(1) }).expect(204);
    await reopenDecision(draft.caseId).expect(409);
    expect(await statuses(person.id)).toEqual(['ACTIVE', 'ENDED', 'ACTIVE']);
  });
});

describe('quy trình đi theo lần bổ nhiệm', () => {
  it('không kết thúc tay, không thêm lần mới khi quy trình còn mở', async () => {
    const person = await addPerson();
    await openCase(person.appointmentId);
    const url = `/api/persons/${person.id}/appointments`;
    const ended = await specialist
      .put(`${url}/${person.appointmentId}`)
      .send(appointment({ status: 'ENDED' }))
      .expect(409);
    expect(ended.body.error.code).toBe('CASE_OPEN');
    await specialist
      .post(url)
      .send(appointment({ startDate: day(0), endDate: day(1800) }))
      .expect(409);
    expect(await statuses(person.id)).toEqual(['ACTIVE']);
    // Sửa thông tin khác vẫn bình thường.
    await specialist
      .put(`${url}/${person.appointmentId}`)
      .send(appointment({ decisionNo: '2' }))
      .expect(200);
  });

  it('lần bổ nhiệm đã kết thúc (dữ liệu cũ) thì không ra quyết định được, vẫn dừng được', async () => {
    const person = await addPerson();
    const caseId = await openCase(person.appointmentId);
    await prisma.appointment.update({
      where: { id: person.appointmentId },
      data: { status: 'ENDED' },
    });
    const refused = await complete(caseId).expect(409);
    expect(refused.body.error.code).toBe('APPOINTMENT_ENDED');
    expect(await statuses(person.id)).toEqual(['ENDED']);
    await manager
      .post(`/api/reappointments/cases/${caseId}/stop`)
      .send({ mode: 'TERMINATE', reason: 'thử' })
      .expect(204);
  });

  it('hồ sơ đã ngừng sử dụng: không xử lý, không ra quyết định; vẫn dừng được', async () => {
    const person = await addPerson();
    const caseId = await openCase(person.appointmentId);
    await manager.post(`/api/persons/${person.id}/deactivate`).expect(204);
    await specialist
      .put(`/api/reappointments/cases/${caseId}/steps/2/input`)
      .send({ number: '1', date: day(0) })
      .expect(409);
    await complete(caseId).expect(409);
    expect(await statuses(person.id)).toEqual(['ACTIVE']);
    await manager
      .post(`/api/reappointments/cases/${caseId}/stop`)
      .send({ mode: 'TERMINATE', reason: 'thử' })
      .expect(204);
  });

  it('bổ nhiệm mới kết thúc chức vụ cũ: đóng quy trình của chức vụ đó, mở lại thì khôi phục', async () => {
    const person = await addPerson();
    const old = await openCase(person.appointmentId);
    const draft = await openNewCase(person.id, position.head, unit.office);
    await complete(draft.caseId, { endIds: [person.appointmentId] }).expect(204);
    expect(await caseOf(old)).toMatchObject({ status: 'TERMINATED' });
    await complete(old, { date: day(1) }).expect(409);
    expect(await statuses(person.id)).toEqual(['ENDED', 'ACTIVE']);

    await reopenDecision(draft.caseId).expect(204);
    expect(await caseOf(old)).toMatchObject({
      status: 'IN_PROGRESS',
      stopReason: null,
      stoppedAt: null,
    });
    expect(await statuses(person.id)).toEqual(['ACTIVE', 'PROPOSED']);
  });
});

describe('lần "đang giữ"', () => {
  it('xoá lần đang giữ không biến lần dự kiến thành "đang giữ"', async () => {
    const person = await addPerson(null);
    const draft = await openNewCase(person.id, position.dean, unit.faculty);
    await manager
      .post(`/api/reappointments/cases/${draft.caseId}/stop`)
      .send({ mode: 'TERMINATE', reason: 'thử' })
      .expect(204);
    const url = `/api/persons/${person.id}/appointments`;
    const added = await specialist
      .post(url)
      .send(appointment({ startDate: day(1), endDate: day(900) }))
      .expect(201);
    await specialist.delete(`${url}/${added.body.appointments[0].id}`).expect(204);
    expect(await statuses(person.id)).toEqual(['PROPOSED']);
  });

  it('gửi trùng nhiều yêu cầu cùng lúc chỉ tạo một lần', async () => {
    const person = await addPerson(null);
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        specialist.post(`/api/persons/${person.id}/appointments`).send(appointment()),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await statuses(person.id)).toEqual(['ACTIVE']);
  });

  it('sửa lần cũ không tạo được lần "đang giữ" thứ hai hoặc lần trùng ngày', async () => {
    const past = { startDate: '2017-01-01', endDate: '2022-01-01' };
    const person = await addPerson(past);
    const url = `/api/persons/${person.id}/appointments`;
    await specialist.post(url).send(appointment()).expect(201);
    const old = `${url}/${person.appointmentId}`;
    const held = await specialist.put(old).send(appointment({ ...past, status: 'ACTIVE' }));
    expect(held.body.error.code).toBe('ALREADY_HELD');
    const same = await specialist.put(old).send(appointment());
    expect(same.body.error.code).toBe('DUPLICATE');
    await specialist
      .post(url)
      .send(appointment({ startDate: '2012-01-01', endDate: '2017-01-01', status: 'ACTIVE' }))
      .expect(409);
    expect(await statuses(person.id)).toEqual(['ENDED', 'ACTIVE']);
  });
});

describe('nhập Excel lịch sử bổ nhiệm', () => {
  type Row = { id: string; code: string; unit?: string; from: string; to: string; status?: string };

  async function importRows(rows: Row[], commit = true) {
    const template = await binary(specialist, '/api/persons/import-template');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(template.body);
    const sheet = book.getWorksheet('Hồ sơ')!;
    const headers = sheet.getRow(1).values as string[];
    for (const r of rows) {
      const row = sheet.addRow([]);
      const set = (header: string, value: string) => {
        const column = headers.indexOf(header);
        expect(column).toBeGreaterThan(0);
        row.getCell(column).value = value;
      };
      set('Số CCCD (*)', r.id);
      set('Họ và tên (*)', 'Người Lịch Sử');
      set('Đơn vị công tác (*)', 'KHOA');
      set('Mã chức vụ (*)', r.code);
      set('Đơn vị bổ nhiệm', r.unit ?? 'KHOA');
      set('Ngày bổ nhiệm (*)', r.from);
      set('Ngày hết nhiệm kỳ', r.to);
      set('Số quyết định (*)', '5');
      set('Ngày ban hành QĐ (*)', r.from);
      set('Trạng thái bổ nhiệm', r.status ?? '');
    }
    const file = Buffer.from(await book.xlsx.writeBuffer());
    return specialist
      .post(`/api/persons/import?commit=${commit}`)
      .attach('files', file, 'lich-su.xlsx')
      .expect(200);
  }

  const heldBy = async (nationalId: string) =>
    (
      await prisma.appointment.findMany({
        where: { person: { nationalId } },
        orderBy: { startDate: 'asc' },
      })
    ).map((a) => a.status);

  it('cột trạng thái "Đã kết thúc" được giữ đúng, không báo quá hạn', async () => {
    const id = nextNationalId();
    const res = await importRows([
      { id, code: 'TK', from: '01/01/2008', to: '01/01/2013', status: 'Đã kết thúc' },
      { id, code: 'TP', unit: 'PHONG', from: '01/01/2023', to: '01/01/2050', status: 'Đang giữ' },
    ]);
    expect(res.body).toMatchObject({ failed: 0, overdueUnmarked: 0 });
    expect(await heldBy(id)).toEqual(['ENDED', 'ACTIVE']);
    const alerts = (await specialist.get('/api/dashboard/alerts').expect(200)).body;
    expect(alerts.filter((a: { fullName: string }) => a.fullName === 'Người Lịch Sử')).toEqual([]);
  });

  it('bỏ trống trạng thái mà đã quá hạn: cảnh báo ngay ở bước xem trước', async () => {
    const id = nextNationalId();
    const rows = [
      { id, code: 'TK', from: '01/01/2008', to: '01/01/2013' },
      // Có lần sau cùng chức vụ nên lần trước tự kết thúc, không cần cảnh báo.
      { id, code: 'TP', unit: 'PHONG', from: '01/01/2008', to: '01/01/2013' },
      { id, code: 'TP', unit: 'PHONG', from: '01/01/2013', to: '01/01/2050' },
    ];
    const res = await importRows(rows, false);
    expect(res.body).toMatchObject({ failed: 0, overdueUnmarked: 1 });
    expect(res.body.rows[0].messages.join(' ')).toContain('Trạng thái bổ nhiệm');
    expect(res.body.rows[1].messages.join(' ')).not.toContain('Trạng thái bổ nhiệm');
  });

  it('lần sau cũng đã kết thúc thì lần trước vẫn chuyển "đã kết thúc"; trạng thái lạ bị báo lỗi', async () => {
    const id = nextNationalId();
    await importRows([
      { id, code: 'TK', from: '01/01/2008', to: '01/01/2013' },
      { id, code: 'TK', from: '01/01/2013', to: '01/01/2018', status: 'đã kết thúc' },
    ]);
    expect(await heldBy(id)).toEqual(['ENDED', 'ENDED']);
    const bad = await importRows(
      [{ id: nextNationalId(), code: 'TK', from: '01/01/2008', to: '01/01/2013', status: 'xong' }],
      false,
    );
    expect(bad.body.failed).toBe(1);
  });
});

describe('số liệu phiếu và kết luận', () => {
  let caseId: number;
  let meetingId: number;
  const vote = (figures: number[], extra: object = {}) => {
    const [summoned, present, issued, collected, valid, invalid, agree, disagree] = figures;
    return specialist
      .put(`/api/meetings/${meetingId}/vote`)
      .send({ summoned, present, issued, collected, valid, invalid, agree, disagree, ...extra });
  };
  const warnings = async () => {
    const res = await specialist
      .post(`/api/reappointments/cases/${caseId}/steps/5/complete`)
      .send({})
      .expect(409);
    return res.body.error.message as string;
  };

  beforeAll(async () => {
    caseId = await openCase((await addPerson()).appointmentId);
    const type = await prisma.meetingType.findFirstOrThrow({ where: { ratioBase: 'PRESENT' } });
    const res = await specialist.post('/api/meetings').send({ caseId, meetingTypeId: type.id });
    meetingId = res.body.id;
  });

  it('không nhận số phiếu nhiều hơn số người', async () => {
    await vote([10, 10, 20, 20, 20, 0, 20, 0]).expect(400);
    // Triệu tập 20 nhưng chỉ 10 người có mặt.
    await vote([20, 10, 20, 20, 20, 0, 20, 0]).expect(400);
    await vote([20, 10, 10, 10, 10, 0, 10, 0]).expect(204);
  });

  it('kết luận khác tỷ lệ phiếu: bắt buộc lý do, vẫn cảnh báo khi hoàn thành bước', async () => {
    const figures = [10, 10, 10, 10, 10, 0, 1, 9];
    const refused = await vote(figures, { conclusion: 'ABOVE_HALF' }).expect(409);
    expect(refused.body.error.code).toBe('NEEDS_CONCLUSION_REASON');
    await vote(figures, { conclusion: 'ABOVE_HALF', conclusionNote: 'Theo biên bản' }).expect(204);
    const list = (await specialist.get(`/api/meetings?caseId=${caseId}`).expect(200)).body;
    expect(list[0].vote.conclusionNote).toBe('Theo biên bản');
    expect(await warnings()).toMatch(/không vượt quá 50%.*khác với tỷ lệ tính từ số phiếu/);

    // Kết luận khớp thì không cần lý do, lý do cũ không được giữ lại.
    await vote(figures, { conclusion: 'BELOW_HALF', conclusionNote: 'thừa' }).expect(204);
    const saved = await prisma.vote.findFirstOrThrow({ where: { meetingId } });
    expect(saved.conclusionNote).toBeNull();
    expect(await warnings()).not.toMatch(/khác với tỷ lệ/);
  });
});
