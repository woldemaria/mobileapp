import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DB_CLIENT } from '../prisma/prisma.module.js';
import { runInTx, runSql } from '../prisma/db-queries.js';
import { resolveStudentId as resolveStudentEntity } from '../common/student.util.js';
import { UserRole } from '../auth/roles.decorator.js';
import { AllocateRoomDto } from './dto/allocate-room.dto.js';
import { TransferRoomDto } from './dto/transfer-room.dto.js';
import { BulkImportDto } from './dto/bulk-import-preview.dto.js';
import {
  AllocationPolicyRules,
  BedCandidate,
  StudentCandidate,
} from './allocation-policy.types.js';
import {
  isBedAvailableFor,
  loadAllocationPolicy,
  loadBedCandidates,
  loadCurrentAcademicYear,
  loadStudentCandidates,
} from './allocation-policy.engine.js';
import { commitSingleAllocation } from './allocation-import.service.js';
import { isUuid } from './allocation-utils.js';

type Actor = { userId: string; role: UserRole };

interface BedContextRow {
  id: string;
  status: string;
  bed_number: string;
  room_id: string;
  room_number: string;
  room_type: string;
  capacity: number;
  room_is_active: boolean;
  room_is_accessible: boolean;
  room_gender: string | null;
  room_min_year: number | null;
  room_max_year: number | null;
  room_dept_restriction: unknown;
  room_special_needs: string | null;
  floor_number: number;
  building_id: string;
  building_code: string;
  building_name: string;
  building_gender: string | null;
  building_is_active: boolean;
  building_is_accessible: boolean;
  building_min_year: number | null;
  building_max_year: number | null;
  building_dept_restriction: unknown;
  building_year_restriction: unknown;
  is_accessible: boolean;
}

@Injectable()
export class AllocationsService {
  constructor(@Inject(DB_CLIENT) private readonly db: unknown) {}

  // =========================================================================
  // Manual allocation
  // =========================================================================

  async allocate(dto: AllocateRoomDto, actor: Actor) {
    void this.db;

    const student = await this.loadSingleStudent(dto.studentId);
    const academicYear = await this.resolveAcademicYear(
      dto.academicYearId ?? dto.academicYear,
    );
    const policy = await loadAllocationPolicy();
    const bedId = await this.resolveBedId(
      dto.bedId,
      dto.room ?? dto.roomNumber,
      dto.building,
      dto.roomType,
    );

    return runInTx(async (txRun) => {
      const bedRows = await txRun(
        `SELECT bd.id, bd.status, bd.bed_number, bd.is_accessible,
                r.id AS room_id, r.room_number, r.room_type, r.capacity,
                r.is_active AS room_is_active, r.is_accessible AS room_is_accessible,
                r.gender_restriction AS room_gender,
                r.min_year_of_study AS room_min_year, r.max_year_of_study AS room_max_year,
                r.department_restriction AS room_dept_restriction,
                r.special_needs AS room_special_needs,
                f.number AS floor_number,
                b.id AS building_id, b.code AS building_code, b.name AS building_name,
                b.gender AS building_gender, b.is_active AS building_is_active,
                b.is_accessible AS building_is_accessible,
                b.min_year_of_study AS building_min_year,
                b.max_year_of_study AS building_max_year,
                b.department_restriction AS building_dept_restriction,
                b.academic_year_restriction AS building_year_restriction
         FROM beds bd
         INNER JOIN rooms r ON r.id = bd.room_id
         INNER JOIN floors f ON f.id = r.floor_id
         INNER JOIN buildings b ON b.id = f.building_id
         WHERE bd.id = $1
         FOR UPDATE OF bd`,
        [bedId],
      );
      if (!bedRows[0]) throw new NotFoundException('Bed not found');
      const bed = this.toBedCandidate(bedRows[0]);

      await this.assertActorBuildingAccess(txRun, actor, bed.buildingId);
      await this.assertBedUsableForStudent(
        txRun,
        bed,
        student,
        policy,
        academicYear?.id ?? null,
      );

      const activeAlloc = await txRun(
        `SELECT id FROM allocations
         WHERE student_id = $1 AND status IN ('ACTIVE','PENDING')
         LIMIT 1`,
        [student.id],
      );
      if (activeAlloc.length > 0) {
        throw new ConflictException(
          'Student already has an active allocation. Use transfer instead.',
        );
      }

      const inserted = await txRun(
        `INSERT INTO allocations
           (student_id, bed_id, academic_year_id, status, notes, source, created_by, approved_by, approved_at)
         VALUES ($1, $2, $3, 'ACTIVE', $4, 'MANUAL', $5, $5, NOW())
         RETURNING id, student_id, bed_id, academic_year_id, status, notes, allocated_at`,
        [student.id, bedId, academicYear.id, dto.notes ?? null, actor.userId],
      );

      await txRun(
        `UPDATE beds SET status = 'OCCUPIED' WHERE id = $1 AND status = 'AVAILABLE'`,
        [bedId],
      );

      await txRun(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
         VALUES ($1, 'ALLOCATION_CREATE', 'allocations', $2, $3::jsonb)`,
        [
          actor.userId,
          String(inserted[0]['id']),
          JSON.stringify({
            studentId: student.id,
            studentCode: student.studentId,
            previousBuilding: null,
            previousRoom: null,
            previousBed: null,
            newBuilding: bed.buildingCode,
            newRoom: bed.roomNumber,
            newBed: bed.bedNumber,
            newBuildingId: bed.buildingId,
            newRoomId: bed.roomId,
            newBedId: bed.id,
            academicYearId: academicYear.id,
            source: 'MANUAL',
            role: actor.role,
            reason: dto.notes ?? null,
          }),
        ],
      );

      return {
        ...inserted[0],
        building: bed.buildingCode,
        room: bed.roomNumber,
        bed: bed.bedNumber,
      };
    });
  }

  async requestAllocation(dto: AllocateRoomDto, actor: Actor) {
    const student = await this.loadSingleStudent(dto.studentId);
    const academicYear = await this.resolveAcademicYear(
      dto.academicYearId ?? dto.academicYear,
    );
    const policy = await loadAllocationPolicy();
    const bedId = await this.resolveBedId(
      dto.bedId,
      dto.room ?? dto.roomNumber,
      dto.building,
      dto.roomType,
    );

    return runInTx(async (txRun) => {
      const bedRows = await txRun(
        `SELECT bd.id, bd.status, bd.bed_number, bd.is_accessible,
                r.id AS room_id, r.room_number, r.room_type, r.capacity,
                r.is_active AS room_is_active, r.is_accessible AS room_is_accessible,
                r.gender_restriction AS room_gender,
                r.min_year_of_study AS room_min_year, r.max_year_of_study AS room_max_year,
                r.department_restriction AS room_dept_restriction,
                r.special_needs AS room_special_needs,
                f.number AS floor_number,
                b.id AS building_id, b.code AS building_code, b.name AS building_name,
                b.gender AS building_gender, b.is_active AS building_is_active,
                b.is_accessible AS building_is_accessible,
                b.min_year_of_study AS building_min_year,
                b.max_year_of_study AS building_max_year,
                b.department_restriction AS building_dept_restriction,
                b.academic_year_restriction AS building_year_restriction
         FROM beds bd
         INNER JOIN rooms r ON r.id = bd.room_id
         INNER JOIN floors f ON f.id = r.floor_id
         INNER JOIN buildings b ON b.id = f.building_id
         WHERE bd.id = $1
         FOR UPDATE OF bd`,
        [bedId],
      );
      if (!bedRows[0]) throw new NotFoundException('Bed not found');
      const bed = this.toBedCandidate(bedRows[0]);
      await this.assertActorBuildingAccess(txRun, actor, bed.buildingId);
      await this.assertBedUsableForStudent(
        txRun,
        bed,
        student,
        policy,
        academicYear?.id ?? null,
      );

      const activeAlloc = await txRun(
        `SELECT id FROM allocations
         WHERE student_id = $1 AND status IN ('ACTIVE','PENDING') LIMIT 1`,
        [student.id],
      );
      if (activeAlloc.length > 0) {
        throw new ConflictException(
          'Student already has an active or pending allocation',
        );
      }

      const inserted = await txRun(
        `INSERT INTO allocations
           (student_id, bed_id, academic_year_id, status, notes, source, created_by)
         VALUES ($1, $2, $3, 'PENDING', $4, 'REQUEST', $5)
         RETURNING id, student_id, bed_id, academic_year_id, status, notes, allocated_at`,
        [student.id, bedId, academicYear.id, dto.notes ?? null, actor.userId],
      );

      await txRun(
        `UPDATE beds SET status = 'RESERVED' WHERE id = $1 AND status = 'AVAILABLE'`,
        [bedId],
      );

      await txRun(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
         VALUES ($1, 'ALLOCATION_REQUEST', 'allocations', $2, $3::jsonb)`,
        [
          actor.userId,
          String(inserted[0]['id']),
          JSON.stringify({
            studentId: student.id,
            studentCode: student.studentId,
            newBuilding: bed.buildingCode,
            newRoom: bed.roomNumber,
            newBed: bed.bedNumber,
            newBuildingId: bed.buildingId,
            newRoomId: bed.roomId,
            newBedId: bed.id,
            academicYearId: academicYear.id,
            requestedBy: actor.userId,
            role: actor.role,
            approvalStatus: 'PENDING',
          }),
        ],
      );

      return inserted[0];
    });
  }

