import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const ROLE_EMAILS = {
  DIRECTOR: 'rd-director@dorm.edu',
  SUPERVISOR: 'rd-supervisor@dorm.edu',
  ATTENDANCE_OFFICER: 'rd-officer@dorm.edu',
} as const;

async function ensureRoleUser(role: keyof typeof ROLE_EMAILS) {
  const bcrypt = await import('bcrypt');
  const hash = await bcrypt.hash('Role@12345', 4);
  await runSql(`DELETE FROM users WHERE email = $1`, [ROLE_EMAILS[role]]);
  await runSql(
    `INSERT INTO users (email, password_hash, role_id, is_active, must_change_password)
     SELECT $1, $2, id, TRUE, FALSE FROM roles WHERE name = $3`,
    [ROLE_EMAILS[role], hash, role],
  );
}

async function login(email: string, password: string) {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

async function get(path: string, token: string) {
  const res = await fetch(`${base}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return {
    status: res.status,
    body: (await res.json().catch(() => ({}))) as Record<string, unknown>,
  };
}

describe('role-based dashboard & role login (DIRECTOR, SUPERVISOR, ATTENDANCE_OFFICER)', () => {
  beforeAll(async () => {
    process.env['DATABASE_URL'] = process.env['DATABASE_URL'] ?? '';
    await connectDbClient();
    const { AppModule } = await import('../src/app.module.js');
    const { NestFactory } = await import('@nestjs/core');
    const app = await NestFactory.create(AppModule, { bodyParser: true });
    await app.listen(0);
    server = app as unknown as TestServer;
    base = `http://127.0.0.1:${server.getHttpServer().address().port}`;
    await ensureRoleUser('DIRECTOR');
    await ensureRoleUser('SUPERVISOR');
    await ensureRoleUser('ATTENDANCE_OFFICER');
  });

  afterAll(async () => {
    for (const email of Object.values(ROLE_EMAILS)) {
      await runSql(`DELETE FROM users WHERE email = $1`, [email]);
    }
    await server?.close();
    await closeDbClient();
  });

  it('DIRECTOR can log in (was rejected before) and gets a role-scoped dashboard', async () => {
    const res = await login(ROLE_EMAILS.DIRECTOR, 'Role@12345');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const token = String(res.body['accessToken']);
    expect(token.length).toBeGreaterThan(20);
    expect((res.body['user'] as Record<string, unknown>)['role']).toBe(
      'DIRECTOR',
    );

    const dash = await get('/dashboard/role', token);
    expect(dash.status, JSON.stringify(dash.body)).toBe(200);
    expect(dash.body['role']).toBe('DIRECTOR');
    expect(Array.isArray(dash.body['kpis'])).toBe(true);
    expect(
      (dash.body['kpis'] as Array<Record<string, unknown>>).length,
    ).toBeGreaterThan(0);
    expect(dash.body['occupancy']).toBeTruthy();
    // DIRECTOR has allocation stats now (previously 403).
    const stats = await get('/allocations/stats/dashboard', token);
    expect(stats.status).toBe(200);
    // DIRECTOR has reports overview now (previously 403).
    const reports = await get('/reports/overview', token);
    expect(reports.status).toBe(200);
    // DIRECTOR is denied admin-only modules.
    expect((await get('/users', token)).status).toBe(403);
    expect((await get('/settings/audit-logs', token)).status).toBe(403);
  });

  it('SUPERVISOR can log in and gets a supervisor-scoped dashboard', async () => {
    const res = await login(ROLE_EMAILS.SUPERVISOR, 'Role@12345');
    expect(res.status).toBe(201);
    const token = String(res.body['accessToken']);
    const dash = await get('/dashboard/role', token);
    expect(dash.status).toBe(200);
    expect(dash.body['role']).toBe('SUPERVISOR');
    expect((await get('/students', token)).status).toBe(200);
    expect((await get('/users', token)).status).toBe(403);
  });

  it('ATTENDANCE_OFFICER can log in and access the attendance dashboard (was 403)', async () => {
    const res = await login(ROLE_EMAILS.ATTENDANCE_OFFICER, 'Role@12345');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const token = String(res.body['accessToken']);
    const dash = await get('/dashboard/role', token);
    expect(dash.status).toBe(200);
    expect(dash.body['role']).toBe('ATTENDANCE_OFFICER');
    // Attendance officer must be able to view sessions/dashboard.
    expect((await get('/attendance/dashboard', token)).status).toBe(200);
    expect((await get('/attendance/sessions/active', token)).status).toBe(200);
    // But not student management / users.
    expect((await get('/students', token)).status).toBe(403);
    expect((await get('/users', token)).status).toBe(403);
  });

  it('unauthenticated requests to the role dashboard are rejected', async () => {
    const res = await fetch(`${base}/dashboard/role`);
    expect(res.status).toBe(401);
  });

  it('invalid ids return 400 (not 500) for allocation reports and bed status', async () => {
    const admin = await login(
      process.env['SEED_ADMIN_EMAIL'] ?? 'admin@dorm.edu',
      process.env['SEED_ADMIN_PASSWORD'] ?? 'Admin@12345',
    );
    expect(admin.status).toBe(201);
    const token = String(admin.body['accessToken']);
    // Unsupported report type -> 400
    expect(
      (await get('/allocations/reports/does-not-exist', token)).status,
    ).toBe(400);
    // Missing/invalid batchId on batch report -> 400
    expect(
      (await get('/allocations/auto-allocate/report/xlsx', token)).status,
    ).toBe(400);
    // Invalid bed status -> 400
    const res = await fetch(`${base}/dormitory/beds/not-a-uuid/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'BOGUS' }),
    });
    expect(res.status).toBe(400);
  });
});
