import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { DB_CLIENT } from '../prisma/prisma.module.js';
import { runInTx, runSql } from '../prisma/db-queries.js';
import { AuthService } from '../auth/auth.service.js';
import { CreateStudentDto } from './dto/create-student.dto.js';
import { UpdateStudentDto } from './dto/update-student.dto.js';
import { commitSingleAllocation } from '../allocations/allocation-import.service.js';
import { loadAllocationPolicy } from '../allocations/allocation-policy.engine.js';

export interface StudentQuery {
  search?: string;
  departmentId?: string;
  yearOfStudy?: number;
  page?: number;
  limit?: number;
  accountStatus?: string;
  allocationStatus?: string;
  sortBy?: string;
  sortDir?: string;
}

@Injectable()
export class StudentsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: unknown,
    private readonly authService?: AuthService,
  ) {}

  /**
   * Admin-only student registration. Atomically creates the student profile
   * AND the student's login account:
   *   email    = the student's registered university email
   *   password = the Student ID (initial password, bcrypt-hashed)
   *   must_change_password = TRUE (forces a password change on first login)
   */
  async create(dto: CreateStudentDto) {
    void this.db;
    const studentId = dto.studentId.trim();
    const fullName = dto.fullName.trim();
    const email = (dto.email ?? '').trim().toLowerCase();

    if (!email) {
      throw new BadRequestException(
        'A registered university email is required to create the student login account',
      );
    }

    let departmentId = dto.departmentId ?? null;
    if (!departmentId && dto.department?.trim()) {
      const departments = await runSql(
        `SELECT id FROM departments
         WHERE UPPER(code) = UPPER($1) OR LOWER(name) = LOWER($1)
         LIMIT 1`,
        [dto.department.trim()],
      );
      if (!departments[0]) {
        throw new BadRequestException(`Department '${dto.department}' not found`);
      }
      departmentId = String(departments[0]['id']);
    }
    if (!departmentId) {
      throw new BadRequestException('A department is required');
    }

    let academicYearId = dto.academicYearId ?? null;
    if (!academicYearId) {
      const years = await runSql(
        `SELECT id FROM academic_years
         WHERE is_current = TRUE
         ORDER BY start_date DESC
         LIMIT 1`,
      );
      if (!years[0]) {
        const anyYears = await runSql(
          `SELECT id FROM academic_years ORDER BY start_date DESC LIMIT 1`,
        );
        academicYearId = anyYears[0] ? String(anyYears[0]['id']) : null;
      } else {
        academicYearId = String(years[0]['id']);
      }
    }
    if (!academicYearId) {
      throw new BadRequestException('An academic year is required');
    }

    const initialPasswordHash = await bcrypt.hash(studentId, 10);

    return runInTx(async (txRun) => {
      const existingStudent = await txRun(
        `SELECT id FROM students WHERE student_id = $1 LIMIT 1`,
        [studentId],
      );
      if (existingStudent.length > 0) {
        throw new ConflictException(`Student ${studentId} already exists`);
      }

      const existingUser = await txRun(
        `SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [email],
      );
      if (existingUser.length > 0) {
        throw new ConflictException(
          `An account with email ${email} already exists`,
        );
      }

      const roleRows = await txRun(
        `SELECT id FROM roles WHERE name = 'STUDENT' LIMIT 1`,
      );
      const studentRoleId = roleRows[0]?.['id'];
      if (!studentRoleId) {
        throw new BadRequestException('STUDENT role is not configured');
      }

      const userRows = await txRun(
        `INSERT INTO users (email, password_hash, role_id, is_active, must_change_password)
         VALUES ($1, $2, $3::uuid, TRUE, TRUE)
         RETURNING id, email`,
        [email, initialPasswordHash, String(studentRoleId)],
      );
      const userRow = userRows[0];
      if (!userRow?.['id']) {
        throw new ConflictException(
          `An account with email ${email} already exists`,
        );
      }
      const userId = String(userRow['id']);

      const rows = await txRun(
        `INSERT INTO students (
           user_id, student_id, full_name, phone, department_id, academic_year_id,
           year_of_study, gender, photo_url, status
         )
         VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6::uuid, $7, $8, $9, $10)
         RETURNING id, user_id, student_id, full_name, phone, department_id,
                   academic_year_id, year_of_study, gender, photo_url,
                   qr_code_token, status, created_at`,
        [
          userId,
          studentId,
          fullName,
          dto.phone ?? null,
          departmentId,
          academicYearId,
          dto.yearOfStudy,
          dto.gender ?? 'MALE',
          dto.photoUrl ?? null,
          dto.status?.trim() || 'Active',
        ],
      );
      const created = rows[0];
      if (!created) {
        throw new ConflictException(`Student ${studentId} already exists`);
      }

      const enriched = await txRun(
        `SELECT s.id, s.user_id, s.student_id, s.full_name, s.phone,
                s.department_id, d.name AS department, s.academic_year_id,
                s.year_of_study, s.gender, s.photo_url, s.qr_code_token,
                s.status, s.created_at, u.email, u.must_change_password
         FROM students s
         INNER JOIN departments d ON d.id = s.department_id
         INNER JOIN users u ON u.id = s.user_id
         WHERE s.id = $1::uuid
         LIMIT 1`,
        [created['id']],
      );

      return {
        ...(enriched[0] ?? created),
        accountCreated: true,
        login: {
          email,
          mustChangePassword: true,
          initialPasswordType: 'STUDENT_ID',
        },
      };
    });
  }

  async findAll(query: StudentQuery) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const offset = (page - 1) * limit;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.search?.trim()) {
      params.push(`%${query.search.trim()}%`);
      conditions.push(
        `(s.student_id ILIKE $${params.length} OR s.full_name ILIKE $${params.length} OR COALESCE(s.email, u.email) ILIKE $${params.length} OR s.phone ILIKE $${params.length})`,
      );
    }
    if (query.departmentId) {
      params.push(query.departmentId);
      conditions.push(`s.department_id = $${params.length}`);
    }
    if (query.yearOfStudy) {
      params.push(query.yearOfStudy);
      conditions.push(`s.year_of_study = $${params.length}`);
    }
    const accountStatus = query.accountStatus?.trim().toUpperCase();
    if (accountStatus === 'PENDING') {
      conditions.push(
        `(u.activation_required = TRUE OR u.must_change_password = TRUE)`,
      );
    } else if (accountStatus === 'ACTIVE') {
      conditions.push(
        `(u.id IS NOT NULL AND u.activation_required = FALSE AND u.must_change_password = FALSE)`,
      );
    } else if (accountStatus === 'NONE') {
      conditions.push(`u.id IS NULL`);
    }
    const allocationStatus = query.allocationStatus?.trim().toUpperCase();
    if (allocationStatus === 'ALLOCATED') {
      conditions.push(
        `EXISTS (SELECT 1 FROM allocations a WHERE a.student_id = s.id AND a.status = 'ACTIVE')`,
      );
    } else if (allocationStatus === 'PENDING') {
      conditions.push(
        `NOT EXISTS (SELECT 1 FROM allocations a WHERE a.student_id = s.id AND a.status IN ('ACTIVE','PENDING'))`,
      );
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRows = await runSql(
      `SELECT COUNT(*)::int AS total
       FROM students s
       LEFT JOIN users u ON u.id = s.user_id
       ${whereClause}`,
      params,
    );
    const total = Number(countRows[0]?.['total'] ?? 0);

    const sortColumns: Record<string, string> = {
      student_id: 's.student_id',
      full_name: 's.full_name',
      gender: 's.gender',
      department: 'd.name',
      email: 'COALESCE(s.email, u.email)',
      phone: 's.phone',
      created_at: 's.created_at',
      room: 'room_number',
      building: 'building_name',
      allocation_status: 'allocation_status',
      account_status: 'account_status',
    };
    const sortCol = sortColumns[(query.sortBy ?? '').toLowerCase()] ?? 's.created_at';
    const sortDir = (query.sortDir ?? '').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const dataParams = [...params, limit, offset];
    const items = await runSql(
      `SELECT s.id, s.user_id, s.student_id, s.full_name, s.phone,
              COALESCE(s.email, u.email) AS email, s.faculty, s.department_id,
              d.name AS department, s.academic_year_id,
              s.year_of_study, s.gender, s.photo_url, s.qr_code_token,
              s.status, s.created_at,
              COALESCE(s.email_status, 'PENDING') AS email_status,
              s.email_delivery_error,
              CASE
                WHEN u.id IS NULL THEN 'NONE'
                WHEN u.activation_required = TRUE OR u.must_change_password = TRUE THEN 'PENDING'
                ELSE 'ACTIVE'
              END AS account_status,
              CASE WHEN EXISTS (SELECT 1 FROM allocations a
                                WHERE a.student_id = s.id AND a.status = 'ACTIVE')
                   THEN 'ALLOCATED' ELSE 'PENDING' END AS allocation_status,
              (SELECT r.room_number FROM allocations a
                 INNER JOIN beds bd ON bd.id = a.bed_id
                 INNER JOIN rooms r ON r.id = bd.room_id
               WHERE a.student_id = s.id AND a.status = 'ACTIVE'
               ORDER BY a.allocated_at DESC LIMIT 1) AS current_room,
              (SELECT b.name FROM allocations a
                 INNER JOIN beds bd ON bd.id = a.bed_id
                 INNER JOIN rooms r ON r.id = bd.room_id
                 INNER JOIN floors f ON f.id = r.floor_id
                 INNER JOIN buildings b ON b.id = f.building_id
               WHERE a.student_id = s.id AND a.status = 'ACTIVE'
               ORDER BY a.allocated_at DESC LIMIT 1) AS building_name,
              (SELECT f.number FROM allocations a
                 INNER JOIN beds bd ON bd.id = a.bed_id
                 INNER JOIN rooms r ON r.id = bd.room_id
                 INNER JOIN floors f ON f.id = r.floor_id
               WHERE a.student_id = s.id AND a.status = 'ACTIVE'
               ORDER BY a.allocated_at DESC LIMIT 1) AS floor_number
       FROM students s
       INNER JOIN departments d ON d.id = s.department_id
       LEFT JOIN users u ON u.id = s.user_id
       ${whereClause}
       ORDER BY ${sortCol} ${sortDir}
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );

    return { items, total, page, limit };
  }

  async findAssignedToProctor(
    proctorId: string,
    query: { search?: string; page?: number; limit?: number },
  ) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const offset = (page - 1) * limit;

    const params: unknown[] = [proctorId];
    let searchClause = '';

    if (query.search?.trim()) {
      params.push(`%${query.search.trim()}%`);
      const n = params.length;
      searchClause =
        `AND (s.student_id ILIKE $${n} OR s.full_name ILIKE $${n})`;
    }

    const scope = `
      FROM students s
      INNER JOIN departments d ON d.id = s.department_id
      INNER JOIN allocations a
        ON a.student_id = s.id AND a.status = 'ACTIVE'
      INNER JOIN beds bd ON bd.id = a.bed_id
      INNER JOIN rooms r ON r.id = bd.room_id
      INNER JOIN floors f ON f.id = r.floor_id
      INNER JOIN buildings b ON b.id = f.building_id
      WHERE EXISTS (
        SELECT 1
        FROM proctor_building_assignments pba
        WHERE pba.proctor_id = $1::uuid
          AND pba.building_id = b.id
          AND pba.is_active = TRUE
      )
      ${searchClause}
    `;

    const countRows = await runSql(
      `SELECT COUNT(DISTINCT s.id)::int AS total ${scope}`,
      params,
    );
    const total = Number(countRows[0]?.['total'] ?? 0);

    const dataParams = [...params, limit, offset];
    const items = await runSql(
      `SELECT DISTINCT ON (s.id)
         s.id,
         s.student_id,
         s.full_name,
         d.name AS department,
         s.year_of_study,
         s.gender,
         r.room_number,
         b.name AS building_name,
         a.allocated_at
       ${scope}
       ORDER BY s.id, a.allocated_at DESC
       LIMIT $${dataParams.length - 1}
       OFFSET $${dataParams.length}`,
      dataParams,
    );

    return { items, total, page, limit };
  }

  async findOne(id: string) {
    const rows = await runSql(
      `SELECT s.id, s.student_id, s.full_name, s.phone, s.department_id,
              d.name AS department, s.academic_year_id,
              s.year_of_study, s.gender, s.photo_url, s.qr_code_token, s.status,
              s.created_at,
              (SELECT r.room_number FROM allocations a
                 INNER JOIN beds bd ON bd.id = a.bed_id
                 INNER JOIN rooms r ON r.id = bd.room_id
               WHERE a.student_id = s.id AND a.status = 'ACTIVE'
               ORDER BY a.allocated_at DESC LIMIT 1) AS current_room
       FROM students s
       INNER JOIN departments d ON d.id = s.department_id
       WHERE s.id = $1
       LIMIT 1`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException('Student not found');
    return rows[0];
  }

  async update(id: string, dto: UpdateStudentDto) {
    const existing = await runSql(
      `SELECT id, student_id FROM students WHERE id = $1 LIMIT 1`,
      [id],
    );
    if (!existing[0]) throw new NotFoundException('Student not found');

    const sets: string[] = [];
    const params: unknown[] = [];
    const push = (col: string, val: unknown) => {
      if (val === undefined) return;
      params.push(val);
      sets.push(`${col} = $${params.length}`);
    };

    if (dto.studentId !== undefined) {
      const newCode = dto.studentId.trim();
      if (!newCode) throw new BadRequestException('studentId cannot be empty');
      const clash = await runSql(
        `SELECT id FROM students WHERE UPPER(student_id) = UPPER($1) AND id <> $2 LIMIT 1`,
        [newCode, id],
      );
      if (clash[0]) {
        throw new ConflictException(`Student ${newCode} already exists`);
      }
      push('student_id', newCode);
    }
    push('full_name', dto.fullName?.trim());
    push('phone', dto.phone);
    push('year_of_study', dto.yearOfStudy);
    push('gender', dto.gender);
    push('photo_url', dto.photoUrl);
    push('status', dto.status?.trim());
    push('academic_year_id', dto.academicYearId);

    let departmentId = dto.departmentId;
    if (!departmentId && dto.department?.trim()) {
      const dep = await runSql(
        `SELECT id FROM departments
         WHERE UPPER(code) = UPPER($1) OR LOWER(name) = LOWER($1) LIMIT 1`,
        [dto.department.trim()],
      );
      if (!dep[0]) {
        throw new BadRequestException(`Department '${dto.department}' not found`);
      }
      departmentId = String(dep[0]['id']);
    }
    push('department_id', departmentId);

    if (sets.length === 0) {
      throw new BadRequestException('No fields to update');
    }
    params.push(id);
    await runSql(
      `UPDATE students SET ${sets.join(', ')} WHERE id = $${params.length}`,
      params,
    );
    return this.findOne(id);
  }

  async remove(id: string) {
    const existing = await runSql(
      `SELECT id, student_id FROM students WHERE id = $1 LIMIT 1`,
      [id],
    );
    if (!existing[0]) throw new NotFoundException('Student not found');

    const active = await runSql(
      `SELECT id FROM allocations WHERE student_id = $1 AND status = 'ACTIVE' LIMIT 1`,
      [id],
    );
    if (active[0]) {
      throw new ConflictException(
        'Cannot delete a student with an active allocation; cancel or release it first',
      );
    }
    const history = await runSql(
      `SELECT COUNT(*)::int AS c FROM allocations WHERE student_id = $1`,
      [id],
    );
    if (Number(history[0]?.['c'] ?? 0) > 0) {
      // Preserve allocation history: archive instead of hard delete.
      await runSql(`UPDATE students SET status = 'Inactive' WHERE id = $1`, [id]);
      return { id, deleted: false, archived: true };
    }

    // Likes for other tables (leave/complaint/attendance) cascade or block.
    const dependent = await runSql(
      `SELECT
         (SELECT COUNT(*)::int FROM leaves WHERE student_id = $1) AS leaves,
         (SELECT COUNT(*)::int FROM complaints WHERE student_id = $1) AS complaints,
         (SELECT COUNT(*)::int FROM attendance_records WHERE student_id = $1) AS attendance`,
      [id],
    );
    const d = dependent[0] ?? {};
    if (
      Number(d['leaves'] ?? 0) > 0 ||
      Number(d['complaints'] ?? 0) > 0 ||
      Number(d['attendance'] ?? 0) > 0
    ) {
      await runSql(`UPDATE students SET status = 'Inactive' WHERE id = $1`, [id]);
      return { id, deleted: false, archived: true };
    }
    const linked = await runSql(
      `SELECT user_id FROM students WHERE id = $1 LIMIT 1`,
      [id],
    );
    const linkedUserId = linked[0]?.['user_id']
      ? String(linked[0]['user_id'])
      : null;
    await runSql(`DELETE FROM students WHERE id = $1`, [id]);
    // Remove the provisioned login account together with the student record
    // so the email/Student ID can be re-registered cleanly.
    if (linkedUserId) {
      await runSql(`DELETE FROM users WHERE id = $1::uuid`, [linkedUserId]);
    }
    return { id, deleted: true, archived: false };
  }

  async history(id: string) {
    await this.findOne(id);
    const allocations = await runSql(
      `SELECT id, bed_id, academic_year_id, status, notes, allocated_at, released_at
       FROM allocations
       WHERE student_id = $1
       ORDER BY allocated_at DESC`,
      [id],
    );
    return {
      studentId: id,
      allocations,
      attendances: [],
      leaves: [],
      clearances: [],
    };
  }

  // -------------------------------------------------------------------------
  // Student-management dashboard statistics
  // -------------------------------------------------------------------------

  async getStatistics() {
    const rows = await runSql(
      `SELECT
         (SELECT COUNT(*)::int FROM students) AS total_students,
         (SELECT COUNT(*)::int FROM students WHERE import_batch_id IS NOT NULL) AS imported_students,
         (SELECT COUNT(DISTINCT student_id)::int FROM allocations WHERE status = 'ACTIVE') AS allocated_students,
         (SELECT COUNT(*)::int FROM students s
            WHERE NOT EXISTS (SELECT 1 FROM allocations a
                              WHERE a.student_id = s.id AND a.status IN ('ACTIVE','PENDING'))) AS unallocated_students,
         (SELECT COUNT(*)::int FROM students s
            WHERE NOT EXISTS (SELECT 1 FROM allocations a
                              WHERE a.student_id = s.id AND a.status IN ('ACTIVE','PENDING'))) AS pending_allocation,
         (SELECT COUNT(*)::int FROM students s
            INNER JOIN users u ON u.id = s.user_id
            WHERE u.activation_required = FALSE AND u.must_change_password = FALSE) AS active_accounts,
         (SELECT COUNT(*)::int FROM students s
            INNER JOIN users u ON u.id = s.user_id
            WHERE u.activation_required = TRUE OR u.must_change_password = TRUE) AS pending_accounts,
         (SELECT COUNT(*)::int FROM students WHERE email_status = 'FAILED') AS failed_email_deliveries,
         (SELECT COUNT(*)::int FROM beds WHERE status = 'AVAILABLE') AS available_beds`,
    );
    const r = rows[0] ?? {};
    return {
      totalStudents: Number(r['total_students'] ?? 0),
      importedStudents: Number(r['imported_students'] ?? 0),
      allocatedStudents: Number(r['allocated_students'] ?? 0),
      unallocatedStudents: Number(r['unallocated_students'] ?? 0),
      pendingAllocation: Number(r['pending_allocation'] ?? 0),
      activeAccounts: Number(r['active_accounts'] ?? 0),
      pendingAccounts: Number(r['pending_accounts'] ?? 0),
      failedEmailDeliveries: Number(r['failed_email_deliveries'] ?? 0),
      availableBeds: Number(r['available_beds'] ?? 0),
    };
  }

  /** Detailed account + allocation status for a single student. */
  async getStatus(id: string) {
    const rows = await runSql(
      `SELECT s.id, s.student_id, s.full_name, s.gender, s.faculty,
              s.email, s.phone, s.year_of_study, s.status AS student_status,
              d.name AS department,
              s.email_status, s.email_delivery_error, s.last_email_sent_at,
              u.id AS user_id, u.email AS account_email,
              u.activation_required, u.must_change_password,
              u.is_active AS account_active, u.activated_at,
              (SELECT a.id FROM allocations a
                WHERE a.student_id = s.id AND a.status = 'ACTIVE'
                ORDER BY a.allocated_at DESC LIMIT 1) AS allocation_id
       FROM students s
       LEFT JOIN departments d ON d.id = s.department_id
       LEFT JOIN users u ON u.id = s.user_id
       WHERE s.id = $1 LIMIT 1`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException('Student not found');
    const r = rows[0];
    const allocRows = await runSql(
      `SELECT a.id, a.status, a.allocated_at, a.source,
              b.name AS building_name, f.number AS floor_number,
              r2.room_number, bd.bed_number
       FROM allocations a
       LEFT JOIN beds bd ON bd.id = a.bed_id
       LEFT JOIN rooms r2 ON r2.id = bd.room_id
       LEFT JOIN floors f ON f.id = r2.floor_id
       LEFT JOIN buildings b ON b.id = f.building_id
       WHERE a.student_id = $1
       ORDER BY a.allocated_at DESC LIMIT 1`,
      [id],
    );
    const accountStatus = !r['user_id']
      ? 'NONE'
      : r['activation_required'] === true
        ? 'PENDING_ACTIVATION'
        : r['must_change_password'] === true
          ? 'PENDING_PASSWORD_CHANGE'
          : 'ACTIVE';
    return {
      id: String(r['id']),
      studentId: String(r['student_id']),
      fullName: String(r['full_name']),
      gender: r['gender'],
      faculty: r['faculty'],
      department: r['department'],
      email: r['email'] ?? r['account_email'],
      phone: r['phone'],
      yearOfStudy: r['year_of_study'],
      studentStatus: r['student_status'],
      accountStatus,
      accountActive: r['account_active'],
      activatedAt: r['activated_at'],
      emailStatus: r['email_status'],
      emailDeliveryError: r['email_delivery_error'],
      lastEmailSentAt: r['last_email_sent_at'],
      allocation: allocRows[0]
        ? {
            id: String(allocRows[0]['id']),
            status: String(allocRows[0]['status']),
            allocatedAt: allocRows[0]['allocated_at'],
            source: allocRows[0]['source'],
            building: allocRows[0]['building_name'],
            floor: allocRows[0]['floor_number'],
            room: allocRows[0]['room_number'],
            bed: allocRows[0]['bed_number'],
          }
        : null,
    };
  }

  /** Re-send the activation email for a pending student account (admin). */
  async resendActivation(id: string) {
    const rows = await runSql(
      `SELECT s.id, s.full_name, COALESCE(s.email, u.email) AS email,
              u.id AS user_id, u.activation_required, u.must_change_password
       FROM students s
       LEFT JOIN users u ON u.id = s.user_id
       WHERE s.id = $1 LIMIT 1`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException('Student not found');
    const r = rows[0];
    if (!r['user_id']) {
      throw new BadRequestException('Student has no login account');
    }
    if (!r['activation_required']) {
      throw new BadRequestException(
        r['must_change_password']
          ? 'Account already has a password; use password reset instead'
          : 'Account is already activated',
      );
    }
    const email = String(r['email'] ?? '');
    if (!email) throw new BadRequestException('Student has no email address');
    if (!this.authService) {
      throw new BadRequestException('Auth service unavailable');
    }
    try {
      await this.authService.issueActivationForUser(
        { id: String(r['user_id']), email },
        String(r['full_name'] ?? '') || null,
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await runSql(
        `UPDATE students SET email_status = 'FAILED', email_delivery_error = $2
         WHERE id = $1`,
        [id, message],
      );
      throw new BadRequestException(message);
    }
    await runSql(
      `UPDATE students SET email_status = 'SENT', email_delivery_error = NULL,
              last_email_sent_at = NOW()
       WHERE id = $1`,
      [id],
    );
    return { sent: true, email };
  }

  /** Manual allocation of a student to a specific bed by an admin/supervisor. */
  async manualAllocate(
    studentId: string,
    actorId: string,
    body: { bedId?: string; roomId?: string; notes?: string },
  ) {
    const student = await runSql(
      `SELECT id, student_id, gender, year_of_study FROM students WHERE id = $1 LIMIT 1`,
      [studentId],
    );
    if (!student[0]) throw new NotFoundException('Student not found');

    const existing = await runSql(
      `SELECT id FROM allocations WHERE student_id = $1 AND status IN ('ACTIVE','PENDING') LIMIT 1`,
      [studentId],
    );
    if (existing[0]) {
      throw new ConflictException(
        'Student already has an active or pending allocation',
      );
    }

    let bedId = body.bedId;
    if (!bedId && body.roomId) {
      const beds = await runSql(
        `SELECT id FROM beds WHERE room_id = $1 AND status = 'AVAILABLE'
         ORDER BY bed_number ASC LIMIT 1`,
        [body.roomId],
      );
      if (!beds[0]) {
        throw new BadRequestException('No available bed in the selected room');
      }
      bedId = String(beds[0]['id']);
    }
    if (!bedId) {
      throw new BadRequestException('bedId or roomId is required');
    }

    const yearRows = await runSql(
      `SELECT id FROM academic_years WHERE is_current = TRUE ORDER BY start_date DESC LIMIT 1`,
    );
    const yearRowsAny = yearRows[0]
      ? yearRows
      : await runSql(
          `SELECT id FROM academic_years ORDER BY start_date DESC LIMIT 1`,
        );
    const academicYearId = yearRowsAny[0] ? String(yearRowsAny[0]['id']) : null;
    if (!academicYearId) {
      throw new BadRequestException('No academic year configured');
    }

    const outcome = await commitSingleAllocation({
      studentCode: String(student[0]['student_id']),
      bedId,
      academicYearId,
      actorId,
      policy: await loadAllocationPolicy(),
      source: 'MANUAL',
      notes: body.notes ?? 'Manual allocation',
    });

    if (outcome.status !== 'ALLOCATED') {
      throw new BadRequestException(outcome.error ?? 'Allocation failed');
    }
    return {
      allocationId: outcome.allocationId,
      building: outcome.building,
      room: outcome.room,
      bed: outcome.bed,
      status: outcome.status,
    };
  }

  /** Admission reports: imported / allocated / pending / invalid / failed account / failed email. */
  async admissionReport(type: string): Promise<{
    headers: string[];
    rows: Array<Record<string, unknown>>;
  }> {
    const headers = [
      'student_id',
      'full_name',
      'gender',
      'department',
      'faculty',
      'year_of_study',
      'email',
      'phone',
      'building',
      'floor',
      'room',
      'allocation_status',
      'account_status',
      'email_status',
      'failure_reason',
    ];

    const baseSelect = `
      SELECT s.student_id, s.full_name, s.gender,
             d.name AS department, s.faculty, s.year_of_study,
             COALESCE(s.email, u.email) AS email, s.phone,
             (SELECT b.name FROM allocations a
                INNER JOIN beds bd ON bd.id = a.bed_id
                INNER JOIN rooms r ON r.id = bd.room_id
                INNER JOIN floors f ON f.id = r.floor_id
                INNER JOIN buildings b ON b.id = f.building_id
              WHERE a.student_id = s.id AND a.status = 'ACTIVE'
              ORDER BY a.allocated_at DESC LIMIT 1) AS building,
             (SELECT f.number FROM allocations a
                INNER JOIN beds bd ON bd.id = a.bed_id
                INNER JOIN rooms r ON r.id = bd.room_id
                INNER JOIN floors f ON f.id = r.floor_id
              WHERE a.student_id = s.id AND a.status = 'ACTIVE'
              ORDER BY a.allocated_at DESC LIMIT 1) AS floor,
             (SELECT r.room_number FROM allocations a
                INNER JOIN beds bd ON bd.id = a.bed_id
                INNER JOIN rooms r ON r.id = bd.room_id
              WHERE a.student_id = s.id AND a.status = 'ACTIVE'
              ORDER BY a.allocated_at DESC LIMIT 1) AS room,
             CASE WHEN EXISTS (SELECT 1 FROM allocations a
                               WHERE a.student_id = s.id AND a.status = 'ACTIVE')
                  THEN 'ALLOCATED' ELSE 'PENDING' END AS allocation_status,
             CASE
               WHEN u.id IS NULL THEN 'NONE'
               WHEN u.activation_required = TRUE THEN 'PENDING_ACTIVATION'
               WHEN u.must_change_password = TRUE THEN 'PENDING_PASSWORD_CHANGE'
               ELSE 'ACTIVE'
             END AS account_status,
             COALESCE(s.email_status, 'PENDING') AS email_status,
             COALESCE(s.email_delivery_error, '') AS failure_reason
      FROM students s
      INNER JOIN departments d ON d.id = s.department_id
      LEFT JOIN users u ON u.id = s.user_id
    `;

    const queries: Record<string, string> = {
      'imported': `${baseSelect} WHERE s.import_batch_id IS NOT NULL ORDER BY s.student_id`,
      'allocated': `${baseSelect} WHERE EXISTS (SELECT 1 FROM allocations a WHERE a.student_id = s.id AND a.status = 'ACTIVE') ORDER BY s.student_id`,
      'pending-allocation': `${baseSelect} WHERE NOT EXISTS (SELECT 1 FROM allocations a WHERE a.student_id = s.id AND a.status IN ('ACTIVE','PENDING')) ORDER BY s.student_id`,
      'failed-account': `${baseSelect} WHERE u.activation_required = TRUE AND (s.email_status = 'FAILED') ORDER BY s.student_id`,
      'failed-email': `${baseSelect} WHERE s.email_status = 'FAILED' ORDER BY s.student_id`,
    };

    const sql = queries[type];
    if (!sql) {
      if (type === 'invalid-records') {
        const batches = await runSql(
          `SELECT rows FROM student_import_batches ORDER BY created_at DESC LIMIT 1`,
        );
        const raw = batches[0]?.['rows'];
        const parsed: Array<Record<string, unknown>> =
          typeof raw === 'string' ? JSON.parse(raw) : (raw ?? []);
        const invalid = parsed.filter(
          (r) => r['validationStatus'] === 'INVALID' || r['importStatus'] === 'FAILED',
        );
        return {
          headers,
          rows: invalid.map((r) => ({
            student_id: r['studentId'] ?? '',
            full_name: r['fullName'] ?? '',
            gender: r['gender'] ?? '',
            department: r['department'] ?? '',
            faculty: r['faculty'] ?? '',
            year_of_study: r['yearOfStudy'] ?? '',
            email: r['email'] ?? '',
            phone: r['phone'] ?? '',
            building: '',
            floor: '',
            room: '',
            allocation_status: '',
            account_status: r['accountStatus'] ?? 'NOT_CREATED',
            email_status: r['emailStatus'] ?? 'NOT_SENT',
            failure_reason: (r['errors'] as string[] | undefined)?.join('; ') ?? '',
          })),
        };
      }
      throw new BadRequestException(`Unsupported report type '${type}'`);
    }
    const rows = await runSql(sql);
    return { headers, rows: rows as Array<Record<string, unknown>> };
  }
}