  async approveAllocation(allocationId: string, actor: Actor, reason?: string) {
    return runInTx(async (txRun) => {
      const allocation = await this.lockAllocation(txRun, allocationId);
      if (String(allocation['status']) !== 'PENDING') {
        throw new BadRequestException(
          `Only pending allocations can be approved (current: ${String(allocation['status'])})`,
        );
      }
      await this.assertActorBuildingAccess(
        txRun,
        actor,
        String(allocation['building_id']),
      );

      const bedId = String(allocation['bed_id']);
      await txRun(`SELECT id FROM beds WHERE id = $1 FOR UPDATE`, [bedId]);

      const otherActive = await txRun(
        `SELECT id FROM allocations
         WHERE student_id = $1 AND status = 'ACTIVE' AND id <> $2 LIMIT 1`,
        [String(allocation['student_id']), allocationId],
      );
      if (otherActive.length > 0) {
        throw new ConflictException(
          'Student already has another active allocation',
        );
      }

      await txRun(
        `UPDATE allocations
         SET status = 'ACTIVE', approved_by = $2, approved_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND status = 'PENDING'`,
        [allocationId, actor.userId],
      );

      await txRun(
        `UPDATE beds SET status = 'OCCUPIED' WHERE id = $1 AND status = 'RESERVED'`,
        [bedId],
      );

      await txRun(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
         VALUES ($1, 'ALLOCATION_APPROVE', 'allocations', $2, $3::jsonb)`,
        [
          actor.userId,
          allocationId,
          JSON.stringify({
            studentId: String(allocation['student_id']),
            newBuilding: String(allocation['building_code'] ?? ''),
            newRoom: String(allocation['room_number'] ?? ''),
            newBed: String(allocation['bed_number'] ?? ''),
            newBuildingId: String(allocation['building_id']),
            newRoomId: String(allocation['room_id'] ?? ''),
            newBedId: bedId,
            academicYearId: String(allocation['academic_year_id']),
            approvedBy: actor.userId,
            role: actor.role,
            approvalStatus: 'APPROVED',
            reason: reason ?? null,
          }),
        ],
      );

      return { id: allocationId, status: 'ACTIVE' };
    });
  }

  async rejectAllocation(allocationId: string, actor: Actor, reason?: string) {
    return runInTx(async (txRun) => {
      const allocation = await this.lockAllocation(txRun, allocationId);
      if (String(allocation['status']) !== 'PENDING') {
        throw new BadRequestException(
          `Only pending allocations can be rejected (current: ${String(allocation['status'])})`,
        );
      }
      await this.assertActorBuildingAccess(
        txRun,
        actor,
        String(allocation['building_id']),
      );
      const bedId = String(allocation['bed_id']);

      await txRun(
        `UPDATE allocations
         SET status = 'REJECTED', rejected_by = $2, rejected_at = NOW(),
             rejection_reason = $3, released_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND status = 'PENDING'`,
        [allocationId, actor.userId, reason ?? null],
      );

      await txRun(
        `UPDATE beds SET status = 'AVAILABLE' WHERE id = $1 AND status = 'RESERVED'`,
        [bedId],
      );

      await txRun(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
         VALUES ($1, 'ALLOCATION_REJECT', 'allocations', $2, $3::jsonb)`,
        [
          actor.userId,
          allocationId,
          JSON.stringify({
            studentId: String(allocation['student_id']),
            newBuilding: String(allocation['building_code'] ?? ''),
            newRoom: String(allocation['room_number'] ?? ''),
            newBed: String(allocation['bed_number'] ?? ''),
            academicYearId: String(allocation['academic_year_id']),
            rejectedBy: actor.userId,
            role: actor.role,
            approvalStatus: 'REJECTED',
            reason: reason ?? null,
          }),
        ],
      );

      return { id: allocationId, status: 'REJECTED' };
    });
  }

