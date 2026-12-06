import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import ExcelJS from 'exceljs';
import PizZip from 'pizzip';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createPrismaClient } from '../../src/lib/prisma.js';
import { makeDocx, textOf } from '../helpers/office.js';
import { testDatabaseUrl } from './database.js';

const PASSWORD = 'MatKhauTest123';
const prisma = createPrismaClient(testDatabaseUrl());
let storageDir: string;
let app: ReturnType<typeof createApp>;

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

beforeAll(async () => {
  storageDir = await mkdtemp(join(tmpdir(), 'qlns-'));
  app = createApp({
    pingDatabase: async () => {},
    context: {
      prisma,
      storageDir,
      cookieSecure: false,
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
  await prisma.user.update({ where: { username: 'admin' }, data: { mustChangePassword: false } });

  admin = await loginAs('admin');
  manager = await loginAs('quanly');
  specialist = await loginAs('chuyenvien');
  outsider = await loginAs('ngoai');
});

afterAll(async () => {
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

  async function fill(rows: string[][]) {
    const template = await binary(specialist, '/api/persons/import-template').expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(template.body);
    for (const row of rows) workbook.getWorksheet('Hồ sơ')!.addRow(row);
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

  it('xuất danh sách giữ số 0 đầu CCCD và đúng phạm vi', async () => {
    const res = await binary(specialist, '/api/persons/export?q=001080000001').expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(res.body);
    expect(workbook.getWorksheet('Hồ sơ')!.getRow(2).getCell(1).value).toBe('001080000001');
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
    expect(res.body.rows[1].messages[0]).toContain('Xếp loại năm hiện tại');
    const saved = await prisma.person.findUniqueOrThrow({
      where: { nationalId: '001080000003' },
      include: { ratings: { orderBy: { year: 'asc' } } },
    });
    expect(saved).toMatchObject({ jobCode: 'V.07.01.02', jobTitle: 'Giảng viên cao cấp (hạng I)' });
    expect(saved.ratings.map((r) => [r.year, r.rating])).toEqual([
      [year - 2, 'HTXSNV'],
      [year - 1, 'HTTNV'],
    ]);
    const out = await binary(specialist, '/api/persons/export?q=001080000003').expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(out.body);
    const cells = workbook.getWorksheet('Hồ sơ')!.getRow(2);
    expect([17, 18, 19, 20, 21].map((i) => cells.getCell(i).text)).toEqual([
      'V.07.01.02',
      'Giảng viên cao cấp (hạng I)',
      'HTXSNV',
      'HTTNV',
      '',
    ]);
  });

  it('nhật ký không chứa số CCCD', async () => {
    const logs = await prisma.auditLog.findMany({ select: { detail: true } });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain('001080000001');
  });
});

describe('mẫu và văn bản', () => {
  const cv01 = readFileSync(
    fileURLToPath(new URL('../../../../samples/CV01.docx', import.meta.url)),
  );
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
      trinh_do: 'PGS.TS.',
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
      xep_loai_nam_2: 'Hoàn thành nhiệm vụ',
      xep_loai_nam_1: 'Hoàn thành tốt nhiệm vụ',
      xep_loai_nam_hien_tai: 'Hoàn thành xuất sắc nhiệm vụ',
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

    const paused = await newAppointment('000000000504');
    await specialist
      .post(`/api/reappointments/appointments/${paused}/suspensions`)
      .send({ reasonType: 'MATERNITY', reason: 'Nghỉ sinh', fromDate: '2020-01-01' })
      .expect(201);
    const res = await specialist.post(`/api/reappointments/appointments/${paused}/open`).send({});
    expect(res.body.error.message).toContain('tạm hoãn');

    const unknown = await newAppointment('000000000505', { retirementDate: null });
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

  it('không tick khi thiếu minh chứng; bước sau khoá', async () => {
    const res = await complete(1, { confirm: true, note: 'x' });
    expect(res.body.error.code).toBe('NO_EVIDENCE');
    expect((await upload(2)).status).toBe(409);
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
    // Đã hoàn thành thì khoá sửa và xoá minh chứng.
    expect((await upload(1)).status).toBe(409);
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
      unlocked: false,
    });
    expect(body.current.steps[2].output).toMatchObject({ number: 'VB-3', symbol: 'KH-TCHC' });
    expect((await upload(4)).status).toBe(409);
    await complete(1).expect(204);
    await specialist.post(url(2, 'reviewed')).expect(204);
    await specialist.post(url(3, 'reviewed')).expect(204);
    body = await detail();
    expect(body.current.currentStep).toBe(4);
  });

  it('bước 4 hoàn thành thì dừng ở bước 5 (chưa xây dựng); nhật ký đầy đủ', async () => {
    await input(4, 'AGREE').expect(204);
    await upload(4);
    await issue(4).expect(204);
    await complete(4).expect(204);
    expect((await detail()).current.currentStep).toBe(5);
    expect((await upload(5)).status).toBe(409);
    const actions = await prisma.auditLog.findMany({
      where: { resource: 'case', resourceId: String(caseId) },
      select: { action: true },
    });
    expect(new Set(actions.map((a) => a.action))).toEqual(
      new Set([
        'open',
        'step_input',
        'step_issue',
        'step_complete',
        'step_reopen',
        'step_reviewed',
        'suspend',
        'resume',
      ]),
    );
  });
});
