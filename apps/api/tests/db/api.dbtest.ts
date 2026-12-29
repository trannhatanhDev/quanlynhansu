import { suggestRetirementDate } from '@qlns/shared';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import argon2 from 'argon2';
import ExcelJS from 'exceljs';
import PizZip from 'pizzip';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createApp } from '../../src/app.js';
import { signJwt, verifyJwt } from '../../src/modules/documents/editor.js';
import type { MailMessage } from '../../src/mailer/mailer.js';
import { buildReportExcel, renderReportHtml } from '../../src/mailer/report.js';
import { enqueueAutoReports, processQueue } from '../../src/mailer/queue.js';
import { toDate, todayIso } from '../../src/lib/date.js';
import { createPrismaClient } from '../../src/lib/prisma.js';
import { makeCv01, makeDocx, textOf } from '../helpers/office.js';
import { testDatabaseUrl } from './database.js';

const PASSWORD = 'MatKhauTest123';
const prisma = createPrismaClient(testDatabaseUrl());
let storageDir: string;
let app: ReturnType<typeof createApp>;
/** Thư giả lập: ghi lại thư đã gửi, có thể ép lỗi lần kế tiếp. */
const mail = { sent: [] as MailMessage[], failNext: false };
const fakeMailer = {
  async send(message: MailMessage) {
    if (mail.failNext) {
      mail.failNext = false;
      throw new Error('SMTP từ chối');
    }
    mail.sent.push(message);
  },
};

type Agent = ReturnType<typeof request.agent>;
let admin: Agent;
let manager: Agent;
let specialist: Agent;
let outsider: Agent;

const ids = { school: 0, faculty: 0, office: 0, other: 0, position: 0, inactive: 0 };
let specialistId = 0;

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

const newAgent = () => request.agent(app).set('X-Requested-With', 'qlns');

async function loginAs(username: string, password = PASSWORD) {
  const agent = newAgent();
  await agent.post('/api/auth/login').send({ username, password }).expect(204);
  return agent;
}

const personBody = (nationalId: string, unitId: number, fullName = 'Người Thử') => ({
  person: { nationalId, fullName, unitId },
  appointment: {
    positionId: ids.position,
    unitId,
    startDate: '2022-01-10',
    endDate: '2027-01-10',
    decisionNo: 'QĐ-1',
    decisionSymbol: 'QĐ-ĐHSP',
    decisionDate: '2022-01-05',
  },
});

const EDITOR_SECRET = 'khoa-jwt-thu-nghiem';
const paragraph = (text: string) => makeDocx(`<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`);
/** Document Server giả: phát file đã sửa, nhận lệnh forcesave rồi gọi callback. */
let fakeServer = '';
let fakeHttp: Server;
let fakeDocument: Buffer = Buffer.alloc(0);
let commandCallback: () => Promise<void> = async () => {};
const commands: { c: string; key: string }[] = [];

beforeAll(async () => {
  fakeHttp = createServer((req, res) => {
    if (req.method === 'POST') {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const command = JSON.parse(raw) as { c: string; key: string; token: string };
        const signed = verifyJwt(command.token, EDITOR_SECRET);
        if (!signed) return void res.writeHead(403).end();
        commands.push({ c: command.c, key: command.key });
        res.setHeader('Content-Type', 'application/json').end('{"error":0}');
        setTimeout(() => void commandCallback(), 50);
      });
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream').end(fakeDocument);
  });
  await new Promise<void>((done) => fakeHttp.listen(0, '127.0.0.1', done));
  fakeServer = `http://127.0.0.1:${(fakeHttp.address() as { port: number }).port}`;
  storageDir = await mkdtemp(join(tmpdir(), 'qlns-'));
  app = createApp({
    pingDatabase: async () => {},
    context: {
      prisma,
      storageDir,
      cookieSecure: false,
      mailer: fakeMailer,
      appUrl: 'https://qlns.example.test',
      editor: { baseUrl: 'http://web', internalUrl: fakeServer, jwtSecret: EDITOR_SECRET },
      // Không cần cài LibreOffice khi chạy test.
      pdfConverter: async (input, format) =>
        Buffer.from(`%PDF-1.7 pdfaid:part ${format} ${input.length}`),
    },
  });

  const unit = async (shortName: string, parentId: number | null = null) =>
    (await prisma.unit.create({ data: { name: shortName, shortName, parentId } })).id;
  ids.school = await unit('TRUONG');
  ids.faculty = await unit('KHOA', ids.school);
  ids.office = await unit('PHONG', ids.school);
  ids.other = await unit('NGOAI');
  ids.position = (await prisma.position.create({ data: { code: 'TK', name: 'Trưởng khoa' } })).id;
  ids.inactive = (
    await prisma.position.create({ data: { code: 'CU', name: 'Chức vụ cũ', active: false } })
  ).id;

  await addUser('quanly', 'MANAGER', [ids.school]);
  specialistId = await addUser('chuyenvien', 'SPECIALIST', [ids.school]);
  await addUser('ngoai', 'SPECIALIST', [ids.other]);
  // Chuyên viên bị ADMIN bớt quyền xem quy hoạch (vai trò mặc định có quyền này).
  const blindId = await addUser('khong.quy.hoach', 'SPECIALIST', [ids.school]);
  const planningView = await prisma.permission.findUniqueOrThrow({
    where: { resource_action: { resource: 'planning', action: 'view' } },
  });
  await prisma.userPermission.create({
    data: { userId: blindId, permissionId: planningView.id, allow: false },
  });
  await prisma.user.update({ where: { username: 'admin' }, data: { mustChangePassword: false } });

  admin = await loginAs('admin');
  manager = await loginAs('quanly');
  specialist = await loginAs('chuyenvien');
  outsider = await loginAs('ngoai');
});

afterAll(async () => {
  fakeHttp.close();
  await prisma.$disconnect();
  await rm(storageDir, { recursive: true, force: true });
});

describe('đăng nhập', () => {
  it('chưa đăng nhập thì bị từ chối', async () => {
    await request(app).get('/api/persons').expect(401);
  });

  it('thiếu header chống CSRF thì bị từ chối', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'a', password: 'b' });
    expect(res.status).toBe(403);
  });

  it('khoá tạm sau 5 lần sai, kể cả khi nhập đúng sau đó', async () => {
    await addUser('hay.sai', 'SPECIALIST', []);
    const agent = newAgent();
    for (let i = 0; i < 5; i++) {
      await agent
        .post('/api/auth/login')
        .send({ username: 'hay.sai', password: 'sai' })
        .expect(401);
    }
    await agent
      .post('/api/auth/login')
      .send({ username: 'hay.sai', password: PASSWORD })
      .expect(429);
  });

  it('bắt đổi mật khẩu trước khi dùng, đăng xuất huỷ phiên', async () => {
    await addUser('moi', 'SPECIALIST', []);
    await prisma.user.update({ where: { username: 'moi' }, data: { mustChangePassword: true } });
    const agent = await loginAs('moi');
    const blocked = await agent.get('/api/persons').expect(403);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await agent
      .post('/api/auth/change-password')
      .send({ currentPassword: PASSWORD, newPassword: 'MatKhauMoi456' })
      .expect(204);
    await agent.get('/api/persons').expect(200);
    await agent.post('/api/auth/logout').expect(204);
    await agent.get('/api/persons').expect(401);
  });

  it('phiên hết hạn thì phải đăng nhập lại', async () => {
    const userId = await addUser('het.han', 'SPECIALIST', []);
    const agent = await loginAs('het.han');
    await prisma.session.updateMany({ where: { userId }, data: { expiresAt: new Date(0) } });
    await agent.get('/api/auth/me').expect(401);
  });
});

describe('phân quyền và phạm vi đơn vị', () => {
  let personId = 0;

  it('chuyên viên thêm hồ sơ ở đơn vị con; trưởng phòng không được thêm', async () => {
    await manager.post('/api/persons').send(personBody('000000000101', ids.faculty)).expect(403);
    const res = await specialist
      .post('/api/persons')
      .send(personBody('000000000101', ids.faculty))
      .expect(201);
    personId = res.body.id;
    expect(res.body.appointments).toHaveLength(1);
  });

  it('không thêm được ngoài phạm vi hoặc trùng CCCD', async () => {
    await specialist.post('/api/persons').send(personBody('000000000102', ids.other)).expect(403);
    await specialist.post('/api/persons').send(personBody('000000000101', ids.office)).expect(409);
  });

  it('ngoài phạm vi không thấy hồ sơ', async () => {
    await outsider.get(`/api/persons/${personId}`).expect(404);
    const list = await outsider.get('/api/persons').expect(200);
    expect(list.body.total).toBe(0);
  });

  it('danh sách hiện đủ số CCCD', async () => {
    const list = await manager.get('/api/persons').expect(200);
    expect(list.body.items[0].nationalId).toBe('000000000101');
  });

  it('kiêm nhiệm: đơn vị kiêm nhiệm xem được nhưng không sửa được', async () => {
    await specialist
      .post(`/api/persons/${personId}/appointments`)
      .send({ ...personBody('x', ids.other).appointment, concurrent: true })
      .expect(201);
    const res = await outsider.get(`/api/persons/${personId}`).expect(200);
    expect(res.body.inEditScope).toBe(false);
    expect(res.body.appointments).toHaveLength(2);
    await outsider
      .put(`/api/persons/${personId}`)
      .send(personBody('000000000101', ids.faculty).person)
      .expect(403);
  });

  it('bổ nhiệm mới hơn chuyển lần cũ sang đã kết thúc; chức vụ ngừng dùng bị từ chối', async () => {
    const appointment = personBody('x', ids.faculty).appointment;
    const res = await specialist
      .post(`/api/persons/${personId}/appointments`)
      .send({ ...appointment, startDate: '2027-01-10', endDate: '2032-01-10' })
      .expect(201);
    const inFaculty = res.body.appointments.filter(
      (a: { unitId: number }) => a.unitId === ids.faculty,
    );
    expect(inFaculty.map((a: { status: string }) => a.status).sort()).toEqual(['ACTIVE', 'ENDED']);
    await specialist
      .post(`/api/persons/${personId}/appointments`)
      .send({ ...appointment, positionId: ids.inactive })
      .expect(400);
  });

  it('đổi quyền có tác dụng ngay', async () => {
    await specialist.get('/api/persons').expect(200);
    const url = `/api/users/${specialistId}/permissions`;
    await admin
      .put(url)
      .send({ overrides: [{ code: 'person:view', allow: false }] })
      .expect(200);
    await specialist.get('/api/persons').expect(403);
    await admin
      .put(url)
      .send({ overrides: [{ code: 'person:view', allow: null }] })
      .expect(200);
    await specialist.get('/api/persons').expect(200);
  });

  it('chỉ ADMIN quản lý tài khoản, không gán được quyền này cho người khác', async () => {
    await specialist.get('/api/users').expect(403);
    const res = await admin
      .put(`/api/users/${specialistId}/permissions`)
      .send({ overrides: [{ code: 'account:manage', allow: true }] });
    expect(res.body.error.code).toBe('ADMIN_ONLY');
  });

  it('khoá tài khoản có hiệu lực ngay', async () => {
    const userId = await addUser('bi.khoa', 'SPECIALIST', []);
    const agent = await loginAs('bi.khoa');
    await admin
      .put(`/api/users/${userId}`)
      .send({
        fullName: 'Bị khoá',
        email: 'bi.khoa@example.test',
        roleCode: 'SPECIALIST',
        active: false,
      })
      .expect(200);
    await agent.get('/api/persons').expect(401);
  });

  it('không khoá được quản trị viên cuối cùng', async () => {
    const me = await admin.get('/api/auth/me');
    const res = await admin.put(`/api/users/${me.body.id}`).send({
      fullName: 'Quản trị',
      email: 'admin@example.test',
      roleCode: 'ADMIN',
      active: false,
    });
    expect(res.body.error.code).toBe('LAST_ADMIN');
  });

  it('trưởng phòng ngừng sử dụng hồ sơ; hồ sơ đó không sửa được', async () => {
    const created = await specialist
      .post('/api/persons')
      .send(personBody('000000000103', ids.office))
      .expect(201);
    await specialist.post(`/api/persons/${created.body.id}/deactivate`).expect(403);
    await manager.post(`/api/persons/${created.body.id}/deactivate`).expect(204);
    await specialist
      .put(`/api/persons/${created.body.id}`)
      .send(personBody('000000000103', ids.office).person)
      .expect(409);
  });
});

describe('danh mục', () => {
  it('không tạo vòng lặp đơn vị, không xoá đơn vị đang dùng', async () => {
    const cycle = await admin
      .put(`/api/units/${ids.school}`)
      .send({ name: 'TRUONG', shortName: 'TRUONG', parentId: ids.faculty });
    expect(cycle.body.error.code).toBe('UNIT_CYCLE');
    await admin.delete(`/api/units/${ids.school}`).expect(409);
  });

  it('danh mục trình độ: tự thêm, đổi tên thì hồ sơ đổi theo, ngừng dùng thì không chọn mới', async () => {
    await specialist.post('/api/qualifications').send({ name: 'GS.TS.' }).expect(403);
    const created = await admin.post('/api/qualifications').send({ name: 'GS.TS.' }).expect(201);
    await admin.post('/api/qualifications').send({ name: 'GS.TS.' }).expect(409);

    const body = personBody('000000000401', ids.faculty);
    const person = { ...body.person, qualifications: 'GS.TS.' };
    const saved = await specialist
      .post('/api/persons')
      .send({ ...body, person })
      .expect(201);

    const url = `/api/qualifications/${created.body.id}`;
    await admin.put(url).send({ name: 'GS.TSKH.', active: false }).expect(200);
    const renamed = await specialist.get(`/api/persons/${saved.body.id}`).expect(200);
    expect(renamed.body.qualifications).toBe('GS.TSKH.');

    // Giữ giá trị cũ thì vẫn sửa được hồ sơ; chọn mới mục đã ngừng thì không.
    await specialist
      .put(`/api/persons/${saved.body.id}`)
      .send({ ...person, qualifications: 'GS.TSKH.' })
      .expect(200);
    const other = personBody('000000000402', ids.faculty);
    await specialist
      .post('/api/persons')
      .send({ ...other, person: { ...other.person, qualifications: 'GS.TSKH.' } })
      .expect(400);
  });

  it('người không có quyền không sửa được danh mục', async () => {
    await specialist.post('/api/positions').send({ code: 'X', name: 'X' }).expect(403);
  });
});

describe('minh chứng', () => {
  let personId = 0;
  const pdf = Buffer.from('%PDF-1.7\nnội dung thử');
  const docx = (withMacro: boolean) => {
    const zip = new PizZip();
    zip.file('[Content_Types].xml', '<Types/>');
    zip.file('word/document.xml', '<document/>');
    if (withMacro) zip.file('word/vbaProject.bin', 'x');
    return zip.generate({ type: 'nodebuffer' });
  };

  beforeAll(async () => {
    const res = await specialist
      .post('/api/persons')
      .send(personBody('000000000201', ids.faculty))
      .expect(201);
    personId = res.body.id;
  });

  it('từ chối file đổi đuôi và docx có macro', async () => {
    const url = `/api/persons/${personId}/files`;
    await specialist.post(url).attach('files', Buffer.from('MZ...'), 'gia.pdf').expect(400);
    await specialist.post(url).attach('files', docx(true), 'macro.docx').expect(400);
  });

  it('upload nhiều file, tải về đúng nội dung, giữ tên tiếng Việt', async () => {
    await specialist
      .post(`/api/persons/${personId}/files`)
      .attach('files', pdf, 'Quyết định bổ nhiệm.pdf')
      .attach('files', docx(false), 'ly-lich.docx')
      .expect(201);
    const list = await manager.get(`/api/persons/${personId}/files`).expect(200);
    expect(list.body).toHaveLength(2);
    const file = list.body.find((f: { mime: string }) => f.mime === 'application/pdf');
    expect(file.originalName).toBe('Quyết định bổ nhiệm.pdf');
    const download = await manager.get(`/api/files/${file.id}`).buffer(true).expect(200);
    expect(Buffer.from(download.body).equals(pdf)).toBe(true);

    await outsider.get(`/api/files/${file.id}`).expect(404);
    await manager.delete(`/api/files/${file.id}`).expect(403);
    await specialist.delete(`/api/files/${file.id}`).expect(204);
    await manager.get(`/api/files/${file.id}`).expect(404);
  });
});