  async cancelAllocation(allocationId: string, actor: Actor, reason?: string) {
    return runInTx(async (txRun) => {
      const allocation = await this.lockAllocation(txRun, allocationId);
      const status = String(allocation['status']);
      if (status !== 'ACTIVE' && status !== 'PENDING') {
        throw new BadRequestException(
          `Only active or pending allocations can be cancelled (current: ${status})`,
        );
      }
      await this.assertActorBuildingAccess(
        txRun,
        actor,
        String(allocation['building_id']),
      );
      const bedId = String(allocation['bed_id']);

      await txRun(
        `UPDATE allocations
         SET status = 'CANCELLED', released_at = NOW(), cancelled_by = $2,
             cancel_reason = $3, updated_at = NOW()
         WHERE id = $1`,
        [allocationId, actor.userId, reason ?? null],
      );

      await txRun(
        `UPDATE beds SET status = 'AVAILABLE'
         WHERE id = $1 AND status IN ('OCCUPIED','RESERVED')`,
        [bedId],
      );

      await txRun(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
         VALUES ($1, 'ALLOCATION_CANCEL', 'allocations', $2, $3::jsonb)`,
        [
          actor.userId,
          allocationId,
          JSON.stringify({
            studentId: String(allocation['student_id']),
            previousBuilding: String(allocation['building_code'] ?? ''),
            previousRoom: String(allocation['room_number'] ?? ''),
            previousBed: String(allocation['bed_number'] ?? ''),
            previousBuildingId: String(allocation['building_id']),
            previousRoomId: String(allocation['room_id'] ?? ''),
            previousBedId: bedId,
            academicYearId: String(allocation['academic_year_id']),
            cancelledBy: actor.userId,
            role: actor.role,
            reason: reason ?? null,
          }),
        ],
      );

      return { id: allocationId, status: 'CANCELLED' };
    });
  }

  // =========================================================================
  // Transfers
  // =========================================================================

  async transfer(dto: TransferRoomDto, actor: Actor) {
    if (!dto.studentId || !dto.newBedId) {
      throw new BadRequestException('studentId and newBedId are required');
    }
    const student = await this.loadSingleStudent(dto.studentId);
    const policy = await loadAllocationPolicy();

    return runInTx(async (txRun) => {
      const newBedRows = await txRun(
        `SELECT bd.id, bd.status, bd.bed_number, bd.is_accessible,
                r.id AS room_id, r.room_number, r.room_type, r.capacity,
                r.is_active AS room_is_active, r.is_accessible AS room_is_accessible,
                r.gender_restriction AS room_gender,
                r.min_year_of_study AS room_min_year, r.max_year_of_study AS room_max_year,
                r.department_restriction AS room_dept_restriction,
                r.special_needs AS room_special_needs,
                f.number AS floor_number,
                b.id AS building_id, b.code AS building_code, b.name AS building_name,
                b.gender AS building_gender, b.is_active AS building_is_active,
                b.is_accessible AS building_is_accessible,
                b.min_year_of_study AS building_min_year,
                b.max_year_of_study AS building_max_year,
                b.department_restriction AS building_dept_restriction,
                b.academic_year_restriction AS building_year_restriction
         FROM beds bd
         INNER JOIN rooms r ON r.id = bd.room_id
         INNER JOIN floors f ON f.id = r.floor_id
         INNER JOIN buildings b ON b.id = f.building_id
         WHERE bd.id = $1
         FOR UPDATE OF bd`,
        [dto.newBedId],
      );
      if (!newBedRows[0]) throw new NotFoundException('Target bed not found');
      const newBed = this.toBedCandidate(newBedRows[0]);

      const currentRows = await txRun(
        `SELECT a.id, a.bed_id, a.academic_year_id,
                bd.bed_number AS old_bed_number, r.room_number AS old_room_number,
                b.id AS old_building_id, b.code AS old_building_code,
                r.id AS old_room_id
         FROM allocations a
         INNER JOIN beds bd ON bd.id = a.bed_id
         INNER JOIN rooms r ON r.id = bd.room_id
         INNER JOIN floors f ON f.id = r.floor_id
         INNER JOIN buildings b ON b.id = f.building_id
         WHERE a.student_id = $1 AND a.status = 'ACTIVE'
         ORDER BY a.allocated_at DESC
         LIMIT 1
         FOR UPDATE OF a`,
        [student.id],
      );
      if (!currentRows[0]) {
        throw new NotFoundException('No active allocation found for student');
      }
      const current = currentRows[0];

      await this.assertActorBuildingAccess(
        txRun,
        actor,
        String(current['old_building_id']),
      );
      await this.assertActorBuildingAccess(txRun, actor, newBed.buildingId);

      if (String(current['bed_id']) === newBed.id) {
        throw new BadRequestException(
          'Student is already assigned to this bed',
        );
      }

      const academicYearId = String(current['academic_year_id']);
      const academicYear = await loadCurrentAcademicYear(academicYearId);
      await this.assertBedUsableForStudent(
        txRun,
        newBed,
        student,
        policy,
        academicYear?.id ?? null,
      );

      const oldBedId = String(current['bed_id']);

      await txRun(
        `UPDATE allocations
         SET status = 'TRANSFERRED', released_at = NOW(), updated_at = NOW(),
             notes = COALESCE($2, notes)
         WHERE id = $1`,
        [String(current['id']), dto.reason ?? dto.notes ?? null],
      );

      await txRun(
        `UPDATE beds SET status = 'AVAILABLE' WHERE id = $1 AND status = 'OCCUPIED'`,
        [oldBedId],
      );

      const nextAlloc = await txRun(
        `INSERT INTO allocations
           (student_id, bed_id, academic_year_id, status, notes, source, created_by, approved_by, approved_at)
         VALUES ($1, $2, $3, 'ACTIVE', $4, 'TRANSFER', $5, $5, NOW())
         RETURNING id, student_id, bed_id, academic_year_id, status, notes, allocated_at`,
        [
          student.id,
          newBed.id,
          academicYearId,
          dto.reason ?? dto.notes ?? null,
          actor.userId,
        ],
      );

      await txRun(`UPDATE beds SET status = 'OCCUPIED' WHERE id = $1`, [
        newBed.id,
      ]);

      if (dto.transferRequestId) {
        await txRun(
          `UPDATE transfer_requests
           SET status = 'APPROVED', reviewed_by = $2, reviewed_at = NOW(),
               review_notes = $3, new_allocation_id = $4
           WHERE id = $1 AND status = 'PENDING'`,
          [
            dto.transferRequestId,
            actor.userId,
            dto.reason ?? null,
            String(nextAlloc[0]['id']),
          ],
        );
      }

      await txRun(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
         VALUES ($1, 'ALLOCATION_TRANSFER', 'allocations', $2, $3::jsonb)`,
        [
          actor.userId,
          String(nextAlloc[0]['id']),
          JSON.stringify({
            studentId: student.id,
            studentCode: student.studentId,
            previousAllocationId: String(current['id']),
            previousBuildingId: String(current['old_building_id']),
            previousBuilding: String(current['old_building_code']),
            previousRoomId: String(current['old_room_id']),
            previousRoom: String(current['old_room_number']),
            previousBedId: oldBedId,
            previousBed: String(current['old_bed_number']),
            newBuildingId: newBed.buildingId,
            newBuilding: newBed.buildingCode,
            newRoomId: newBed.roomId,
            newRoom: newBed.roomNumber,
            newBedId: newBed.id,
            newBed: newBed.bedNumber,
            academicYearId,
            reason: dto.reason ?? dto.notes ?? null,
            transferRequestId: dto.transferRequestId ?? null,
            role: actor.role,
            approvalStatus: 'APPROVED',
          }),
        ],
      );

      return {
        ...nextAlloc[0],
        previous: {
          allocationId: String(current['id']),
          building: String(current['old_building_code']),
          room: String(current['old_room_number']),
          bed: String(current['old_bed_number']),
        },
        current: {
          building: newBed.buildingCode,
          room: newBed.roomNumber,
          bed: newBed.bedNumber,
        },
      };
    });
  }

  // =========================================================================
  // Transfer requests
  // =========================================================================

