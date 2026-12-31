import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

async function postJson(path: string, body: unknown, token?: string) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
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

async function login(email: string, password: string) {
  return postJson('/auth/login', { email, password });
}

async function createUser(
  email: string,
  role: string,
  password = 'Test@12345',
) {
  const roleRow = await runSql(`SELECT id FROM roles WHERE name = $1 LIMIT 1`, [
    role,
  ]);
  const bcrypt = await import('bcrypt');
  const hash = await bcrypt.hash(password, 4);
  const existing = await runSql(
    `SELECT id FROM users WHERE email = $1 LIMIT 1`,
    [email],
  );
  if (existing[0]) return String(existing[0]['id']);
  const rows = await runSql(
    `INSERT INTO users (email, password_hash, role_id, is_active)
     VALUES ($1, $2, $3::uuid, TRUE) RETURNING id`,
    [email, hash, String(roleRow[0]['id'])],
  );
  return String(rows[0]['id']);
}

function extractOtp(emailText: string): string | null {
  const m = emailText.match(/verification code is:\s*(\d{6})/i);
  return m ? m[1] : null;
}

const createdUserIds = new Set<string>();

async function resetDb(): Promise<void> {
  await runSql(`DELETE FROM password_reset_tokens`);
  await runSql(`DELETE FROM password_reset_otps`);
  await runSql(`DELETE FROM allocations`);
  await runSql(`DELETE FROM students`);
  await runSql(`DELETE FROM supervisor_building_assignments`);
  await runSql(`DELETE FROM proctor_building_assignments`);
  await runSql(`UPDATE beds SET status = 'AVAILABLE'`);
  await runSql(`TRUNCATE audit_logs CASCADE`);
  for (const id of createdUserIds) {
    await runSql(`DELETE FROM users WHERE id = $1::uuid`, [id]);
  }
  createdUserIds.clear();
  // Remove any leftover accounts created by previous interrupted runs.
  await runSql(
    `DELETE FROM users
     WHERE email IN ('student@woldia.edu.et', 'lock@woldia.edu.et',
                     'expired@woldia.edu.et', 'badcreds@woldia.edu.et',
                     'roles@woldia.edu.et', 'sup-auth@dorm.edu', 'gate@woldia.edu.et')`,
  );
}