describe('Excel', () => {
  const binary = (agent: Agent, url: string) =>
    agent
      .get(url)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  async function fill(rows: string[][], lastHeader?: string) {
    const template = await binary(specialist, '/api/persons/import-template').expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(template.body);
    const sheet = workbook.getWorksheet('Hồ sơ')!;
    if (lastHeader) sheet.getRow(1).getCell(27).value = lastHeader;
    for (const row of rows) sheet.addRow(row);
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  const row = (nationalId: string, name: string, position = 'TK', start = '10/01/2022') => [
    nationalId,
    name,
    'Nam',
    '01/02/1980',
    'KHOA',
    'ts',
    '',
    position,
    '',
    start,
    '',
    '',
    'QĐ-9',
    '05/01/2022',
    'Không',
  ];

  let file: Buffer;
  beforeAll(async () => {
    file = await fill([
      row('001080000001', 'Nhập Một'),
      row('001080000001', 'Nhập Một', 'TK', '10/01/2017'),
      row('001080000002', 'Sai Chức Vụ', 'KHONGCO'),
      row('000000000201', 'Tên Khác Hẳn'),
      row('123', 'Sai CCCD'),
    ]);
  });

  const post = (commit: boolean) =>
    specialist.post(`/api/persons/import?commit=${commit}`).attach('files', file, 'nhap.xlsx');

  it('xem trước không ghi dữ liệu và báo lỗi từng dòng', async () => {
    const res = await post(false).expect(200);
    expect(res.body).toMatchObject({ created: 1, appointmentsAdded: 1, failed: 3 });
    expect(res.body.rows[2]).toMatchObject({ row: 4, action: 'ERROR' });
    expect(res.body.rows[2].messages[0]).toContain('KHONGCO');
    expect(await prisma.person.count({ where: { nationalId: '001080000001' } })).toBe(0);
  });

  it('nhập thật chỉ ghi dòng hợp lệ; nhập lại không ghi đè', async () => {
    await post(true).expect(200);
    const person = await prisma.person.findUniqueOrThrow({
      where: { nationalId: '001080000001' },
      include: { appointments: { orderBy: { startDate: 'asc' } } },
    });
    expect(person.appointments.map((a) => a.status)).toEqual(['ENDED', 'ACTIVE']);
    expect(person.appointments[1]?.endDate.toISOString().slice(0, 10)).toBe('2027-01-10');
    // Ô ngày nghỉ hưu để trống thì tính theo ngày sinh và giới tính.
    const gender = person.gender;
    const dob = person.dob?.toISOString().slice(0, 10) ?? '';
    expect(person.retirementDate?.toISOString().slice(0, 10) ?? null).toBe(
      suggestRetirementDate(dob, gender),
    );
    expect(person.retirementDate).not.toBeNull();
    const again = await post(true).expect(200);
    expect(again.body).toMatchObject({ created: 0, appointmentsAdded: 0, failed: 5 });
  });

  it('trình độ chỉ nhận giá trị trong danh mục', async () => {
    const saved = await prisma.person.findUniqueOrThrow({ where: { nationalId: '001080000001' } });
    expect(saved.qualifications).toBe('TS.');
    const body = personBody('000000000999', ids.faculty);
    await specialist
      .post('/api/persons')
      .send({ ...body, person: { ...body.person, qualifications: 'Thạc sĩ' } })
      .expect(400);
  });

  it('viên chức chưa giữ chức vụ: tạo không cần bổ nhiệm, lọc theo nhóm, nhập Excel', async () => {
    const person = {
      nationalId: '001080000050',
      fullName: 'Viên Chức Thử',
      unitId: ids.faculty,
      partyMember: true,
      partyJoinDate: '2015-02-03',
      politicalTheory: 'TRUNG_CAP',
    };
    await specialist
      .post('/api/persons')
      .send({ person: { ...person, partyOfficialDate: '2014-01-01' }, appointment: null })
      .expect(400);
    const created = await specialist
      .post('/api/persons')
      .send({ person, appointment: null })
      .expect(201);
    expect(created.body).toMatchObject({
      appointments: [],
      partyMember: true,
      politicalTheory: 'TRUNG_CAP',
    });
    const list = async (group: string) =>
      (await specialist.get(`/api/persons?q=001080000050&group=${group}`).expect(200)).body;
    expect(await list('staff')).toMatchObject({ total: 1, counts: { leaders: 0, staff: 1 } });
    expect((await list('leaders')).total).toBe(0);

    // Dòng để trống toàn bộ cột bổ nhiệm; thêm đủ cột Đảng viên ở cuối.
    const staffRow = ['001080000051', 'Nhập Viên Chức', 'Nữ', '', 'KHOA', '', ''];
    while (staffRow.length < 22) staffRow.push('');
    staffRow.push('', '05/06/2018', '', 'sơ cấp', 'cột cũ đã bỏ');
    const sheet = await fill([staffRow], 'Ngoại ngữ');
    const res = await specialist
      .post('/api/persons/import?commit=true')
      .attach('files', sheet, 'vc.xlsx')
      .expect(200);
    expect(res.body).toMatchObject({ created: 1, failed: 0 });
    const saved = await prisma.person.findUniqueOrThrow({
      where: { nationalId: '001080000051' },
      include: { appointments: true },
    });
    expect(saved).toMatchObject({
      partyMember: true,
      politicalTheory: 'SO_CAP',
      foreignLanguage: null,
      appointments: [],
    });
  });

  it('xuất danh sách giữ số 0 đầu CCCD và đúng phạm vi', async () => {
    const res = await binary(specialist, '/api/persons/export?q=001080000001').expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(res.body);
    expect(workbook.getWorksheet('Hồ sơ')!.getRow(2).getCell(1).value).toBe(1);
    expect(workbook.getWorksheet('Hồ sơ')!.getRow(2).getCell(2).value).toBe('001080000001');
    const empty = await binary(outsider, '/api/persons/export?q=001080000001').expect(200);
    const other = new ExcelJS.Workbook();
    await other.xlsx.load(empty.body);
    expect(other.getWorksheet('Hồ sơ')!.rowCount).toBe(1);
  });

  it('chức danh nghề nghiệp và xếp loại 3 năm: nhập, báo sai mã, xuất đúng cột', async () => {
    const year = new Date().getFullYear();
    const extra = (rating: string) => [
      '',
      'V.07.01.02',
      'Giảng viên cao cấp (hạng I)',
      'HTXSNV',
      'hoàn thành tốt nhiệm vụ',
      rating,
    ];
    const sheet = await fill([
      [...row('001080000003', 'Có Xếp Loại'), ...extra('')],
      [...row('001080000004', 'Sai Xếp Loại'), ...extra('GIOI')],
    ]);
    const res = await specialist
      .post('/api/persons/import?commit=true')
      .attach('files', sheet, 'xl.xlsx')
      .expect(200);
    expect(res.body).toMatchObject({ created: 1, failed: 1 });
    expect(res.body.rows[1].messages[0]).toContain(`Xếp loại năm ${year - 1}`);
    const saved = await prisma.person.findUniqueOrThrow({
      where: { nationalId: '001080000003' },
      include: { ratings: { orderBy: { year: 'asc' } } },
    });
    expect(saved).toMatchObject({ jobCode: 'V.07.01.02', jobTitle: 'Giảng viên cao cấp (hạng I)' });
    expect(saved.ratings.map((r) => [r.year, r.rating])).toEqual([
      [year - 3, 'HTXSNV'],
      [year - 2, 'HTTNV'],
    ]);
    const out = await binary(specialist, '/api/persons/export?q=001080000003').expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(out.body);
    const cells = workbook.getWorksheet('Hồ sơ')!.getRow(2);
    expect([18, 19, 20, 21, 22].map((i) => cells.getCell(i).text)).toEqual([
      'V.07.01.02',
      'Giảng viên cao cấp (hạng I)',
      'HTXSNV',
      'HTTNV',
      '',
    ]);
    // File vừa xuất (có cột STT) nhập lại được, đọc đúng cột.
    const again = await specialist
      .post('/api/persons/import?commit=false')
      .attach('files', out.body, 'xuat.xlsx')
      .expect(200);
    expect(again.body.rows[0]).toMatchObject({
      nationalId: '001080000003',
      fullName: 'Có Xếp Loại',
    });
  });

  it('xếp loại hằng năm: thêm theo năm, giữ lịch sử, thay cùng năm, xoá', async () => {
    const created = await specialist
      .post('/api/persons')
      .send(personBody('001080000009', ids.faculty, 'Có Lịch Sử'))
      .expect(201);
    const url = `/api/persons/${created.body.id}/ratings`;
    await specialist.put(url).send({ year: 2022, rating: 'HTNV' }).expect(200);
    await specialist.put(url).send({ year: 2023, rating: 'HTTNV' }).expect(200);
    const res = await specialist.put(url).send({ year: 2022, rating: 'HTXSNV' }).expect(200);
    expect(res.body.ratings).toEqual([
      { year: 2022, rating: 'HTXSNV' },
      { year: 2023, rating: 'HTTNV' },
    ]);
    await specialist.put(url).send({ year: 2024, rating: 'GIOI' }).expect(400);
    await outsider.put(url).send({ year: 2024, rating: 'HTNV' }).expect(404);
    // Sửa thông tin cá nhân không làm mất lịch sử.
    const person = {
      ...personBody('001080000009', ids.faculty, 'Có Lịch Sử').person,
      fullName: 'Có Lịch Sử 2',
    };
    const edited = await specialist.put(`/api/persons/${created.body.id}`).send(person).expect(200);
    expect(edited.body.ratings).toHaveLength(2);
    const after = await specialist.delete(`${url}/2023`).expect(200);
    expect(after.body.ratings).toEqual([{ year: 2022, rating: 'HTXSNV' }]);
  });

  it('gợi ý ngày nghỉ hưu theo lộ trình', async () => {
    const ask = (query: string) => specialist.get(`/api/persons/retirement-date?${query}`);
    expect((await ask('dob=1970-06-15&gender=MALE').expect(200)).body.date).toBe('2032-07-01');
    expect((await ask('dob=1970-03-01&gender=FEMALE').expect(200)).body.date).toBe('2027-08-01');
    expect((await ask('dob=1970-03-01').expect(200)).body.date).toBeNull();
    await manager.get('/api/persons/retirement-date?dob=1970-06-15&gender=MALE').expect(403);
  });

  it('quy hoạch nhập kèm khi thêm hồ sơ: cần quyền, xem chỉ người được phép', async () => {
    const term = { name: '2025-2030', fromYear: 2025, toYear: 2030, active: true };
    await specialist.post('/api/planning-terms').send(term).expect(403);
    const termId = (await admin.post('/api/planning-terms').send(term).expect(201)).body.id;
    await admin
      .post('/api/planning-terms')
      .send({ ...term, toYear: 2020 })
      .expect(400);
    await admin.post('/api/planning-terms').send(term).expect(409);
    const body = personBody('001080000020', ids.faculty, 'Có Quy Hoạch');
    const planning = {
      positionId: ids.position,
      unitId: ids.faculty,
      termId,
      decisionNo: '15',
      decisionSymbol: 'QĐ-ĐU',
      decisionDate: '2025-03-04',
    };
    // Chuyên viên mặc định chưa có quyền ghi quy hoạch.
    const denied = await specialist
      .post('/api/persons')
      .send({ ...body, planning })
      .expect(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
    expect(await prisma.person.count({ where: { nationalId: '001080000020' } })).toBe(0);
    const created = await admin
      .post('/api/persons')
      .send({ ...body, planning })
      .expect(201);
    const list = (await manager.get(`/api/plannings?personId=${created.body.id}`).expect(200)).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      termName: '2025-2030',
      positionName: 'Trưởng khoa',
      decisionNo: '15',
      decisionSymbol: 'QĐ-ĐU',
      decisionDate: '2025-03-04',
      status: 'PLANNED',
    });
    await specialist.get(`/api/plannings?personId=${created.body.id}`).expect(200);
    const blind = await loginAs('khong.quy.hoach');
    await blind.get(`/api/plannings?personId=${created.body.id}`).expect(403);
    // Sửa, đổi trạng thái, thêm, xoá.
    const planningId = list[0].id;
    const change = {
      positionId: planning.positionId,
      unitId: planning.unitId,
      termId,
      decisionNo: '16',
      decisionSymbol: 'QĐ-ĐU',
      decisionDate: '2025-04-01',
      status: 'REMOVED',
    };
    await manager.put(`/api/plannings/${planningId}`).send(change).expect(403);
    await outsider.put(`/api/plannings/${planningId}`).send(change).expect(403);
    await admin
      .put(`/api/plannings/${planningId}`)
      .send({ ...change, status: 'LA' })
      .expect(400);
    await admin.put(`/api/plannings/${planningId}`).send(change).expect(204);
    const after = (await manager.get(`/api/plannings?personId=${created.body.id}`).expect(200))
      .body;
    expect(after[0]).toMatchObject({ decisionNo: '16', status: 'REMOVED' });
    await admin
      .post('/api/plannings')
      .send({ personId: created.body.id, ...planning })
      .expect(409);
    const secondTerm = (
      await admin
        .post('/api/planning-terms')
        .send({ name: '2040-2045', fromYear: 2040, toYear: 2045, active: true })
        .expect(201)
    ).body.id;
    await admin
      .post('/api/plannings')
      .send({ personId: created.body.id, ...planning, termId: secondTerm })
      .expect(201);
    await admin.delete(`/api/plannings/${planningId}`).expect(204);
    expect(
      (await manager.get(`/api/plannings?personId=${created.body.id}`).expect(200)).body,
    ).toHaveLength(1);
    await admin.delete(`/api/plannings/${planningId}`).expect(404);
    await admin
      .post('/api/persons')
      .send({
        ...personBody('001080000021', ids.faculty),
        planning: { ...planning, termId: 99999 },
      })
      .expect(400);
  });

  it('nhật ký không chứa số CCCD', async () => {
    const logs = await prisma.auditLog.findMany({ select: { detail: true } });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain('001080000001');
  });
});

