import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  closeDbClient,
  connectDbClient,
  runSql,
} from '../src/prisma/db-queries.js';
import { restoreAccommodationFixtures } from './helpers/seed-fixtures.js';

interface TestServer {
  close: () => Promise<void>;
  listen: (port: number) => Promise<void>;
  getHttpServer: () => { address: () => { port: number } };
}

let server: TestServer;
let base: string;

async function login(
  email: string,
  password: string,
): Promise<{ headers: Record<string, string> }> {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`login failed: ${JSON.stringify(body)}`);
  const token = body['accessToken'] ?? body['access_token'] ?? body['token'];
  return { headers: { Authorization: `Bearer ${String(token)}` } };
}

function loginAsAdmin(): Promise<{ headers: Record<string, string> }> {
  return login(
    process.env['SEED_ADMIN_EMAIL'] ?? 'admin@dorm.edu',
    process.env['SEED_ADMIN_PASSWORD'] ?? 'Admin@12345',
  );
}

async function createUser(
  email: string,
  role: string,
  password = 'Test@12345',
): Promise<string> {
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

async function resetDb(): Promise<void> {
  await runSql(`DELETE FROM sync_operations`);
  await runSql(`DELETE FROM leaves`);
  await runSql(`DELETE FROM complaints`);
  await runSql(`DELETE FROM attendance_audit_log`);
  await runSql(`DELETE FROM attendance_records`);
  await runSql(`DELETE FROM attendance_sessions`);
  await runSql(`DELETE FROM allocations`);
  await runSql(`DELETE FROM students`);
  await runSql(`UPDATE beds SET status = 'AVAILABLE'`);
  await runSql(`TRUNCATE audit_logs CASCADE`);
  await restoreAccommodationFixtures();
}

describe('students management', () => {
  beforeAll(async () => {
    process.env['DATABASE_URL'] = process.env['DATABASE_URL'] ?? '';
    await connectDbClient();
    const { AppModule } = await import('../src/app.module.js');
    const { NestFactory } = await import('@nestjs/core');
    const app = await NestFactory.create(AppModule, { bodyParser: true });
    await app.listen(0);
    server = app as unknown as TestServer;
    base = `http://127.0.0.1:${server.getHttpServer().address().port}`;
  });

  afterAll(async () => {
    await restoreAccommodationFixtures();
    await server?.close();
    await closeDbClient();
  });

  beforeEach(async () => {
    await resetDb();
  });

  it('creates, lists, fetches, updates and deletes a student (full workflow)', async () => {
    const { headers } = await loginAsAdmin();

    // Create
    const createRes = await fetch(`${base}/students`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentId: 'STU-E2E-001',
        fullName: 'E2E Student',
        email: 'e2e-student@dorm.edu',
        department: 'CS',
        yearOfStudy: 2,
        gender: 'MALE',
        status: 'Active',
      }),
    });
    const created = (await createRes.json()) as Record<string, unknown>;
    expect(createRes.status, JSON.stringify(created)).toBe(201);
    expect(created['student_id']).toBe('STU-E2E-001');
    expect(created['department']).toBeTruthy();
    expect(created['accountCreated']).toBe(true);
    const id = String(created['id']);

    // Duplicate rejected
    const dupRes = await fetch(`${base}/students`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentId: 'STU-E2E-001',
        fullName: 'Duplicate',
        email: 'e2e-other@dorm.edu',
        department: 'CS',
        yearOfStudy: 1,
      }),
    });
    expect(dupRes.status).toBe(409);
    // Duplicate email rejected
    const dupEmailRes = await fetch(`${base}/students`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentId: 'STU-E2E-002',
        fullName: 'Duplicate Email',
        email: 'e2e-student@dorm.edu',
        department: 'CS',
        yearOfStudy: 1,
      }),
    });
    expect(dupEmailRes.status).toBe(409);

    // List with search
    const listRes = await fetch(`${base}/students?search=STU-E2E-001`, {
      headers,
    });
    const listBody = (await listRes.json()) as Record<string, unknown>;
    expect(listRes.status).toBe(200);
    expect(Number(listBody['total'])).toBe(1);
    expect(
      (listBody['items'] as Array<Record<string, unknown>>)[0]['student_id'],
    ).toBe('STU-E2E-001');

    // Get one
    const getRes = await fetch(`${base}/students/${id}`, { headers });
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as Record<string, unknown>;
    expect(fetched['full_name']).toBe('E2E Student');

    // Update
    const patchRes = await fetch(`${base}/students/${id}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'E2E Student Updated', yearOfStudy: 3 }),
    });
    const updated = (await patchRes.json()) as Record<string, unknown>;
    expect(patchRes.status, JSON.stringify(updated)).toBe(200);
    expect(updated['full_name']).toBe('E2E Student Updated');
    expect(Number(updated['year_of_study'])).toBe(3);

    // Delete (no dependent history -> hard delete)
    const delRes = await fetch(`${base}/students/${id}`, {
      method: 'DELETE',
      headers,
    });
    const deleted = (await delRes.json()) as Record<string, unknown>;
    expect(delRes.status).toBe(200);
    expect(deleted['deleted']).toBe(true);

    // Gone
    const after = await fetch(`${base}/students/${id}`, { headers });
    expect(after.status).toBe(404);
  });

  it('rejects deleting a student with an active allocation', async () => {
    const { headers } = await loginAsAdmin();
    const building = await runSql(
      `SELECT id FROM buildings WHERE code = 'BLDG-A' LIMIT 1`,
    );
    const dept = await runSql(
      `SELECT id FROM departments ORDER BY code LIMIT 1`,
    );
    const year = await runSql(
      `SELECT id FROM academic_years ORDER BY is_current DESC, start_date DESC LIMIT 1`,
    );
    const s = await runSql(
      `INSERT INTO students (student_id, full_name, department_id, academic_year_id,
                             year_of_study, gender, eligible_for_allocation)
       VALUES ('STU-E2E-ALLOC', 'Allocated Student', $1::uuid, $2::uuid, 1, 'MALE', TRUE)
       RETURNING id`,
      [String(dept[0]['id']), String(year[0]['id'])],
    );
    const studentId = String(s[0]['id']);
    const bed = await runSql(
      `SELECT bd.id FROM beds bd
       INNER JOIN rooms r ON r.id = bd.room_id
       INNER JOIN floors f ON f.id = r.floor_id
       WHERE f.building_id = $1::uuid AND bd.status = 'AVAILABLE'
       ORDER BY bd.id LIMIT 1`,
      [String(building[0]['id'])],
    );
    await runSql(
      `INSERT INTO allocations (student_id, bed_id, academic_year_id, status, source)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'ACTIVE', 'TEST')`,
      [studentId, String(bed[0]['id']), String(year[0]['id'])],
    );
    await runSql(`UPDATE beds SET status = 'OCCUPIED' WHERE id = $1::uuid`, [
      String(bed[0]['id']),
    ]);

    const delRes = await fetch(`${base}/students/${studentId}`, {
      method: 'DELETE',
      headers,
    });
    expect(delRes.status).toBe(409);
  });

  it('archive-blocks a student with historical allocations instead of hard delete', async () => {
    const { headers } = await loginAsAdmin();
    const building = await runSql(
      `SELECT id FROM buildings WHERE code = 'BLDG-A' LIMIT 1`,
    );
    const dept = await runSql(
      `SELECT id FROM departments ORDER BY code LIMIT 1`,
    );
    const year = await runSql(
      `SELECT id FROM academic_years ORDER BY is_current DESC, start_date DESC LIMIT 1`,
    );
    const s = await runSql(
      `INSERT INTO students (student_id, full_name, department_id, academic_year_id,
                             year_of_study, gender, eligible_for_allocation)
       VALUES ('STU-E2E-HIST', 'Historic Student', $1::uuid, $2::uuid, 1, 'MALE', TRUE)
       RETURNING id`,
      [String(dept[0]['id']), String(year[0]['id'])],
    );
    const studentId = String(s[0]['id']);
    const bed = await runSql(
      `SELECT bd.id FROM beds bd
       INNER JOIN rooms r ON r.id = bd.room_id
       INNER JOIN floors f ON f.id = r.floor_id
       WHERE f.building_id = $1::uuid ORDER BY bd.id LIMIT 1`,
      [String(building[0]['id'])],
    );
    await runSql(
      `INSERT INTO allocations (student_id, bed_id, academic_year_id, status, source, released_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'CANCELLED', 'TEST', NOW())`,
      [studentId, String(bed[0]['id']), String(year[0]['id'])],
    );

    const delRes = await fetch(`${base}/students/${studentId}`, {
      method: 'DELETE',
      headers,
    });
    const body = (await delRes.json()) as Record<string, unknown>;
    expect(delRes.status, JSON.stringify(body)).toBe(200);
    expect(body['deleted']).toBe(false);
    expect(body['archived']).toBe(true);
    const row = await runSql(
      `SELECT status FROM students WHERE id = $1::uuid`,
      [studentId],
    );
    expect(row[0]['status']).toBe('Inactive');
  });

  it('blocks STUDENT and PROCTOR from creating students; PROCTOR gets a scoped list', async () => {
    const buildingA = await runSql(
      `SELECT id FROM buildings WHERE code = 'BLDG-A' LIMIT 1`,
    );
    const buildingB = await runSql(
      `SELECT id FROM buildings WHERE code = 'BLDG-B' LIMIT 1`,
    );
    const proctorId = await createUser('students-proctor@dorm.edu', 'PROCTOR');
    await runSql(
      `INSERT INTO proctor_building_assignments (proctor_id, building_id, is_active)
       VALUES ($1::uuid, $2::uuid, TRUE)
       ON CONFLICT (proctor_id, building_id) DO UPDATE SET is_active = TRUE`,
      [proctorId, String(buildingA[0]['id'])],
    );
    await createUser('students-student@dorm.edu', 'STUDENT');
    const proctor = await login('students-proctor@dorm.edu', 'Test@12345');
    const student = await login('students-student@dorm.edu', 'Test@12345');

    const blockedCreate = await fetch(`${base}/students`, {
      method: 'POST',
      headers: { ...proctor.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentId: 'STU-BLOCK',
        fullName: 'Blocked',
        email: 'blocked@dorm.edu',
        department: 'CS',
        yearOfStudy: 1,
      }),
    });
    expect([403, 401]).toContain(blockedCreate.status);

    const studentList = await fetch(`${base}/students`, {
      headers: student.headers,
    });
    expect([403, 401]).toContain(studentList.status);

    // PROCTOR list only includes students in their building.
    const dept = await runSql(
      `SELECT id FROM departments ORDER BY code LIMIT 1`,
    );
    const year = await runSql(
      `SELECT id FROM academic_years ORDER BY is_current DESC, start_date DESC LIMIT 1`,
    );
    for (const [code, buildingId] of [
      ['STU-PRO-A', buildingA[0]['id']],
      ['STU-PRO-B', buildingB[0]['id']],
    ] as const) {
      const sRows = await runSql(
        `INSERT INTO students (student_id, full_name, department_id, academic_year_id,
                               year_of_study, gender, eligible_for_allocation)
         VALUES ($1, $2, $3::uuid, $4::uuid, 1, 'MALE', TRUE) RETURNING id`,
        [code, `Student ${code}`, String(dept[0]['id']), String(year[0]['id'])],
      );
      const bed = await runSql(
        `SELECT bd.id FROM beds bd
         INNER JOIN rooms r ON r.id = bd.room_id
         INNER JOIN floors f ON f.id = r.floor_id
         WHERE f.building_id = $1::uuid AND bd.status = 'AVAILABLE' ORDER BY bd.id LIMIT 1`,
        [String(buildingId)],
      );
      await runSql(
        `INSERT INTO allocations (student_id, bed_id, academic_year_id, status, source)
         VALUES ($1::uuid, $2::uuid, $3::uuid, 'ACTIVE', 'TEST')`,
        [String(sRows[0]['id']), String(bed[0]['id']), String(year[0]['id'])],
      );
      await runSql(`UPDATE beds SET status = 'OCCUPIED' WHERE id = $1::uuid`, [
        String(bed[0]['id']),
      ]);
    }
    const scoped = (await (
      await fetch(`${base}/students`, { headers: proctor.headers })
    ).json()) as Record<string, unknown>;
    const codes = (scoped['items'] as Array<Record<string, unknown>>).map(
      (i) => i['student_id'],
    );
    expect(codes).toContain('STU-PRO-A');
    expect(codes).not.toContain('STU-PRO-B');
  });

  it('validates input and returns 400 on invalid payloads', async () => {
    const { headers } = await loginAsAdmin();
    const res = await fetch(`${base}/students`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentId: 'X', fullName: '', yearOfStudy: 0 }),
    });
    expect(res.status).toBe(400);
  });
});
