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

async function loginAdmin(): Promise<{ headers: Record<string, string> }> {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: process.env['SEED_ADMIN_EMAIL'] ?? 'admin@dorm.edu',
      password: process.env['SEED_ADMIN_PASSWORD'] ?? 'Admin@12345',
    }),
  });
  const body = (await res.json()) as Record<string, unknown>;
  expect(res.status).toBe(201);
  return {
    headers: { Authorization: `Bearer ${String(body['accessToken'])}` },
  };
}

async function post(
  path: string,
  headers: Record<string, string>,
  body: unknown = {},
) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body: json };
}

async function resetDb(): Promise<void> {
  await runSql(`DELETE FROM transfer_requests`);
  await runSql(`DELETE FROM allocations`);
  await runSql(`DELETE FROM allocation_batches`);
  await runSql(`DELETE FROM students`);
  await runSql(
    `DELETE FROM users u USING roles r WHERE u.role_id = r.id AND r.name = 'STUDENT'`,
  );
  await runSql(`DELETE FROM users WHERE email LIKE 'dyn-%'`);
  await runSql(`UPDATE beds SET status = 'AVAILABLE'`);
  await runSql(`UPDATE buildings SET gender = NULL, is_active = TRUE`);
  await runSql(
    `UPDATE rooms SET is_active = TRUE, gender_restriction = NULL, min_year_of_study = NULL, max_year_of_study = NULL`,
  );
  await runSql(`UPDATE students SET eligible_for_allocation = TRUE`);
  await runSql(`TRUNCATE audit_logs CASCADE`);
}

async function firstDeptYear(): Promise<{
  departmentId: string;
  academicYearId: string;
}> {
  const dept = await runSql(`SELECT id FROM departments ORDER BY code LIMIT 1`);
  const year = await runSql(
    `SELECT id FROM academic_years ORDER BY is_current DESC, start_date DESC LIMIT 1`,
  );
  return {
    departmentId: String(dept[0]['id']),
    academicYearId: String(year[0]['id']),
  };
}

let seedCounter = 0;
async function registerStudent(
  input: {
    studentId?: string;
    gender?: 'MALE' | 'FEMALE';
    yearOfStudy?: number;
    eligible?: boolean;
    returning?: boolean;
    special?: string | null;
    accessibility?: boolean;
  } = {},
): Promise<{ id: string; studentId: string }> {
  const { departmentId, academicYearId } = await firstDeptYear();
  const studentId =
    input.studentId ?? `DYN-${String(++seedCounter).padStart(4, '0')}`;
  const rows = await runSql(
    `INSERT INTO students
       (student_id, full_name, department_id, academic_year_id, year_of_study, gender,
        eligible_for_allocation, is_returning_student, special_accommodation,
        accessibility_required, status)
     VALUES ($1, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9, $10, 'ACTIVE')
     RETURNING id`,
    [
      studentId,
      `Dynamic Student ${studentId}`,
      departmentId,
      academicYearId,
      input.yearOfStudy ?? 1,
      input.gender ?? 'MALE',
      input.eligible ?? true,
      input.returning ?? false,
      input.special ?? null,
      input.accessibility ?? false,
    ],
  );
  return { id: String(rows[0]['id']), studentId };
}

async function availableBedCount(): Promise<number> {
  const r = await runSql(
    `SELECT COUNT(*)::int AS c FROM beds WHERE status = 'AVAILABLE'`,
  );
  return Number(r[0]['c']);
}