describe('mẫu và văn bản', () => {
  const cv01 = makeCv01();
  const custom = makeDocx(
    '<w:p><w:r><w:t>{ho_ten} - {noi_dung_them} - {so_van_ban}</w:t></w:r></w:p>',
  );
  let cv01Id = 0;
  let customId = 0;
  let appointmentId = 0;
  let personId = 0;
  let documentId = 0;
  const values = { ho_ten: 'Người Nhận Văn Bản', noi_dung_them: 'Nội dung nhập tay' };

  beforeAll(async () => {
    const body = personBody('000000000301', ids.faculty, 'Người Nhận Văn Bản');
    const res = await specialist
      .post('/api/persons')
      .send({ ...body, person: { ...body.person, qualifications: 'PGS.TS.' } })
      .expect(201);
    personId = res.body.id;
    appointmentId = res.body.appointments[0].id;
    cv01Id = (await prisma.template.findUniqueOrThrow({ where: { code: 'CV01' } })).id;
  });

  const info = (code: string) =>
    JSON.stringify({ code, name: 'Mẫu thử', docType: 'Công văn', stepNo: null });

  it('chỉ người có quyền quản lý mẫu mới import được', async () => {
    await specialist
      .post(`/api/templates/${cv01Id}/versions`)
      .attach('files', cv01, 'CV01.docx')
      .expect(403);
    const res = await admin
      .post(`/api/templates/${cv01Id}/versions`)
      .attach('files', cv01, 'CV01.docx')
      .expect(201);
    expect(res.body.current).toMatchObject({ version: 1, format: 'DOCX' });
    expect(res.body.current.fields).toHaveLength(8);
  });

  it('thêm mẫu mới có trường lạ và khai báo nhãn; mã trùng bị từ chối', async () => {
    const res = await admin
      .post('/api/templates')
      .field('info', info('MOI_01'))
      .attach('files', custom, 'moi.docx')
      .expect(201);
    customId = res.body.id;
    const unknown = res.body.current.fields.filter((f: { known: boolean }) => !f.known);
    expect(unknown.map((f: { name: string }) => f.name)).toEqual(['noi_dung_them']);
    await admin
      .put(`/api/templates/${customId}/fields`)
      .send({
        fields: [{ name: 'noi_dung_them', label: 'Nội dung thêm', type: 'text', required: true }],
      })
      .expect(200);
    await admin
      .post('/api/templates')
      .field('info', info('MOI_01'))
      .attach('files', custom, 'moi.docx')
      .expect(409);
  });

  it('form tự điền; thiếu trường bắt buộc thì chặn', async () => {
    const form = await specialist
      .get(`/api/documents/form?appointmentId=${appointmentId}&templateId=${cv01Id}`)
      .expect(200);
    expect(form.body.values).toMatchObject({
      ho_ten: 'Người Nhận Văn Bản',
      trinh_do: 'Phó giáo sư, Tiến sĩ',
      so_qd_cu: 'QĐ-1',
      den_ngay: '2027-01-10',
      thoi_han: '05',
    });
    const res = await specialist
      .post('/api/documents')
      .send({ appointmentId, templateId: customId, values: { ho_ten: 'A' } })
      .expect(400);
    expect(res.body.error.message).toContain('Nội dung thêm');
  });

  it('sinh văn bản, lưu snapshot, tải được đúng nội dung', async () => {
    const res = await specialist
      .post('/api/documents')
      .send({ appointmentId, templateId: customId, values })
      .expect(201);
    documentId = res.body.id;
    const download = await manager
      .get(`/api/documents/${documentId}/file`)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(textOf(download.body)).toBe('Người Nhận Văn Bản - Nội dung nhập tay - ');
    const saved = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
    expect(saved.dataSnapshot).toMatchObject({ values });
    const list = await manager.get(`/api/documents?personId=${personId}`).expect(200);
    expect(list.body[0]).toMatchObject({ templateCode: 'MOI_01', version: 1 });
  });

  it('không có quyền hoặc ngoài phạm vi thì bị từ chối', async () => {
    await manager
      .post('/api/documents')
      .send({ appointmentId, templateId: customId, values })
      .expect(403);
    await outsider.get(`/api/documents/${documentId}/file`).expect(404);
    await outsider
      .post('/api/documents')
      .send({ appointmentId, templateId: customId, values })
      .expect(404);
  });

  it('soạn thảo trên web: cấu hình ký JWT, callback ghi đè file, xoá PDF/A cũ, lệnh lưu', async () => {
    const url = `/api/documents/${documentId}/edit-session`;
    await manager.post(url).expect(403);
    await outsider.post(url).expect(404);
    const session = (await specialist.post(url).expect(200)).body;
    const config = session.config;
    expect(verifyJwt(config.token, EDITOR_SECRET)).toMatchObject({
      documentType: 'word',
      document: { fileType: 'docx' },
    });
    expect(config.document.key.startsWith(`${documentId}-`)).toBe(true);
    const access = new URL(config.document.url).searchParams.get('token');
    const contents = `/editor/files/${documentId}/contents`;
    const callback = `/editor/files/${documentId}/callback?token=${access}`;

    // Document Server không có cookie, chỉ có mã truy cập trong địa chỉ.
    await request(app).get(`${contents}?token=${access}`).expect(200);
    await request(app).get(`${contents}?token=sai`).expect(401);
    await request(app)
      .get(`/editor/files/${documentId + 1}/contents?token=${access}`)
      .expect(401);

    // Callback phải có chữ ký đúng khóa chung.
    const body = (status: number) => ({
      status,
      url: `http://localhost:8080/onlyoffice/cache/moi.docx`,
    });
    await request(app).post(callback).send(body(2)).expect(403);
    await request(app)
      .post(callback)
      .set('Authorization', `Bearer ${signJwt({ payload: body(2) }, 'khoa-gia')}`)
      .send(body(2))
      .expect(403);

    // Lưu khi đóng (status 2): ghi đè file, bỏ PDF/A cũ, phiên mới dùng khóa mới.
    await specialist.post(`/api/documents/${documentId}/pdf`).expect(204);
    fakeDocument = paragraph('Đã sửa trong ứng dụng');
    const closed = await request(app)
      .post(callback)
      .send({ token: signJwt(body(2), EDITOR_SECRET) })
      .expect(200);
    expect(closed.body).toEqual({ error: 0 });
    const fileText = async () =>
      textOf(
        (
          await manager
            .get(`/api/documents/${documentId}/file`)
            .buffer(true)
            .parse((response, done) => {
              const chunks: Buffer[] = [];
              response.on('data', (chunk: Buffer) => chunks.push(chunk));
              response.on('end', () => done(null, Buffer.concat(chunks)));
            })
            .expect(200)
        ).body,
      );
    expect(await fileText()).toContain('Đã sửa trong ứng dụng');
    const list = await manager.get(`/api/documents?personId=${personId}`).expect(200);
    expect(list.body[0].hasPdf).toBe(false);
    expect(
      await prisma.storedFile.count({ where: { ownerType: 'DOCUMENT', mime: 'application/pdf' } }),
    ).toBe(0);
    const reopened = (await specialist.post(url).expect(200)).body.config;
    expect(reopened.document.key).not.toBe(config.document.key);

    // Nút Lưu: gửi lệnh forcesave, Document Server trả callback status 6 rồi API ghi file.
    fakeDocument = paragraph('Lưu bằng nút Lưu');
    const access2 = new URL(reopened.document.url).searchParams.get('token');
    commandCallback = () =>
      request(app)
        .post(`/editor/files/${documentId}/callback?token=${access2}`)
        .send({ token: signJwt(body(6), EDITOR_SECRET) })
        .then(() => undefined);
    await manager.post(`/api/documents/${documentId}/force-save`).expect(403);
    await specialist.post(`/api/documents/${documentId}/force-save`).expect(204);
    expect(await fileText()).toContain('Lưu bằng nút Lưu');
    expect(commands.at(-1)).toMatchObject({ c: 'forcesave', key: reopened.document.key });

    // Xuất PDF/A rồi đóng: Document Server gửi lại đúng bản đã lưu thì PDF/A vẫn còn.
    const hasPdf = async () =>
      (await manager.get(`/api/documents?personId=${personId}`).expect(200)).body[0].hasPdf;
    const close = () =>
      request(app)
        .post(`/editor/files/${documentId}/callback?token=${access2}`)
        .send({ token: signJwt(body(2), EDITOR_SECRET) })
        .expect(200, { error: 0 });
    await specialist.post(`/api/documents/${documentId}/pdf`).expect(204);
    await close();
    expect(await hasPdf()).toBe(true);
    // Có gõ thêm sau khi xuất thì PDF/A cũ phải bỏ.
    fakeDocument = paragraph('Gõ thêm sau khi xuất');
    await close();
    expect(await hasPdf()).toBe(false);
    expect(await fileText()).toContain('Gõ thêm sau khi xuất');
  });

  it('chức danh, xếp loại: lưu, sửa theo năm, xoá khi để trống, tự điền vào văn bản', async () => {
    const year = new Date().getFullYear();
    const get = async () => (await specialist.get(`/api/persons/${personId}`).expect(200)).body;
    const current = await get();
    const person = {
      nationalId: current.nationalId,
      fullName: current.fullName,
      unitId: current.unitId,
      jobCode: 'V.07.01.02',
      jobTitle: 'Giảng viên cao cấp (hạng I)',
      ratings: [
        { year: year - 2, rating: 'HTNV' },
        { year: year - 1, rating: 'HTTNV' },
        { year, rating: 'HTXSNV' },
      ],
    };
    await specialist.put(`/api/persons/${personId}`).send(person).expect(200);
    expect(await get()).toMatchObject({
      jobCode: 'V.07.01.02',
      jobTitle: 'Giảng viên cao cấp (hạng I)',
      ratings: [
        { year: year - 2, rating: 'HTNV' },
        { year: year - 1, rating: 'HTTNV' },
        { year, rating: 'HTXSNV' },
      ],
    });
    const bad = { ...person, ratings: [{ year, rating: 'TOT' }] };
    await specialist.put(`/api/persons/${personId}`).send(bad).expect(400);

    const template = await admin
      .post('/api/templates')
      .field('info', info('XL_01'))
      .attach(
        'files',
        makeDocx(
          '<w:p><w:r><w:t>{ma_so_chuc_danh}|{chuc_danh_nghe_nghiep}|{xep_loai_nam_2}|{xep_loai_nam_1}|{xep_loai_nam_hien_tai}|{nhiem_ky}</w:t></w:r></w:p>',
        ),
        'xl.docx',
      )
      .expect(201);
    const form = await specialist
      .get(`/api/documents/form?appointmentId=${appointmentId}&templateId=${template.body.id}`)
      .expect(200);
    expect(form.body.values).toMatchObject({
      ma_so_chuc_danh: 'V.07.01.02',
      chuc_danh_nghe_nghiep: 'Giảng viên cao cấp (hạng I)',
      // Ba năm liền trước năm ký: năm -3 chưa có xếp loại, xếp loại năm nay không in.
      xep_loai_nam_2: '',
      xep_loai_nam_1: 'Hoàn thành nhiệm vụ',
      xep_loai_nam_hien_tai: 'Hoàn thành tốt nhiệm vụ',
      // Chưa nhập nhiệm kỳ thì lấy năm bắt đầu - năm hết nhiệm kỳ.
      nhiem_ky: '2022-2027',
    });
    const appointment = (await get()).appointments[0];
    await specialist
      .put(`/api/persons/${personId}/appointments/${appointment.id}`)
      .send({ ...appointment, termLabel: '2022-2027 (lần 2)' })
      .expect(200);
    const again = await specialist
      .get(`/api/documents/form?appointmentId=${appointmentId}&templateId=${template.body.id}`)
      .expect(200);
    expect(again.body.values.nhiem_ky).toBe('2022-2027 (lần 2)');

    // Để trống một năm thì xoá xếp loại của năm đó.
    await specialist
      .put(`/api/persons/${personId}`)
      .send({ ...person, ratings: [{ year: year - 2, rating: null }] })
      .expect(200);
    expect((await get()).ratings.map((r: { year: number }) => r.year)).toEqual([year - 1, year]);
  });

  it('thay file tạo phiên bản mới, giữ khai báo trường; ngừng dùng thì không tạo được', async () => {
    const res = await admin
      .post(`/api/templates/${customId}/versions`)
      .attach('files', custom, 'moi-v2.docx')
      .expect(201);
    expect(res.body.current.version).toBe(2);
    expect(JSON.stringify(res.body.current.fields)).toContain('Nội dung thêm');
    await admin
      .put(`/api/templates/${customId}`)
      .send({ name: 'Mẫu thử', docType: 'Công văn', stepNo: 1, active: false })
      .expect(200);
    await specialist
      .post('/api/documents')
      .send({ appointmentId, templateId: customId, values })
      .expect(409);
  });

  it('chỉ người quản lý cấu hình đổi được người ký; form lấy làm mặc định', async () => {
    const signer = { name: 'Người Ký Mẫu', title: 'HIỆU TRƯỞNG' };
    await specialist.put('/api/settings/signer').send(signer).expect(403);
    await admin.put('/api/settings/signer').send(signer).expect(200);
    const template = await admin
      .post('/api/templates')
      .field('info', info('KY_01'))
      .attach('files', makeDocx('<w:p><w:r><w:t>{nguoi_ky}</w:t></w:r></w:p>'), 'ky.docx')
      .expect(201);
    const form = await specialist
      .get(`/api/documents/form?appointmentId=${appointmentId}&templateId=${template.body.id}`)
      .expect(200);
    expect(form.body.values.nguoi_ky).toBe('Người Ký Mẫu');
  });
});

describe('quy trình bổ nhiệm lại', () => {
  let appointmentId = 0;
  let caseId = 0;
  let templateId = 0;
  const pdf = Buffer.from('%PDF-1.7\nminh chứng');
  const url = (step: number, action: string) =>
    `/api/reappointments/cases/${caseId}/steps/${step}/${action}`;
  const detail = async () =>
    (await specialist.get(`/api/reappointments/appointments/${appointmentId}`).expect(200)).body;
  const upload = (step: number) =>
    specialist.post(url(step, 'files')).attach('files', pdf, 'minh-chung.pdf');
  const issue = (step: number) =>
    specialist
      .put(url(step, 'output'))
      .send({ number: `VB-${step}`, symbol: 'KH-TCHC', date: '2026-12-01' });
  const input = (step: number, result?: string) =>
    specialist
      .put(url(step, 'input'))
      .send({ number: `DEN-${step}`, symbol: 'TTr-KH', date: '2026-11-20', result });
  const complete = (step: number, body: object = {}) =>
    specialist.post(url(step, 'complete')).send(body);

  async function newAppointment(nationalId: string, extra: object = {}, endDate = '2027-03-01') {
    const body = personBody(nationalId, ids.faculty, 'Người Quy Trình');
    const res = await specialist
      .post('/api/persons')
      .send({
        person: { ...body.person, retirementDate: '2045-01-01', ...extra },
        appointment: { ...body.appointment, endDate },
      })
      .expect(201);
    return res.body.appointments[0].id as number;
  }

  beforeAll(async () => {
    appointmentId = await newAppointment('000000000501', { gender: 'FEMALE' });
    const template = await admin
      .post('/api/templates')
      .field(
        'info',
        JSON.stringify({ code: 'QT_B2', name: 'Mẫu bước 2', docType: 'Tờ trình', stepNo: 2 }),
      )
      .attach(
        'files',
        makeDocx(
          '<w:p><w:r><w:t>{ho_ten} {ong_ba} {nam} {nam_1} {nam_2} {nam_3} {so_van_ban_den} {ky_hieu_van_ban_den} {ngay_van_ban_den}</w:t></w:r></w:p>',
        ),
        'b2.docx',
      )
      .expect(201);
    templateId = template.body.id;
  });

  it('danh sách sắp theo ngày hết nhiệm kỳ trên toàn bộ dữ liệu, không chỉ trong trang', async () => {
    await newAppointment('000000000502', {}, '2026-01-01');
    const all = await specialist.get('/api/reappointments?pageSize=100').expect(200);
    const dates = all.body.items.map((i: { endDate: string }) => i.endDate);
    expect(dates).toEqual([...dates].sort());
    const first = await specialist.get('/api/reappointments?pageSize=1').expect(200);
    expect(first.body.items[0].endDate).toBe(dates[0]);
    const empty = await outsider.get('/api/reappointments?q=000000000501').expect(200);
    expect(empty.body.total).toBe(0);
  });

  it('diện kéo dài và tạm hoãn bị chặn; thiếu ngày nghỉ hưu phải ghi lý do', async () => {
    const near = await newAppointment('000000000503', { retirementDate: '2028-01-01' });
    await specialist.post(`/api/reappointments/appointments/${near}/open`).send({}).expect(409);
    // Danh sách báo trước lý do, không phải bấm mở mới biết.
    const blocksOf = async (nationalId: string) =>
      (
        await specialist.get(`/api/reappointments?q=${nationalId}`).expect(200)
      ).body.items[0].openBlocks.map((b: { code: string }) => b.code);
    expect(await blocksOf('000000000503')).toEqual(['RETIREMENT_CLOSE']);

    const paused = await newAppointment('000000000504');
    await specialist
      .post(`/api/reappointments/appointments/${paused}/suspensions`)
      .send({ reasonType: 'MATERNITY', reason: 'Nghỉ sinh', fromDate: '2020-01-01' })
      .expect(201);
    const res = await specialist.post(`/api/reappointments/appointments/${paused}/open`).send({});
    expect(res.body.error.message).toContain('tạm hoãn');
    expect(await blocksOf('000000000504')).toEqual(['SUSPENDED']);

    const unknown = await newAppointment('000000000505', { retirementDate: null });
    expect(await blocksOf('000000000505')).toEqual([]);
    const open = `/api/reappointments/appointments/${unknown}/open`;
    await specialist.post(open).send({}).expect(409);
    await specialist.post(open).send({ note: 'Bổ sung ngày nghỉ hưu sau' }).expect(201);
  });

  it('mở quy trình: đủ 8 bước, không mở trùng, lãnh đạo không xử lý được', async () => {
    const open = `/api/reappointments/appointments/${appointmentId}/open`;
    await manager.post(open).send({}).expect(403);
    await outsider.post(open).send({}).expect(404);
    caseId = (await specialist.post(open).send({}).expect(201)).body.id;
    await specialist.post(open).send({}).expect(409);
    const body = await detail();
    expect(body.current.steps).toHaveLength(8);
    expect(body.current.notifyDue).toBe('2026-12-01');
  });

  it('mục con: tick Hoàn thành hoặc Bỏ qua (bắt buộc lý do), bỏ qua bớt cảnh báo, ghi nhật ký', async () => {
    const part = (name: string, body: object, who = specialist) =>
      who.put(`/api/reappointments/cases/${caseId}/steps/7/parts/${name}`).send(body);
    const step7 = async () => (await detail()).current.steps[6];
    expect(await step7()).toMatchObject({ parts: {} });
    const before = (await step7()).warnings as string[];
    expect(before.join(' ')).toContain('Chưa có file minh chứng');
    // Bỏ qua phải có lý do; mục lạ bị từ chối; lãnh đạo không có quyền xử lý.
    expect((await part('EVIDENCE', { state: 'SKIPPED' })).status).toBe(400);
    expect((await part('KHAC', { state: 'DONE' })).status).toBe(400);
    expect((await part('EVIDENCE', { state: 'DONE' }, manager)).status).toBe(403);
    await part('EVIDENCE', { state: 'SKIPPED', note: 'Không có giấy tờ' }).expect(204);
    await part('OUTPUT', { state: 'DONE' }).expect(204);
    const after = await step7();
    expect(after.parts.EVIDENCE).toMatchObject({
      state: 'SKIPPED',
      note: 'Không có giấy tờ',
      by: 'chuyenvien',
    });
    expect(after.parts.OUTPUT.state).toBe('DONE');
    expect(after.status).toBe('DRAFTING');
    expect((after.warnings as string[]).join(' ')).not.toContain('minh chứng');
    // Đổi sang Hoàn thành rồi bỏ tick.
    await part('EVIDENCE', { state: 'DONE' }).expect(204);
    expect((await step7()).warnings.join(' ')).toContain('Chưa có file minh chứng');
    await part('EVIDENCE', { state: null }).expect(204);
    await part('OUTPUT', { state: null }).expect(204);
    expect((await step7()).parts).toEqual({});
    const logs = await prisma.auditLog.findMany({
      where: { action: 'step_part', resource: 'case', resourceId: String(caseId) },
      orderBy: { id: 'asc' },
    });
    expect(logs.map((l) => l.detail)).toEqual([
      { stepNo: 7, part: 'EVIDENCE', from: null, to: 'SKIPPED', note: 'Không có giấy tờ' },
      { stepNo: 7, part: 'OUTPUT', from: null, to: 'DONE', note: '' },
      { stepNo: 7, part: 'EVIDENCE', from: 'SKIPPED', to: 'DONE', note: '' },
      { stepNo: 7, part: 'EVIDENCE', from: 'DONE', to: null, note: '' },
      { stepNo: 7, part: 'OUTPUT', from: 'DONE', to: null, note: '' },
    ]);
  });

  it('tick khi thiếu minh chứng phải xác nhận; bước sau không bị khoá', async () => {
    expect((await complete(1)).body.error.message).toContain('Chưa có file minh chứng');
    expect((await upload(2)).status).toBe(201);
  });

  it('bước 1: upload, phát hành, hoàn thành', async () => {
    expect((await upload(1)).status).toBe(201);
    expect((await detail()).current.steps[0].status).toBe('DRAFTING');
    expect((await complete(1)).body.error.code).toBe('NEEDS_CONFIRMATION');
    await issue(1).expect(204);
    expect((await detail()).current.steps[0].status).toBe('ISSUED');
    await complete(1).expect(204);
    const body = await detail();
    expect(body.current.currentStep).toBe(2);
    expect(body.current.steps[0]).toMatchObject({ status: 'COMPLETED', doneBy: 'chuyenvien' });
    // Đã hoàn thành thì vẫn bổ sung được minh chứng nhưng không xoá được.
    expect((await upload(1)).status).toBe(201);
    await specialist
      .delete(`/api/reappointments/files/${body.current.steps[0].files[0].id}`)
      .expect(409);
  });

  it('bước 2: số, ngày văn bản đến tự đưa vào văn bản', async () => {
    await input(2).expect(204);
    const form = await specialist
      .get(
        `/api/documents/form?appointmentId=${appointmentId}&templateId=${templateId}&caseId=${caseId}&stepNo=2`,
      )
      .expect(200);
    expect(form.body.values).toMatchObject({
      so_van_ban_den: 'DEN-2',
      ky_hieu_van_ban_den: 'TTr-KH',
      // Mẫu không có trường này, form vẫn có ô ký hiệu.
      ky_hieu_van_ban: '',
      ong_ba: 'Bà',
      nam: String(new Date().getFullYear()),
      nam_1: String(new Date().getFullYear() - 1),
      nam_2: String(new Date().getFullYear() - 2),
      nam_3: String(new Date().getFullYear() - 3),
      ngay_van_ban_den: '2026-11-20',
    });
    const values = { ...form.body.values, ky_hieu_van_ban: 'TTr-ĐHSP' };
    const body = { appointmentId, templateId, caseId, values };
    await specialist
      .post('/api/documents')
      .send({ ...body, stepNo: 3 })
      .expect(400);
    const created = await specialist
      .post('/api/documents')
      .send({ ...body, stepNo: 2 })
      .expect(201);
    const saved = await prisma.document.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(saved.symbol).toBe('TTr-ĐHSP');
    const owner = await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
    expect(owner.decisionSymbol).toBe('QĐ-ĐHSP');
    expect(saved.caseId).toBe(caseId);
    expect(saved.stepNo).toBe(2);

    // Danh sách theo bước và chuyển PDF/A.
    const list = await specialist.get(`/api/documents?caseId=${caseId}&stepNo=2`).expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id: created.body.id, stepNo: 2, hasPdf: false });
    expect((await specialist.get(`/api/documents?caseId=${caseId}&stepNo=3`)).body).toEqual([]);
    await outsider.get(`/api/documents?caseId=${caseId}`).expect(404);
    const pdfUrl = `/api/documents/${created.body.id}/pdf`;
    await specialist.get(pdfUrl).expect(404);
    await manager.post(pdfUrl).expect(403);
    await Promise.all([specialist.post(pdfUrl).expect(204), specialist.post(pdfUrl).expect(204)]);
    await specialist.post(pdfUrl).expect(204);
    expect(
      await prisma.storedFile.count({ where: { ownerType: 'DOCUMENT', mime: 'application/pdf' } }),
    ).toBe(1);
    const pdf = await specialist.get(`${pdfUrl}?inline=1`).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toMatch(/^inline/);
    await specialist.get(pdfUrl).expect(200);
    expect((await specialist.get(`/api/documents?caseId=${caseId}&stepNo=2`)).body[0].hasPdf).toBe(
      true,
    );
    expect((await upload(2)).status).toBe(201);
    await issue(2).expect(204);
    await complete(2).expect(204);
  });

  it('bước 3: bản đã ký của biên bản họp Đảng ủy – tải lên, thay, tải về, xoá', async () => {
    const file = `/api/reappointments/cases/${caseId}/steps/3/input/file`;
    const stepInput = async () => (await detail()).current.steps[2].inputFile;
    const noInput = await specialist.post(file).attach('files', pdf, 'bb-dang-uy.pdf');
    expect(noInput.body.error.code).toBe('NO_INPUT');
    await input(3, 'AGREE').expect(204);
    await outsider.post(file).attach('files', pdf, 'x.pdf').expect(404);
    await specialist.post(file).attach('files', pdf, 'bb-dang-uy.pdf').expect(201);
    expect((await stepInput()).originalName).toBe('bb-dang-uy.pdf');
    // Không lẫn vào danh sách minh chứng.
    expect((await detail()).current.steps[2].files).toHaveLength(0);
    await specialist.post(file).attach('files', pdf, 'bb-da-ky.pdf').expect(201);
    expect((await stepInput()).originalName).toBe('bb-da-ky.pdf');
    const download = await manager.get(file).buffer(true).expect(200);
    expect(Buffer.from(download.body).equals(pdf)).toBe(true);
    await outsider.get(file).expect(404);
    await specialist.delete(file).expect(204);
    expect(await stepInput()).toBeNull();
    await specialist.post(file).attach('files', pdf, 'bb-da-ky.pdf').expect(201);
    // Sửa số giữ nguyên bản đã ký; xoá văn bản đầu vào xoá luôn bản đã ký.
    await input(3, 'AGREE').expect(204);
    expect(await stepInput()).not.toBeNull();
    await outsider.delete(`/api/reappointments/cases/${caseId}/steps/3/input`).expect(404);
    await specialist.delete(`/api/reappointments/cases/${caseId}/steps/3/input`).expect(204);
    const step3 = (await detail()).current.steps[2];
    expect(step3.inputFile).toBeNull();
    expect(step3.input.number).toBeNull();
    await specialist.delete(`/api/reappointments/cases/${caseId}/steps/3/input`).expect(404);
  });

  it('bước 3: cấp trên không đồng ý thì không tick; lãnh đạo tạm dừng, mở tiếp', async () => {
    await input(3, 'DISAGREE').expect(204);
    await upload(3);
    expect((await complete(3, { confirm: true, note: 'x' })).body.error.code).toBe('DISAGREED');
    const stop = `/api/reappointments/cases/${caseId}/stop`;
    await specialist.post(stop).send({ mode: 'SUSPEND', reason: 'x' }).expect(403);
    await manager.post(stop).send({ mode: 'SUSPEND', reason: 'Chờ ý kiến lại' }).expect(204);
    expect((await issue(3)).body.error.code).toBe('CASE_NOT_OPEN');
    await manager
      .post(`/api/reappointments/cases/${caseId}/resume`)
      .send({ reason: 'Đã có ý kiến' })
      .expect(204);
    await input(3, 'AGREE').expect(204);
    await issue(3).expect(204);
    await complete(3).expect(204);
  });

  it('mở lại bước: cần quyền và lý do, giữ dữ liệu, gắn cờ cần rà soát', async () => {
    await specialist.post(url(1, 'reopen')).send({ reason: 'x' }).expect(403);
    await manager.post(url(1, 'reopen')).send({ reason: '' }).expect(400);
    await manager.post(url(1, 'reopen')).send({ reason: 'Sai số văn bản' }).expect(204);
    let body = await detail();
    expect(body.current.currentStep).toBe(1);
    expect(body.current.steps[1]).toMatchObject({
      status: 'COMPLETED',
      needsReview: true,
    });
    expect(body.current.steps[2].output).toMatchObject({ number: 'VB-3', symbol: 'KH-TCHC' });
    await complete(1).expect(204);
    await specialist.post(url(2, 'reviewed')).expect(204);
    await specialist.post(url(3, 'reviewed')).expect(204);
    body = await detail();
    expect(body.current.currentStep).toBe(4);
  });

  it('bước 4 hoàn thành thì sang bước 5; nhật ký đầy đủ', async () => {
    await input(4, 'AGREE').expect(204);
    await upload(4);
    await issue(4).expect(204);
    await complete(4).expect(204);
    expect((await detail()).current.currentStep).toBe(5);
    expect((await upload(5)).status).toBe(201);
    const actions = await prisma.auditLog.findMany({
      where: { resource: 'case', resourceId: String(caseId) },
      select: { action: true },
    });
    expect(new Set(actions.map((a) => a.action))).toEqual(
      new Set([
        'open',
        'step_input',
        'step_input_delete',
        'step_issue',
        'step_part',
        'step_complete',
        'step_reopen',
        'step_reviewed',
        'suspend',
        'resume',
      ]),
    );
  });
});

