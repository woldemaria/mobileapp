import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DB_CLIENT } from '../prisma/prisma.module.js';
import { runSql } from '../prisma/db-queries.js';
import { resolveStudentId as resolveStudentEntity } from '../common/student.util.js';
import { CreateLeaveDto } from './dto/create-leave.dto.js';
import { ReviewLeaveDto } from './dto/review-leave.dto.js';

@Injectable()
export class LeavesService {
  constructor(@Inject(DB_CLIENT) private readonly db: unknown) {}

  async apply(dto: CreateLeaveDto) {
    void this.db;
    const raw = dto as unknown as Record<string, unknown>;
    const studentId = await this.resolveStudentId(
      String(raw['studentId'] ?? raw['student_id'] ?? ''),
    );
    const leaveType = String(raw['leaveType'] ?? raw['leave_type'] ?? 'PERSONAL');
    const startDate = String(
      raw['startDate'] ?? raw['start_date'] ?? raw['departureDate'] ?? '',
    );
    const endDate = String(
      raw['endDate'] ?? raw['end_date'] ?? raw['returnDate'] ?? '',
    );
    const reason = (raw['reason'] ?? null) as string | null;

    if (!startDate || !endDate) {
      throw new BadRequestException(
        'startDate and endDate are required (or departureDate/returnDate)',
      );
    }

    const rows = await runSql(
      `INSERT INTO leaves (student_id, leave_type, start_date, end_date, reason, status)
       VALUES ($1, $2, $3::date, $4::date, $5, 'PENDING')
       RETURNING id, student_id, leave_type, start_date, end_date, reason, status, created_at`,
      [studentId, leaveType, startDate, endDate, reason],
    );
    return rows[0];
  }

  async list(userId: string, role?: string) {
    const isStudent = role === 'STUDENT';
    const params: unknown[] = [];
    const whereClause = isStudent ? 'WHERE s.user_id = $1' : '';
    if (isStudent) params.push(userId);

    return runSql(
      `SELECT l.id, l.student_id, s.student_id, s.full_name,
              l.leave_type, l.start_date, l.end_date, l.reason, l.status,
              l.review_notes, l.reviewed_at, l.returned_at, l.created_at
       FROM leaves l
       LEFT JOIN students s ON s.id = l.student_id
       ${whereClause}
       ORDER BY l.created_at DESC`,
      params,
    );
  }

  private async resolveStudentId(rawStudentId: string): Promise<string> {
    return resolveStudentEntity(rawStudentId);
  }

  async review(id: string, reviewerId: string, dto: ReviewLeaveDto) {
    const raw = dto as unknown as Record<string, unknown>;
    const status = String(raw['status'] ?? 'APPROVED').toUpperCase();
    const reviewNotes = (raw['reviewNotes'] ?? raw['review_notes'] ?? raw['notes'] ?? null) as string | null;

    const rows = await runSql(
      `UPDATE leaves
       SET status = $1,
           reviewed_by = $2,
           review_notes = COALESCE($3, review_notes),
           reviewed_at = NOW()
       WHERE id = $4
       RETURNING id, student_id, leave_type, start_date, end_date, status, reviewed_by, review_notes, reviewed_at`,
      [status, reviewerId, reviewNotes, id],
    );
    if (!rows[0]) {
      throw new NotFoundException('Leave request not found');
    }
    await this.notifyStudent(
      String(rows[0]['student_id'] ?? ''),
      status === 'APPROVED' ? 'Leave request approved' : 'Leave request rejected',
      `Your ${String(rows[0]['leave_type'] ?? 'leave')} request (${String(rows[0]['start_date'] ?? '').slice(0, 10)} → ${String(rows[0]['end_date'] ?? '').slice(0, 10)}) was ${status.toLowerCase()}${reviewNotes ? `: ${reviewNotes}` : ''}`,
      rows[0],
    );
    return rows[0];
  }

  async markReturned(id: string) {
    const rows = await runSql(
      `UPDATE leaves
       SET status = 'RETURNED',
           returned_at = NOW()
       WHERE id = $1
       RETURNING id, student_id, leave_type, start_date, end_date, status, returned_at`,
      [id],
    );
    if (!rows[0]) {
      throw new NotFoundException('Leave request not found');
    }
    await this.notifyStudent(
      String(rows[0]['student_id'] ?? ''),
      'Leave return recorded',
      `Your ${String(rows[0]['leave_type'] ?? 'leave')} leave has been marked as returned.`,
    );
    return rows[0];
  }

  /** Best-effort in-app notification to the student's user account. */
  private async notifyStudent(
    studentRowId: string,
    title: string,
    message: string,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _row?: unknown,
  ): Promise<void> {
    if (!studentRowId) return;
    const rows = await runSql(
      `SELECT user_id FROM students WHERE id = $1 LIMIT 1`,
      [studentRowId],
    );
    const userId = rows[0]?.['user_id'] as string | null | undefined;
    if (!userId) return;
    await runSql(
      `INSERT INTO notifications (user_id, title, message) VALUES ($1, $2, $3)`,
      [userId, title, message],
    );
  }

  async overdueReturns() {
    return runSql(
      `SELECT l.id, l.student_id, l.leave_type, l.start_date, l.end_date, l.status,
              s.student_id, s.full_name,
              (CURRENT_DATE - l.end_date)::int AS days_overdue
       FROM leaves l
       LEFT JOIN students s ON s.id = l.student_id
       WHERE l.status = 'APPROVED'
         AND l.end_date < CURRENT_DATE
       ORDER BY l.end_date ASC`,
    );
  }
}
