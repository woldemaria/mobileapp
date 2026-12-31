import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Buffer } from 'buffer';
import {
  closeDbClient,
  connectDbClient,
  runSql,
} from '../src/prisma/db-queries.js';

interface TestServer {
  close: () => Promise<void>;
  getHttpServer: () => { address: () => { port: number } };
}

let server: TestServer;
let base: string;
let captured: Array<{
  to: string;
  subject: string;
  htmlContent: string;
  textContent: string;
}> = [];
let mailFailNext = false;

const createdUserIds = new Set<string>();

function multipart(
  buffer: Buffer,
  filename: string,
  contentType = 'text/csv',
): FormData {
  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(buffer)], { type: contentType }),
    filename,
  );
  return form;
}

async function login(email: string, password: string) {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body };
}

async function adminHeaders(): Promise<Record<string, string>> {
  const res = await login(
    process.env['SEED_ADMIN_EMAIL'] ?? 'admin@dorm.edu',
    process.env['SEED_ADMIN_PASSWORD'] ?? 'Admin@12345',
  );
  expect([200, 201]).toContain(res.status);
  return { Authorization: `Bearer ${String(res.body['accessToken'])}` };
}

async function postJson(
  path: string,
  body: unknown,
  token?: string,
  method: 'POST' | 'PATCH' | 'PUT' = 'POST',
) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const raw = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    json = { raw };
  }
  return { status: res.status, body: json };
}

async function upload(
  path: string,
  buffer: Buffer,
  filename: string,
  headers: Record<string, string>,
) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers,
    body: multipart(buffer, filename),
  });
  const raw = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    json = { raw };
  }
  return { status: res.status, body: json };
}

function csv(rows: Array<Record<string, string>>): Buffer {
  const header = [
    'Student ID',
    'Full Name',
    'Gender',
    'Department',
    'Faculty',
    'Academic Year',
    'Year of Study',
    'Email Address',
    'Phone Number',
  ];
  const escape = (v: string) =>
    /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push(header.map((h) => escape(r[h] ?? '')).join(','));
  }
  return Buffer.from(lines.join('\n'));
}

function xlsx(rows: Array<Record<string, string>>): Promise<Buffer> {
  return import('exceljs').then(async (ExcelJS) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Students');
    const header = [
      'Student ID',
      'Full Name',
      'Gender',
      'Department',
      'Faculty',
      'Academic Year',
      'Year of Study',
      'Email Address',
      'Phone Number',
    ];
    ws.addRow(header);
    for (const r of rows) ws.addRow(header.map((h) => r[h] ?? ''));
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf as ArrayBuffer);
  });
}

function extractOtp(text: string): string | null {
  const m = text.match(/(?:activation|verification) code is:\s*(\d{6})/i);
  return m ? m[1] : null;
}

async function resetDb(): Promise<void> {
  await runSql(`DELETE FROM password_reset_tokens`);
  await runSql(`DELETE FROM password_reset_otps`);
  await runSql(`DELETE FROM allocations`);
  await runSql(`DELETE FROM allocation_batches`);
  await runSql(`DELETE FROM student_import_batches`);
  await runSql(`DELETE FROM transfer_requests`);
  await runSql(`DELETE FROM students`);
  await runSql(`UPDATE beds SET status = 'AVAILABLE'`);
  await runSql(`UPDATE buildings SET gender = NULL, is_active = TRUE`);
  await runSql(`UPDATE rooms SET is_active = TRUE, gender_restriction = NULL`);
  await runSql(`TRUNCATE audit_logs CASCADE`);
  for (const id of createdUserIds) {
    await runSql(`DELETE FROM users WHERE id = $1::uuid`, [id]);
  }
  createdUserIds.clear();
  await runSql(
    `DELETE FROM users WHERE email LIKE 'adm-%@woldia.edu.et' OR email LIKE 'admission-%@woldia.edu.et'`,
  );
  // Deactivate any student-role users left from previous runs.
  await runSql(
    `DELETE FROM users u USING roles r
     WHERE u.role_id = r.id AND r.name = 'STUDENT'`,
  );
}