describe('bước 5: hội nghị, phiếu, tổng hợp', () => {
  let appointmentId = 0;
  let caseId = 0;
  const memberIds: number[] = [];
  const pdf = Buffer.from('%PDF-1.7\nminh chứng');
  const url = (step: number, action: string) =>
    `/api/reappointments/cases/${caseId}/steps/${step}/${action}`;
  const typeId = async (code: string) =>
    (await prisma.meetingType.findUniqueOrThrow({ where: { code } })).id;
  const votes = (agree: number, disagree: number, summoned = 20, present = 20) => ({
    summoned,
    present,
    issued: present,
    collected: present,
    valid: present,
    invalid: 0,
    agree,
    disagree,
    conclusion: null,
  });
  let keyMeeting = 0;
  let leaderMeeting = 0;

  const detailOf = async () =>
    (await specialist.get(`/api/reappointments/appointments/${appointmentId}`).expect(200)).body;
  const binary = (
    res: { on(event: string, cb: (chunk: Buffer) => void): void },
    done: (error: Error | null, body: Buffer) => void,
  ) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  };
  const putVote = (id: number, body: object) =>
    specialist.put(`/api/meetings/${id}/vote`).send(body);

  async function fetchForm(templateId: number, meetingId?: number) {
    const meeting = meetingId ? `&meetingId=${meetingId}` : '';
    return specialist
      .get(
        `/api/documents/form?appointmentId=${appointmentId}&templateId=${templateId}&caseId=${caseId}&stepNo=5${meeting}`,
      )
      .expect(200);
  }
  async function importTemplate(code: string, file: Buffer, name: string) {
    const template = await prisma.template.findUniqueOrThrow({ where: { code } });
    await admin
      .post(`/api/templates/${template.id}/versions`)
      .attach('files', file, name)
      .expect(201);
    return template.id;
  }

  beforeAll(async () => {
    const make = async (nationalId: string, name: string) => {
      const body = personBody(nationalId, ids.faculty, name);
      return (await specialist.post('/api/persons').send(body).expect(201)).body;
    };
    const target = await make('000000000601', 'Người Được Bổ Nhiệm');
    appointmentId = target.appointments[0].id;
    for (const [index, name] of ['Chủ Trì Một', 'Thư Ký Hai', 'Thành Viên Ba'].entries()) {
      memberIds.push((await make(`00000000061${index}`, name)).id);
    }
    // Đưa quy trình tới bước 5.
    caseId = (
      await specialist
        .post(`/api/reappointments/appointments/${appointmentId}/open`)
        .send({ note: 'thử' })
        .expect(201)
    ).body.id;
    for (const step of [1, 2, 3, 4]) {
      if (step > 1) {
        await specialist
          .put(url(step, 'input'))
          .send({
            number: `DEN-${step}`,
            date: '2026-11-20',
            result: step > 2 ? 'AGREE' : undefined,
          })
          .expect(204);
      }
      await specialist.post(url(step, 'files')).attach('files', pdf, 'mc.pdf').expect(201);
      await specialist
        .put(url(step, 'output'))
        .send({ number: `VB-${step}`, date: '2026-12-01' })
        .expect(204);
      await specialist.post(url(step, 'complete')).send({}).expect(204);
    }
  });

  it('loại hội nghị mặc định: (a), (b) tính trên số có mặt, (c) trên số triệu tập', async () => {
    const list = (await specialist.get('/api/meeting-types').expect(200)).body;
    const base = Object.fromEntries(
      list.map((t: { code: string; ratioBase: string }) => [t.code, t.ratioBase]),
    );
    expect(base).toMatchObject({
      KEY_STAFF: 'PRESENT',
      PARTY_COMMITTEE: 'PRESENT',
      LEADERSHIP: 'SUMMONED',
    });
  });

  it('chỉ người quản lý danh mục thêm, sửa loại hội nghị; mã trùng bị từ chối', async () => {
    const body = {
      code: 'BAN_CHAP_HANH',
      name: 'Hội nghị ban chấp hành',
      ratioBase: null,
      sortOrder: 9,
      active: true,
    };
    await specialist.post('/api/meeting-types').send(body).expect(403);
    const created = await admin.post('/api/meeting-types').send(body).expect(201);
    await admin.post('/api/meeting-types').send(body).expect(409);
    await admin
      .put(`/api/meeting-types/${created.body.id}`)
      .send({ ...body, active: false })
      .expect(200);
    const meeting = await specialist
      .post('/api/meetings')
      .send({ caseId, meetingTypeId: created.body.id })
      .expect(400);
    expect(meeting.body.error.code).toBe('UNKNOWN_MEETING_TYPE');
  });

  it('tạo hội nghị với thành phần chọn từ hồ sơ; ngoài phạm vi, trùng người đều bị chặn', async () => {
    const meetingTypeId = await typeId('KEY_STAFF');
    const body = {
      caseId,
      meetingTypeId,
      heldAt: '2026-12-05T08:30',
      location: 'Phòng họp A',
      chair: 'Chủ Trì Một',
      secretary: 'Thư Ký Hai',
      participants: memberIds.map((personId) => ({ personId })),
      board: [{ personId: memberIds[0], role: 'Trưởng ban' }, { personId: memberIds[2] }],
    };
    await outsider.post('/api/meetings').send(body).expect(404);
    await manager.post('/api/meetings').send(body).expect(403);
    const dup = await specialist
      .post('/api/meetings')
      .send({ ...body, participants: [{ personId: memberIds[0] }, { personId: memberIds[0] }] })
      .expect(400);
    expect(dup.body.error.code).toBe('DUPLICATE_MEMBER');
    await specialist
      .post('/api/meetings')
      .send({ ...body, participants: [{ personId: 99999999 }] })
      .expect(400);
    keyMeeting = (await specialist.post('/api/meetings').send(body).expect(201)).body.id;
    leaderMeeting = (
      await specialist
        .post('/api/meetings')
        .send({ caseId, meetingTypeId: await typeId('LEADERSHIP'), heldAt: '2026-12-06T14:00' })
        .expect(201)
    ).body.id;
    const list = (await specialist.get(`/api/meetings?caseId=${caseId}`).expect(200)).body;
    expect(list).toHaveLength(2);
    const key = list.find((m: { id: number }) => m.id === keyMeeting);
    expect(key.participants.map((p: { name: string }) => p.name)).toEqual([
      'Chủ Trì Một',
      'Thư Ký Hai',
      'Thành Viên Ba',
    ]);
    expect(key.participants[0].position).toBe('Trưởng khoa');
    expect(key.board[0].role).toBe('Trưởng ban');
    expect(key.vote).toBeNull();
    await outsider.get(`/api/meetings?caseId=${caseId}`).expect(404);
    expect((await detailOf()).current.steps[4].status).toBe('DRAFTING');
  });

  it('số liệu phiếu sai ràng buộc bị từ chối, đúng thì lưu', async () => {
    expect((await putVote(keyMeeting, { ...votes(15, 5), present: 25 })).status).toBe(400);
    expect((await putVote(keyMeeting, { ...votes(15, 5), collected: 21 })).status).toBe(400);
    expect((await putVote(keyMeeting, votes(15, 4))).status).toBe(400);
    expect((await putVote(keyMeeting, { ...votes(15, 5), invalid: 1 })).status).toBe(400);
    expect((await putVote(keyMeeting, votes(15, 3, 20, 18))).status).toBe(204);
    const list = (await specialist.get(`/api/meetings?caseId=${caseId}`).expect(200)).body;
    const meeting = list.find((m: { id: number }) => m.id === keyMeeting);
    expect(meeting.vote).toMatchObject({ agree: 15, present: 18, conclusion: null });
  });

  it('thiếu kết quả thì cảnh báo khi tick, không chặn', async () => {
    await specialist.post(url(5, 'files')).attach('files', pdf, 'bien-ban.pdf').expect(201);
    await specialist.put(url(5, 'input')).send({ number: 'BC-1', date: '2026-12-01' }).expect(204);
    await specialist.put(url(5, 'output')).send({ number: 'TH-5', date: '2026-12-08' }).expect(204);
    const res = await specialist.post(url(5, 'complete')).send({});
    expect(res.body.error.code).toBe('NEEDS_CONFIRMATION');
    expect(res.body.error.message).toMatch(/2 hội nghị chưa đủ/);
  });

  it('xác nhận kết luận; đúng 50% chỉ cảnh báo', async () => {
    await putVote(keyMeeting, { ...votes(15, 3, 20, 18), conclusion: 'ABOVE_HALF' }).expect(204);
    await putVote(leaderMeeting, { ...votes(4, 4, 8, 8), conclusion: 'EQUAL_HALF' }).expect(204);
    const res = await specialist.post(url(5, 'complete')).send({});
    expect(res.body.error.code).toBe('NEEDS_CONFIRMATION');
    expect(res.body.error.message).toMatch(/50%/);
    expect(res.body.error.message).not.toMatch(/chưa đủ/);
  });

  it('biên bản: số liệu, thành phần, ban kiểm phiếu tự điền; bảng lặp là dòng của bảng Word', async () => {
    const cell = (text: string) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
    const file = makeDocx(
      '<w:p><w:r><w:t>{loai_hoi_nghi}|{thoi_gian_hop}|{dia_diem}|{co_mat}|{dong_y}|{ty_le_dong_y}|{mau_so_ty_le}|{ket_luan_hoi_nghi}|{so_bb_dang_uy}|{ky_hieu_bb_dang_uy}|{ngay_bb_dang_uy}</w:t></w:r></w:p>' +
        `<w:tbl><w:tr>${cell('{#thanh_phan}{stt}')}${cell('{ho_ten}')}${cell('{chuc_vu}{/thanh_phan}')}</w:tr></w:tbl>` +
        `<w:p><w:r><w:t>BKP:</w:t></w:r></w:p><w:tbl><w:tr>${cell('{#ban_kiem_phieu}{ho_ten}')}${cell('{vai_tro}{/ban_kiem_phieu}')}</w:tr></w:tbl>`,
    );
    const templateId = await importTemplate('BB05_HN', file, 'bb05.docx');
    const form = await fetchForm(templateId, keyMeeting);
    expect(form.body.needsMeeting).toBe(true);
    expect(form.body.values).toMatchObject({
      loai_hoi_nghi: 'Hội nghị cán bộ chủ chốt',
      thoi_gian_hop: '08 giờ 30 phút, ngày 05/12/2026',
      co_mat: '18',
      dong_y: '15',
      ty_le_dong_y: '83,33%',
      mau_so_ty_le: 'số có mặt',
      ket_luan_hoi_nghi: 'Trên 50%',
      // Biên bản họp Đảng ủy ghi ở bước 3.
      so_bb_dang_uy: 'DEN-3',
      ngay_bb_dang_uy: '2026-11-20',
    });
    const body = { appointmentId, templateId, caseId, stepNo: 5, values: form.body.values };
    const missing = await specialist.post('/api/documents').send(body).expect(400);
    expect(missing.body.error.code).toBe('MEETING_REQUIRED');
    await specialist
      .post('/api/documents')
      .send({ ...body, meetingId: 99999999 })
      .expect(400);
    const created = await specialist
      .post('/api/documents')
      .send({ ...body, meetingId: keyMeeting })
      .expect(201);
    const download = await specialist
      .get(`/api/documents/${created.body.id}/file`)
      .buffer(true)
      .parse(binary)
      .expect(200);
    const text = textOf(download.body as Buffer);
    expect(text).toContain(
      'Hội nghị cán bộ chủ chốt|08 giờ 30 phút, ngày 05/12/2026|Phòng họp A|18|15|83,33%|số có mặt|Trên 50%',
    );
    expect(text).toContain(
      '1Chủ Trì MộtTrưởng khoa2Thư Ký HaiTrưởng khoa3Thành Viên BaTrưởng khoa',
    );
    expect(text).toContain('BKP:Chủ Trì MộtTrưởng banThành Viên Ba');
  });

  it('bảng tổng hợp Excel: mỗi hội nghị một dòng, công thức tổng bao đủ dòng thêm', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('TH05');
    sheet.addRow(['Tổng hợp {so_hoi_nghi} hội nghị của {ho_ten}']);
    sheet.addRow(['STT', 'Hội nghị', 'Đồng ý', 'Tỷ lệ', 'Kết luận']);
    sheet.addRow([
      '{#hoi_nghi}{stt}',
      '{loai_hoi_nghi}',
      '{dong_y}',
      '{ty_le_dong_y}',
      '{ket_luan_hoi_nghi}{/hoi_nghi}',
    ]);
    sheet.addRow(['Tổng', '', { formula: 'SUM(C3:C3)' }, '', '']);
    const templateId = await importTemplate(
      'TH05',
      Buffer.from(await workbook.xlsx.writeBuffer()),
      'th05.xlsx',
    );
    const form = await fetchForm(templateId);
    expect(form.body.needsMeeting).toBe(false);
    expect(form.body.values.so_hoi_nghi).toBe('2');
    const created = await specialist
      .post('/api/documents')
      .send({
        appointmentId,
        templateId,
        caseId,
        stepNo: 5,
        values: { ...form.body.values, ho_ten: 'Người Được Bổ Nhiệm' },
      })
      .expect(201);
    const res = await specialist
      .get(`/api/documents/${created.body.id}/file`)
      .buffer(true)
      .parse(binary)
      .expect(200);
    const out = new ExcelJS.Workbook();
    await out.xlsx.load(res.body as ExcelJS.Buffer);
    const result = out.getWorksheet('TH05')!;
    expect(result.getCell('A1').value).toBe('Tổng hợp 2 hội nghị của Người Được Bổ Nhiệm');
    expect([3, 4].map((r) => result.getCell(`B${r}`).value)).toEqual([
      'Hội nghị cán bộ chủ chốt',
      'Hội nghị tập thể lãnh đạo',
    ]);
    expect([3, 4].map((r) => result.getCell(`C${r}`).value)).toEqual([15, 4]);
    expect([3, 4].map((r) => result.getCell(`D${r}`).value)).toEqual(['83,33%', '50,00%']);
    expect(result.getCell('C5').formula).toBe('SUM(C3:C4)');
  });

  it('xuất kết quả các hội nghị ra Excel', async () => {
    await outsider.get(`/api/meetings/export?caseId=${caseId}`).expect(404);
    const res = await specialist
      .get(`/api/meetings/export?caseId=${caseId}`)
      .buffer(true)
      .parse(binary)
      .expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(res.body as ExcelJS.Buffer);
    const sheet = workbook.getWorksheet('Tổng hợp kết quả')!;
    expect(sheet.getRow(5).getCell(2).value).toBe('Hội nghị cán bộ chủ chốt');
    expect(sheet.getRow(5).getCell(12).value).toBe(15);
    expect(sheet.getRow(6).getCell(15).value).toBe('Đúng 50%');
  });

  it('hoàn thành bước 5 khi đã xác nhận; sau đó khoá sửa hội nghị', async () => {
    await specialist
      .post(url(5, 'complete'))
      .send({ confirm: true, note: 'Hội nghị lãnh đạo đúng 50%, đã báo cáo' })
      .expect(204);
    const lock = await putVote(keyMeeting, { ...votes(15, 3, 20, 18), conclusion: 'ABOVE_HALF' });
    expect(lock.status).toBe(409);
    expect(lock.body.error.code).toBe('STEP_COMPLETED');
    await specialist.delete(`/api/meetings/${leaderMeeting}`).expect(409);
  });

  it('mở lại bước thì xoá được hội nghị; nhật ký ghi thao tác', async () => {
    await manager.post(url(5, 'reopen')).send({ reason: 'Nhập nhầm' }).expect(204);
    await specialist.delete(`/api/meetings/${leaderMeeting}`).expect(204);
    const list = (await specialist.get(`/api/meetings?caseId=${caseId}`).expect(200)).body;
    expect(list).toHaveLength(1);
    const actions = await prisma.auditLog.findMany({
      where: { resource: 'meeting' },
      select: { action: true },
    });
    expect(new Set(actions.map((a) => a.action))).toEqual(new Set(['create', 'vote', 'delete']));
  });
});