  async createTransferRequest(
    input: {
      studentId?: string;
      requestedBedId?: string;
      requestedRoomId?: string;
      requestedBuildingId?: string;
      reason?: string;
    },
    actor: Actor,
  ) {
    const student = await this.loadSingleStudent(input.studentId);
    if (actor.role === 'STUDENT') {
      const own = await runSql(
        `SELECT id FROM students WHERE id = $1 AND user_id = $2 LIMIT 1`,
        [student.id, actor.userId],
      );
      if (!own[0])
        throw new ForbiddenException(
          'You can only request transfers for yourself',
        );
    }

    const active = await runSql(
      `SELECT a.id, a.bed_id, f.building_id, r.id AS room_id
       FROM allocations a
       INNER JOIN beds bd ON bd.id = a.bed_id
       INNER JOIN rooms r ON r.id = bd.room_id
       INNER JOIN floors f ON f.id = r.floor_id
       WHERE a.student_id = $1 AND a.status = 'ACTIVE'
       ORDER BY a.allocated_at DESC LIMIT 1`,
      [student.id],
    );
    if (!active[0]) {
      throw new NotFoundException(
        'Student has no active allocation to transfer from',
      );
    }

    let requestedBedId: string | null = input.requestedBedId ?? null;
    if (!requestedBedId && input.requestedRoomId) {
      const bedRows = await runSql(
        `SELECT id FROM beds WHERE room_id = $1 AND status = 'AVAILABLE'
         ORDER BY bed_number ASC LIMIT 1`,
        [input.requestedRoomId],
      );
      if (!bedRows[0]) {
        throw new ConflictException('No available bed in the requested room');
      }
      requestedBedId = String(bedRows[0]['id']);
    }
    if (requestedBedId) {
      const bedRows = await runSql(
        `SELECT id, status FROM beds WHERE id = $1 LIMIT 1`,
        [requestedBedId],
      );
      if (!bedRows[0]) throw new NotFoundException('Requested bed not found');
      if (String(bedRows[0]['status']) !== 'AVAILABLE') {
        throw new ConflictException('Requested bed is not available');
      }
    }

    const inserted = await runSql(
      `INSERT INTO transfer_requests
         (student_id, from_allocation_id, requested_bed_id, requested_building_id,
          requested_room_id, reason, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')
       RETURNING id, student_id, from_allocation_id, requested_bed_id,
                 requested_building_id, requested_room_id, reason, status, created_at`,
      [
        student.id,
        String(active[0]['id']),
        requestedBedId,
        input.requestedBuildingId ?? null,
        input.requestedRoomId ?? null,
        input.reason ?? null,
      ],
    );

    await runSql(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
       VALUES ($1, 'TRANSFER_REQUEST', 'transfer_requests', $2, $3::jsonb)`,
      [
        actor.userId,
        String(inserted[0]['id']),
        JSON.stringify({
          studentId: student.id,
          studentCode: student.studentId,
          fromAllocationId: String(active[0]['id']),
          requestedBedId,
          requestedRoomId: input.requestedRoomId ?? null,
          reason: input.reason ?? null,
          role: actor.role,
          approvalStatus: 'PENDING',
        }),
      ],
    );
    return inserted[0];
  }

  async listTransferRequests(
    actor: Actor,
    query: {
      status?: string;
      studentId?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const offset = (page - 1) * limit;
    const params: unknown[] = [];
    const where: string[] = [];

    if (query.status) {
      params.push(query.status.toUpperCase());
      where.push(`tr.status = $${params.length}`);
    }
    if (query.studentId) {
      params.push(query.studentId);
      where.push(`tr.student_id = $${params.length}::uuid`);
    }
    if (actor.role === 'STUDENT') {
      params.push(actor.userId);
      where.push(`s.user_id = $${params.length}::uuid`);
    }
    if (actor.role === 'SUPERVISOR') {
      params.push(actor.userId);
      where.push(`EXISTS (
        SELECT 1 FROM supervisor_building_assignments sba
        WHERE sba.supervisor_id = $${params.length}::uuid
          AND sba.is_active = TRUE
          AND sba.building_id = f.building_id
      )`);
    }
    if (actor.role === 'PROCTOR') {
      params.push(actor.userId);
      where.push(`EXISTS (
        SELECT 1 FROM proctor_building_assignments pba
        WHERE pba.proctor_id = $${params.length}::uuid
          AND pba.is_active = TRUE
          AND pba.building_id = f.building_id
      )`);
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRows = await runSql(
      `SELECT COUNT(*)::int AS total
       FROM transfer_requests tr
       INNER JOIN students s ON s.id = tr.student_id
       LEFT JOIN allocations a ON a.id = tr.from_allocation_id
       LEFT JOIN beds bd ON bd.id = a.bed_id
       LEFT JOIN rooms r ON r.id = bd.room_id
       LEFT JOIN floors f ON f.id = r.floor_id
       ${whereClause}`,
      params,
    );
    const total = Number(countRows[0]?.['total'] ?? 0);
    const dataParams = [...params, limit, offset];
    const items = await runSql(
      `SELECT tr.id, tr.student_id, tr.from_allocation_id, tr.requested_bed_id,
              tr.requested_building_id, tr.requested_room_id, tr.reason, tr.status,
              tr.reviewed_by, tr.reviewed_at, tr.review_notes, tr.new_allocation_id,
              tr.created_at,
              s.student_id AS student_code, s.full_name,
              b.code AS current_building_code, r.room_number AS current_room,
              bd.bed_number AS current_bed,
              rb.code AS requested_building_code, rr.room_number AS requested_room,
              rbd.bed_number AS requested_bed
       FROM transfer_requests tr
       INNER JOIN students s ON s.id = tr.student_id
       LEFT JOIN allocations a ON a.id = tr.from_allocation_id
       LEFT JOIN beds bd ON bd.id = a.bed_id
       LEFT JOIN rooms r ON r.id = bd.room_id
       LEFT JOIN floors f ON f.id = r.floor_id
       LEFT JOIN buildings b ON b.id = f.building_id
       LEFT JOIN beds rbd ON rbd.id = tr.requested_bed_id
       LEFT JOIN rooms rr ON rr.id = rbd.room_id
       LEFT JOIN floors rf ON rf.id = rr.floor_id
       LEFT JOIN buildings rb ON rb.id = rf.building_id
       ${whereClause}
       ORDER BY tr.created_at DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );
    return { items, total, page, limit };
  }

  async approveTransferRequest(
    requestId: string,
    actor: Actor,
    body: { bedId?: string; reason?: string; notes?: string },
  ) {
    const rows = await runSql(
      `SELECT id, student_id, requested_bed_id, status
       FROM transfer_requests WHERE id = $1 LIMIT 1`,
      [requestId],
    );
    if (!rows[0]) throw new NotFoundException('Transfer request not found');
    if (String(rows[0]['status']) !== 'PENDING') {
      throw new BadRequestException('Transfer request is not pending');
    }
    const bedId =
      body.bedId ??
      (rows[0]['requested_bed_id']
        ? String(rows[0]['requested_bed_id'])
        : null);
    if (!bedId) {
      throw new BadRequestException(
        'No bed was requested; provide bedId to approve this transfer request',
      );
    }
    const result = await this.transfer(
      {
        studentId: String(rows[0]['student_id']),
        newBedId: bedId,
        reason: body.reason ?? body.notes ?? undefined,
        transferRequestId: requestId,
      },
      actor,
    );
    return result;
  }