describe('student auth lifecycle (admin credentials → first login → OTP reset)', () => {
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
    // Capture Brevo payloads instead of calling the real API in tests.
    const mail = app.get(MailService);
    const originalSend = mail.sendTransactional.bind(mail);
    mail.sendTransactional = async (params) => {
      captured.push({
        to: params.to,
        subject: params.subject,
        htmlContent: params.htmlContent,
        textContent: params.textContent,
      });
      return { messageId: 'test' };
    };
    void originalSend;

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
    await resetDb();
  });

  async function registerStudent(
    studentId = 'WU-2026-001',
    email = 'student@woldia.edu.et',
  ) {
    const admin = await login('admin@dorm.edu', 'Admin@12345');
    expect(admin.status).toBe(201);
    const adminToken = String(admin.body['accessToken']);
    const res = await postJson(
      '/students',
      {
        studentId,
        fullName: 'Test Student',
        email,
        department: 'CS',
        yearOfStudy: 2,
        gender: 'MALE',
      },
      adminToken,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const userId = String(res.body['user_id']);
    createdUserIds.add(userId);
    return { res, adminToken, userId };
  }

  it('complete workflow: admin creates account → first login forces change → OTP reset → new login', async () => {
    // 1. Admin registers student; account auto-created with email + studentId password
    const { res, userId } = await registerStudent(
      'WU-2026-001',
      'student@woldia.edu.et',
    );
    expect(res.body['accountCreated']).toBe(true);
    const loginInfo = res.body['login'] as Record<string, unknown>;
    expect(loginInfo['email']).toBe('student@woldia.edu.et');
    expect(loginInfo['mustChangePassword']).toBe(true);

    const userRow = await runSql(
      `SELECT email, must_change_password, length(password_hash) AS hash_len FROM users WHERE id = $1::uuid`,
      [userId],
    );
    expect(userRow[0]['must_change_password']).toBe(true);
    expect(String(userRow[0]['email'])).toBe('student@woldia.edu.et');
    expect(Number(userRow[0]['hash_len'])).toBeGreaterThan(20);

    // 2. Student logs in with email + Student ID as initial password
    const firstLogin = await login('student@woldia.edu.et', 'WU-2026-001');
    expect([200, 201]).toContain(firstLogin.status);
    expect(firstLogin.body['mustChangePassword']).toBe(true);
    const firstToken = String(firstLogin.body['accessToken']);
    expect(firstToken).toBeTruthy();

    // 3. mustChangePassword is surfaced by /auth/me
    const me = await fetch(`${base}/auth/me`, {
      headers: { Authorization: `Bearer ${firstToken}` },
    });
    const meBody = (await me.json()) as Record<string, unknown>;
    expect(me.status).toBe(200);
    expect(meBody['mustChangePassword']).toBe(true);

    // 4. Change password (wrong current rejected; mismatched confirm rejected)
    const badCurrent = await postJson(
      '/auth/change-password',
      {
        currentPassword: 'wrong-pass',
        newPassword: 'NewPass@123',
        confirmPassword: 'NewPass@123',
      },
      firstToken,
    );
    expect(badCurrent.status).toBe(401);

    const mismatch = await postJson(
      '/auth/change-password',
      {
        currentPassword: 'WU-2026-001',
        newPassword: 'NewPass@123',
        confirmPassword: 'NewPass@124',
      },
      firstToken,
    );
    expect(mismatch.status).toBe(400);

    const weak = await postJson(
      '/auth/change-password',
      {
        currentPassword: 'WU-2026-001',
        newPassword: 'weak',
        confirmPassword: 'weak',
      },
      firstToken,
    );
    expect(weak.status).toBe(400);

    const changed = await postJson(
      '/auth/change-password',
      {
        currentPassword: 'WU-2026-001',
        newPassword: 'NewPass@123',
        confirmPassword: 'NewPass@123',
      },
      firstToken,
    );
    expect([200, 201]).toContain(changed.status);
    expect(changed.body['mustChangePassword']).toBe(false);

    // Old pre-change access token is invalidated
    const staleMe = await fetch(`${base}/auth/me`, {
      headers: { Authorization: `Bearer ${firstToken}` },
    });
    expect(staleMe.status).toBe(401);

    // 5. Login with new password: mustChangePassword false, dashboard access ok
    const secondLogin = await login('student@woldia.edu.et', 'NewPass@123');
    expect([200, 201]).toContain(secondLogin.status);
    expect(secondLogin.body['mustChangePassword']).toBe(false);
    const token2 = String(secondLogin.body['accessToken']);
    const me2 = await fetch(`${base}/auth/me`, {
      headers: { Authorization: `Bearer ${token2}` },
    });
    const me2Body = (await me2.json()) as Record<string, unknown>;
    expect(me2Body['mustChangePassword']).toBe(false);
    expect(me2Body['role']).toBe('STUDENT');

    // 6. Forgot password: generic response, OTP email captured
    captured = [];
    const forgot = await postJson('/auth/forgot-password', {
      email: 'student@woldia.edu.et',
    });
    expect([200, 201]).toContain(forgot.status);
    expect(String(forgot.body['message'])).toContain('verification code');
    expect(captured.length).toBe(1);
    expect(captured[0].to).toBe('student@woldia.edu.et');
    expect(captured[0].htmlContent).toContain('Woldia University');
    const otp = extractOtp(captured[0].textContent);
    expect(otp).toMatch(/^\d{6}$/);

    // Unknown email gets the same generic response and sends no email
    const forgotUnknown = await postJson('/auth/forgot-password', {
      email: 'nobody@woldia.edu.et',
    });
    expect([200, 201]).toContain(forgotUnknown.status);
    expect(String(forgotUnknown.body['message'])).toBe(
      String(forgot.body['message']),
    );
    expect(captured.length).toBe(1);

    // 7. Resend cooldown (60s) blocks immediate resend
    const resendEarly = await postJson('/auth/resend-reset-otp', {
      email: 'student@woldia.edu.et',
    });
    expect(resendEarly.status).toBe(429);
    expect(Number(resendEarly.body['retryAfter'])).toBeGreaterThan(0);

    // 8. Wrong OTP rejected, tracks attempts
    const wrongOtp = await postJson('/auth/verify-reset-otp', {
      email: 'student@woldia.edu.et',
      otp: otp === '000000' ? '111111' : '000000',
    });
    expect(wrongOtp.status).toBe(400);

    // 9. Verify correct OTP → single-use reset token
    const verified = await postJson('/auth/verify-reset-otp', {
      email: 'student@woldia.edu.et',
      otp,
    });
    expect([200, 201], JSON.stringify(verified.body)).toContain(
      verified.status,
    );
    expect(verified.body['verified']).toBe(true);
    const resetToken = String(verified.body['resetToken']);
    expect(resetToken.length).toBeGreaterThanOrEqual(32);

    // Reused OTP rejected
    const reused = await postJson('/auth/verify-reset-otp', {
      email: 'student@woldia.edu.et',
      otp,
    });
    expect(reused.status).toBe(400);

    // 10. Reset password with new password + confirmation
    const weakReset = await postJson('/auth/reset-password', {
      token: resetToken,
      password: 'newpassword',
      confirmPassword: 'newpassword',
    });
    expect(weakReset.status).toBe(400);

    const mismatchReset = await postJson('/auth/reset-password', {
      token: resetToken,
      password: 'ResetPass@456',
      confirmPassword: 'ResetPass@457',
    });
    expect(mismatchReset.status).toBe(400);

    const reset = await postJson('/auth/reset-password', {
      token: resetToken,
      password: 'ResetPass@456',
      confirmPassword: 'ResetPass@456',
    });
    expect([200, 201], JSON.stringify(reset.body)).toContain(reset.status);
    expect(reset.body['reset']).toBe(true);

    // Reset token is single-use
    const reuseToken = await postJson('/auth/reset-password', {
      token: resetToken,
      password: 'ResetPass@789',
      confirmPassword: 'ResetPass@789',
    });
    expect(reuseToken.status).toBe(401);

    // Existing session (refresh token + access token) invalidated
    const refreshStale = await postJson('/auth/refresh', {
      refreshToken: String(secondLogin.body['refreshToken']),
    });
    expect(refreshStale.status).toBe(401);
    const accessStale = await fetch(`${base}/auth/me`, {
      headers: { Authorization: `Bearer ${token2}` },
    });
    expect(accessStale.status).toBe(401);

    // 11. Login with the new password works; old passwords do not
    const finalLogin = await login('student@woldia.edu.et', 'ResetPass@456');
    expect([200, 201], JSON.stringify(finalLogin.body)).toContain(
      finalLogin.status,
    );
    expect(finalLogin.body['mustChangePassword']).toBe(false);

    const oldPasswordLogin = await login(
      'student@woldia.edu.et',
      'NewPass@123',
    );
    expect(oldPasswordLogin.status).toBe(401);
  });

  it('locks OTP after 5 failed attempts', async () => {
    await registerStudent('WU-2026-002', 'lock@woldia.edu.et');
    captured = [];
    await postJson('/auth/forgot-password', { email: 'lock@woldia.edu.et' });
    const otp = extractOtp(captured[0].textContent)!;
    const wrong = otp === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) {
      const r = await postJson('/auth/verify-reset-otp', {
        email: 'lock@woldia.edu.et',
        otp: wrong,
      });
      expect(r.status).toBe(400);
    }
    const fifth = await postJson('/auth/verify-reset-otp', {
      email: 'lock@woldia.edu.et',
      otp: wrong,
    });
    expect(fifth.status).toBe(429);
    // Even the correct OTP is now rejected
    const locked = await postJson('/auth/verify-reset-otp', {
      email: 'lock@woldia.edu.et',
      otp,
    });
    expect([400, 429]).toContain(locked.status);
  });

  it('rejects expired OTP and invalidates previous OTP on resend', async () => {
    const { userId } = await registerStudent(
      'WU-2026-003',
      'expired@woldia.edu.et',
    );

    // Expired OTP is rejected
    const otp = '123456';
    const bcrypt = await import('bcrypt');
    const hash = await bcrypt.hash(otp, 4);
    await runSql(
      `INSERT INTO password_reset_otps (user_id, otp_hash, expires_at, attempts, max_attempts)
       VALUES ($1::uuid, $2, NOW() - INTERVAL '1 minute', 0, 5)`,
      [userId, hash],
    );
    const expired = await postJson('/auth/verify-reset-otp', {
      email: 'expired@woldia.edu.et',
      otp,
    });
    expect(expired.status).toBe(400);

    // Invalidated (superseded) OTP is rejected
    const firstOtp = '654321';
    await runSql(
      `INSERT INTO password_reset_otps (user_id, otp_hash, expires_at, attempts, max_attempts, invalidated_at)
       VALUES ($1::uuid, $2, NOW() + INTERVAL '5 minutes', 0, 5, NOW())`,
      [userId, await bcrypt.hash(firstOtp, 4)],
    );
    const invalidated = await postJson('/auth/verify-reset-otp', {
      email: 'expired@woldia.edu.et',
      otp: firstOtp,
    });
    expect(invalidated.status).toBe(400);
  });

  it('rejects invalid credentials and non-student self-service reset', async () => {
    await registerStudent('WU-2026-004', 'badcreds@woldia.edu.et');
    const wrongPass = await login('badcreds@woldia.edu.et', 'WrongPass@123');
    expect(wrongPass.status).toBe(401);
    const unknown = await login('ghost@woldia.edu.et', 'whatever');
    expect(unknown.status).toBe(401);

    // Admin account is not eligible for student OTP self-service
    captured = [];
    const forgotAdmin = await postJson('/auth/forgot-password', {
      email: 'admin@dorm.edu',
    });
    expect([200, 201]).toContain(forgotAdmin.status);
    expect(captured.length).toBe(0);

    // Invalid 6-digit format validation
    const badFormat = await postJson('/auth/verify-reset-otp', {
      email: 'badcreds@woldia.edu.et',
      otp: '12ab56',
    });
    expect(badFormat.status).toBe(400);
  });

  it('blocks protected APIs while mustChangePassword is pending (server-side gate)', async () => {
    const { res } = await registerStudent('WU-2026-006', 'gate@woldia.edu.et');
    expect(res.body['accountCreated']).toBe(true);
    const first = await login('gate@woldia.edu.et', 'WU-2026-006');
    expect(first.body['mustChangePassword']).toBe(true);
    const pendingToken = String(first.body['accessToken']);

    // Dashboard-style route is blocked until the password is changed.
    const blocked = await fetch(`${base}/leaves`, {
      headers: { Authorization: `Bearer ${pendingToken}` },
    });
    expect(blocked.status).toBe(403);
    const blockedBody = (await blocked.json()) as Record<string, unknown>;
    expect(String(blockedBody['message'])).toContain(
      'Password change is required',
    );

    // Profile and change-password remain reachable.
    const me = await fetch(`${base}/auth/me`, {
      headers: { Authorization: `Bearer ${pendingToken}` },
    });
    expect(me.status).toBe(200);

    const changed = await postJson(
      '/auth/change-password',
      {
        currentPassword: 'WU-2026-006',
        newPassword: 'StrongPass@9',
        confirmPassword: 'StrongPass@9',
      },
      pendingToken,
    );
    expect([200, 201]).toContain(changed.status);
    const newToken = String(changed.body['accessToken']);
    const allowed = await fetch(`${base}/leaves`, {
      headers: { Authorization: `Bearer ${newToken}` },
    });
    expect(allowed.status).toBe(200);
  });

  it('rejects change-password for non-clients and prevents admin/other-role account creation', async () => {
    const { res } = await registerStudent('WU-2026-005', 'roles@woldia.edu.et');
    const studentToken = String(
      (await login('roles@woldia.edu.et', 'WU-2026-005')).body['accessToken'],
    );

    // A student cannot create students
    const studentCreate = await postJson(
      '/students',
      {
        studentId: 'WU-FORBIDDEN',
        fullName: 'Nope',
        email: 'nope@woldia.edu.et',
        department: 'CS',
        yearOfStudy: 1,
      },
      studentToken,
    );
    expect([401, 403]).toContain(studentCreate.status);

    // Supervisor cannot create students (admin-only provisioning)
    await createUser('sup-auth@dorm.edu', 'SUPERVISOR');
    const sup = await login('sup-auth@dorm.edu', 'Test@12345');
    const supCreate = await postJson(
      '/students',
      {
        studentId: 'WU-FORBIDDEN-2',
        fullName: 'Nope',
        email: 'nope2@woldia.edu.et',
        department: 'CS',
        yearOfStudy: 1,
      },
      String(sup.body['accessToken']),
    );
    expect([401, 403]).toContain(supCreate.status);

    // Admin cannot use student change-password endpoint
    const admin = await login('admin@dorm.edu', 'Admin@12345');
    const adminChange = await postJson(
      '/auth/change-password',
      {
        currentPassword: 'x',
        newPassword: 'NewPass@123',
        confirmPassword: 'NewPass@123',
      },
      String(admin.body['accessToken']),
    );
    expect([401, 403]).toContain(adminChange.status);

    // Student record was created with linked user account
    expect(res.body['accountCreated']).toBe(true);
  });
});