describe('bước 6–8: quyết định tạo lần bổ nhiệm mới', () => {
  let appointmentId = 0;
  let personId = 0;
  let caseId = 0;
  const pdf = Buffer.from('%PDF-1.7\nminh chứng');
  const url = (step: number, action: string) =>
    `/api/reappointments/cases/${caseId}/steps/${step}/${action}`;
  const evidence = (step: number) =>
    specialist.post(url(step, 'files')).attach('files', pdf, 'mc.pdf').expect(201);
  const issue = (step: number, date = '2026-12-01') =>
    specialist
      .put(url(step, 'output'))
      .send({ number: `VB-${step}`, symbol: `KH-${step}`, date })
      .expect(204);
  const input = (step: number) =>
    specialist
      .put(url(step, 'input'))
      .send({ number: `DEN-${step}`, symbol: `CV-${step}`, date: '2026-11-20', result: 'AGREE' })
      .expect(204);
  const appointments = async () =>
    (await specialist.get(`/api/persons/${personId}`).expect(200)).body.appointments;

  beforeAll(async () => {
    const body = personBody('000000000701', ids.faculty, 'Người Được Quyết Định');
    const res = await specialist.post('/api/persons').send(body).expect(201);
    personId = res.body.id;
    appointmentId = res.body.appointments[0].id;
    caseId = (
      await specialist
        .post(`/api/reappointments/appointments/${appointmentId}/open`)
        .send({ note: 'thử' })
        .expect(201)
    ).body.id;
    for (const step of [1, 2, 3, 4, 5, 6, 7]) {
      if (step === 2 || step === 3 || step === 4 || step === 5 || step === 7) await input(step);
      await evidence(step);
      await issue(step);
      await specialist
        .post(url(step, 'complete'))
        .send({ confirm: true, note: 'bỏ qua cảnh báo khi thử' })
        .expect(204);
    }
  });

  it('bước 8: thiếu ngày quyết định, nhiệm kỳ mới hoặc xác nhận thì không hoàn thành được', async () => {
    await input(8);
    await evidence(8);
    const complete = (body: object) => specialist.post(url(8, 'complete')).send(body);
    expect(
      (await complete({ confirm: true, note: 'x', appointConfirm: true })).body.error.code,
    ).toBe('DECISION_MISSING');
    await issue(8);
    expect(
      (await complete({ confirm: true, note: 'x', appointConfirm: true })).body.error.code,
    ).toBe('NEW_TERM_MISSING');
    const newTerm = `/api/reappointments/cases/${caseId}/new-term`;
    await specialist.put(newTerm).send({ termYears: 5, endDate: '2026-11-30' }).expect(400);
    await manager.put(newTerm).send({ termYears: 5, endDate: '2031-12-01' }).expect(403);
    await specialist
      .put(newTerm)
      .send({ termYears: 5, endDate: '2031-12-01', termLabel: '2026-2031' })
      .expect(204);
    expect((await complete({ confirm: true, note: 'x' })).body.error.code).toBe(
      'NEEDS_APPOINT_CONFIRM',
    );
    expect(await appointments()).toHaveLength(1);
  });

  it('văn bản bước 8: trường nhiệm kỳ mới và văn bản đến, đi của các bước trước tự điền', async () => {
    const file = makeDocx(
      '<w:p><w:r><w:t>{tu_ngay_moi}|{den_ngay_moi}|{thoi_han_moi}|{nhiem_ky_moi}|{so_cv_dhdn_b8}|{ky_hieu_cv_dhdn_b8}|{so_vb_b4}|{ngay_vb_b4}|{so_bb_dang_uy}</w:t></w:r></w:p>',
    );
    const template = await prisma.template.findUniqueOrThrow({ where: { code: 'QD08' } });
    await admin
      .post(`/api/templates/${template.id}/versions`)
      .attach('files', file, 'qd08.docx')
      .expect(201);
    const form = await specialist
      .get(
        `/api/documents/form?appointmentId=${appointmentId}&templateId=${template.id}&caseId=${caseId}&stepNo=8`,
      )
      .expect(200);
    expect(form.body.values).toMatchObject({
      tu_ngay_moi: '2026-12-01',
      den_ngay_moi: '2031-12-01',
      thoi_han_moi: '05',
      nhiem_ky_moi: '2026-2031',
      so_cv_dhdn_b8: 'DEN-8',
      ky_hieu_cv_dhdn_b8: 'CV-8',
      so_vb_b4: 'VB-4',
      ngay_vb_b4: '2026-12-01',
      so_bb_dang_uy: 'DEN-3',
    });
  });

  it('hoàn thành bước 8: kết thúc lần cũ, tạo lần mới theo ngày quyết định, đóng quy trình', async () => {
    // Trạng thái chuyên viên tự nhập: phải trở lại khi mở lại bước 8.
    await prisma.appointment.update({
      where: { id: appointmentId },
      data: { statusDetail: 'OTHER', statusText: 'Chờ sắp xếp' },
    });
    await specialist
      .post(url(8, 'complete'))
      .send({ confirm: true, note: 'bỏ qua cảnh báo khi thử', appointConfirm: true })
      .expect(204);
    const list = await appointments();
    expect(list).toHaveLength(2);
    const fresh = list.find((a: { id: number }) => a.id !== appointmentId);
    expect(fresh).toMatchObject({
      status: 'ACTIVE',
      startDate: '2026-12-01',
      endDate: '2031-12-01',
      termYears: 5,
      termLabel: '2026-2031',
      decisionNo: 'VB-8',
      decisionSymbol: 'KH-8',
      decisionDate: '2026-12-01',
    });
    expect(list.find((a: { id: number }) => a.id === appointmentId).status).toBe('ENDED');
    const history = await prisma.positionHistory.findMany({ where: { personId, deletedAt: null } });
    expect(history).toHaveLength(2);
    expect(history.filter((h) => h.toDate === null)).toHaveLength(1);
    const detail = (
      await specialist.get(`/api/reappointments/appointments/${appointmentId}`).expect(200)
    ).body;
    expect(detail.current).toBeNull();
    expect(detail.previous[0].status).toBe('COMPLETED');
    // Trang của lần cũ báo đã kết thúc, dẫn sang lần mới và không ghi tạm hoãn được nữa.
    expect(detail).toMatchObject({
      ended: true,
      successor: { appointmentId: fresh.id, endDate: '2031-12-01' },
    });
    await specialist
      .post(`/api/reappointments/appointments/${appointmentId}/suspensions`)
      .send({ reasonType: 'OTHER', reason: 'thử', fromDate: '2026-12-01' })
      .expect(409);
    // Quy trình đã đóng thì khoá sửa.
    expect(
      (await specialist.put(url(8, 'output')).send({ number: 'X', date: '2026-12-02' })).status,
    ).toBe(409);
  });

  it('chỉ quản trị viên mở lại bước 8: hoàn tác lần bổ nhiệm mới', async () => {
    await manager.post(url(8, 'reopen')).send({ reason: 'Nhập nhầm' }).expect(403);
    await specialist.post(url(8, 'reopen')).send({ reason: 'Nhập nhầm' }).expect(403);
    await admin.post(url(8, 'reopen')).send({ reason: 'Nhập nhầm số quyết định' }).expect(204);
    const list = await appointments();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: appointmentId,
      status: 'ACTIVE',
      statusDetail: 'OTHER',
      statusText: 'Chờ sắp xếp',
    });
    const history = await prisma.positionHistory.findMany({ where: { personId, deletedAt: null } });
    expect(history).toHaveLength(1);
    expect(history[0]!.toDate).toBeNull();
    const detail = (
      await specialist.get(`/api/reappointments/appointments/${appointmentId}`).expect(200)
    ).body;
    expect(detail.current.status).toBe('IN_PROGRESS');
    expect(detail.current.resultAppointmentId).toBeNull();
    // Làm lại: hoàn thành lần nữa tạo đúng một lần bổ nhiệm mới.
    await specialist
      .post(url(8, 'complete'))
      .send({ confirm: true, note: 'lần hai', appointConfirm: true })
      .expect(204);
    expect(await appointments()).toHaveLength(2);
  });
});

describe('phân loại đơn vị', () => {
  it('lưu đơn vị thuộc hoặc trực thuộc, từ chối giá trị lạ', async () => {
    const body = { name: 'Trung tâm Phân Loại', shortName: 'TTPL' };
    await admin
      .post('/api/units')
      .send({ ...body, type: 'KHAC' })
      .expect(400);
    const created = await admin
      .post('/api/units')
      .send({ ...body, type: 'AFFILIATED' })
      .expect(201);
    expect(created.body.type).toBe('AFFILIATED');
    await admin
      .put(`/api/units/${created.body.id}`)
      .send({ ...body, type: 'MEMBER' })
      .expect(200);
    const list = (await admin.get('/api/units').expect(200)).body;
    expect(list.find((u: { id: number }) => u.id === created.body.id).type).toBe('MEMBER');
    await admin.delete(`/api/units/${created.body.id}`).expect(204);
  });
});

describe('lọc danh sách bổ nhiệm lại theo năm hết nhiệm kỳ', () => {
  it('chỉ trả lần bổ nhiệm hết hạn trong năm đã chọn', async () => {
    const body = personBody('000000009890', ids.faculty, 'Người Lọc Theo Năm');
    await specialist
      .post('/api/persons')
      .send({ ...body, appointment: { ...body.appointment, endDate: '2041-12-31' } })
      .expect(201);
    const list = async (year: number) =>
      (await specialist.get(`/api/reappointments?q=000000009890&year=${year}`).expect(200)).body;
    expect((await list(2041)).total).toBe(1);
    expect((await list(2040)).total).toBe(0);
    expect((await list(2042)).total).toBe(0);
    await specialist.get('/api/reappointments?year=abc').expect(400);

    // Danh sách trả tình trạng của bước hiện tại sau khi mở quy trình.
    const before = (await list(2041)).items[0];
    expect(before).toMatchObject({ currentStepStatus: null, inEditScope: true });
    await specialist
      .post(`/api/reappointments/appointments/${before.appointmentId}/open`)
      .send({ note: 'thử' })
      .expect(201);
    expect((await list(2041)).items[0]).toMatchObject({
      currentStep: 1,
      currentStepStatus: 'NOT_STARTED',
      currentStepNeedsReview: false,
    });
  });
});

describe('hoàn thành hồ sơ từ hộp thoại', () => {
  const body = {
    number: '45',
    symbol: 'QĐ-ĐHSP',
    date: '2026-12-02',
    termYears: 5,
    endDate: '2031-12-02',
    termLabel: '2026-2031',
    note: 'Bổ sung hồ sơ sau',
    appointConfirm: true,
  };

  it('bắt buộc đủ thông tin; tạo nhiệm kỳ mới, đóng quy trình, tick bước 8', async () => {
    const created = await specialist
      .post('/api/persons')
      .send(personBody('000000009880', ids.faculty, 'Người Hoàn Thành'))
      .expect(201);
    const appointmentId = created.body.appointments[0].id;
    const caseId = (
      await specialist
        .post(`/api/reappointments/appointments/${appointmentId}/open`)
        .send({ note: 'thử' })
        .expect(201)
    ).body.id;
    const url = `/api/reappointments/cases/${caseId}/complete`;
    for (const key of ['number', 'date', 'termYears', 'endDate']) {
      await specialist
        .post(url)
        .send({ ...body, [key]: undefined })
        .expect(400);
    }
    await manager.post(url).send(body).expect(403);
    await specialist
      .post(url)
      .send({ ...body, note: '' })
      .expect(409);
    await specialist
      .post(url)
      .send({ ...body, appointConfirm: false })
      .expect(409);
    // Bị từ chối thì không để lại dữ liệu dở dang.
    expect(await prisma.case.findUniqueOrThrow({ where: { id: caseId } })).toMatchObject({
      status: 'IN_PROGRESS',
      newTermYears: null,
    });

    await specialist.post(url).send(body).expect(204);
    const person = await specialist.get(`/api/persons/${created.body.id}`).expect(200);
    expect(person.body.appointments).toHaveLength(2);
    expect(
      person.body.appointments.find((a: { id: number }) => a.id !== appointmentId),
    ).toMatchObject({
      status: 'ACTIVE',
      startDate: '2026-12-02',
      endDate: '2031-12-02',
      decisionNo: '45',
    });
    const detail = (
      await specialist.get(`/api/reappointments/appointments/${appointmentId}`).expect(200)
    ).body;
    expect(detail.current).toBeNull();
    expect(detail.previous[0].status).toBe('COMPLETED');
    expect(detail.previous[0].steps[7].status).toBe('COMPLETED');
    await specialist.post(url).send(body).expect(409);
  });
});