describe('dynamic student allocation (purpose-driven, capacity-safe, concurrent-safe)', () => {
  beforeAll(async () => {
    process.env['DATABASE_URL'] = process.env['DATABASE_URL'] ?? '';
    await connectDbClient();
    const { AppModule } = await import('../src/app.module.js');
    const { NestFactory } = await import('@nestjs/core');
    server = (await NestFactory.create(AppModule, {
      bodyParser: true,
    })) as unknown as TestServer;
    await server.getHttpServer().address;
    await (
      server as unknown as { listen: (p: number) => Promise<void> }
    ).listen(0);
    base = `http://127.0.0.1:${server.getHttpServer().address().port}`;
  });

  afterAll(async () => {
    // Leave the shared test database clean so other spec files (which delete
    // students without clearing allocations) are not blocked by FK failures.
    await resetDb();
    await runSql(
      `DELETE FROM users u USING roles r
       WHERE u.role_id = r.id AND r.name = 'STUDENT'`,
    );
    await server?.close();
    await closeDbClient();
  });

  beforeEach(async () => {
    await resetDb();
  });

  it('exposes configurable allocation purposes', async () => {
    const { headers } = await loginAdmin();
    const res = await fetch(`${base}/allocations/settings/purposes`, {
      headers,
    });
    const body = (await res.json()) as Record<string, unknown>;
    expect(res.status).toBe(200);
    const purposes = body['purposes'] as Array<Record<string, unknown>>;
    expect(Array.isArray(purposes)).toBe(true);
    const keys = purposes.map((p) => p['key']);
    expect(keys).toContain('NEW_STUDENT');
    expect(keys).toContain('RETURNING_STUDENT');
    expect(keys).toContain('SPECIAL_ACCOMMODATION');
    expect(body['defaultPurpose']).toBeTruthy();
  });

  it('1. allocates eligible students into available beds with purpose rules', async () => {
    const { headers } = await loginAdmin();
    const beds = await availableBedCount();
    expect(beds).toBeGreaterThan(0);
    const count = Math.min(beds, 10);
    for (let i = 0; i < count; i++) {
      await registerStudent({ yearOfStudy: 1 });
    }
    const preview = await post(
      '/allocations/auto-allocate/preview?purpose=NEW_STUDENT',
      headers,
    );
    expect(preview.status, JSON.stringify(preview.body)).toBe(201);
    expect(Number(preview.body['previewAllocated'])).toBe(count);
    expect(Number(preview.body['totalRows'])).toBe(count);
    expect((preview.body['purpose'] as Record<string, unknown>)['key']).toBe(
      'NEW_STUDENT',
    );

    // Confirm
    const confirm = await post('/allocations/auto-allocate/confirm', headers, {
      batchId: preview.body['batchId'],
    });
    expect(confirm.status).toBe(201);
    expect(Number(confirm.body['allocatedStudents'])).toBe(count);

    const active = await runSql(
      `SELECT COUNT(*)::int AS c FROM allocations WHERE status='ACTIVE'`,
    );
    expect(Number(active[0]['c'])).toBe(count);
    // No bed double-assigned
    const dup = await runSql(
      `SELECT bed_id, COUNT(*)::int AS c FROM allocations WHERE status='ACTIVE' GROUP BY bed_id HAVING COUNT(*)>1`,
    );
    expect(dup.length).toBe(0);
    // No room over capacity
    const over = await runSql(
      `SELECT r.id FROM rooms r LEFT JOIN beds bd ON bd.room_id=r.id
       LEFT JOIN allocations a ON a.bed_id=bd.id AND a.status='ACTIVE'
       GROUP BY r.id, r.capacity HAVING COUNT(a.id) > r.capacity`,
    );
    expect(over.length).toBe(0);
  });

  it('2. allocates only the number of available beds; excess students stay unallocated with a reason', async () => {
    const { headers } = await loginAdmin();
    const beds = await availableBedCount();
    expect(beds).toBeGreaterThan(0);
    const total = beds + 5;
    for (let i = 0; i < total; i++) {
      await registerStudent({ yearOfStudy: 1 });
    }
    const preview = await post(
      '/allocations/auto-allocate/preview?purpose=NEW_STUDENT',
      headers,
    );
    expect(preview.status).toBe(201);
    expect(Number(preview.body['previewAllocated'])).toBe(beds);
    expect(Number(preview.body['noBedAvailable'])).toBe(5);
    const confirm = await post('/allocations/auto-allocate/confirm', headers, {
      batchId: preview.body['batchId'],
    });
    expect(Number(confirm.body['allocatedStudents'])).toBe(beds);
    const unallocated = await runSql(
      `SELECT COUNT(*)::int AS c FROM students s
       WHERE NOT EXISTS (SELECT 1 FROM allocations a WHERE a.student_id=s.id AND a.status IN ('ACTIVE','PENDING'))`,
    );
    expect(Number(unallocated[0]['c'])).toBe(5);
  });

  it('3. when there are no available beds, nobody is allocated and reasons are reported', async () => {
    const { headers } = await loginAdmin();
    await runSql(`UPDATE beds SET status = 'OCCUPIED'`);
    await registerStudent({ yearOfStudy: 1 });
    const preview = await post(
      '/allocations/auto-allocate/preview?purpose=NEW_STUDENT',
      headers,
    );
    expect(preview.status).toBe(201);
    expect(Number(preview.body['previewAllocated'])).toBe(0);
    expect(Number(preview.body['noBedAvailable'])).toBe(1);
    const rows = preview.body['rows'] as Array<Record<string, unknown>>;
    expect(String(rows[0]['reason'] ?? rows[0]['error'])).toBeTruthy();
    // Restore beds for other tests
    await runSql(`UPDATE beds SET status = 'AVAILABLE'`);
  });

  it('4. purpose eligibility: returning-only and new-only categories are respected', async () => {
    const { headers } = await loginAdmin();
    await registerStudent({
      studentId: 'DYN-NEW-1',
      yearOfStudy: 1,
      returning: false,
    });
    await registerStudent({
      studentId: 'DYN-RET-1',
      yearOfStudy: 3,
      returning: true,
    });
    await registerStudent({
      studentId: 'DYN-SPEC-1',
      yearOfStudy: 2,
      special: 'Wheelchair',
    });

    const newPurpose = await post(
      '/allocations/auto-allocate/preview?purpose=NEW_STUDENT',
      headers,
    );
    expect(newPurpose.status).toBe(201);
    const newRows = newPurpose.body['rows'] as Array<Record<string, unknown>>;
    const byId = (sid: string) => newRows.find((r) => r['studentId'] === sid);
    expect(String(byId('DYN-NEW-1')['allocationStatus'])).toBe('ALLOCATED');
    expect(String(byId('DYN-RET-1')['allocationStatus'])).not.toBe('ALLOCATED');
    expect(String(byId('DYN-RET-1')['allocationStatus'])).toBe('INELIGIBLE');
    expect(String(byId('DYN-RET-1')['reason'])).toMatch(/returning/i);

    const retPurpose = await post(
      '/allocations/auto-allocate/preview?purpose=RETURNING_STUDENT',
      headers,
    );
    const retRows = retPurpose.body['rows'] as Array<Record<string, unknown>>;
    const retBy = (sid: string) => retRows.find((r) => r['studentId'] === sid);
    expect(String(retBy('DYN-RET-1')['allocationStatus'])).toBe('ALLOCATED');
    expect(String(retBy('DYN-NEW-1')['allocationStatus'])).toBe('INELIGIBLE');

    const specPurpose = await post(
      '/allocations/auto-allocate/preview?purpose=SPECIAL_ACCOMMODATION',
      headers,
    );
    const specRows = specPurpose.body['rows'] as Array<Record<string, unknown>>;
    const specBy = (sid: string) =>
      specRows.find((r) => r['studentId'] === sid);
    expect(String(specBy('DYN-SPEC-1')['allocationStatus'])).toBe('ALLOCATED');
    expect(String(specBy('DYN-NEW-1')['allocationStatus'])).toBe('INELIGIBLE');
  });

  it('5. students with existing allocations are reported as already allocated, not duplicated', async () => {
    const { headers } = await loginAdmin();
    await registerStudent({ studentId: 'DYN-EXIST-1', yearOfStudy: 1 });
    const first = await post(
      '/allocations/auto-allocate/preview?purpose=NEW_STUDENT',
      headers,
    );
    await post('/allocations/auto-allocate/confirm', headers, {
      batchId: first.body['batchId'],
    });

    const second = await post(
      '/allocations/auto-allocate/preview?purpose=NEW_STUDENT',
      headers,
    );
    expect(second.status).toBe(201);
    const rows = second.body['rows'] as Array<Record<string, unknown>>;
    expect(String(rows[0]['allocationStatus'])).toBe('DUPLICATE_EXISTING');
    expect(Number(second.body['previewAllocated'])).toBe(0);
    const active = await runSql(
      `SELECT COUNT(*)::int AS c FROM allocations WHERE status='ACTIVE'`,
    );
    expect(Number(active[0]['c'])).toBe(1);
  });

  it('6-7. reallocation transfers release the old bed and cancel restores availability', async () => {
    const { headers } = await loginAdmin();
    const s = await registerStudent({ studentId: 'DYN-TR-1', yearOfStudy: 1 });
    const preview = await post(
      '/allocations/auto-allocate/preview?purpose=NEW_STUDENT',
      headers,
    );
    const confirm = await post('/allocations/auto-allocate/confirm', headers, {
      batchId: preview.body['batchId'],
    });
    expect(Number(confirm.body['allocatedStudents'])).toBe(1);

    const allocRow = (
      await runSql(
        `SELECT a.id, a.bed_id FROM allocations a WHERE a.student_id = $1 AND a.status='ACTIVE'`,
        [s.id],
      )
    )[0];
    const oldBedId = String(allocRow['bed_id']);
    const allocationId = String(allocRow['id']);

    // find a different available bed
    const altBed = await runSql(
      `SELECT id FROM beds WHERE status='AVAILABLE' AND id <> $1 LIMIT 1`,
      [oldBedId],
    );
    expect(altBed.length).toBe(1);
    const newBedId = String(altBed[0]['id']);

    const transfer = await post('/allocations/transfer', headers, {
      studentId: s.id,
      newBedId,
      reason: 'Room change',
    });
    expect(transfer.status, JSON.stringify(transfer.body)).toBe(201);
    const oldBed = await runSql(`SELECT status FROM beds WHERE id = $1`, [
      oldBedId,
    ]);
    expect(String(oldBed[0]['status'])).toBe('AVAILABLE');
    const newBed = await runSql(`SELECT status FROM beds WHERE id = $1`, [
      newBedId,
    ]);
    expect(String(newBed[0]['status'])).toBe('OCCUPIED');

    // Cancel the new active allocation -> bed must become available again
    const activeNew = await runSql(
      `SELECT id FROM allocations WHERE student_id=$1 AND status='ACTIVE' LIMIT 1`,
      [s.id],
    );
    const cancel = await post(
      `/allocations/${String(activeNew[0]['id'])}/cancel`,
      headers,
      {
        reason: 'Withdrawal',
      },
    );
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(201);
    const released = await runSql(`SELECT status FROM beds WHERE id = $1`, [
      newBedId,
    ]);
    expect(String(released[0]['status'])).toBe('AVAILABLE');
    // History is preserved: the previous allocation row still exists (RELEASED/TRANSFERRED etc.)
    const history = await runSql(
      `SELECT COUNT(*)::int AS c FROM allocations WHERE student_id=$1`,
      [s.id],
    );
    expect(Number(history[0]['c'])).toBeGreaterThanOrEqual(2);
    void allocationId;
  });

  it('8-9. running the same batch twice and duplicate attempts never double-allocate', async () => {
    const { headers } = await loginAdmin();
    await registerStudent({ studentId: 'DYN-TWICE-1', yearOfStudy: 1 });
    const preview = await post(
      '/allocations/auto-allocate/preview?purpose=NEW_STUDENT',
      headers,
    );
    const batchId = String(preview.body['batchId']);
    const first = await post('/allocations/auto-allocate/confirm', headers, {
      batchId,
    });
    expect(first.status).toBe(201);
    const second = await post('/allocations/auto-allocate/confirm', headers, {
      batchId,
    });
    expect(second.status).toBe(400);
    const active = await runSql(
      `SELECT COUNT(*)::int AS c FROM allocations WHERE status='ACTIVE'`,
    );
    expect(Number(active[0]['c'])).toBe(1);
  });

  it('10. unauthorized role cannot run auto-allocation (403)', async () => {
    // Create a STUDENT account token by temporarily making a user.
    const bcrypt = await import('bcrypt');
    const hash = await bcrypt.hash('Role@12345', 4);
    await runSql(
      `INSERT INTO users (email, password_hash, role_id, is_active, must_change_password)
       SELECT 'dyn-student@dorm.edu', $1, id, TRUE, FALSE FROM roles WHERE name='STUDENT'`,
      [hash],
    );
    const login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'dyn-student@dorm.edu',
        password: 'Role@12345',
      }),
    });
    const body = (await login.json()) as Record<string, unknown>;
    const token = String(body['accessToken']);
    const res = await fetch(
      `${base}/allocations/auto-allocate/preview?purpose=NEW_STUDENT`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    expect(res.status).toBe(403);
  });

  it('11. changing room capacity affects allocation (rejected when room at capacity)', async () => {
    const { headers } = await loginAdmin();
    // Set a room with capacity 1 and make its single bed blocked (occupied) for a second student
    const room = (
      await runSql(
        `SELECT r.id, r.capacity FROM rooms r ORDER BY r.room_number LIMIT 1`,
      )
    )[0];
    const roomId = String(room['id']);
    await runSql(`UPDATE rooms SET capacity = 1 WHERE id = $1`, [roomId]);
    // Over-occupy: mark all beds in this room occupied except carefully;
    await registerStudent({ studentId: 'DYN-CAP-1', yearOfStudy: 1 });
    const preview = await post(
      '/allocations/auto-allocate/preview?purpose=NEW_STUDENT',
      headers,
    );
    const confirm = await post('/allocations/auto-allocate/confirm', headers, {
      batchId: preview.body['batchId'],
    });
    expect(confirm.status).toBe(201);
    // Ensure no room exceeds its declared capacity.
    const over = await runSql(
      `SELECT r.id FROM rooms r LEFT JOIN beds bd ON bd.room_id=r.id
       LEFT JOIN allocations a ON a.bed_id=bd.id AND a.status='ACTIVE'
       GROUP BY r.id, r.capacity HAVING COUNT(a.id) > r.capacity`,
    );
    expect(over.length).toBe(0);
    await runSql(`UPDATE rooms SET capacity = GREATEST(1, 4) WHERE id = $1`, [
      roomId,
    ]);
  });

  it('12. simultaneous allocation confirmations never double-book a bed', async () => {
    const { headers } = await loginAdmin();
    await registerStudent({ studentId: 'DYN-CONC-1', yearOfStudy: 1 });
    const preview = await post(
      '/allocations/auto-allocate/preview?purpose=NEW_STUDENT',
      headers,
    );
    const batchId = String(preview.body['batchId']);
    const [a, b] = await Promise.all([
      post('/allocations/auto-allocate/confirm', headers, { batchId }),
      post('/allocations/auto-allocate/confirm', headers, { batchId }),
    ]);
    const dup = await runSql(
      `SELECT bed_id, COUNT(*)::int AS c FROM allocations WHERE status='ACTIVE' GROUP BY bed_id HAVING COUNT(*)>1`,
    );
    expect(dup.length).toBe(0);
    const active = await runSql(
      `SELECT COUNT(*)::int AS c FROM allocations WHERE status='ACTIVE'`,
    );
    expect(Number(active[0]['c'])).toBe(1);
    expect([a.status, b.status].sort()).toContain(201);
  });

  it('purpose filter: GENERAL selects all eligible regardless of category', async () => {
    const { headers } = await loginAdmin();
    await registerStudent({
      studentId: 'DYN-GEN-NEW',
      yearOfStudy: 1,
      returning: false,
    });
    await registerStudent({
      studentId: 'DYN-GEN-RET',
      yearOfStudy: 4,
      returning: true,
    });
    const general = await post(
      '/allocations/auto-allocate/preview?purpose=GENERAL',
      headers,
    );
    expect(general.status).toBe(201);
    expect(Number(general.body['previewAllocated'])).toBe(2);
  });
});