  async rejectTransferRequest(requestId: string, actor: Actor, notes?: string) {
    const rows = await runSql(
      `SELECT id, student_id, status FROM transfer_requests WHERE id = $1 LIMIT 1`,
      [requestId],
    );
    if (!rows[0]) throw new NotFoundException('Transfer request not found');
    if (String(rows[0]['status']) !== 'PENDING') {
      throw new BadRequestException('Transfer request is not pending');
    }
    await runSql(
      `UPDATE transfer_requests
       SET status = 'REJECTED', reviewed_by = $2, reviewed_at = NOW(), review_notes = $3
       WHERE id = $1 AND status = 'PENDING'`,
      [requestId, actor.userId, notes ?? null],
    );
    await runSql(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
       VALUES ($1, 'TRANSFER_REQUEST_REJECT', 'transfer_requests', $2, $3::jsonb)`,
      [
        actor.userId,
        requestId,
        JSON.stringify({
          studentId: String(rows[0]['student_id']),
          role: actor.role,
          approvalStatus: 'REJECTED',
          reason: notes ?? null,
        }),
      ],
    );
    return { id: requestId, status: 'REJECTED' };
  }

  // =========================================================================
  // Queries
  // =========================================================================

  async history(studentId: string, user?: Actor) {
    const student = await this.loadSingleStudent(studentId);

    if (user?.role === 'STUDENT') {
      const own = await runSql(
        `SELECT id FROM students WHERE id = $1 AND user_id = $2 LIMIT 1`,
        [student.id, user.userId],
      );
      if (!own.length) throw new ForbiddenException('Access denied');
    }

    const scope = this.buildingScopeClause(user, 'f.building_id', 'h');
    const allocations = await runSql(
      `SELECT a.id, a.student_id, a.bed_id, a.academic_year_id, a.status,
              a.notes, a.allocated_at, a.released_at, a.source,
              a.rejection_reason, a.cancel_reason,
              b.code AS building_code, b.name AS building_name,
              r.room_number, bd.bed_number,
              ay.name AS academic_year_name
       FROM allocations a
       LEFT JOIN beds bd ON bd.id = a.bed_id
       LEFT JOIN rooms r ON r.id = bd.room_id
       LEFT JOIN floors f ON f.id = r.floor_id
       LEFT JOIN buildings b ON b.id = f.building_id
       LEFT JOIN academic_years ay ON ay.id = a.academic_year_id
       WHERE a.student_id = $1
         ${scope.clause}
       ORDER BY a.allocated_at DESC`,
      [student.id, ...scope.params],
    );

    return {
      studentId: student.id,
      studentCode: student.studentId,
      fullName: student.fullName,
      allocations,
    };
  }

  async summary(academicYearId?: string, actor?: Actor) {
    if (actor?.role === 'SUPERVISOR' || actor?.role === 'PROCTOR') {
      const params: unknown[] = [actor.userId];
      let yearFilter = '';
      if (academicYearId) {
        params.push(academicYearId);
        yearFilter = `AND a.academic_year_id = $2::uuid`;
      }
      const table =
        actor.role === 'SUPERVISOR'
          ? 'supervisor_building_assignments'
          : 'proctor_building_assignments';
      const column =
        actor.role === 'SUPERVISOR' ? 'supervisor_id' : 'proctor_id';
      const allocatedRows = await runSql(
        `SELECT COUNT(DISTINCT a.student_id)::int AS c
         FROM allocations a
         INNER JOIN beds bd ON bd.id = a.bed_id
         INNER JOIN rooms r ON r.id = bd.room_id
         INNER JOIN floors f ON f.id = r.floor_id
         WHERE a.status = 'ACTIVE'
           ${yearFilter}
           AND EXISTS (
             SELECT 1 FROM ${table} sba
             WHERE sba.${column} = $1::uuid
               AND sba.building_id = f.building_id
               AND sba.is_active = TRUE
           )`,
        params,
      );
      return {
        academicYearId: academicYearId ?? null,
        totalStudents: null,
        allocated: Number(allocatedRows[0]?.['c'] ?? 0),
        pending: null,
        allocationRate: null,
      };
    }

    const totalRows = await runSql(`SELECT COUNT(*)::int AS c FROM students`);
    const allocRows = academicYearId
      ? await runSql(
          `SELECT COUNT(DISTINCT student_id)::int AS c
           FROM allocations WHERE status = 'ACTIVE' AND academic_year_id = $1::uuid`,
          [academicYearId],
        )
      : await runSql(
          `SELECT COUNT(DISTINCT student_id)::int AS c
           FROM allocations WHERE status = 'ACTIVE'`,
        );
    const totalStudents = Number(totalRows[0]?.['c'] ?? 0);
    const allocated = Number(allocRows[0]?.['c'] ?? 0);
    const pending = Math.max(0, totalStudents - allocated);
    return {
      academicYearId: academicYearId ?? null,
      totalStudents,
      allocated,
      pending,
      allocationRate:
        totalStudents === 0
          ? 0
          : Number(((allocated / totalStudents) * 100).toFixed(1)),
    };
  }

  async getMyAllocation(userId: string) {
    if (!userId) return null;
    const rows = await runSql(
      `SELECT
         a.id, a.student_id, a.bed_id, a.status, a.allocated_at, a.released_at,
         a.source, a.notes,
         s.student_id AS student_code, s.full_name,
         bd.bed_number AS bed_code, bd.bed_number,
         r.room_number, r.room_type, r.capacity,
         f.number AS floor_number,
         bg.id AS building_id, bg.code AS building_code, bg.name AS building_name
       FROM allocations a
       INNER JOIN students s ON s.id = a.student_id
       LEFT JOIN beds bd ON bd.id = a.bed_id
       LEFT JOIN rooms r ON r.id = bd.room_id
       LEFT JOIN floors f ON f.id = r.floor_id
       LEFT JOIN buildings bg ON bg.id = f.building_id
       WHERE s.user_id = $1
       ORDER BY
         CASE WHEN a.status = 'ACTIVE' THEN 0 ELSE 1 END,
         a.allocated_at DESC NULLS LAST
       LIMIT 1`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /**
   * Student allocation list: registered students joined with their current
   * allocation and bed availability context. Supports search, filters and
   * pagination for the Flutter allocation management screen.
   */
  async listStudentAllocations(query: {
    search?: string;
    departmentId?: string;
    gender?: string;
    yearOfStudy?: number;
    academicYearId?: string;
    status?: string;
    buildingId?: string;
    floorId?: string;
    roomId?: string;
    dormitoryId?: string;
    page?: number;
    limit?: number;
    sortBy?: string;
    sortOrder?: string;
  }) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const offset = (page - 1) * limit;
    const params: unknown[] = [];
    const where: string[] = [];

    if (query.search?.trim()) {
      params.push(`%${query.search.trim()}%`);
      where.push(
        `(s.student_id ILIKE $${params.length} OR s.full_name ILIKE $${params.length} OR COALESCE(s.email, u.email) ILIKE $${params.length})`,
      );
    }
    if (query.departmentId) {
      params.push(query.departmentId);
      where.push(`s.department_id = $${params.length}::uuid`);
    }
    if (query.gender) {
      params.push(query.gender.toUpperCase());
      where.push(`UPPER(s.gender) = $${params.length}`);
    }
    if (query.yearOfStudy) {
      params.push(query.yearOfStudy);
      where.push(`s.year_of_study = $${params.length}`);
    }
    if (query.academicYearId) {
      params.push(query.academicYearId);
      where.push(`s.academic_year_id = $${params.length}::uuid`);
    }
    if (query.buildingId) {
      params.push(query.buildingId);
      where.push(`b.id = $${params.length}::uuid`);
    }
    if (query.floorId) {
      params.push(query.floorId);
      where.push(`f.id = $${params.length}::uuid`);
    }
    if (query.roomId) {
      params.push(query.roomId);
      where.push(`r.id = $${params.length}::uuid`);
    }
    if (query.dormitoryId) {
      params.push(query.dormitoryId);
      where.push(`b.id = $${params.length}::uuid`);
    }
    if (query.status) {
      const status = query.status.toUpperCase();
      if (status === 'ALLOCATED') {
        where.push(`a.id IS NOT NULL`);
      } else if (status === 'UNALLOCATED') {
        where.push(`a.id IS NULL`);
      } else {
        params.push(status);
        where.push(`a.status = $${params.length}`);
      }
    }

    const allowedSort: Record<string, string> = {
      studentId: 's.student_id',
      fullName: 's.full_name',
      department: 'd.name',
      yearOfStudy: 's.year_of_study',
      gender: 's.gender',
      status: 'a.status',
      allocatedAt: 'a.allocated_at',
    };
    const sortColumn = allowedSort[query.sortBy ?? ''] ?? 's.student_id';
    const sortOrder =
      query.sortOrder?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const baseFrom = `
      FROM students s
      LEFT JOIN departments d ON d.id = s.department_id
      LEFT JOIN users u ON u.id = s.user_id
      LEFT JOIN LATERAL (
        SELECT a1.id, a1.status, a1.allocated_at, a1.bed_id, a1.notes
        FROM allocations a1
        WHERE a1.student_id = s.id AND a1.status IN ('ACTIVE','PENDING')
        ORDER BY a1.allocated_at DESC LIMIT 1
      ) a ON TRUE
      LEFT JOIN beds bd ON bd.id = a.bed_id
      LEFT JOIN rooms r ON r.id = bd.room_id
      LEFT JOIN floors f ON f.id = r.floor_id
      LEFT JOIN buildings b ON b.id = f.building_id
    `;

    const countRows = await runSql(
      `SELECT COUNT(*)::int AS total ${baseFrom} ${whereClause}`,
      params,
    );
    const total = Number(countRows[0]?.['total'] ?? 0);
    const dataParams = [...params, limit, offset];
    const items = await runSql(
      `SELECT s.id, s.student_id, s.full_name, s.gender, s.year_of_study,
              COALESCE(s.email, u.email) AS email, s.phone, s.faculty,
              s.academic_year_id, ay.name AS academic_year_name,
              CASE
                WHEN u.id IS NULL THEN 'NONE'
                WHEN u.activation_required = TRUE THEN 'PENDING_ACTIVATION'
                WHEN u.must_change_password = TRUE THEN 'PENDING_PASSWORD_CHANGE'
                ELSE 'ACTIVE'
              END AS account_status,
              s.status AS student_status, s.eligible_for_allocation,
              s.eligible_for_allocation_reason, s.accessibility_required,
              s.has_disability, s.special_accommodation, s.is_returning_student,
              d.id AS department_id, d.name AS department, d.code AS department_code,
              a.id AS allocation_id, a.status AS allocation_status,
              a.allocated_at,
              b.id AS building_id, b.code AS building_code, b.name AS building_name,
              f.id AS floor_id, f.number AS floor_number,
              r.id AS room_id, r.room_number, bd.id AS bed_id, bd.bed_number
       ${baseFrom}
       LEFT JOIN academic_years ay ON ay.id = s.academic_year_id
       ${whereClause}
       ORDER BY ${sortColumn} ${sortOrder}, s.id ASC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );

    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getStudentAllocationDetail(studentId: string, actor: Actor) {
    const student = await this.loadSingleStudent(studentId);
    if (actor.role === 'STUDENT') {
      const own = await runSql(
        `SELECT id FROM students WHERE id = $1 AND user_id = $2 LIMIT 1`,
        [student.id, actor.userId],
      );
      if (!own[0]) throw new ForbiddenException('Access denied');
    }
    const history = await this.history(student.id, actor);
    const extraRows = await runSql(
      `SELECT COALESCE(s.email, u.email) AS email, s.phone, s.faculty,
              ay.name AS academic_year_name,
              CASE
                WHEN u.id IS NULL THEN 'NONE'
                WHEN u.activation_required = TRUE THEN 'PENDING_ACTIVATION'
                WHEN u.must_change_password = TRUE THEN 'PENDING_PASSWORD_CHANGE'
                ELSE 'ACTIVE'
              END AS account_status,
              u.activated_at, s.email_status
       FROM students s
       LEFT JOIN users u ON u.id = s.user_id
       LEFT JOIN academic_years ay ON ay.id = s.academic_year_id
       WHERE s.id = $1 LIMIT 1`,
      [student.id],
    );
    const extra = extraRows[0] ?? {};
    const rows = await runSql(
      `SELECT a.id, a.status, a.allocated_at, a.notes, a.source,
              b.code AS building_code, b.name AS building_name,
              r.room_number, r.room_type, bd.bed_number,
              f.number AS floor_number
       FROM allocations a
       LEFT JOIN beds bd ON bd.id = a.bed_id
       LEFT JOIN rooms r ON r.id = bd.room_id
       LEFT JOIN floors f ON f.id = r.floor_id
       LEFT JOIN buildings b ON b.id = f.building_id
       WHERE a.student_id = $1 AND a.status IN ('ACTIVE','PENDING')
       ORDER BY a.allocated_at DESC LIMIT 1`,
      [student.id],
    );
    return {
      student: {
        id: student.id,
        studentId: student.studentId,
        fullName: student.fullName,
        gender: student.gender,
        yearOfStudy: student.yearOfStudy,
        department: student.departmentName,
        departmentCode: student.departmentCode,
        isEligible: student.isEligible,
        eligibilityReason: student.eligibilityReason,
        accessibilityRequired: student.accessibilityRequired,
        specialAccommodation: student.specialAccommodation,
        isReturningStudent: student.isReturningStudent,
        email: extra['email'] ?? null,
        phone: extra['phone'] ?? null,
        faculty: extra['faculty'] ?? null,
        academicYearName: extra['academic_year_name'] ?? null,
        accountStatus: extra['account_status'] ?? 'NONE',
        accountActivatedAt: extra['activated_at'] ?? null,
        emailStatus: extra['email_status'] ?? null,
      },
      currentAllocation: rows[0] ?? null,
      history: history.allocations,
    };
  }

  async listEligibleStudents(query: {
    search?: string;
    departmentId?: string;
    gender?: string;
    yearOfStudy?: number;
    eligible?: boolean;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const offset = (page - 1) * limit;
    const params: unknown[] = [];
    const where: string[] = [];
    if (query.search?.trim()) {
      params.push(`%${query.search.trim()}%`);
      where.push(
        `(s.student_id ILIKE $${params.length} OR s.full_name ILIKE $${params.length})`,
      );
    }
    if (query.departmentId) {
      params.push(query.departmentId);
      where.push(`s.department_id = $${params.length}::uuid`);
    }
    if (query.gender) {
      params.push(query.gender.toUpperCase());
      where.push(`UPPER(s.gender) = $${params.length}`);
    }
    if (query.yearOfStudy) {
      params.push(query.yearOfStudy);
      where.push(`s.year_of_study = $${params.length}`);
    }
    if (query.eligible !== undefined) {
      params.push(query.eligible);
      where.push(`s.eligible_for_allocation = $${params.length}`);
    }
    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRows = await runSql(
      `SELECT COUNT(*)::int AS total FROM students s ${whereClause}`,
      params,
    );
    const dataParams = [...params, limit, offset];
    const items = await runSql(
      `SELECT s.id, s.student_id, s.full_name, s.gender, s.year_of_study,
              s.status, s.eligible_for_allocation, s.eligible_for_allocation_reason,
              s.accessibility_required, s.has_disability, s.special_accommodation,
              s.is_returning_student,
              d.name AS department, d.code AS department_code,
              EXISTS (
                SELECT 1 FROM allocations a
                WHERE a.student_id = s.id AND a.status IN ('ACTIVE','PENDING')
              ) AS has_allocation
       FROM students s
       LEFT JOIN departments d ON d.id = s.department_id
       ${whereClause}
       ORDER BY s.student_id ASC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );
    return {
      items,
      total: Number(countRows[0]?.['total'] ?? 0),
      page,
      limit,
    };
  }

  async updateStudentEligibility(
    studentId: string,
    body: {
      eligible?: boolean;
      reason?: string | null;
      accessibilityRequired?: boolean;
      hasDisability?: boolean;
      specialAccommodation?: string | null;
      isReturningStudent?: boolean;
      preferredBuildingId?: string | null;
      preferredRoomId?: string | null;
    },
    actor: Actor,
  ) {
    const student = await this.loadSingleStudent(studentId);
    const sets: string[] = [];
    const params: unknown[] = [];
    const push = (column: string, value: unknown) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (body.eligible !== undefined)
      push('eligible_for_allocation', body.eligible);
    if (body.reason !== undefined)
      push('eligible_for_allocation_reason', body.reason);
    if (body.accessibilityRequired !== undefined)
      push('accessibility_required', body.accessibilityRequired);
    if (body.hasDisability !== undefined)
      push('has_disability', body.hasDisability);
    if (body.specialAccommodation !== undefined)
      push('special_accommodation', body.specialAccommodation);
    if (body.isReturningStudent !== undefined)
      push('is_returning_student', body.isReturningStudent);
    if (
      body.preferredBuildingId !== undefined ||
      body.preferredRoomId !== undefined
    ) {
      const existing = await runSql(
        `SELECT preferences FROM students WHERE id = $1 LIMIT 1`,
        [student.id],
      );
      const current = (existing[0]?.['preferences'] ?? {}) as Record<
        string,
        unknown
      >;
      const next = {
        ...current,
        ...(body.preferredBuildingId !== undefined
          ? { preferredBuildingId: body.preferredBuildingId }
          : {}),
        ...(body.preferredRoomId !== undefined
          ? { preferredRoomId: body.preferredRoomId }
          : {}),
      };
      push('preferences', JSON.stringify(next));
    }
    if (sets.length === 0) {
      throw new BadRequestException('No eligibility fields supplied');
    }
    params.push(student.id);
    const updated = await runSql(
      `UPDATE students SET ${sets.join(', ')} WHERE id = $${params.length}
       RETURNING id, student_id, full_name, eligible_for_allocation,
                 eligible_for_allocation_reason, accessibility_required,
                 has_disability, special_accommodation, is_returning_student, preferences`,
      params,
    );
    await runSql(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
       VALUES ($1, 'STUDENT_ELIGIBILITY_UPDATE', 'students', $2, $3::jsonb)`,
      [actor.userId, student.id, JSON.stringify(body)],
    );
    return updated[0];
  }

  async availableBuildings() {
    const rows = await runSql(
      `SELECT b.id, b.name, b.code, b.gender, b.is_active, b.is_accessible,
              b.min_year_of_study, b.max_year_of_study,
              COUNT(DISTINCT r.id)::int AS total_rooms,
              COUNT(bd.id)::int AS total_beds,
              COUNT(bd.id) FILTER (WHERE bd.status = 'AVAILABLE')::int AS available_beds,
              COUNT(bd.id) FILTER (WHERE bd.status = 'OCCUPIED')::int AS occupied_beds,
              COUNT(bd.id) FILTER (WHERE bd.status = 'RESERVED')::int AS reserved_beds,
              COUNT(bd.id) FILTER (WHERE bd.status = 'MAINTENANCE')::int AS maintenance_beds
       FROM buildings b
       LEFT JOIN floors f ON f.building_id = b.id
       LEFT JOIN rooms r ON r.floor_id = f.id
       LEFT JOIN beds bd ON bd.room_id = r.id
       WHERE b.is_active = TRUE
       GROUP BY b.id
       ORDER BY b.code ASC`,
    );
    return rows;
  }

  async availableFloors(buildingId: string) {
    return runSql(
      `SELECT f.id, f.number, f.building_id,
              COUNT(DISTINCT r.id)::int AS room_count,
              COUNT(bd.id) FILTER (WHERE bd.status = 'AVAILABLE')::int AS available_beds
       FROM floors f
       LEFT JOIN rooms r ON r.floor_id = f.id
       LEFT JOIN beds bd ON bd.room_id = r.id
       WHERE f.building_id = $1::uuid
       GROUP BY f.id, f.number, f.building_id
       ORDER BY f.number ASC`,
      [buildingId],
    );
  }

  async availableRooms(buildingId?: string, floorId?: string) {
    const params: unknown[] = [];
    const where: string[] = [`r.is_active = TRUE`, `b.is_active = TRUE`];
    if (buildingId) {
      params.push(buildingId);
      where.push(`b.id = $${params.length}::uuid`);
    }
    if (floorId) {
      params.push(floorId);
      where.push(`f.id = $${params.length}::uuid`);
    }
    const rows = await runSql(
      `SELECT r.id, r.room_number, r.room_type, r.capacity, r.is_accessible,
              r.gender_restriction, r.special_needs, r.priority,
              f.id AS floor_id, f.number AS floor_number,
              b.id AS building_id, b.code AS building_code, b.name AS building_name,
              b.gender AS building_gender,
              COUNT(bd.id)::int AS total_beds,
              COUNT(bd.id) FILTER (WHERE bd.status = 'AVAILABLE')::int AS available_beds,
              COUNT(bd.id) FILTER (WHERE bd.status = 'OCCUPIED')::int AS occupied_beds,
              COUNT(bd.id) FILTER (WHERE bd.status = 'RESERVED')::int AS reserved_beds,
              COUNT(bd.id) FILTER (WHERE bd.status = 'MAINTENANCE')::int AS maintenance_beds
       FROM rooms r
       INNER JOIN floors f ON f.id = r.floor_id
       INNER JOIN buildings b ON b.id = f.building_id
       LEFT JOIN beds bd ON bd.room_id = r.id
       WHERE ${where.join(' AND ')}
       GROUP BY r.id, f.id, b.id
       ORDER BY b.code ASC, f.number ASC, r.room_number ASC`,
      params,
    );
    return rows;
  }

  async availableBeds(roomId: string, includeUnavailable = false) {
    const rows = await runSql(
      `SELECT bd.id, bd.bed_number, bd.status, bd.is_accessible,
              r.id AS room_id, r.room_number, r.room_type, r.capacity,
              f.number AS floor_number,
              b.id AS building_id, b.code AS building_code, b.name AS building_name,
              a.id AS allocation_id, s.student_id AS occupant_student_code,
              s.full_name AS occupant_name, a.allocated_at
       FROM beds bd
       INNER JOIN rooms r ON r.id = bd.room_id
       INNER JOIN floors f ON f.id = r.floor_id
       INNER JOIN buildings b ON b.id = f.building_id
       LEFT JOIN allocations a
         ON a.bed_id = bd.id AND a.status IN ('ACTIVE','PENDING')
       LEFT JOIN students s ON s.id = a.student_id
       WHERE r.id = $1::uuid
         ${includeUnavailable ? '' : `AND bd.status = 'AVAILABLE'`}
       ORDER BY bd.bed_number ASC`,
      [roomId],
    );
    return rows;
  }

  async pendingApprovals(actor: Actor) {
    const params: unknown[] = [];
    const where: string[] = [`a.status = 'PENDING'`];
    if (actor.role === 'SUPERVISOR') {
      params.push(actor.userId);
      where.push(`EXISTS (
        SELECT 1 FROM supervisor_building_assignments sba
        WHERE sba.supervisor_id = $${params.length}::uuid
          AND sba.is_active = TRUE
          AND sba.building_id = f.building_id
      )`);
    } else if (actor.role === 'PROCTOR') {
      params.push(actor.userId);
      where.push(`EXISTS (
        SELECT 1 FROM proctor_building_assignments pba
        WHERE pba.proctor_id = $${params.length}::uuid
          AND pba.is_active = TRUE
          AND pba.building_id = f.building_id
      )`);
    }
    return runSql(
      `SELECT a.id, a.student_id, a.bed_id, a.status, a.notes, a.allocated_at,
              a.source, s.student_id AS student_code, s.full_name,
              b.code AS building_code, r.room_number, bd.bed_number
       FROM allocations a
       INNER JOIN students s ON s.id = a.student_id
       INNER JOIN beds bd ON bd.id = a.bed_id
       INNER JOIN rooms r ON r.id = bd.room_id
       INNER JOIN floors f ON f.id = r.floor_id
       INNER JOIN buildings b ON b.id = f.building_id
       WHERE ${where.join(' AND ')}
       ORDER BY a.allocated_at ASC`,
      params,
    );
  }

  // Legacy bulk import DTO (kept for compatibility with the existing route).
  async importBatch(dto: BulkImportDto, uploadedById: string) {
    const batchId = randomUUID();
    const results = dto.rows.map((row, idx) => {
      const valid = Boolean(
        row.studentId?.trim() && row.fullName?.trim() && row.department?.trim(),
      );
      return {
        rowNumber: idx + 1,
        studentId: row.studentId,
        isSuccess: valid,
        errorMessage: valid
          ? null
          : 'Missing required studentId, fullName, or department',
      };
    });
    const successCount = results.filter((r) => r.isSuccess).length;
    const failedCount = results.length - successCount;
    await runSql(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
       VALUES ($1, 'BULK_IMPORT', 'allocations', $2, $3::jsonb)`,
      [
        uploadedById,
        batchId,
        JSON.stringify({
          fileName: dto.fileName,
          totalRows: results.length,
          successCount,
          failedCount,
        }),
      ],
    );
    return {
      batchId,
      fileName: dto.fileName,
      uploadedById,
      totalRows: results.length,
      successCount,
      failedCount,
      status:
        failedCount === 0
          ? 'COMPLETED'
          : successCount === 0
            ? 'FAILED'
            : 'PARTIAL',
      rows: results,
    };
  }

  // =========================================================================
  // Internal helpers
  // =========================================================================

  private async loadSingleStudent(
    rawStudentId?: string,
  ): Promise<StudentCandidate> {
    const id = await resolveStudentEntity(rawStudentId);
    const rows = await loadStudentCandidates({ studentIds: [id] });
    if (!rows[0]) throw new NotFoundException('Student not found');
    return rows[0];
  }

  private async resolveAcademicYear(raw?: string) {
    const year = await loadCurrentAcademicYear(raw);
    if (!year) throw new BadRequestException('No academic year configured');
    return year;
  }

  private async resolveBedId(
    rawBedId?: string,
    rawRoom?: string,
    building?: string,
    roomType?: string,
  ): Promise<string> {
    const bed = String(rawBedId ?? '').trim();
    if (bed) {
      const rows = isUuid(bed)
        ? await runSql(`SELECT id FROM beds WHERE id = $1 LIMIT 1`, [bed])
        : [];
      if (rows[0]) return String(rows[0]['id']);
      const byNumber = await runSql(
        `SELECT id FROM beds WHERE bed_number = $1 LIMIT 1`,
        [bed],
      );
      if (byNumber[0]) return String(byNumber[0]['id']);
      throw new NotFoundException('Bed not found');
    }

    const roomValue = String(rawRoom ?? '').trim();
    if (!roomValue) {
      throw new BadRequestException('bedId, room, or roomNumber is required');
    }
    const roomNumber = roomValue
      .replace(/^room\s*/i, '')
      .replace(/\s*\([^)]*\)\s*$/, '')
      .trim();

    let rooms = await runSql(
      `SELECT r.id
       FROM rooms r
       INNER JOIN floors f ON f.id = r.floor_id
       INNER JOIN buildings b ON b.id = f.building_id
       WHERE r.room_number = $1
         AND ($2::text IS NULL OR b.code = $2 OR b.name ILIKE $2)
         AND ($3::text IS NULL OR r.room_type = $3)
         AND r.is_active = TRUE AND b.is_active = TRUE
       LIMIT 1`,
      [roomNumber, building ?? null, roomType ? roomType.toUpperCase() : null],
    );

    if (!rooms[0] && roomType) {
      rooms = await runSql(
        `SELECT r.id
         FROM rooms r
         INNER JOIN floors f ON f.id = r.floor_id
         INNER JOIN buildings b ON b.id = f.building_id
         WHERE r.room_number = $1
           AND ($2::text IS NULL OR b.code = $2 OR b.name ILIKE $2)
           AND r.is_active = TRUE AND b.is_active = TRUE
         LIMIT 1`,
        [roomNumber, building ?? null],
      );
    }
    if (!rooms[0]) {
      throw new BadRequestException(`Room '${rawRoom}' was not found`);
    }

    const beds = await runSql(
      `SELECT id FROM beds
       WHERE room_id = $1 AND status = 'AVAILABLE'
       ORDER BY bed_number
       LIMIT 1`,
      [String(rooms[0]['id'])],
    );
    if (!beds[0]) {
      throw new ConflictException(`No available bed in room '${roomNumber}'`);
    }
    return String(beds[0]['id']);
  }

  private toBedCandidate(row: Record<string, unknown>): BedCandidate {
    const roomUsed = Number(row['room_used'] ?? 0);
    return {
      id: String(row['id']),
      bedNumber: String(row['bed_number'] ?? ''),
      status: String(row['status'] ?? 'AVAILABLE'),
      isAccessible: Boolean(row['is_accessible']),
      roomId: String(row['room_id']),
      roomNumber: String(row['room_number'] ?? ''),
      roomType: String(row['room_type'] ?? ''),
      capacity: Number(row['capacity'] ?? 0),
      roomIsActive: row['room_is_active'] !== false,
      roomIsAccessible: Boolean(row['room_is_accessible']),
      roomGenderRestriction: row['room_gender']
        ? String(row['room_gender'])
        : null,
      roomMinYear:
        row['room_min_year'] == null ? null : Number(row['room_min_year']),
      roomMaxYear:
        row['room_max_year'] == null ? null : Number(row['room_max_year']),
      roomDepartmentRestriction: this.asStringArray(
        row['room_dept_restriction'],
      ),
      roomSpecialNeeds: row['room_special_needs']
        ? String(row['room_special_needs'])
        : null,
      roomPriority: Number(row['room_priority'] ?? 0),
      floorNumber: Number(row['floor_number'] ?? 0),
      buildingId: String(row['building_id']),
      buildingCode: String(row['building_code'] ?? ''),
      buildingName: String(row['building_name'] ?? ''),
      buildingGender: row['building_gender']
        ? String(row['building_gender']).toUpperCase()
        : null,
      buildingIsActive: row['building_is_active'] !== false,
      buildingIsAccessible: Boolean(row['building_is_accessible']),
      buildingMinYear:
        row['building_min_year'] == null
          ? null
          : Number(row['building_min_year']),
      buildingMaxYear:
        row['building_max_year'] == null
          ? null
          : Number(row['building_max_year']),
      buildingDepartmentRestriction: this.asStringArray(
        row['building_dept_restriction'],
      ),
      buildingAcademicYearRestriction: this.asStringArray(
        row['building_year_restriction'],
      ),
      roomUsed,
    };
  }

  private asStringArray(value: unknown): string[] {
    if (Array.isArray(value)) return value.map((v) => String(v));
    if (typeof value === 'string' && value.trim().startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(value);
        if (Array.isArray(parsed)) return parsed.map((v) => String(v));
      } catch {
        return [];
      }
    }
    return [];
  }

  private async assertBedUsableForStudent(
    txRun: (q: string, p?: unknown[]) => Promise<Record<string, unknown>[]>,
    bed: BedCandidate,
    student: StudentCandidate,
    policy: AllocationPolicyRules,
    academicYearId: string | null,
  ): Promise<void> {
    if (policy.requireEligibility && !student.isEligible) {
      throw new BadRequestException(
        student.eligibilityReason ?? 'Student is not eligible for allocation',
      );
    }
    if (bed.buildingIsActive === false || bed.roomIsActive === false) {
      throw new ConflictException('Building or room is inactive');
    }
    if (bed.status !== 'AVAILABLE') {
      throw new ConflictException(`Bed is currently ${bed.status}`);
    }
    if (policy.enforceRoomCapacity) {
      const usageRows = await txRun(
        `SELECT COUNT(*)::int AS used
         FROM beds bd2
         WHERE bd2.room_id = $1
           AND (bd2.status IN ('OCCUPIED','RESERVED')
                OR EXISTS (SELECT 1 FROM allocations a2
                           WHERE a2.bed_id = bd2.id AND a2.status IN ('ACTIVE','PENDING')))`,
        [bed.roomId],
      );
      const used = Number(usageRows[0]?.['used'] ?? 0);
      if (used >= bed.capacity) {
        throw new ConflictException(
          `Room ${bed.roomNumber} is at capacity (${used}/${bed.capacity})`,
        );
      }
    }
    const check = isBedAvailableFor(
      { ...bed, roomUsed: 0, status: 'AVAILABLE' },
      student,
      policy,
      academicYearId
        ? { id: academicYearId, name: '', semester: '', isCurrent: true }
        : null,
    );
    if (!check.ok) {
      throw new ConflictException(check.reasons.join('; '));
    }
  }

  private async lockAllocation(
    txRun: (q: string, p?: unknown[]) => Promise<Record<string, unknown>[]>,
    allocationId: string,
  ): Promise<Record<string, unknown>> {
    const rows = await txRun(
      `SELECT a.id, a.student_id, a.bed_id, a.academic_year_id, a.status,
              b.code AS building_code, b.id AS building_id,
              r.room_number, r.id AS room_id, bd.bed_number
       FROM allocations a
       INNER JOIN beds bd ON bd.id = a.bed_id
       INNER JOIN rooms r ON r.id = bd.room_id
       INNER JOIN floors f ON f.id = r.floor_id
       INNER JOIN buildings b ON b.id = f.building_id
       WHERE a.id = $1
       FOR UPDATE OF a`,
      [allocationId],
    );
    if (!rows[0]) throw new NotFoundException('Allocation not found');
    return rows[0];
  }

  private async assertActorBuildingAccess(
    txRun: (q: string, p?: unknown[]) => Promise<Record<string, unknown>[]>,
    actor: Actor,
    buildingId: string,
  ): Promise<void> {
    if (actor.role === 'ADMIN' || actor.role === 'DIRECTOR') return;
    let table: string;
    let column: string;
    if (actor.role === 'SUPERVISOR') {
      table = 'supervisor_building_assignments';
      column = 'supervisor_id';
    } else if (actor.role === 'PROCTOR') {
      table = 'proctor_building_assignments';
      column = 'proctor_id';
    } else {
      throw new ForbiddenException('Access denied');
    }
    const rows = await txRun(
      `SELECT id FROM ${table}
       WHERE ${column} = $1::uuid
         AND building_id = $2::uuid
         AND is_active = TRUE
       LIMIT 1`,
      [actor.userId, buildingId],
    );
    if (!rows[0]) {
      throw new ForbiddenException('You are not assigned to this building');
    }
  }

  private buildingScopeClause(
    actor: Actor | undefined,
    buildingColumn: string,
    alias: string,
  ): { clause: string; params: unknown[] } {
    if (!actor || actor.role === 'ADMIN' || actor.role === 'DIRECTOR') {
      return { clause: '', params: [] };
    }
    if (actor.role === 'SUPERVISOR') {
      return {
        clause: `AND EXISTS (
          SELECT 1 FROM supervisor_building_assignments ${alias}
          WHERE ${alias}.supervisor_id = $2::uuid
            AND ${alias}.is_active = TRUE
            AND ${alias}.building_id = ${buildingColumn}
        )`,
        params: [actor.userId],
      };
    }
    if (actor.role === 'PROCTOR') {
      return {
        clause: `AND EXISTS (
          SELECT 1 FROM proctor_building_assignments ${alias}
          WHERE ${alias}.proctor_id = $2::uuid
            AND ${alias}.is_active = TRUE
            AND ${alias}.building_id = ${buildingColumn}
        )`,
        params: [actor.userId],
      };
    }
    return { clause: '', params: [] };
  }
}