describe('dashboard, cảnh báo, thông báo, timeline', () => {
  const dayShift = (days: number) => {
    const date = toDate(todayIso());
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const people: Record<string, { personId: number; appointmentId: number }> = {};
  let outsiderCaseId = 0;

  async function add(key: string, nationalId: string, unitId: number, endInDays: number) {
    const res = await admin
      .post('/api/persons')
      .send({
        person: {
          nationalId,
          fullName: `Cảnh Báo ${key}`,
          unitId,
          gender: 'FEMALE',
          dob: '1980-05-05',
        },
        appointment: {
          positionId: ids.position,
          unitId,
          startDate: dayShift(endInDays - 1825),
          endDate: dayShift(endInDays),
          decisionNo: `QĐ-${key}`,
          decisionDate: dayShift(endInDays - 1830),
        },
      })
      .expect(201);
    people[key] = { personId: res.body.id, appointmentId: res.body.appointments[0].id };
  }

  beforeAll(async () => {
    await add('A', '000000000801', ids.office, 100);
    await add('B', '000000000802', ids.office, 60);
    await add('C', '000000000803', ids.office, -10);
    await add('D', '000000000804', ids.office, 400);
    await add('E', '000000000805', ids.other, 30);
    await specialist
      .post(`/api/reappointments/appointments/${people.B!.appointmentId}/open`)
      .send({ note: 'thử' })
      .expect(201);
    outsiderCaseId = 1;
  });

  const alerts = async (agent: Agent, query = `unitId=${ids.office}`) =>
    (await agent.get(`/api/dashboard/alerts?${query}`).expect(200)).body as {
      fullName: string;
      level: string | null;
      flags: string[];
      daysLeft: number;
      canOpen: boolean;
    }[];

  it('cảnh báo theo mức và cờ, đúng phạm vi đơn vị', async () => {
    const rows = await alerts(specialist);
    expect(rows.map((r) => r.fullName)).toEqual(['Cảnh Báo C', 'Cảnh Báo B', 'Cảnh Báo A']);
    const by = Object.fromEntries(rows.map((r) => [r.fullName.slice(-1), r]));
    expect(by.C).toMatchObject({ level: 'OVERDUE', daysLeft: -10 });
    expect(by.B).toMatchObject({ level: 'URGENT' });
    expect(by.B!.flags).toContain('NOTICE_LATE');
    expect(by.A).toMatchObject({ level: 'NOTIFY', flags: [], canOpen: true });
    // B đang có quy trình.
    expect(by.B!.canOpen).toBe(false);
    // Đang tạm hoãn thì không mời mở quy trình.
    const suspension = await prisma.caseSuspension.create({
      data: {
        appointmentId: people.A!.appointmentId,
        reasonType: 'MATERNITY',
        reason: 'thử',
        fromDate: new Date(dayShift(-5)),
      },
    });
    const canOpenA = async (agent: Agent) =>
      (await alerts(agent)).find((r) => r.fullName === 'Cảnh Báo A')?.canOpen;
    expect(await canOpenA(specialist)).toBe(false);
    await prisma.caseSuspension.delete({ where: { id: suspension.id } });
    // Kiêm nhiệm ở đơn vị người xem phụ trách: xem được nhưng không mở được.
    const concurrent = await prisma.appointment.create({
      data: {
        personId: people.A!.personId,
        positionId: ids.position,
        unitId: ids.other,
        startDate: new Date(dayShift(-10)),
        endDate: new Date(dayShift(1800)),
        termYears: 5,
        decisionNo: 'QĐ-KN',
        decisionDate: new Date(dayShift(-10)),
      },
    });
    expect(await canOpenA(outsider)).toBe(false);
    await prisma.appointment.delete({ where: { id: concurrent.id } });
    // Người ở đơn vị khác chỉ thấy khi phụ trách đơn vị đó.
    expect((await alerts(specialist, '')).some((r) => r.fullName === 'Cảnh Báo E')).toBe(false);
    expect((await alerts(outsider, '')).some((r) => r.fullName === 'Cảnh Báo E')).toBe(true);
    expect((await alerts(outsider, '')).some((r) => r.fullName === 'Cảnh Báo A')).toBe(false);
  });

  it('thẻ số liệu và thống kê của dashboard', async () => {
    const res = await specialist.get(`/api/dashboard/overview?unitId=${ids.office}`).expect(200);
    expect(res.body.cards).toMatchObject({
      total: 4,
      expiring: 2,
      overdue: 1,
      inProgress: 1,
    });
    expect(res.body.bySteps[0]).toEqual({ label: 'Bước 1', count: 1 });
    expect(res.body.byGender).toEqual([{ label: 'Nữ', count: 4 }]);
    expect(res.body.byAge.find((a: { label: string }) => a.label === '40–49').count).toBe(4);
    expect(res.body.byMonth).toHaveLength(12);
    const trend = res.body.trend as { total: number; current: boolean }[];
    expect(trend).toHaveLength(37);
    expect(trend.filter((p) => p.current)).toHaveLength(1);
    expect(trend.findIndex((p) => p.current)).toBe(12);
    expect(trend.reduce((sum, p) => sum + p.total, 0)).toBe(4);
    // Lọc theo năm hết nhiệm kỳ.
    const year = Number(dayShift(400).slice(0, 4));
    const filtered = await specialist
      .get(`/api/dashboard/overview?unitId=${ids.office}&year=${year}`)
      .expect(200);
    expect(filtered.body.cards.total).toBeLessThan(5);
    await specialist.get('/api/dashboard/overview?unitId=abc').expect(400);
  });

  it('xuất Excel danh sách cảnh báo', async () => {
    const res = await specialist
      .get(`/api/dashboard/alerts/export?unitId=${ids.office}`)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(res.body as ExcelJS.Buffer);
    const sheet = workbook.getWorksheet('Cảnh báo hết nhiệm kỳ')!;
    expect(sheet.rowCount).toBe(4);
    expect(sheet.getRow(2).getCell(7).value).toBe('Tiếp tục thực hiện nhiệm vụ');
  });

  it('job cảnh báo: thông báo đúng người, không tạo trùng, chỉ đọc của mình', async () => {
    await specialist.post('/api/dashboard/run-alert-job').expect(403);
    const first = await admin.post('/api/dashboard/run-alert-job').expect(200);
    expect(first.body.created).toBeGreaterThan(0);
    const second = await admin.post('/api/dashboard/run-alert-job').expect(200);
    expect(second.body.created).toBe(0);

    const mine = (await specialist.get('/api/notifications').expect(200)).body;
    const titles = mine.items.map((n: { title: string }) => n.title);
    expect(titles).toContain('Tiếp tục thực hiện nhiệm vụ: Cảnh Báo C');
    expect(titles).toContain('Trễ hạn thông báo: Cảnh Báo B');
    expect(titles.some((t: string) => t.includes('Cảnh Báo E'))).toBe(false);
    const theirs = (await outsider.get('/api/notifications').expect(200)).body;
    expect(theirs.items.some((n: { title: string }) => n.title.includes('Cảnh Báo E'))).toBe(true);
    expect(mine.unread).toBeGreaterThan(0);

    // Không đánh dấu đọc được thông báo của người khác.
    await outsider.post(`/api/notifications/${mine.items[0].id}/read`).expect(404);
    await specialist.post(`/api/notifications/${mine.items[0].id}/read`).expect(204);
    await specialist.post('/api/notifications/read-all').expect(204);
    expect((await specialist.get('/api/notifications').expect(200)).body.unread).toBe(0);
    expect((await outsider.get('/api/notifications').expect(200)).body.unread).toBeGreaterThan(0);
  });

  it('cấu hình cảnh báo: chỉ quản lý cấu hình, mức khẩn không dưới 90', async () => {
    await specialist.get('/api/settings/alerts').expect(403);
    const current = (await admin.get('/api/settings/alerts').expect(200)).body;
    expect(current.levels).toEqual({ prepare: 180, notify: 120, urgent: 90 });
    await admin
      .put('/api/settings/alerts')
      .send({ ...current, levels: { prepare: 180, notify: 120, urgent: 60 } })
      .expect(400);
    await admin
      .put('/api/settings/alerts')
      .send({ ...current, holidays: ['2026-13-40'] })
      .expect(400);
    await admin
      .put('/api/settings/alerts')
      .send({ ...current, holidays: ['2027-01-01'] })
      .expect(200);
    expect((await admin.get('/api/settings/alerts').expect(200)).body.holidays).toEqual([
      '2027-01-01',
    ]);
    await admin.put('/api/settings/alerts').send(current).expect(200);
  });

  it('cấu hình nhiệm kỳ mặc định, số tháng và tuổi nghỉ hưu: có tác dụng ngay', async () => {
    const url = '/api/settings/alerts';
    const current = (await admin.get(url).expect(200)).body;
    expect(current).toMatchObject({ defaultTermYears: 5, minMonthsByTerm: { '5': 24, '3': 18 } });
    const put = (changes: object) => admin.put(url).send({ ...current, ...changes });
    const { male, female } = current.retirementRoadmap;
    await put({ defaultTermYears: 11 }).expect(400);
    await put({ minMonthsByTerm: { '12': 24 } }).expect(400);
    await put({
      retirementRoadmap: { male: { ...male, maxMonths: male.startMonths - 1 }, female },
    }).expect(400);

    const kept = async () => (await alerts(specialist)).find((r) => r.fullName === 'Cảnh Báo A')!;
    const personId = people.A!.personId;
    // Còn 30 tháng từ ngày hết nhiệm kỳ đến ngày nghỉ hưu.
    await prisma.person.update({
      where: { id: personId },
      data: { retirementDate: toDate(dayShift(100 + 913)) },
    });
    expect((await kept()).flags).not.toContain('RETIREMENT_CLOSE');
    await put({
      defaultTermYears: 4,
      minMonthsByTerm: { '5': 36 },
      retirementRoadmap: { male: { ...male, maxMonths: 732 }, female },
    }).expect(200);
    expect((await kept()).flags).toContain('RETIREMENT_CLOSE');
    expect((await kept()).canOpen).toBe(false);
    expect((await specialist.get('/api/auth/me').expect(200)).body.defaultTermYears).toBe(4);
    const suggested = await specialist
      .get('/api/persons/retirement-date?dob=1970-06-15&gender=MALE')
      .expect(200);
    expect(suggested.body.date).toBe('2031-07-01');

    // Không gửi các mục này thì giữ nguyên.
    const { defaultTermYears, minMonthsByTerm, retirementRoadmap, ...rest } = current;
    await admin.put(url).send(rest).expect(200);
    expect((await admin.get(url).expect(200)).body.defaultTermYears).toBe(4);
    await admin
      .put(url)
      .send({ ...rest, defaultTermYears, minMonthsByTerm, retirementRoadmap })
      .expect(200);
    expect((await admin.get(url).expect(200)).body).toEqual(current);
    await prisma.person.update({ where: { id: personId }, data: { retirementDate: null } });
  });

  type ListRow = { fullName: string; detail: string; process: { type: string } | null };
  const list = async (agent: Agent, params: Record<string, string | string[]>) => {
    const search = new URLSearchParams({ unitId: String(ids.office) });
    for (const [key, value] of Object.entries(params)) {
      for (const v of [value].flat()) search.append(key, v);
    }
    return (await agent.get(`/api/dashboard/list?${search}`).expect(200)).body as ListRow[];
  };

  it('bấm số liệu mở danh sách: số dòng khớp từng phần của biểu đồ, đúng phạm vi', async () => {
    const { body } = await specialist
      .get(`/api/dashboard/overview?unitId=${ids.office}`)
      .expect(200);
    const groups: [string, { label: string; count: number }[]][] = [
      ['unit', body.byUnit],
      ['position', body.byPosition],
      ['gender', body.byGender],
      ['age', body.byAge],
      ['qualification', body.byQualification],
      ['quarter', body.byQuarter],
      ['step', body.bySteps],
      ['newStep', body.byNewSteps],
      [
        'month',
        body.trend.map((p: { label: string; total: number }) => ({
          label: p.label,
          count: p.total,
        })),
      ],
    ];
    for (const [kind, items] of groups) {
      expect(items.length, kind).toBeGreaterThan(0);
      for (const { label, count } of items) {
        expect(await list(specialist, { kind, value: label }), `${kind} ${label}`).toHaveLength(
          count,
        );
      }
    }
    expect(await list(specialist, { kind: 'holding' })).toHaveLength(body.cards.total);
    // Nhóm "Khác" là mọi nhãn ngoài các nhãn đã nêu.
    expect(await list(specialist, { kind: 'gender', value: 'Nữ', other: '1' })).toHaveLength(0);
    expect(await list(specialist, { kind: 'gender', value: 'Nam', other: '1' })).toHaveLength(
      body.cards.total,
    );
    expect(await list(outsider, { kind: 'holding' })).toHaveLength(0);
    await specialist.get('/api/dashboard/list?kind=month&value=13/2026').expect(400);
    await specialist.get('/api/dashboard/list?kind=la').expect(400);
  });

  it('xuất Excel thống kê, danh sách, timeline: cần quyền xuất, ghi nhật ký', async () => {
    const load = async (url: string) => {
      const res = await specialist
        .get(url)
        .buffer(true)
        .parse((r, done) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(res.body as ExcelJS.Buffer);
      return workbook;
    };
    const urls = [
      `/api/dashboard/overview/export?unitId=${ids.office}`,
      `/api/dashboard/list/export?unitId=${ids.office}&kind=holding`,
      `/api/dashboard/timeline/${people.D!.personId}/export`,
    ];
    const [stats, holding, timeline] = await Promise.all(urls.map(load));
    expect(stats!.getWorksheet('Tổng quan')!.getRow(4).getCell(2).value).toBe(4);
    expect(stats!.getWorksheet('Đang giữ chức vụ')!.rowCount).toBe(5);
    expect(holding!.getWorksheet('Danh sách')!.rowCount).toBe(5);
    expect(timeline!.worksheets[0]!.rowCount).toBeGreaterThan(2);
    await outsider.get(urls[2]!).expect(404);
    for (const action of ['export_overview', 'export_list', 'export_timeline']) {
      expect(await prisma.auditLog.count({ where: { action } }), action).toBe(1);
    }
    const permission = await prisma.permission.findFirstOrThrow({
      where: { resource: 'file', action: 'export' },
    });
    await prisma.userPermission.create({
      data: { userId: specialistId, permissionId: permission.id, allow: false },
    });
    for (const url of urls) await specialist.get(url).expect(403);
    await prisma.userPermission.deleteMany({
      where: { userId: specialistId, permissionId: permission.id },
    });
  });

  it('thành phần hồ sơ (Điều 34): số liệu, danh sách và thông báo giấy tờ hết hiệu lực', async () => {
    const { id: caseId } = await prisma.case.findFirstOrThrow({
      where: { appointmentId: people.B!.appointmentId, deletedAt: null },
    });
    const items = await prisma.checklistItem.findMany({
      where: { active: true, deletedAt: null, validityMonths: { not: null } },
      take: 2,
    });
    expect(items).toHaveLength(2);
    const [old, soon] = items;
    const issue = (itemId: number, issuedDate: string) =>
      specialist
        .put(`/api/reappointments/cases/${caseId}/dossier/${itemId}`)
        .send({ provided: true, issuedDate })
        .expect(204);
    await issue(old!.id, '2020-01-01');
    // Hết hiệu lực trong vài ngày tới.
    const almost = toDate(dayShift(5));
    almost.setUTCMonth(almost.getUTCMonth() - soon!.validityMonths!);
    await issue(soon!.id, almost.toISOString().slice(0, 10));

    const url = `/api/dashboard/overview?unitId=${ids.office}`;
    expect((await specialist.get(url).expect(200)).body.dossier).toMatchObject({
      expired: 1,
      expiring: 1,
    });
    const expired = await list(specialist, { kind: 'dossierExpired' });
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({
      fullName: 'Cảnh Báo B',
      process: { type: 'REAPPOINT', appointmentId: people.B!.appointmentId },
    });
    expect(expired[0]!.detail).toContain(old!.name);

    const mine = async (agent: Agent) =>
      (await agent.get('/api/notifications').expect(200)).body.items.filter(
        (n: { type: string }) => n.type === 'DOSSIER',
      ) as { title: string }[];
    await admin.post('/api/dashboard/run-alert-job').expect(200);
    expect((await mine(specialist)).map((n) => n.title).sort()).toEqual([
      'Giấy tờ hết hiệu lực: Cảnh Báo B',
      'Giấy tờ sắp hết hiệu lực: Cảnh Báo B',
    ]);
    expect(await mine(outsider)).toHaveLength(0);
    expect((await admin.post('/api/dashboard/run-alert-job').expect(200)).body.created).toBe(0);

    // Không được xem quy trình thì không thấy số liệu, danh sách, thông báo.
    const permission = await prisma.permission.findFirstOrThrow({
      where: { resource: 'reappointment', action: 'view' },
    });
    await prisma.userPermission.create({
      data: { userId: specialistId, permissionId: permission.id, allow: false },
    });
    expect((await specialist.get(url).expect(200)).body.dossier).toBeNull();
    await specialist.get('/api/dashboard/list?kind=dossierExpired').expect(403);
    expect(await mine(specialist)).toHaveLength(0);
    await prisma.userPermission.deleteMany({
      where: { userId: specialistId, permissionId: permission.id },
    });
  });

  it('timeline: lịch sử bổ nhiệm bổ sung, khoảng trống, kiêm nhiệm', async () => {
    const { personId } = people.D!;
    const old = (startDate: string, endDate: string, extra: object = {}) =>
      admin.post(`/api/persons/${personId}/appointments`).send({
        positionId: ids.position,
        unitId: ids.office,
        startDate,
        endDate,
        termYears: 5,
        decisionNo: 'QĐ-CŨ',
        decisionDate: startDate,
        status: 'ENDED',
        ...extra,
      });
    await old('2005-01-01', '2009-12-31').expect(201);
    await old('2011-03-01', '2015-02-28').expect(201);
    await old('2007-01-01', '2013-01-01', { unitId: ids.faculty, concurrent: true }).expect(201);
    const res = (await specialist.get(`/api/dashboard/timeline/${personId}`).expect(200)).body;
    expect(res.items.map((i: { startDate: string }) => i.startDate).slice(0, 3)).toEqual([
      '2005-01-01',
      '2007-01-01',
      '2011-03-01',
    ]);
    expect(res.gaps[0]).toEqual({ from: '2010-01-01', to: '2011-02-28', days: 424 });
    // Từ lần kết thúc 2015 đến lần đang giữ cũng là khoảng trống.
    expect(res.gaps).toHaveLength(2);
    expect(res.gaps[1].from).toBe('2015-03-01');
    expect(res.items.at(-1).status).toBe('ACTIVE');
    await outsider.get(`/api/dashboard/timeline/${personId}`).expect(404);
    void outsiderCaseId;
  });

  it('minh chứng riêng của từng lần bổ nhiệm: tải lên, hiện trên timeline, tải về, xoá', async () => {
    const { personId, appointmentId } = people.D!;
    const url = `/api/appointments/${appointmentId}/files`;
    const pdf = Buffer.from('%PDF-1.7\nquyết định bổ nhiệm');
    await outsider.post(url).attach('files', pdf, 'qd.pdf').expect(404);
    await manager.post(url).attach('files', pdf, 'qd.pdf').expect(403);
    await specialist.post(url).attach('files', Buffer.from('MZ exe'), 'x.pdf').expect(400);
    await specialist.post(url).attach('files', pdf, 'Quyết định.pdf').expect(201);
    const list = (await manager.get(url).expect(200)).body;
    expect(list).toHaveLength(1);
    await outsider.get(url).expect(404);
    const timeline = (await specialist.get(`/api/dashboard/timeline/${personId}`).expect(200)).body;
    const item = timeline.items.find(
      (i: { appointmentId: number }) => i.appointmentId === appointmentId,
    );
    expect(item.files).toEqual([{ id: list[0].id, originalName: 'Quyết định.pdf' }]);
    const download = await manager.get(`/api/files/${list[0].id}`).buffer(true).expect(200);
    expect(Buffer.from(download.body).equals(pdf)).toBe(true);
    await outsider.get(`/api/files/${list[0].id}`).expect(404);
    await manager.delete(`/api/files/${list[0].id}`).expect(403);
    await specialist.delete(`/api/files/${list[0].id}`).expect(204);
    expect((await manager.get(url).expect(200)).body).toHaveLength(0);
  });

  it('đang bổ nhiệm lại: danh sách khớp thẻ số liệu kể cả hồ sơ chưa đến mốc cảnh báo', async () => {
    await specialist
      .post(`/api/reappointments/appointments/${people.D!.appointmentId}/open`)
      .send({ note: 'mở sớm' })
      .expect(201);
    const query = `unitId=${ids.office}`;
    const { cards } = (await specialist.get(`/api/dashboard/overview?${query}`).expect(200)).body;
    const names = (await alerts(specialist, `${query}&inProgress=1`)).map((r) => r.fullName);
    expect(names).toEqual(['Cảnh Báo B', 'Cảnh Báo D']);
    expect(cards.inProgress).toBe(names.length);
    // Danh sách cảnh báo thường (dùng cho thông báo, email) không đổi.
    expect((await alerts(specialist)).some((r) => r.fullName === 'Cảnh Báo D')).toBe(false);
  });

  it('đã bổ nhiệm lại trong năm: theo bộ lọc đơn vị, chức vụ', async () => {
    const count = async (query: string) =>
      (await admin.get(`/api/dashboard/overview?${query}`).expect(200)).body.cards
        .reappointedThisYear as number;
    expect(await count(`unitId=${ids.faculty}&positionId=${ids.position}`)).toBeGreaterThan(0);
    expect(await count(`unitId=${ids.office}`)).toBe(0);
  });
});

describe('nhật ký hệ thống', () => {
  it('chỉ người có quyền xem nhật ký; lọc theo hành động, người dùng, ngày', async () => {
    await specialist.get('/api/audit-logs').expect(403);
    await manager.get('/api/audit-logs').expect(403);
    await outsider.post('/api/auth/logout'); // đăng xuất được ghi
    const failed = request(app).post('/api/auth/login').set('X-Requested-With', 'qlns');
    await failed.send({ username: 'chuyenvien', password: 'sai-mat-khau' }).expect(401);

    const all = (await admin.get('/api/audit-logs?pageSize=5').expect(200)).body;
    expect(all.total).toBeGreaterThan(5);
    expect(all.items).toHaveLength(5);
    // Mới nhất lên trên.
    expect(all.items[0].id).toBeGreaterThan(all.items[1].id);

    const logins = (await admin.get('/api/audit-logs?action=login_failed').expect(200)).body;
    expect(logins.total).toBeGreaterThan(0);
    expect(logins.items.every((i: { action: string }) => i.action === 'login_failed')).toBe(true);

    const today = todayIso();
    const todays = (await admin.get(`/api/audit-logs?from=${today}&to=${today}`).expect(200)).body;
    expect(todays.total).toBeGreaterThan(0);
    const past = (await admin.get('/api/audit-logs?from=2000-01-01&to=2000-01-02').expect(200))
      .body;
    expect(past.total).toBe(0);
    await admin.get('/api/audit-logs?from=abc').expect(400);

    const facets = (await admin.get('/api/audit-logs/facets').expect(200)).body;
    expect(facets.actions).toContain('login');
    expect(facets.resources).toContain('person');
  });

  it('không có API sửa, xoá nhật ký', async () => {
    await admin.delete('/api/audit-logs/1').expect(404);
    await admin.put('/api/audit-logs/1').send({}).expect(404);
  });

  it('dữ liệu nhạy cảm bị ẩn khi ghi; xuất Excel được ghi lại', async () => {
    const { audit } = await import('../../src/lib/audit.js');
    await audit(prisma, {
      userId: null,
      action: 'thu_an',
      resource: 'test',
      detail: { nationalId: '001099099999', password: 'bi-mat', ok: 'giu' },
    });
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: 'thu_an' } });
    expect(row.detail).toEqual({ nationalId: '[đã ẩn]', password: '[đã ẩn]', ok: 'giu' });

    const res = await admin
      .get('/api/audit-logs/export?action=thu_an')
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(res.body as ExcelJS.Buffer);
    const sheet = workbook.getWorksheet('Nhật ký')!;
    expect(sheet.rowCount).toBe(2);
    expect(String(sheet.getRow(2).getCell(7).value)).not.toContain('001099099999');
    const exported = await prisma.auditLog.findFirst({
      where: { resource: 'audit', action: 'export' },
    });
    expect(exported).not.toBeNull();
    await specialist.get('/api/audit-logs/export').expect(403);
  });
});