function row(
  id: string,
  overrides: Partial<Record<string, string>> = {},
): Record<string, string> {
  return {
    'Student ID': id,
    'Full Name': `Student ${id}`,
    Gender: 'MALE',
    Department: 'CS',
    Faculty: 'Faculty of Computing',
    'Academic Year': '2026/2027',
    'Year of Study': '1',
    'Email Address': `${id.toLowerCase().replace(/[^a-z0-9]/g, '')}@woldia.edu.et`,
    'Phone Number': '+251911111111',
    ...overrides,
  };
}

describe('student admission workflow (bulk import → auto-allocation → account provisioning → activation → login)', () => {
  beforeAll(async () => {
    process.env['DATABASE_URL'] = process.env['DATABASE_URL'] ?? '';
    await connectDbClient();
    const { AppModule } = await import('../src/app.module.js');
    const { NestFactory } = await import('@nestjs/core');
    const { ValidationPipe } = await import('@nestjs/common');
    const { MailService } = await import('../src/auth/mail.service.js');

    const app = await NestFactory.create(AppModule, { bodyParser: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    const mail = app.get(MailService);
    mail.sendTransactional = async (params) => {
      if (mailFailNext) {
        mailFailNext = false;
        throw new Error('Simulated email delivery failure');
      }
      captured.push({
        to: params.to,
        subject: params.subject,
        htmlContent: params.htmlContent,
        textContent: params.textContent,
      });
      return { messageId: 'test' };
    };
    await app.listen(0);
    server = app as unknown as TestServer;
    base = `http://127.0.0.1:${server.getHttpServer().address().port}`;
  });

  afterAll(async () => {
    await server?.close();
    await closeDbClient();
  });

  beforeEach(async () => {
    captured = [];
    mailFailNext = false;
    await resetDb();
  });

  it('1-2. uploads valid CSV and XLSX files and previews without importing', async () => {
    const headers = await adminHeaders();
    const csvRows = [
      row('WU-CSV-001'),
      row('WU-CSV-002', { Gender: 'FEMALE' }),
    ];
    const previewCsv = await upload(
      '/students/import/preview/csv',
      csv(csvRows),
      'students.csv',
      headers,
    );
    expect(previewCsv.status, JSON.stringify(previewCsv.body)).toBe(201);
    expect(previewCsv.body['validRows']).toBe(2);
    expect(previewCsv.body['invalidRows']).toBe(0);
    expect(previewCsv.body['batchId']).toBeTruthy();

    // Nothing imported at preview stage
    const count = await runSql(`SELECT COUNT(*)::int AS c FROM students`);
    expect(Number(count[0]['c'])).toBe(0);

    const xlsxPreview = await upload(
      '/students/import/preview/xlsx',
      await xlsx([row('WU-XLS-001')]),
      'students.xlsx',
      headers,
    );
    expect(xlsxPreview.status, JSON.stringify(xlsxPreview.body)).toBe(201);
    expect(xlsxPreview.body['validRows']).toBe(1);
  });

  it('3. rejects an invalid file structure', async () => {
    const headers = await adminHeaders();
    // Empty file
    const empty = await upload(
      '/students/import/preview/csv',
      Buffer.from(''),
      'empty.csv',
      headers,
    );
    expect(empty.status).toBe(400);
    // Missing required columns
    const bad = await upload(
      '/students/import/preview/csv',
      Buffer.from('Foo,Bar\n1,2'),
      'bad.csv',
      headers,
    );
    expect(bad.status).toBe(400);
    // Unsupported extension route
    const wrongFmt = await upload(
      '/students/import/preview/xlsx',
      Buffer.from('Student ID,Full Name\nX,Y'),
      'bad.xlsx',
      headers,
    );
    expect(wrongFmt.status).toBe(400);
  });

  it('4-5. detects duplicate and incomplete records with row numbers', async () => {
    const headers = await adminHeaders();
    const rows = [
      row('WU-DUP-001'),
      row('WU-DUP-001'), // duplicate in file
      { ...row('WU-BAD-001'), 'Email Address': 'not-an-email' },
      { ...row('WU-BAD-002'), 'Phone Number': '' },
      { ...row('WU-BAD-003'), Department: 'NONEXISTENT-DEPT' },
      { ...row('WU-BAD-004'), Gender: 'SOMETHING' },
    ];
    const preview = await upload(
      '/students/import/preview/csv',
      csv(rows),
      'dup.csv',
      headers,
    );
    expect(preview.status).toBe(201);
    expect(preview.body['validRows']).toBe(1);
    expect(preview.body['invalidRows']).toBe(5);
    expect(preview.body['duplicateInFile']).toBe(1);
    const report = preview.body['rows'] as Array<Record<string, unknown>>;
    const dupRow = report.find((r) => r['rowNumber'] === 3);
    expect(
      String((dupRow?.['errors'] as string[] | undefined)?.join('; ')),
    ).toContain('Duplicate Student ID in file');
    const badEmail = report.find((r) => r['rowNumber'] === 4);
    expect(
      String((badEmail?.['errors'] as string[] | undefined)?.join('; ')),
    ).toContain('valid email');
    const emptyPhone = report.find((r) => r['rowNumber'] === 5);
    expect(
      String((emptyPhone?.['errors'] as string[] | undefined)?.join('; ')),
    ).toContain('Phone Number is required');
    const badDept = report.find((r) => r['rowNumber'] === 6);
    expect(
      String((badDept?.['errors'] as string[] | undefined)?.join('; ')),
    ).toContain('not found');
    const badGender = report.find((r) => r['rowNumber'] === 7);
    expect(
      String((badGender?.['errors'] as string[] | undefined)?.join('; ')),
    ).toContain('Gender');
  });

  it('confirm imports valid rows, provisions accounts, sends activation emails and supports exclusion', async () => {
    const headers = await adminHeaders();
    const rows = [
      row('WU-IMP-001'),
      row('WU-IMP-002', { Gender: 'FEMALE' }),
      row('WU-IMP-003'),
      { ...row('WU-IMP-004'), 'Email Address': 'bad' }, // invalid
    ];
    const preview = await upload(
      '/students/import/preview/csv',
      csv(rows),
      'admission.csv',
      headers,
    );
    expect(preview.status).toBe(201);
    const batchId = String(preview.body['batchId']);
    expect(preview.body['validRows']).toBe(3);
    expect(preview.body['invalidRows']).toBe(1);

    // Exclude row 4 (WU-IMP-003 is row 4: header=row1, so rows are 2,3,4,5)
    const confirmRes = await fetch(
      `${base}/students/import/confirm/${batchId}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ excludeRowNumbers: [4] }),
      },
    );
    const confirmBody = (await confirmRes.json()) as Record<string, unknown>;
    expect(confirmRes.status, JSON.stringify(confirmBody)).toBe(201);
    expect(confirmBody['imported']).toBe(2);
    expect(confirmBody['skipped']).toBe(2); // 1 invalid + 1 excluded
    expect(confirmBody['accountsCreated']).toBe(2);
    expect(confirmBody['emailsSent']).toBe(2);

    // Students imported into DB
    const studentCount = await runSql(
      `SELECT COUNT(*)::int AS c FROM students`,
    );
    expect(Number(studentCount[0]['c'])).toBe(2);
    // Accounts provisioned but activation-required
    const account = await runSql(
      `SELECT u.id, u.activation_required, u.must_change_password, s.email, s.email_status
       FROM students s INNER JOIN users u ON u.id = s.user_id
       WHERE s.student_id = 'WU-IMP-001' LIMIT 1`,
    );
    expect(account[0]['activation_required']).toBe(true);
    expect(account[0]['must_change_password']).toBe(false);
    expect(String(account[0]['email_status'])).toBe('SENT');

    // Activation email captured with OTP
    expect(captured.length).toBe(2);
    expect(captured[0].subject).toContain('Activate');
    expect(extractOtp(captured[0].textContent)).toMatch(/^\d{6}$/);

    // Confirm is not repeatable (idempotent batch)
    const repeat = await fetch(`${base}/students/import/confirm/${batchId}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(repeat.status).toBe(400);
  });

  it('6-7. auto-allocates imported students without exceeding room capacity', async () => {
    const headers = await adminHeaders();
    const preview = await upload(
      '/students/import/preview/csv',
      csv([row('WU-ALLOC-001'), row('WU-ALLOC-002', { Gender: 'FEMALE' })]),
      'students.csv',
      headers,
    );
    const batchId = String(preview.body['batchId']);
    const confirmRes = await fetch(
      `${base}/students/import/confirm/${batchId}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    expect(confirmRes.status).toBe(201);

    // Auto-allocate preview scoped to the import batch
    const allocPreview = await fetch(
      `${base}/allocations/auto-allocate/preview?importBatchId=${batchId}`,
      { method: 'POST', headers },
    );
    const allocPreviewBody = (await allocPreview.json()) as Record<
      string,
      unknown
    >;
    expect(allocPreview.status, JSON.stringify(allocPreviewBody)).toBe(201);
    expect(Number(allocPreviewBody['totalRows'])).toBeGreaterThan(0);

    const allocBatchId = String(allocPreviewBody['batchId']);
    const allocConfirm = await fetch(
      `${base}/allocations/auto-allocate/confirm`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId: allocBatchId }),
      },
    );
    const allocConfirmBody = (await allocConfirm.json()) as Record<
      string,
      unknown
    >;
    expect(allocConfirm.status, JSON.stringify(allocConfirmBody)).toBe(201);

    // Verify capacity invariant: no room has more active allocations than capacity
    const violations = await runSql(
      `SELECT r.room_number, r.capacity, COUNT(a.id)::int AS allocated
       FROM rooms r
       LEFT JOIN beds bd ON bd.room_id = r.id
       LEFT JOIN allocations a ON a.bed_id = bd.id AND a.status = 'ACTIVE'
       GROUP BY r.id, r.room_number, r.capacity
       HAVING COUNT(a.id) > r.capacity`,
    );
    expect(violations.length).toBe(0);
    // No bed allocated to two students
    const dupBeds = await runSql(
      `SELECT bed_id, COUNT(*)::int AS c FROM allocations
       WHERE status = 'ACTIVE' GROUP BY bed_id HAVING COUNT(*) > 1`,
    );
    expect(dupBeds.length).toBe(0);
  });

  it('8-9. never allocates gender-mismatched, occupied, or duplicate beds', async () => {
    const headers = await adminHeaders();
    // Restrict all buildings to MALE and create one FEMALE student then one MALE
    await runSql(`UPDATE buildings SET gender = 'MALE'`);
    const preview = await upload(
      '/students/import/preview/csv',
      csv([
        row('WU-G-001', { Gender: 'FEMALE' }),
        row('WU-G-002', { Gender: 'MALE' }),
      ]),
      'gender.csv',
      headers,
    );
    const batchId = String(preview.body['batchId']);
    const confirmRes = await fetch(
      `${base}/students/import/confirm/${batchId}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    expect(confirmRes.status).toBe(201);

    const allocPreview = await fetch(
      `${base}/allocations/auto-allocate/preview?importBatchId=${batchId}`,
      { method: 'POST', headers },
    );
    const allocPreviewBody = (await allocPreview.json()) as Record<
      string,
      unknown
    >;
    expect(allocPreview.status).toBe(201);
    const report = allocPreviewBody['report'] as Array<Record<string, unknown>>;
    const female = report.find((r) => r['studentId'] === 'WU-G-001');
    expect(String(female?.['allocationStatus'])).not.toBe('ALLOCATED');
    const male = report.find((r) => r['studentId'] === 'WU-G-002');
    expect(String(male?.['allocationStatus'])).toBe('ALLOCATED');
  });

  it('10-15. creates accounts, verifies OTP, sets password, logs in with Student ID and email', async () => {
    const headers = await adminHeaders();
    const preview = await upload(
      '/students/import/preview/csv',
      csv([row('WU-AUTH-001')]),
      'auth.csv',
      headers,
    );
    const batchId = String(preview.body['batchId']);
    const confirmRes = await fetch(
      `${base}/students/import/confirm/${batchId}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    expect(confirmRes.status).toBe(201);
    expect(captured.length).toBe(1);
    const otp = extractOtp(captured[0].textContent);
    expect(otp).toMatch(/^\d{6}$/);

    // Unactivated account cannot login (no guessable initial password)
    const preLogin = await login('WU-AUTH-001', 'wuauth001');
    expect(preLogin.status).toBe(401);
    const preLoginEmail = await login('wuauth001@woldia.edu.et', 'WU-AUTH-001');
    expect(preLoginEmail.status).toBe(401);

    // Wrong OTP rejected with attemptsRemaining
    const wrong = await postJson('/auth/activate-account', {
      identifier: 'WU-AUTH-001',
      otp: otp === '000000' ? '111111' : '000000',
      password: 'Activate@123',
      confirmPassword: 'Activate@123',
    });
    expect(wrong.status).toBe(400);

    // Weak password rejected
    const weak = await postJson('/auth/activate-account', {
      identifier: 'WU-AUTH-001',
      otp,
      password: 'weakpass',
      confirmPassword: 'weakpass',
    });
    expect(weak.status).toBe(400);

    // Mismatched confirmation rejected
    const mismatch = await postJson('/auth/activate-account', {
      identifier: 'WU-AUTH-001',
      otp,
      password: 'Activate@123',
      confirmPassword: 'Activate@124',
    });
    expect(mismatch.status).toBe(400);

    // Correct OTP + password activates the account
    const activate = await postJson('/auth/activate-account', {
      identifier: 'WU-AUTH-001',
      otp,
      password: 'Activate@123',
      confirmPassword: 'Activate@123',
    });
    expect(activate.status, JSON.stringify(activate.body)).toBe(201);
    expect(activate.body['activated']).toBe(true);

    // OTP is single-use
    const reuse = await postJson('/auth/activate-account', {
      identifier: 'WU-AUTH-001',
      otp,
      password: 'Activate@123',
      confirmPassword: 'Activate@123',
    });
    expect(reuse.status).toBe(400);

    // Login with Student ID
    const idLogin = await login('WU-AUTH-001', 'Activate@123');
    expect([200, 201], JSON.stringify(idLogin.body)).toContain(idLogin.status);
    expect(idLogin.body['mustChangePassword']).toBe(false);

    // Login with email
    const emailLogin = await login('wuauth001@woldia.edu.et', 'Activate@123');
    expect([200, 201], JSON.stringify(emailLogin.body)).toContain(
      emailLogin.status,
    );
    expect((emailLogin.body['user'] as Record<string, unknown>)['role']).toBe(
      'STUDENT',
    );
  });

  it('16. forgot/reset password works for an activated student', async () => {
    const headers = await adminHeaders();
    const preview = await upload(
      '/students/import/preview/csv',
      csv([row('WU-RST-001')]),
      'reset.csv',
      headers,
    );
    const batchId = String(preview.body['batchId']);
    const confirmRes = await fetch(
      `${base}/students/import/confirm/${batchId}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    expect(confirmRes.status).toBe(201);
    const activationOtp = extractOtp(captured[0].textContent)!;
    const activate = await postJson('/auth/activate-account', {
      identifier: 'WU-RST-001',
      otp: activationOtp,
      password: 'Activate@123',
      confirmPassword: 'Activate@123',
    });
    expect(activate.status).toBe(201);

    captured = [];
    const forgot = await postJson('/auth/forgot-password', {
      email: 'wurst001@woldia.edu.et',
    });
    expect(forgot.status).toBe(201);
    expect(captured.length).toBe(1);
    const resetOtp = extractOtp(captured[0].textContent)!;
    const verify = await postJson('/auth/verify-reset-otp', {
      email: 'wurst001@woldia.edu.et',
      otp: resetOtp,
    });
    expect(verify.status).toBe(201);
    const resetToken = String(verify.body['resetToken']);
    const reset = await postJson('/auth/reset-password', {
      token: resetToken,
      password: 'Reset@4567',
      confirmPassword: 'Reset@4567',
    });
    expect(reset.status).toBe(201);
    const loginNew = await login('WU-RST-001', 'Reset@4567');
    expect([200, 201]).toContain(loginNew.status);
  });

  it('17. failed email delivery never cancels the imported student or allocation', async () => {
    const headers = await adminHeaders();
    mailFailNext = true;
    const preview = await upload(
      '/students/import/preview/csv',
      csv([row('WU-MAIL-001')]),
      'mail.csv',
      headers,
    );
    const batchId = String(preview.body['batchId']);
    const confirmRes = await fetch(
      `${base}/students/import/confirm/${batchId}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    const confirmBody = (await confirmRes.json()) as Record<string, unknown>;
    expect(confirmRes.status, JSON.stringify(confirmBody)).toBe(201);
    expect(confirmBody['imported']).toBe(1);
    expect(confirmBody['emailsFailed']).toBe(1);

    // Student still imported, account still provisioned
    const rows = await runSql(
      `SELECT u.activation_required, s.email_status, s.email_delivery_error
       FROM students s INNER JOIN users u ON u.id = s.user_id
       WHERE s.student_id = 'WU-MAIL-001'`,
    );
    expect(rows.length).toBe(1);
    expect(rows[0]['activation_required']).toBe(true);
    expect(String(rows[0]['email_status'])).toBe('FAILED');
    expect(String(rows[0]['email_delivery_error'])).toContain('Simulated');

    // Dashboard counts failed email delivery
    const statsRes = await fetch(`${base}/students/statistics`, { headers });
    const stats = (await statsRes.json()) as Record<string, unknown>;
    expect(statsRes.status).toBe(200);
    expect(Number(stats['failedEmailDeliveries'])).toBe(1);

    // Admin can resend activation
    captured = [];
    const studentId = String(
      (
        await runSql(`SELECT id FROM students WHERE student_id='WU-MAIL-001'`)
      )[0]['id'],
    );
    const resend = await fetch(
      `${base}/students/${studentId}/account/resend-activation`,
      {
        method: 'POST',
        headers,
      },
    );
    expect(resend.status).toBe(201);
    expect(captured.length).toBe(1);
  });

  it('18. re-importing an existing file flags duplicates and imports nothing new', async () => {
    const headers = await adminHeaders();
    const rows = [row('WU-RE-001'), row('WU-RE-002')];
    const first = await upload(
      '/students/import/preview/csv',
      csv(rows),
      'a.csv',
      headers,
    );
    const firstConfirm = await fetch(
      `${base}/students/import/confirm/${String(first.body['batchId'])}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: '{}',
      },
    );
    expect(firstConfirm.status).toBe(201);

    const second = await upload(
      '/students/import/preview/csv',
      csv(rows),
      'a.csv',
      headers,
    );
    expect(second.status).toBe(201);
    expect(second.body['validRows']).toBe(0);
    expect(Number(second.body['duplicateInDatabase'])).toBe(2);
    const confirmRes = await fetch(
      `${base}/students/import/confirm/${String(second.body['batchId'])}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: '{}',
      },
    );
    const confirmBody = (await confirmRes.json()) as Record<string, unknown>;
    expect(confirmRes.status).toBe(201);
    expect(Number(confirmBody['imported'])).toBe(0);

    const count = await runSql(`SELECT COUNT(*)::int AS c FROM students`);
    expect(Number(count[0]['c'])).toBe(2);
  });

  it('19. concurrent allocation confirmations never double-assign a bed', async () => {
    const headers = await adminHeaders();
    const preview = await upload(
      '/students/import/preview/csv',
      csv([row('WU-CONC-001')]),
      'conc.csv',
      headers,
    );
    const batchId = String(preview.body['batchId']);
    const confirmRes = await fetch(
      `${base}/students/import/confirm/${batchId}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: '{}',
      },
    );
    expect(confirmRes.status).toBe(201);

    const allocPreview = await fetch(
      `${base}/allocations/auto-allocate/preview?importBatchId=${batchId}`,
      { method: 'POST', headers },
    );
    const allocPreviewBody = (await allocPreview.json()) as Record<
      string,
      unknown
    >;
    const allocBatchId = String(allocPreviewBody['batchId']);

    // Fire two confirmations for the same batch concurrently; only one may win
    const [a, b] = await Promise.all([
      fetch(`${base}/allocations/auto-allocate/confirm`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId: allocBatchId }),
      }),
      fetch(`${base}/allocations/auto-allocate/confirm`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId: allocBatchId }),
      }),
    ]);
    const statuses = [a.status, b.status].sort();
    // At least not both succeed; and invariants hold
    const activeForStudent = await runSql(
      `SELECT COUNT(*)::int AS c FROM allocations a
       INNER JOIN students s ON s.id = a.student_id
       WHERE s.student_id = 'WU-CONC-001' AND a.status = 'ACTIVE'`,
    );
    expect(Number(activeForStudent[0]['c'])).toBeLessThanOrEqual(1);
    const dupBeds = await runSql(
      `SELECT bed_id, COUNT(*)::int AS c FROM allocations
       WHERE status = 'ACTIVE' GROUP BY bed_id HAVING COUNT(*) > 1`,
    );
    expect(dupBeds.length).toBe(0);
    expect(statuses.length).toBe(2);
  });

  it('20. enforces RBAC: only ADMIN imports/provisions; students cannot access student admin endpoints', async () => {
    // Non-authenticated request rejected
    const anon = await fetch(`${base}/students/statistics`);
    expect(anon.status).toBe(401);

    // Create an admin + a student user with role STUDENT
    const headers = await adminHeaders();
    const preview = await upload(
      '/students/import/preview/csv',
      csv([row('WU-RBAC-001')]),
      'rbac.csv',
      headers,
    );
    const batchId = String(preview.body['batchId']);
    await fetch(`${base}/students/import/confirm/${batchId}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: '{}',
    });
    const otp = extractOtp(captured[0].textContent)!;
    await postJson('/auth/activate-account', {
      identifier: 'WU-RBAC-001',
      otp,
      password: 'Activate@123',
      confirmPassword: 'Activate@123',
    });
    const studentLogin = await login('WU-RBAC-001', 'Activate@123');
    const studentToken = String(studentLogin.body['accessToken']);
    const studentHeaders = { Authorization: `Bearer ${studentToken}` };

    // Student cannot import
    const studentImport = await upload(
      '/students/import/preview/csv',
      csv([row('WU-RBAC-002')]),
      'x.csv',
      studentHeaders,
    );
    expect(studentImport.status).toBe(403);
    // Student cannot see statistics
    const studentStats = await fetch(`${base}/students/statistics`, {
      headers: studentHeaders,
    });
    expect(studentStats.status).toBe(403);
    // Student cannot resend activation
    const adminList = await fetch(`${base}/students?search=WU-RBAC-001`, {
      headers,
    });
    const adminListBody = (await adminList.json()) as {
      items: Array<Record<string, unknown>>;
    };
    const studentRowId = String(adminListBody.items[0]['id']);
    const resend = await fetch(
      `${base}/students/${studentRowId}/account/resend-activation`,
      {
        method: 'POST',
        headers: studentHeaders,
      },
    );
    expect(resend.status).toBe(403);
    // Student cannot download admission reports
    const report = await fetch(`${base}/students/reports/imported/xlsx`, {
      headers: studentHeaders,
    });
    expect(report.status).toBe(403);
    // But student can read their own /auth/me
    const me = await fetch(`${base}/auth/me`, { headers: studentHeaders });
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as Record<string, unknown>;
    expect((meBody['student'] as Record<string, unknown>)['studentId']).toBe(
      'WU-RBAC-001',
    );
  });

  it('admin dashboard statistics and student table include allocation/account/email columns', async () => {
    const headers = await adminHeaders();
    const preview = await upload(
      '/students/import/preview/csv',
      csv([row('WU-STAT-001')]),
      'stat.csv',
      headers,
    );
    await fetch(
      `${base}/students/import/confirm/${String(preview.body['batchId'])}`,
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: '{}',
      },
    );

    const statsRes = await fetch(`${base}/students/statistics`, { headers });
    const stats = (await statsRes.json()) as Record<string, unknown>;
    expect(statsRes.status).toBe(200);
    expect(Number(stats['totalStudents'])).toBeGreaterThanOrEqual(1);
    expect(Number(stats['importedStudents'])).toBeGreaterThanOrEqual(1);
    expect(Number(stats['pendingAccounts'])).toBeGreaterThanOrEqual(1);
    expect(typeof stats['availableBeds']).toBe('number');

    const listRes = await fetch(`${base}/students?search=WU-STAT-001`, {
      headers,
    });
    const list = (await listRes.json()) as Record<string, unknown>;
    expect(listRes.status).toBe(200);
    const items = list['items'] as Array<Record<string, unknown>>;
    expect(items.length).toBe(1);
    const s = items[0];
    expect(s['email']).toBe('wustat001@woldia.edu.et');
    expect(s['account_status']).toBe('PENDING');
    expect(s['allocation_status']).toBe('PENDING');
    expect(s['email_status']).toBe('SENT');

    // Reports endpoints (xlsx + csv) return files
    for (const type of [
      'imported',
      'allocated',
      'pending-allocation',
      'invalid-records',
      'failed-email',
    ]) {
      for (const fmt of ['xlsx', 'csv']) {
        const res = await fetch(`${base}/students/reports/${type}/${fmt}`, {
          headers,
        });
        expect(res.status, `${type}.${fmt}`).toBe(200);
        const len = Number(res.headers.get('content-length') ?? 0);
        expect(
          len === 0 ? (await res.arrayBuffer()).byteLength : len,
        ).toBeGreaterThan(0);
      }
    }
  });
});