describe('quản lý quy hoạch theo nhiệm kỳ', () => {
  const tinyPdf = Buffer.from('%PDF-1.7\nquyết định phê duyệt quy hoạch');
  let termId = 0;
  let positionA = 0;
  let unitId = 0;
  const ids2: Record<string, number> = {};
  const person = async (nationalId: string, name: string) =>
    (
      await admin
        .post('/api/persons')
        .send({
          person: { nationalId, fullName: name, unitId, gender: 'MALE', dob: '1985-01-01' },
          appointment: {
            positionId: positionA,
            unitId,
            startDate: '2022-01-10',
            endDate: '2027-01-10',
            decisionNo: 'QĐ-X',
            decisionDate: '2022-01-05',
          },
        })
        .expect(201)
    ).body;
  const planningBody = (personId: number, extra: object = {}) => ({
    personId,
    positionId: positionA,
    unitId,
    termId,
    decisionNo: '9',
    decisionSymbol: 'QĐ-ĐU',
    decisionDate: '2026-01-02',
    ...extra,
  });
  const q = (extra = '') => `termId=${termId}&unitId=${unitId}${extra}`;

  beforeAll(async () => {
    unitId = (
      await prisma.unit.create({
        data: { name: 'Khoa Quy Hoạch', shortName: 'KQH', parentId: ids.school },
      })
    ).id;
    positionA = (await prisma.position.create({ data: { code: 'QH1', name: 'Trưởng ngành QH' } }))
      .id;
    termId = (
      await admin
        .post('/api/planning-terms')
        .send({ name: '2031-2036', fromYear: 2031, toYear: 2036, active: true })
        .expect(201)
    ).body.id;
    const a = await person('000000009871', 'Người Đang Giữ');
    const b = await person('000000000902', 'Người Kế Cận Một');
    ids2.holder = a.id;
    ids2.successor = b.id;
  });

  it('chức vụ có người giữ mà chưa ai được quy hoạch thì cảnh báo chưa có người kế cận', async () => {
    const blind = await loginAs('khong.quy.hoach');
    await blind.get(`/api/plannings/by-position?${q()}`).expect(403);
    await specialist.get(`/api/plannings/by-position?${q()}`).expect(200);
    const before = (await manager.get(`/api/plannings/by-position?${q()}`).expect(200)).body;
    const row = before.find((r: { positionId: number }) => r.positionId === positionA);
    expect(row.holders.length).toBe(2);
    expect(row.successors).toHaveLength(0);
    expect(row.gap).toBe(true);
    expect((await manager.get(`/api/plannings/summary?${q()}`).expect(200)).body.gaps).toBe(1);
  });

  it('thêm quy hoạch, hết cảnh báo; trùng bị chặn; trạng thái ảnh hưởng', async () => {
    const created = await admin
      .post('/api/plannings')
      .send(planningBody(ids2.successor!))
      .expect(201);
    ids2.planning = created.body.id;
    const pos = (await manager.get(`/api/plannings/by-position?${q()}`).expect(200)).body;
    expect(pos.find((r: { positionId: number }) => r.positionId === positionA).gap).toBe(false);
    await admin.post('/api/plannings').send(planningBody(ids2.successor!)).expect(409);
    // Đưa ra khỏi quy hoạch: lại thiếu người kế cận.
    await admin
      .post(`/api/plannings/${ids2.planning}/status`)
      .send({ status: 'REMOVED' })
      .expect(204);
    await manager
      .post(`/api/plannings/${ids2.planning}/status`)
      .send({ status: 'ADDED' })
      .expect(403);
    await admin.post(`/api/plannings/${ids2.planning}/status`).send({ status: 'SAI' }).expect(400);
    const summary = (await manager.get(`/api/plannings/summary?${q()}`).expect(200)).body;
    expect(summary.gaps).toBe(1);
    expect(summary.byStatus.find((s: { status: string }) => s.status === 'REMOVED').count).toBe(1);
    await admin
      .post(`/api/plannings/${ids2.planning}/status`)
      .send({ status: 'ADDED' })
      .expect(204);
    expect((await manager.get(`/api/plannings/summary?${q()}`).expect(200)).body.gaps).toBe(0);
  });

  it('xem theo người, lọc, gợi ý chuyển đã bổ nhiệm khi đang giữ đúng chức vụ', async () => {
    const list = (await manager.get(`/api/plannings/by-person?${q()}`).expect(200)).body;
    expect(list).toHaveLength(1);
    // Người được quy hoạch đang giữ đúng chức vụ, đơn vị đó nên có gợi ý.
    expect(list[0]).toMatchObject({
      fullName: 'Người Kế Cận Một',
      status: 'ADDED',
      appointedMatch: true,
    });
    expect(
      (await manager.get(`/api/plannings/by-person?${q('&status=PLANNED')}`).expect(200)).body,
    ).toHaveLength(0);
    expect(
      (await manager.get(`/api/plannings/by-person?${q('&q=Kế')}`).expect(200)).body,
    ).toHaveLength(1);
    await manager.get('/api/plannings/by-person?termId=abc').expect(400);
    await manager.get('/api/plannings/by-person?status=SAI').expect(400);
    // Người ngoài phạm vi đơn vị không thấy.
    // Đăng nhập lại: phiên của outsider đã đăng xuất ở phần kiểm thử nhật ký.
    const other = await loginAs('ngoai');
    expect((await other.get(`/api/plannings/by-person?${q()}`).expect(200)).body).toEqual([]);
  });

  it('file minh chứng quy hoạch: chỉ người có quyền quy hoạch', async () => {
    const url = `/api/plannings/${ids2.planning}/files`;
    await specialist.post(url).attach('files', tinyPdf, 'qd.pdf').expect(403);
    await manager.post(url).attach('files', tinyPdf, 'qd.pdf').expect(403);
    await admin.post(url).attach('files', tinyPdf, 'Quyết định phê duyệt.pdf').expect(201);
    const files = (await manager.get(url).expect(200)).body;
    expect(files).toHaveLength(1);
    const download = await manager.get(`/api/files/${files[0].id}`).buffer(true).expect(200);
    expect(Buffer.from(download.body).equals(tinyPdf)).toBe(true);
    await specialist.get(`/api/files/${files[0].id}`).expect(200);
    const blind = await loginAs('khong.quy.hoach');
    await blind.get(`/api/files/${files[0].id}`).expect(403);
    await manager.delete(`/api/files/${files[0].id}`).expect(403);
    const list = (await manager.get(`/api/plannings/by-person?${q()}`).expect(200)).body;
    expect(list[0].fileCount).toBe(1);
    await admin.delete(`/api/files/${files[0].id}`).expect(204);
  });

  it('nhập Excel: xem trước không ghi, báo lỗi từng dòng, nhập thật dòng hợp lệ', async () => {
    const third = await person('000000000903', 'Người Kế Cận Hai');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Quy hoạch');
    sheet.addRow(['CCCD', 'Chức vụ', 'Đơn vị', 'Nhiệm kỳ', 'Số', 'Ký hiệu', 'Ngày', 'Trạng thái']);
    sheet.addRow([
      '000000000903',
      'QH1',
      'KQH',
      '2031-2036',
      '21',
      'QĐ-ĐU',
      '05/03/2026',
      'Đang quy hoạch',
    ]);
    sheet.addRow(['000000000903', 'QH1', 'KQH', '2031-2036', '', '', '', '']); // trùng dòng 2 khi nhập thật
    sheet.addRow(['000000000999', 'QH1', 'KQH', '2031-2036', '', '', '', '']);
    sheet.addRow(['000000000902', 'KHONG-CO', 'KQH', '2031-2036', '', '', '', '']);
    sheet.addRow(['000000000902', 'QH1', 'KQH', '2031-2036', '', '', '31/02/2026', '']);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const preview = (
      await admin.post('/api/plannings/import').attach('files', buffer, 'qh.xlsx').expect(200)
    ).body;
    expect(preview).toMatchObject({ committed: false, created: 1, failed: 4 });
    expect(await prisma.planning.count({ where: { personId: third.id } })).toBe(0);
    const real = (
      await admin
        .post('/api/plannings/import?commit=true')
        .attach('files', buffer, 'qh.xlsx')
        .expect(200)
    ).body;
    // Dòng 3 cùng người, chức vụ, nhiệm kỳ với dòng 2 nên bị coi là trùng khi nhập thật.
    expect(real).toMatchObject({ committed: true, created: 1, failed: 4 });
    expect(real.rows[1].messages[0]).toContain('Đã có quy hoạch');
    const saved = await prisma.planning.findFirstOrThrow({ where: { personId: third.id } });
    expect(saved).toMatchObject({ decisionNo: '21', decisionSymbol: 'QĐ-ĐU', status: 'PLANNED' });
    await specialist.post('/api/plannings/import').attach('files', buffer, 'qh.xlsx').expect(403);
    await specialist.get('/api/plannings/import-template').expect(403);
    await admin.get('/api/plannings/import-template').expect(200);
  });

  it('xuất Excel và xem danh sách đều được ghi nhật ký; timeline hiện quy hoạch cho người được xem', async () => {
    const res = await manager
      .get(`/api/plannings/export?${q()}`)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(res.body as ExcelJS.Buffer);
    expect(workbook.getWorksheet('Theo người')!.rowCount).toBe(3);
    expect(workbook.getWorksheet('Theo chức vụ')!.rowCount).toBeGreaterThan(1);
    const blind = await loginAs('khong.quy.hoach');
    await blind.get(`/api/plannings/export?${q()}`).expect(403);
    const actions = await prisma.auditLog.findMany({
      where: { resource: 'planning' },
      select: { action: true },
    });
    const set = new Set(actions.map((a) => a.action));
    for (const action of ['view_list', 'view_summary', 'export', 'update_status', 'import']) {
      expect(set.has(action), action).toBe(true);
    }
    const withPlanning = (
      await manager.get(`/api/dashboard/timeline/${ids2.successor}`).expect(200)
    ).body;
    expect(withPlanning.plannings).toHaveLength(1);
    expect(withPlanning.plannings[0].unitName).toBeTruthy();
    const without = (await blind.get(`/api/dashboard/timeline/${ids2.successor}`).expect(200)).body;
    expect(without.plannings).toEqual([]);
  });

  it('job cảnh báo: thông báo chức vụ thiếu người kế cận cho người có quyền xem quy hoạch', async () => {
    // Nhiệm kỳ mặc định là nhiệm kỳ đang dùng chứa năm hiện tại.
    const current = await prisma.planningTerm.findFirstOrThrow({ where: { name: '2025-2030' } });
    const created = await admin
      .post('/api/plannings')
      .send(planningBody(ids2.successor!, { termId: current.id }))
      .expect(201);
    await admin
      .post(`/api/plannings/${created.body.id}/status`)
      .send({ status: 'REMOVED' })
      .expect(204);
    await admin.post('/api/dashboard/run-alert-job').expect(200);
    for (const viewer of [manager, specialist]) {
      const mine = (await viewer.get('/api/notifications').expect(200)).body.items;
      expect(
        mine.some(
          (n: { title: string }) =>
            n.title === 'Chưa có người kế cận: Trưởng ngành QH, Khoa Quy Hoạch',
        ),
      ).toBe(true);
    }
    const blind = await loginAs('khong.quy.hoach');
    const others = (await blind.get('/api/notifications').expect(200)).body.items;
    expect(others.some((n: { title: string }) => n.title.includes('Chưa có người kế cận'))).toBe(
      false,
    );
  });
});

describe('trạng thái lần bổ nhiệm', () => {
  it('mô tả dựng sẵn, nội dung tự nhập; đang giữ thì vẫn theo dõi', async () => {
    const body = personBody('000000009771', ids.faculty, 'Thử Trạng Thái');
    const created = await specialist.post('/api/persons').send(body).expect(201);
    const appointment = created.body.appointments[0];
    expect(appointment).toMatchObject({ status: 'ACTIVE', statusLabel: 'Đang giữ' });
    const url = `/api/persons/${created.body.id}/appointments/${appointment.id}`;
    const save = (extra: object) => specialist.put(url).send({ ...body.appointment, ...extra });
    const first = async (extra: object) =>
      (await save(extra).expect(200)).body.appointments[0] as Record<string, unknown>;

    expect(await first({ status: 'ACTIVE', statusDetail: 'CONTINUING' })).toMatchObject({
      status: 'ACTIVE',
      statusLabel: 'Tiếp tục thực hiện nhiệm vụ',
    });
    await save({ status: 'ACTIVE', statusDetail: 'OTHER', statusText: '  ' }).expect(400);
    expect(
      await first({ status: 'ENDED', statusDetail: 'OTHER', statusText: 'Nghỉ chờ hưu' }),
    ).toMatchObject({ status: 'ENDED', statusLabel: 'Nghỉ chờ hưu' });
    expect(await first({ status: 'ENDED', statusDetail: 'IN_PROCESS' })).toMatchObject({
      statusDetail: null,
      statusText: null,
      statusLabel: 'Đã kết thúc',
    });
    expect(await first({ status: 'ACTIVE' })).toMatchObject({ statusLabel: 'Đang giữ' });

    await prisma.case.create({ data: { appointmentId: appointment.id } });
    const detail = await specialist.get(`/api/persons/${created.body.id}`).expect(200);
    expect(detail.body.appointments[0].statusLabel).toBe('Đang thực hiện quy trình');
  });
});

describe('xoá hồ sơ và lần bổ nhiệm', () => {
  const create = async (nationalId: string, name: string) =>
    (
      await specialist
        .post('/api/persons')
        .send(personBody(nationalId, ids.faculty, name))
        .expect(201)
    ).body;

  it('xoá lần đang giữ thì lần trước trở lại đang giữ; file kèm theo bị ẩn', async () => {
    const person = await create('001080000090', 'Xoá Lần Bổ Nhiệm');
    const [first] = person.appointments;
    const added = (
      await specialist
        .post(`/api/persons/${person.id}/appointments`)
        .send({
          positionId: first.positionId,
          unitId: first.unitId,
          startDate: '2030-01-01',
          endDate: '2035-01-01',
          termYears: 5,
          decisionNo: 'QĐ-NHẦM',
          decisionDate: '2029-12-20',
        })
        .expect(201)
    ).body;
    const wrong = added.appointments.find((a: { status: string }) => a.status === 'ACTIVE');
    expect(wrong.id).not.toBe(first.id);
    const url = `/api/persons/${person.id}/appointments/${wrong.id}`;
    await manager.delete(url).expect(403);
    const impact = await specialist.get(`${url}/delete-preview`).expect(200);
    expect(impact.body).toMatchObject({ appointments: 1, cases: 0, plannings: 0 });
    // Không có quyền xem quy hoạch thì không cho biết số lượng.
    const blind = await loginAs('khong.quy.hoach');
    expect((await blind.get(`${url}/delete-preview`).expect(200)).body.plannings).toBeNull();
    await specialist.delete(url).expect(204);
    const after = await specialist.get(`/api/persons/${person.id}`).expect(200);
    expect(after.body.appointments).toMatchObject([{ id: first.id, status: 'ACTIVE' }]);
  });

  it('xoá hồ sơ rồi thêm lại cùng số CCCD', async () => {
    const pdf = Buffer.from('%PDF-1.7\nnội dung thử');
    const person = await create('001080000091', 'Nhập Nhầm');
    await specialist
      .post(`/api/persons/${person.id}/files`)
      .attach('files', pdf, 'minh-chung.pdf')
      .expect(201);
    const files = (await specialist.get(`/api/persons/${person.id}/files`).expect(200)).body;
    // Người ngoài đơn vị phụ trách không xoá được (không thấy hồ sơ).
    const away = await admin
      .post('/api/persons')
      .send(personBody('001080000092', ids.other, 'Ngoài Phạm Vi'))
      .expect(201);
    await specialist.delete(`/api/persons/${away.body.id}`).expect(404);
    await specialist.delete(`/api/persons/${person.id}`).expect(204);
    await specialist.get(`/api/persons/${person.id}`).expect(404);
    await specialist.get(`/api/files/${files[0].id}`).expect(404);
    const list = await specialist.get('/api/persons?q=001080000091&group=leaders').expect(200);
    expect(list.body.total).toBe(0);

    const again = await create('001080000091', 'Nhập Lại Cho Đúng');
    expect(again).toMatchObject({ id: person.id, fullName: 'Nhập Lại Cho Đúng' });
    expect(again.appointments).toHaveLength(1);
    expect((await specialist.get(`/api/persons/${again.id}/files`).expect(200)).body).toEqual([]);
    const logged = await prisma.auditLog.findFirst({
      where: { action: 'delete', resource: 'person', resourceId: String(person.id) },
    });
    expect(logged).not.toBeNull();
  });
});

describe('danh sách người giữ chức vụ', () => {
  it('xếp theo thời hạn gần hết trước, giữ đúng thứ tự khi phân trang', async () => {
    const url = '/api/persons?group=leaders';
    const first = (await manager.get(`${url}&pageSize=3&page=1`).expect(200)).body;
    const second = (await manager.get(`${url}&pageSize=3&page=2`).expect(200)).body;
    const ends = [...first.items, ...second.items].map(
      (p: { positions: { endDate: string }[] }) => p.positions[0]!.endDate,
    );
    expect(ends.length).toBeGreaterThan(3);
    expect(ends).toEqual([...ends].sort());
  });
});

describe('email cảnh báo thời hạn bổ nhiệm', () => {
  let deps: Parameters<typeof processQueue>[0];
  const setBlock = (autoEnabled: boolean, resendBlockMinutes: number, autoFrequency = 'DAILY') =>
    admin
      .put('/api/email-reports/settings')
      .send({ autoEnabled, autoFrequency, resendBlockMinutes })
      .expect(200);

  beforeAll(async () => {
    deps = { prisma, mailer: fakeMailer, appUrl: 'https://qlns.example.test' };
    await specialist
      .post('/api/persons')
      .send(personBody('001090000001', ids.faculty, 'Sắp Hết Nhiệm Kỳ'))
      .expect(201);
  });

  it('xem trước: người nhận là Lãnh đạo trong phạm vi, có số liệu cảnh báo; Lãnh đạo không gửi được', async () => {
    const res = await specialist.get('/api/email-reports/preview').expect(200);
    expect(res.body.mailerReady).toBe(true);
    expect(res.body.recipients.map((r: { email: string }) => r.email)).toContain(
      'quanly@example.test',
    );
    expect(res.body.data.alerts.length).toBeGreaterThan(0);
    // Bước vừa hoàn thành: ghi ai tick, chỉ trong 7 ngày và trong phạm vi đơn vị.
    const { recentSteps, cards, newSteps } = res.body.data;
    expect(recentSteps.length).toBeGreaterThan(0);
    expect(recentSteps[0]).toMatchObject({ step: expect.stringMatching(/^Bước \d: ./) });
    expect(recentSteps[0].doneBy).toBeTruthy();
    expect(cards.newInProgress).toBe(0);
    expect(newSteps).toHaveLength(7);
    const step = await prisma.caseStep.findFirstOrThrow({
      where: { status: 'COMPLETED', case: { deletedAt: null } },
      orderBy: [{ doneAt: 'desc' }, { id: 'desc' }],
    });
    await prisma.caseStep.update({
      where: { id: step.id },
      data: { doneAt: new Date(Date.now() - 8 * 86_400_000) },
    });
    const later = await specialist.get('/api/email-reports/preview').expect(200);
    expect(later.body.data.recentSteps).toHaveLength(recentSteps.length - 1);
    await prisma.caseStep.update({ where: { id: step.id }, data: { doneAt: step.doneAt } });
    await manager.get('/api/email-reports/preview').expect(403);
    await manager
      .post('/api/email-reports')
      .send({ recipientIds: [1] })
      .expect(403);
  });

  it('gửi: xếp hàng, gửi kèm Excel, ghi lịch sử, chặn gửi lặp và người nhận ngoài danh sách', async () => {
    mail.sent.length = 0;
    const preview = (await specialist.get('/api/email-reports/preview').expect(200)).body;
    const to = preview.recipients.map((r: { id: number }) => r.id);
    await specialist
      .post('/api/email-reports')
      .send({ recipientIds: [specialistId] })
      .expect(400);
    await specialist
      .post('/api/email-reports')
      .send({ recipientIds: to, note: 'Nhờ anh chị xem giúp' })
      .expect(201);
    await specialist.post('/api/email-reports').send({ recipientIds: to }).expect(409);

    // Request đã kích hoạt việc gửi nền; đợi đến khi xong.
    for (let i = 0; i < 50; i++) {
      await processQueue(deps);
      const last = await prisma.emailLog.findFirst({ orderBy: { id: 'desc' } });
      if (last?.status === 'SENT') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const history = (await manager.get('/api/email-reports').expect(200)).body;
    expect(history[0]).toMatchObject({ status: 'SENT', auto: false, attempts: 1 });
    expect(history[0].alertCount).toBeGreaterThan(0);
    expect(mail.sent).toHaveLength(1);
    const message = mail.sent[0]!;
    expect(message.to).toContain('quanly@example.test');
    expect(message.subject).toContain('Cảnh báo thời hạn bổ nhiệm');
    expect(message.html).toContain('Nhờ anh chị xem giúp');
    expect(message.html).toContain('Sắp Hết Nhiệm Kỳ');
    expect(message.html).toContain('Bước hoàn thành trong 7 ngày qua');
    expect(message.html).toContain('Đang bổ nhiệm mới');
    expect(message.html).not.toMatch(/quá hạn/i);
    expect(message.attachments?.[0]?.filename).toMatch(/\.xlsx$/);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(message.attachments![0]!.content as never);
    expect(book.getWorksheet('Cảnh báo')!.rowCount).toBeGreaterThan(1);
    expect(book.getWorksheet('Bước vừa hoàn thành')!.rowCount).toBeGreaterThan(1);
    // Thư lưu trước khi có các mục mới vẫn dựng lại được.
    const legacy = structuredClone(preview.data);
    delete legacy.recentSteps;
    delete legacy.newSteps;
    delete legacy.cards.newInProgress;
    delete legacy.cards.newThisYear;
    const { html } = renderReportHtml(legacy, { senderName: 'x' });
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('Bước hoàn thành trong');
    expect((await buildReportExcel(legacy)).length).toBeGreaterThan(0);
  });

  it('lỗi gửi: hẹn thử lại rồi gửi được; quá số lần thì thất bại', async () => {
    await setBlock(false, 0);
    const to = (await specialist.get('/api/email-reports/preview').expect(200)).body.recipients.map(
      (r: { id: number }) => r.id,
    );
    mail.sent.length = 0;
    mail.failNext = true;
    const [id] = (
      await specialist.post('/api/email-reports').send({ recipientIds: to }).expect(201)
    ).body.ids as [number];
    // Lần gửi ngay trong request có thể chưa chạy xong: đợi hàng đợi rảnh rồi xét.
    await new Promise((r) => setTimeout(r, 300));
    await processQueue(deps);
    let log = await prisma.emailLog.findUniqueOrThrow({ where: { id } });
    expect(log).toMatchObject({ status: 'QUEUED', attempts: 1, error: 'SMTP từ chối' });
    await processQueue(deps, new Date(Date.now() + 3 * 60_000));
    log = await prisma.emailLog.findUniqueOrThrow({ where: { id } });
    expect(log).toMatchObject({ status: 'SENT', attempts: 2, error: null });

    await prisma.emailLog.update({
      where: { id },
      data: { status: 'QUEUED', attempts: 2, nextAttemptAt: null, sentAt: null },
    });
    mail.failNext = true;
    await processQueue(deps);
    expect(await prisma.emailLog.findUniqueOrThrow({ where: { id } }).then((l) => l.status)).toBe(
      'FAILED',
    );
  });

  it('tự động: mỗi Lãnh đạo một thư mỗi ngày, chỉ khi bật; thứ Hai nếu chọn hằng tuần', async () => {
    await setBlock(false, 5);
    expect(await enqueueAutoReports(prisma, '2026-12-09')).toBe(0);
    await setBlock(true, 5);
    expect(await enqueueAutoReports(prisma, '2026-12-09')).toBe(1);
    expect(await enqueueAutoReports(prisma, '2026-12-09')).toBe(0);
    const auto = (await manager.get('/api/email-reports').expect(200)).body.find(
      (l: { auto: boolean }) => l.auto,
    );
    expect(auto.recipients).toHaveLength(1);
    expect(auto.subject).toContain('[Tự động]');
    await setBlock(true, 5, 'WEEKLY');
    expect(await enqueueAutoReports(prisma, '2026-12-10')).toBe(0);
    expect(await enqueueAutoReports(prisma, '2026-12-14')).toBe(1);
    await setBlock(false, 5);
  });

  it('cấu hình và gửi thử chỉ dành cho quản trị', async () => {
    await specialist.get('/api/email-reports/settings').expect(403);
    await specialist.post('/api/email-reports/test').expect(403);
    mail.sent.length = 0;
    const res = await admin.post('/api/email-reports/test').expect(200);
    expect(res.body.to).toBeTruthy();
    expect(mail.sent).toHaveLength(1);
    mail.failNext = true;
    const failed = await admin.post('/api/email-reports/test').expect(502);
    expect(failed.body.error.message).toContain('SMTP từ chối');
  });
});

describe('bổ nhiệm mới', () => {
  it('mở, chạy 7 bước, tạo chức vụ mới, kết thúc chức vụ được chọn và mở lại được', async () => {
    const res = await specialist
      .post('/api/persons')
      .send(personBody('555000111222', ids.faculty, 'Người Bổ Nhiệm Mới'))
      .expect(201);
    const personId = res.body.id as number;
    const oldId = res.body.appointments[0].id as number;
    const position = await prisma.position.create({ data: { code: 'MOI', name: 'Chức vụ mới' } });
    const target = { personId, positionId: position.id, unitId: ids.faculty };

    // Đang giữ đúng chức vụ thì bị chặn; thiếu quy hoạch thì phải ghi lý do.
    const held = await specialist
      .post('/api/reappointments/new/check')
      .send({ ...target, positionId: ids.position })
      .expect(200);
    expect(held.body.blockers).toHaveLength(1);
    await specialist.post('/api/reappointments/new').send(target).expect(409);
    await manager
      .post('/api/reappointments/new')
      .send({ ...target, note: 'x' })
      .expect(403);
    const opened = await specialist
      .post('/api/reappointments/new')
      .send({ ...target, note: 'Chưa quy hoạch' })
      .expect(201);
    const draftId = opened.body.appointmentId as number;
    await specialist
      .post('/api/reappointments/new')
      .send({ ...target, note: 'x' })
      .expect(409);

    // Lần dự kiến không hiện trong hồ sơ, danh sách đang giữ, timeline.
    const person = await specialist.get(`/api/persons/${personId}`).expect(200);
    expect(person.body.appointments).toHaveLength(1);
    const holding = await specialist.get('/api/reappointments?q=555000111222').expect(200);
    expect(holding.body.total).toBe(1);
    const timeline = await specialist.get(`/api/dashboard/persons/${personId}/timeline`);
    if (timeline.status === 200) expect(timeline.body.items).toHaveLength(1);
    const listed = await specialist.get('/api/reappointments/new?q=555000111222').expect(200);
    expect(listed.body.total).toBe(1);

    const dashboard = async () =>
      (
        await specialist
          .get(`/api/dashboard/overview?unitId=${ids.faculty}&positionId=${position.id}`)
          .expect(200)
      ).body;
    const newRows = async (kind: string) =>
      (
        await specialist
          .get(`/api/dashboard/list?kind=${kind}&positionId=${position.id}`)
          .expect(200)
      ).body;
    const opening = await dashboard();
    expect(opening.cards).toMatchObject({ total: 0, newInProgress: 1, newThisYear: 0 });
    expect(opening.byNewSteps).toHaveLength(7);
    expect(opening.byNewSteps[0]).toEqual({ label: 'Bước 1', count: 1 });
    expect(await newRows('newInProgress')).toMatchObject([
      { fullName: 'Người Bổ Nhiệm Mới', endDate: null, process: { type: 'NEW' } },
    ]);

    const url = `/api/reappointments/appointments/${draftId}`;
    let detail = (await specialist.get(url).expect(200)).body;
    expect(detail.caseType).toBe('NEW');
    expect(detail.holdings).toHaveLength(1);
    expect(detail.current.steps.map((s: { stepNo: number }) => s.stepNo)).toEqual([
      2, 3, 4, 5, 6, 7, 8,
    ]);
    const caseId = detail.current.id as number;
    expect(detail.current.steps[6].warnings.join(' ')).toContain('1, 2, 3, 4, 5, 6.');

    await prisma.appointment.update({
      where: { id: oldId },
      data: { statusDetail: 'OTHER', statusText: 'Chờ sắp xếp' },
    });
    const decision = {
      number: 'QĐ-9',
      symbol: 'QĐ-ĐHĐN',
      date: '2026-06-01',
      termYears: 5,
      endDate: '2031-06-01',
      appointConfirm: true,
      note: 'Bổ sung sau',
    };
    await specialist
      .post(`/api/reappointments/cases/${caseId}/complete`)
      .send({ ...decision, endIds: [oldId] })
      .expect(204);
    const after = (await specialist.get(`/api/persons/${personId}`)).body.appointments;
    const byId = (id: number) => after.find((a: { id: number }) => a.id === id);
    expect(byId(draftId)).toMatchObject({ status: 'ACTIVE', startDate: '2026-06-01' });
    expect(byId(oldId)).toMatchObject({ status: 'ENDED', endDate: '2026-06-01' });
    // Bổ nhiệm mới không được tính vào số đã bổ nhiệm lại trong năm.
    const cards = async (query: string) =>
      (await specialist.get(`/api/dashboard/overview?${query}`).expect(200)).body.cards;
    expect(await cards(`positionId=${position.id}`)).toMatchObject({
      reappointedThisYear: 0,
      newInProgress: 0,
      newThisYear: 1,
    });
    expect((await newRows('newCompleted'))[0].detail).toBe(
      'Quyết định QĐ-9/QĐ-ĐHĐN ngày 01/06/2026',
    );

    // Chỉ quản trị viên mở lại bước quyết định; dữ liệu trở về như trước.
    const reopen = `/api/reappointments/cases/${caseId}/steps/8/reopen`;
    await manager.post(reopen).send({ reason: 'Sai quyết định' }).expect(403);
    await admin.post(reopen).send({ reason: 'Sai quyết định' }).expect(204);
    detail = (await specialist.get(url).expect(200)).body;
    expect(detail.caseType).toBe('NEW');
    const reverted = (await specialist.get(`/api/persons/${personId}`)).body.appointments;
    expect(reverted).toHaveLength(1);
    expect(reverted[0]).toMatchObject({
      id: oldId,
      status: 'ACTIVE',
      endDate: '2027-01-10',
      statusDetail: 'OTHER',
      statusText: 'Chờ sắp xếp',
    });

    // Hoàn thành lại mà không kết thúc chức vụ cũ: chức vụ cũ thành kiêm nhiệm.
    await specialist
      .post(`/api/reappointments/cases/${caseId}/complete`)
      .send(decision)
      .expect(204);
    const both = (await specialist.get(`/api/persons/${personId}`)).body.appointments;
    expect(both).toHaveLength(2);
    expect(both.find((a: { id: number }) => a.id === oldId)).toMatchObject({
      status: 'ACTIVE',
      concurrent: true,
    });
    const history = await prisma.positionHistory.count({
      where: { personId, deletedAt: null },
    });
    expect(history).toBe(2);
  });
});
