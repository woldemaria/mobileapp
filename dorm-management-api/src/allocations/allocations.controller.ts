import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  NotFoundException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles, UserRole } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { AllocationsService } from './allocations.service.js';
import { isUuid } from './allocation-utils.js';
import { AutoAllocateService, AutoAllocateResult, AutoAllocatePreview } from './auto-allocate.service.js';
import { AllocationStatsService } from './allocation-stats.service.js';
import { AllocationReportService } from './allocation-report.service.js';
import {
  buildBulkPreview,
  confirmBulkPreview,
  loadBatch,
  type BulkPreview,
  type BulkConfirmResult,
} from './allocation-import.service.js';
import {
  loadAllocationPolicy,
  saveAllocationPolicy,
} from './allocation-policy.engine.js';
import { AllocateRoomDto } from './dto/allocate-room.dto.js';
import { TransferRoomDto } from './dto/transfer-room.dto.js';
import { BulkImportDto } from './dto/bulk-import-preview.dto.js';
import type { Response } from 'express';
import {
  parseCsvFile,
  parseXlsxFile,
  buildCsvBuffer,
  buildXlsxBuffer,
  ImportResult,
} from '../import-export/import-export.service.js';
import { runSql, runInTx } from '../prisma/db-queries.js';
import { randomUUID } from 'crypto';

@ApiTags('Allocations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('allocations')
export class AllocationsController {
  constructor(
    private readonly service: AllocationsService,
    private readonly stats: AllocationStatsService,
    private readonly reporter: AllocationReportService,
    private readonly autoAllocate: AutoAllocateService,
  ) {}

  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @Post()
  allocate(
    @Body() dto: AllocateRoomDto,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.allocate(dto, req.user);
  }

  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @Post('request')
  requestAllocation(
    @Body() dto: AllocateRoomDto,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.requestAllocation(dto, req.user);
  }

  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @Post(':allocationId/approve')
  approveAllocation(
    @Param('allocationId') allocationId: string,
    @Body('reason') reason: string | undefined,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.approveAllocation(allocationId, req.user, reason);
  }

  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @Post(':allocationId/reject')
  rejectAllocation(
    @Param('allocationId') allocationId: string,
    @Body('reason') reason: string | undefined,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.rejectAllocation(allocationId, req.user, reason);
  }

  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @Post(':allocationId/cancel')
  cancelAllocation(
    @Param('allocationId') allocationId: string,
    @Body('reason') reason: string | undefined,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.cancelAllocation(allocationId, req.user, reason);
  }

  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @Post('transfer')
  transfer(
    @Body() dto: TransferRoomDto,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.transfer(dto, req.user);
  }

  @Roles('ADMIN', 'SUPERVISOR')
  @Post('import')
  importBatch(
    @Body() dto: BulkImportDto,
    @Req() req: { user: { userId: string } },
  ) {
    return this.service.importBatch(dto, req.user.userId);
  }

  @Roles('STUDENT', 'ADMIN', 'SUPERVISOR')
  @Get('me')
  myAllocation(
    @Req()
    req: {
      user?: { sub?: string; id?: string; userId?: string; role?: UserRole };
    },
  ) {
    const userId =
      req.user?.userId ??
      req.user?.sub ??
      req.user?.id ??
      req.user?.userId ??
      '';
    return this.service.getMyAllocation(userId);
  }

  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  @Get('summary')
  @ApiQuery({ name: 'academicYearId', required: false })
  summary(
    @Query('academicYearId') academicYearId: string | undefined,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.summary(academicYearId, req.user);
  }

  @Roles('ADMIN', 'SUPERVISOR', 'STUDENT')
  @Get('students/:studentId/history')
  history(
    @Param('studentId') studentId: string,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.history(studentId, req.user);
  }

  @Post('import/xlsx')
  @Roles('ADMIN', 'SUPERVISOR')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async importAllocationsXlsx(
    @Req() req: { user: { userId: string; role: UserRole } },
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<ImportResult> {
    if (!file) throw new BadRequestException('Missing file');
    return this.importAllocations(file.buffer, 'xlsx', req.user);
  }

  @Post('import/csv')
  @Roles('ADMIN', 'SUPERVISOR')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async importAllocationsCsv(
    @Req() req: { user: { userId: string; role: UserRole } },
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<ImportResult> {
    if (!file) throw new BadRequestException('Missing file');
    return this.importAllocations(file.buffer, 'csv', req.user);
  }

  @Get('export/xlsx')
  @Roles('ADMIN', 'SUPERVISOR', 'STUDENT')
  async exportAllocationsXlsx(
    @Req() req: { user: { userId: string; role: UserRole } },
    @Res() res: Response,
  ) {
    const isStudent = req.user.role === 'STUDENT';
    let query: string;
    let params: unknown[] = [];
    if (isStudent) {
      query = `SELECT s.student_id, s.full_name, b.code AS building_code,
                      r.room_number, bd.bed_number, a.status, a.allocated_at
               FROM allocations a
               INNER JOIN students s ON s.id = a.student_id
               LEFT JOIN beds bd ON bd.id = a.bed_id
               LEFT JOIN rooms r ON r.id = bd.room_id
               LEFT JOIN floors f ON f.id = r.floor_id
               LEFT JOIN buildings b ON b.id = f.building_id
               WHERE s.user_id = $1
               ORDER BY a.allocated_at DESC`;
      params = [req.user.userId];
    } else if (req.user.role === 'SUPERVISOR') {
      query = `SELECT s.student_id, s.full_name, b.code AS building_code,
                      r.room_number, bd.bed_number, a.status, a.allocated_at
               FROM allocations a
               INNER JOIN students s ON s.id = a.student_id
               INNER JOIN beds bd ON bd.id = a.bed_id
               INNER JOIN rooms r ON r.id = bd.room_id
               INNER JOIN floors f ON f.id = r.floor_id
               INNER JOIN buildings b ON b.id = f.building_id
               WHERE EXISTS (
                 SELECT 1 FROM supervisor_building_assignments sba
                 WHERE sba.supervisor_id = $1
                   AND sba.building_id = b.id
                   AND sba.is_active = TRUE
               )
               ORDER BY a.allocated_at DESC`;
      params = [req.user.userId];
    } else {
      query = `SELECT s.student_id, s.full_name, b.code AS building_code,
                      r.room_number, bd.bed_number, a.status, a.allocated_at
               FROM allocations a
               INNER JOIN students s ON s.id = a.student_id
               LEFT JOIN beds bd ON bd.id = a.bed_id
               LEFT JOIN rooms r ON r.id = bd.room_id
               LEFT JOIN floors f ON f.id = r.floor_id
               LEFT JOIN buildings b ON b.id = f.building_id
               ORDER BY a.allocated_at DESC`;
    }
    const rows = await runSql(query, params);
    const buffer = await buildXlsxBuffer('Allocations', [
      'student_id', 'full_name', 'building_code', 'room_number',
      'bed_number', 'status', 'allocated_at',
    ], rows);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="allocations.xlsx"',
    });
    res.send(buffer);
  }

  @Get('export/csv')
  @Roles('ADMIN', 'SUPERVISOR', 'STUDENT')
  async exportAllocationsCsv(
    @Req() req: { user: { userId: string; role: UserRole } },
    @Res() res: Response,
  ) {
    const isStudent = req.user.role === 'STUDENT';
    let query: string;
    let params: unknown[] = [];
    if (isStudent) {
      query = `SELECT s.student_id, s.full_name, b.code AS building_code,
                      r.room_number, bd.bed_number, a.status, a.allocated_at
               FROM allocations a
               INNER JOIN students s ON s.id = a.student_id
               LEFT JOIN beds bd ON bd.id = a.bed_id
               LEFT JOIN rooms r ON r.id = bd.room_id
               LEFT JOIN floors f ON f.id = r.floor_id
               LEFT JOIN buildings b ON b.id = f.building_id
               WHERE s.user_id = $1
               ORDER BY a.allocated_at DESC`;
      params = [req.user.userId];
    } else if (req.user.role === 'SUPERVISOR') {
      query = `SELECT s.student_id, s.full_name, b.code AS building_code,
                      r.room_number, bd.bed_number, a.status, a.allocated_at
               FROM allocations a
               INNER JOIN students s ON s.id = a.student_id
               INNER JOIN beds bd ON bd.id = a.bed_id
               INNER JOIN rooms r ON r.id = bd.room_id
               INNER JOIN floors f ON f.id = r.floor_id
               INNER JOIN buildings b ON b.id = f.building_id
               WHERE EXISTS (
                 SELECT 1 FROM supervisor_building_assignments sba
                 WHERE sba.supervisor_id = $1
                   AND sba.building_id = b.id
                   AND sba.is_active = TRUE
               )
               ORDER BY a.allocated_at DESC`;
      params = [req.user.userId];
    } else {
      query = `SELECT s.student_id, s.full_name, b.code AS building_code,
                      r.room_number, bd.bed_number, a.status, a.allocated_at
               FROM allocations a
               INNER JOIN students s ON s.id = a.student_id
               LEFT JOIN beds bd ON bd.id = a.bed_id
               LEFT JOIN rooms r ON r.id = bd.room_id
               LEFT JOIN floors f ON f.id = r.floor_id
               LEFT JOIN buildings b ON b.id = f.building_id
               ORDER BY a.allocated_at DESC`;
    }
    const rows = await runSql(query, params);
    const buffer = buildCsvBuffer([
      'student_id', 'full_name', 'building_code', 'room_number',
      'bed_number', 'status', 'allocated_at',
    ], rows);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="allocations.csv"',
    });
    res.send(buffer);
  }

  private async importAllocations(
    buffer: Buffer,
    format: 'xlsx' | 'csv',
    user: { userId: string; role: UserRole },
  ): Promise<ImportResult> {
    const rows = format === 'xlsx'
      ? await parseXlsxFile(buffer)
      : parseCsvFile(buffer);

    const batchId = randomUUID();
    const results: ImportResult['rows'] = [];
    let successCount = 0;
    let failedCount = 0;

    const requiredCols = ['student_id', 'building', 'room_number', 'bed_number'];
    const first = rows[0];
    if (!first) {
      throw new BadRequestException('File contains no data rows');
    }
    const missing = requiredCols.filter(
      (c) => !(c in first) || first[c] == null,
    );
    if (missing.length > 0) {
      throw new BadRequestException(
        `Missing required columns: ${missing.join(', ')}`,
      );
    }

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNumber = i + 2;
      try {
        const studentId = String(row['student_id'] ?? '').trim();
        const buildingCode = String(row['building'] ?? '').trim();
        const roomNumber = String(row['room_number'] ?? '').trim();
        const bedNumber = String(row['bed_number'] ?? '').trim();
        const status = row['status'] ? String(row['status']).trim() : 'ACTIVE';

        if (!studentId || !buildingCode || !roomNumber || !bedNumber) {
          throw new Error('student_id, building, room_number, and bed_number are required');
        }

        const studentRows = await runSql(
          `SELECT id, user_id FROM students WHERE student_id = $1 LIMIT 1`,
          [studentId],
        );
        if (!studentRows[0]) {
          throw new Error(`Student '${studentId}' not found`);
        }
        const studentDbId = String(studentRows[0]['id']);

        if (user.role === 'STUDENT' && String(studentRows[0]['user_id']) !== user.userId) {
          throw new Error('Cannot allocate for another student');
        }

        const buildingRows = await runSql(
          `SELECT id FROM buildings WHERE code = $1 LIMIT 1`,
          [buildingCode],
        );
        if (!buildingRows[0]) {
          throw new Error(`Building '${buildingCode}' not found`);
        }
        const buildingId = String(buildingRows[0]['id']);

        if (user.role === 'SUPERVISOR') {
          const assignRows = await runSql(
            `SELECT id FROM supervisor_building_assignments
             WHERE supervisor_id = $1 AND building_id = $2 AND is_active = TRUE LIMIT 1`,
            [user.userId, buildingId],
          );
          if (!assignRows[0]) {
            throw new Error(`Not assigned to building '${buildingCode}'`);
          }
        }

        const roomRows = await runSql(
          `SELECT r.id FROM rooms r
           INNER JOIN floors f ON f.id = r.floor_id
           WHERE r.room_number = $1 AND f.building_id = $2 LIMIT 1`,
          [roomNumber, buildingId],
        );
        if (!roomRows[0]) {
          throw new Error(`Room '${roomNumber}' not found in building '${buildingCode}'`);
        }
        const roomId = String(roomRows[0]['id']);

        const bedRows = await runSql(
          `SELECT id, status FROM beds WHERE room_id = $1 AND bed_number = $2 LIMIT 1`,
          [roomId, bedNumber],
        );
        if (!bedRows[0]) {
          throw new Error(`Bed '${bedNumber}' not found in room '${roomNumber}'`);
        }
        const bedId = String(bedRows[0]['id']);
        if (String(bedRows[0]['status']) !== 'AVAILABLE') {
          throw new Error(`Bed '${bedNumber}' is not available`);
        }

        const yearRows = await runSql(
          `SELECT id FROM academic_years WHERE is_current = TRUE ORDER BY start_date DESC LIMIT 1`,
        );
        if (!yearRows[0]) {
          throw new Error('No active academic year found');
        }
        const academicYearId = String(yearRows[0]['id']);

        const existing = await runSql(
          `SELECT id FROM allocations WHERE student_id = $1 AND academic_year_id = $2 AND status = 'ACTIVE' LIMIT 1`,
          [studentDbId, academicYearId],
        );
        if (existing.length > 0) {
          throw new Error(`Student '${studentId}' already has an active allocation`);
        }

        await runInTx(async (txRun) => {
          const lockedStudent = await txRun(
            `SELECT id FROM students WHERE id = $1 FOR UPDATE`,
            [studentDbId],
          );
          if (!lockedStudent[0]) {
            throw new Error(`Student '${studentId}' no longer exists`);
          }

          const lockedBed = await txRun(
            `SELECT bd.id, bd.status, f.building_id
             FROM beds bd
             INNER JOIN rooms r ON r.id = bd.room_id
             INNER JOIN floors f ON f.id = r.floor_id
             WHERE bd.id = $1
             FOR UPDATE OF bd`,
            [bedId],
          );
          if (!lockedBed[0]) {
            throw new Error(`Bed '${bedNumber}' no longer exists`);
          }
          if (String(lockedBed[0]['status']) !== 'AVAILABLE') {
            throw new Error(`Bed '${bedNumber}' is no longer available`);
          }

          if (user.role === 'SUPERVISOR') {
            const assignment = await txRun(
              `SELECT id
               FROM supervisor_building_assignments
               WHERE supervisor_id = $1
                 AND building_id = $2
                 AND is_active = TRUE
               LIMIT 1
               FOR SHARE`,
              [user.userId, String(lockedBed[0]['building_id'])],
            );
            if (!assignment[0]) {
              throw new Error(`Not assigned to building '${buildingCode}'`);
            }
          }

          const activeAllocation = await txRun(
            `SELECT id
             FROM allocations
             WHERE student_id = $1
               AND academic_year_id = $2
               AND status = 'ACTIVE'
               LIMIT 1`,
            [studentDbId, academicYearId],
          );
          if (activeAllocation.length > 0) {
            throw new Error(
              `Student '${studentId}' already has an active allocation`,
            );
          }

          await txRun(
            `INSERT INTO allocations
               (student_id, bed_id, academic_year_id, status, notes)
             VALUES ($1, $2, $3, 'ACTIVE', $4)
             RETURNING id`,
            [studentDbId, bedId, academicYearId, `Imported via ${format}`],
          );

          await txRun(
            `UPDATE beds SET status = 'OCCUPIED'
             WHERE id = $1 AND status = 'AVAILABLE'`,
            [bedId],
          );
        });

        results.push({
          rowNumber,
          isSuccess: true,
          data: { studentId, buildingCode, roomNumber, bedNumber },
        });
        successCount++;
      } catch (e) {
        results.push({
          rowNumber,
          isSuccess: false,
          errorMessage: e instanceof Error ? e.message : String(e),
        });
        failedCount++;
      }
    }

    return {
      totalRows: rows.length,
      successCount,
      failedCount,
      batchId,
      status:
        failedCount === 0
          ? 'COMPLETED'
          : successCount === 0
            ? 'FAILED'
            : 'PARTIAL',
      rows: results,
    };
  }

  @Post('bulk-preview/xlsx')
  @Roles('ADMIN', 'SUPERVISOR')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async bulkPreviewXlsx(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file?: Express.Multer.File,
    @Query('sourceFileName') sourceFileName?: string,
  ): Promise<BulkPreview> {
    if (!file) throw new BadRequestException('Missing file');
    return buildBulkPreview(file.buffer, 'xlsx', req.user.userId, sourceFileName);
  }

  @Post('bulk-preview/csv')
  @Roles('ADMIN', 'SUPERVISOR')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async bulkPreviewCsv(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file?: Express.Multer.File,
    @Query('sourceFileName') sourceFileName?: string,
  ): Promise<BulkPreview> {
    if (!file) throw new BadRequestException('Missing file');
    return buildBulkPreview(file.buffer, 'csv', req.user.userId, sourceFileName);
  }

  @Post('bulk-confirm')
  @Roles('ADMIN', 'SUPERVISOR')
  async bulkConfirm(
    @Body('batchId') batchId: string,
    @Req() req: { user: { userId: string } },
  ): Promise<BulkConfirmResult> {
    if (!batchId) throw new BadRequestException('batchId is required');
    return confirmBulkPreview(batchId, req.user.userId);
  }

  @Get('bulk-report/xlsx')
  @Roles('ADMIN', 'SUPERVISOR')
  async bulkReportXlsx(
    @Query('batchId') batchId: string,
    @Res() res: Response,
  ) {
    const batch = await loadBatch(batchId);
    const payload = batch.payload as { rows?: Array<Record<string, unknown>> } | undefined;
    const rows: Array<Record<string, unknown>> = Array.isArray(payload?.rows)
      ? payload.rows
      : [];
    const buffer = await buildXlsxBuffer('Allocation Report', [
      'rowNumber', 'studentId', 'fullName', 'gender', 'department', 'faculty',
      'registrationStatus', 'allocationStatus', 'building', 'room', 'bed',
      'priorityScore', 'reason', 'error',
    ], rows);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="allocation-report-${batchId}.xlsx"`,
    });
    res.send(buffer);
  }

  @Get('bulk-report/csv')
  @Roles('ADMIN', 'SUPERVISOR')
  async bulkReportCsv(
    @Query('batchId') batchId: string,
    @Res() res: Response,
  ) {
    const batch = await loadBatch(batchId);
    const payload = batch.payload as { rows?: Array<Record<string, unknown>> } | undefined;
    const rows: Array<Record<string, unknown>> = Array.isArray(payload?.rows)
      ? payload.rows
      : [];
    const buffer = buildCsvBuffer([
      'rowNumber', 'studentId', 'fullName', 'gender', 'department', 'faculty',
      'registrationStatus', 'allocationStatus', 'building', 'room', 'bed',
      'priorityScore', 'reason', 'error',
    ], rows);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="allocation-report-${batchId}.csv"`,
    });
    res.send(buffer);
  }

  @Get('template/xlsx')
  @Roles('ADMIN', 'SUPERVISOR')
  async allocationTemplateXlsx(@Res() res: Response) {
    const buffer = await buildXlsxBuffer('Allocation Import Template', [
      'student_id', 'full_name', 'gender', 'department', 'faculty',
      'academic_year', 'special_accommodation', 'preferred_building', 'preferred_room',
    ], []);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="allocation-import-template.xlsx"',
    });
    res.send(buffer);
  }

  @Get('template/csv')
  @Roles('ADMIN', 'SUPERVISOR')
  async allocationTemplateCsv(@Res() res: Response) {
    const buffer = buildCsvBuffer([
      'student_id', 'full_name', 'gender', 'department', 'faculty',
      'academic_year', 'special_accommodation', 'preferred_building', 'preferred_room',
    ], []);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="allocation-import-template.csv"',
    });
    res.send(buffer);
  }

  @Get('settings/policy')
  @Roles('ADMIN', 'SUPERVISOR')
  async getPolicy() {
    return loadAllocationPolicy();
  }

  @Put('settings/policy')
  @Roles('ADMIN')
  async updatePolicy(@Body() patch: Record<string, unknown>) {
    return saveAllocationPolicy(patch);
  }

  @Get('stats/dashboard')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  @ApiQuery({ name: 'academicYearId', required: false })
  async dashboard(
    @Query('academicYearId') academicYearId?: string,
  ) {
    return this.stats.dashboard(academicYearId);
  }

  @Get('eligibility')
  @Roles('ADMIN', 'SUPERVISOR', 'PROCTOR')
  async eligibility(
    @Query('studentId') studentId?: string,
  ) {
    if (!studentId) throw new BadRequestException('studentId is required');
    const { loadStudentCandidates } = await import('./allocation-policy.engine.js');
    const candidates = await loadStudentCandidates({ studentCode: studentId });
    const student = candidates[0];
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    return {
      studentId: student.studentId,
      fullName: student.fullName,
      gender: student.gender,
      department: student.departmentName,
      yearOfStudy: student.yearOfStudy,
      isEligible: student.isEligible,
      eligibilityReason: student.eligibilityReason,
      accessibilityRequired: student.accessibilityRequired,
      hasDisability: student.hasDisability,
      specialAccommodation: student.specialAccommodation,
      isReturningStudent: student.isReturningStudent,
      activeAllocationId: student.activeAllocationId,
      activeBuildingId: student.activeBuildingId,
      activeRoomId: student.activeRoomId,
    };
  }

  // =========================================================================
  // 2.0 ALLOCATION API (registered-student roster preview, availability,
  // transfers, reports, dashboard aliases, student list, settings)
  // =========================================================================

  @Post('auto-allocate/preview')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @ApiQuery({ name: 'academicYearId', required: false })
  @ApiQuery({ name: 'departmentId', required: false })
  @ApiQuery({ name: 'gender', required: false })
  @ApiQuery({ name: 'yearOfStudy', required: false })
  @ApiQuery({ name: 'importBatchId', required: false })
  @ApiQuery({ name: 'purpose', required: false })
  autoAllocatePreviewRoster(
    @Req() req: { user: { userId: string } },
    @Query('academicYearId') academicYearId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('gender') gender?: string,
    @Query('yearOfStudy') yearOfStudy?: string,
    @Query('importBatchId') importBatchId?: string,
    @Query('purpose') purpose?: string,
  ) {
    return this.autoAllocate.previewAllRegistered(req.user.userId, {
      academicYearId,
      departmentId,
      gender,
      yearOfStudy: yearOfStudy ? Number(yearOfStudy) : undefined,
      importBatchId,
      purpose,
    });
  }

  /** List the configured allocation purposes (for the admin UI). */
  @Get('settings/purposes')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  async listAllocationPurposes() {
    const policy = await loadAllocationPolicy();
    return {
      defaultPurpose: policy.defaultPurpose,
      purposes: policy.allocationPurposes,
    };
  }

  @Post('auto-allocate/confirm')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  async autoAllocateConfirm(
    @Body() body: { batchId?: string },
    @Req() req: { user: { userId: string } },
  ): Promise<BulkConfirmResult> {
    if (!body?.batchId) throw new BadRequestException('batchId is required');
    return this.autoAllocate.confirmAllocation(body.batchId, req.user.userId);
  }

  @Post('auto-allocate/xlsx')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async autoAllocateXlsx(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Missing file');
    return this.autoAllocate.autoAllocate(file.buffer, 'xlsx', req.user.userId, file.originalname);
  }

  @Post('auto-allocate/csv')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async autoAllocateCsv(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Missing file');
    return this.autoAllocate.autoAllocate(file.buffer, 'csv', req.user.userId, file.originalname);
  }

  @Post('auto-allocate/preview/xlsx')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async autoAllocatePreviewXlsx(
    @Req() req: { user: { userId: string } },
    @Query('purpose') purpose: string | undefined,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Missing file');
    return this.autoAllocate.previewAllocation(
      file.buffer,
      'xlsx',
      req.user.userId,
      file.originalname,
      purpose,
    );
  }

  @Post('auto-allocate/preview/csv')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async autoAllocatePreviewCsv(
    @Req() req: { user: { userId: string } },
    @Query('purpose') purpose: string | undefined,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Missing file');
    return this.autoAllocate.previewAllocation(
      file.buffer,
      'csv',
      req.user.userId,
      file.originalname,
      purpose,
    );
  }

  @Get('auto-allocate/report/xlsx')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  async autoAllocateReportXlsx(@Query('batchId') batchId: string, @Res() res: Response) {
    const buffer = await this.reporter.buildBatchReportXlsx(batchId);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="auto-allocation-report-${batchId}.xlsx"`,
    });
    res.send(buffer);
  }

  @Get('auto-allocate/report/csv')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  async autoAllocateReportCsv(@Query('batchId') batchId: string, @Res() res: Response) {
    const buffer = await this.reporter.buildBatchReportCsv(batchId);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="auto-allocation-report-${batchId}.csv"`,
    });
    res.send(buffer);
  }

  @Post('import/preview/xlsx')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async importPreviewXlsx(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<BulkPreview> {
    if (!file) throw new BadRequestException('Missing file');
    return buildBulkPreview(file.buffer, 'xlsx', req.user.userId, file.originalname);
  }

  @Post('import/preview/csv')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async importPreviewCsv(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<BulkPreview> {
    if (!file) throw new BadRequestException('Missing file');
    return buildBulkPreview(file.buffer, 'csv', req.user.userId, file.originalname);
  }

  @Post('import/confirm')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  async importConfirm(
    @Body() body: { batchId?: string },
    @Req() req: { user: { userId: string } },
  ): Promise<BulkConfirmResult> {
    if (!body?.batchId) throw new BadRequestException('batchId is required');
    return confirmBulkPreview(body.batchId, req.user.userId);
  }

  @Get('import/template/xlsx')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  async importTemplateXlsx(@Res() res: Response) {
    const buffer = await this.reporter.buildTemplateXlsx();
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="allocation-template.xlsx"',
    });
    res.send(buffer);
  }

  @Get('import/template/csv')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  importTemplateCsv(@Res() res: Response) {
    const buffer = this.reporter.buildTemplateCsv();
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="allocation-template.csv"',
    });
    res.send(buffer);
  }

  @Get('batches/:batchId')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  getBatch(@Param('batchId') batchId: string) {
    return loadBatch(batchId);
  }

  @Get('report-types')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  reportTypes() {
    return [
      'allocated-students', 'unallocated-students', 'building-occupancy',
      'room-occupancy', 'available-beds', 'gender-distribution',
      'department-distribution', 'allocation-history', 'transfer-history',
      'failed-allocations',
    ];
  }

  private reportFilterFromQuery(query: Record<string, string>): {
    academicYearId?: string;
    buildingId?: string;
    floorId?: string;
    roomId?: string;
    departmentId?: string;
    gender?: string;
    yearOfStudy?: number;
    status?: string;
    from?: string;
    to?: string;
  } {
    const uuidFields = ['academicYearId', 'buildingId', 'floorId', 'roomId', 'departmentId'];
    for (const field of uuidFields) {
      const value = query[field];
      if (value && !isUuid(value)) {
        throw new BadRequestException(`${field} must be a valid UUID`);
      }
    }
    return {
      academicYearId: query['academicYearId'],
      buildingId: query['buildingId'],
      floorId: query['floorId'],
      roomId: query['roomId'],
      departmentId: query['departmentId'],
      gender: query['gender'],
      yearOfStudy: query['yearOfStudy'] ? Number(query['yearOfStudy']) : undefined,
      status: query['status'],
      from: query['from'],
      to: query['to'],
    };
  }

  @Get('reports/:type')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  reportJson(
    @Param('type') type: string,
    @Query() query: Record<string, string>,
  ) {
    return this.reporter.reportDataset(type, this.reportFilterFromQuery(query));
  }

  @Get('reports/:type/xlsx')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  async reportXlsx(
    @Param('type') type: string,
    @Query() query: Record<string, string>,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.reporter.renderXlsx(
      type,
      this.reportFilterFromQuery(query),
    );
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    res.send(buffer);
  }

  @Get('reports/:type/csv')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  async reportCsv(
    @Param('type') type: string,
    @Query() query: Record<string, string>,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.reporter.renderCsv(
      type,
      this.reportFilterFromQuery(query),
    );
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    res.send(buffer);
  }

  @Get('reports/:type/pdf')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  async reportPdf(
    @Param('type') type: string,
    @Query() query: Record<string, string>,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.reporter.renderPdf(
      type,
      this.reportFilterFromQuery(query),
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    res.send(buffer);
  }

  @Get('available/buildings')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  availableBuildings() {
    return this.service.availableBuildings();
  }

  @Get('available/floors')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  availableFloors(@Query('buildingId') buildingId: string) {
    if (!buildingId) throw new BadRequestException('buildingId is required');
    if (!isUuid(buildingId)) {
      throw new BadRequestException('buildingId must be a valid UUID');
    }
    return this.service.availableFloors(buildingId);
  }

  @Get('available/rooms')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  availableRooms(
    @Query('buildingId') buildingId?: string,
    @Query('floorId') floorId?: string,
  ) {
    if (buildingId && !isUuid(buildingId)) {
      throw new BadRequestException('buildingId must be a valid UUID');
    }
    if (floorId && !isUuid(floorId)) {
      throw new BadRequestException('floorId must be a valid UUID');
    }
    return this.service.availableRooms(buildingId, floorId);
  }

  @Get('available/beds')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  availableBeds(
    @Query('roomId') roomId: string,
    @Query('includeUnavailable') includeUnavailable?: string,
  ) {
    if (!roomId) throw new BadRequestException('roomId is required');
    if (!isUuid(roomId)) {
      throw new BadRequestException('roomId must be a valid UUID');
    }
    return this.service.availableBeds(roomId, includeUnavailable === 'true');
  }

  @Get('student-list')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  studentList(
    @Query('search') search?: string,
    @Query('departmentId') departmentId?: string,
    @Query('gender') gender?: string,
    @Query('yearOfStudy') yearOfStudy?: string,
    @Query('academicYearId') academicYearId?: string,
    @Query('status') status?: string,
    @Query('buildingId') buildingId?: string,
    @Query('floorId') floorId?: string,
    @Query('roomId') roomId?: string,
    @Query('dormitoryId') dormitoryId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: string,
  ) {
    for (const [name, value] of Object.entries({
      departmentId,
      academicYearId,
      buildingId,
      floorId,
      roomId,
      dormitoryId,
    })) {
      if (value && !isUuid(value)) {
        throw new BadRequestException(`${name} must be a valid UUID`);
      }
    }
    return this.service.listStudentAllocations({
      search,
      departmentId,
      gender,
      yearOfStudy: yearOfStudy ? Number(yearOfStudy) : undefined,
      academicYearId,
      status,
      buildingId,
      floorId,
      roomId,
      dormitoryId,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      sortBy,
      sortOrder,
    });
  }

  @Get('student-detail/:studentId')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR', 'STUDENT')
  studentDetail(
    @Param('studentId') studentId: string,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.getStudentAllocationDetail(studentId, req.user);
  }

  @Post('students/:studentId/eligibility')
  @Roles('ADMIN', 'DIRECTOR')
  updateEligibility(
    @Param('studentId') studentId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.updateStudentEligibility(
      studentId,
      body as never,
      req.user,
    );
  }

  @Get('pending-approvals')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  pendingApprovals(@Req() req: { user: { userId: string; role: UserRole } }) {
    return this.service.pendingApprovals(req.user);
  }

  @Post('transfer-requests')
  @Roles('STUDENT', 'ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  createTransferRequest(
    @Body() body: Record<string, unknown>,
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.createTransferRequest(
      {
        studentId: body['studentId'] ? String(body['studentId']) : undefined,
        requestedBedId: body['requestedBedId'] ? String(body['requestedBedId']) : undefined,
        requestedRoomId: body['requestedRoomId'] ? String(body['requestedRoomId']) : undefined,
        requestedBuildingId: body['requestedBuildingId']
          ? String(body['requestedBuildingId'])
          : undefined,
        reason: body['reason'] ? String(body['reason']) : undefined,
      },
      req.user,
    );
  }

  @Get('transfer-requests')
  @Roles('STUDENT', 'ADMIN', 'DIRECTOR', 'SUPERVISOR', 'PROCTOR')
  listTransferRequests(
    @Req() req: { user: { userId: string; role: UserRole } },
    @Query('status') status?: string,
    @Query('studentId') studentId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.listTransferRequests(req.user, {
      status,
      studentId,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('transfer-requests/:requestId/approve')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  approveTransferRequest(
    @Param('requestId') requestId: string,
    @Body() body: { bedId?: string; reason?: string; notes?: string },
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.approveTransferRequest(requestId, req.user, body ?? {});
  }

  @Post('transfer-requests/:requestId/reject')
  @Roles('ADMIN', 'DIRECTOR', 'SUPERVISOR')
  rejectTransferRequest(
    @Param('requestId') requestId: string,
    @Body() body: { reason?: string },
    @Req() req: { user: { userId: string; role: UserRole } },
  ) {
    return this.service.rejectTransferRequest(requestId, req.user, body?.reason);
  }

  @Get('audit')
  @Roles('ADMIN', 'DIRECTOR')
  async allocationAudit(
    @Query('studentId') studentId?: string,
    @Query('action') action?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const p = Math.max(1, Number(page ?? 1));
    const l = Math.min(100, Math.max(1, Number(limit ?? 50)));
    const params: unknown[] = [];
    const where: string[] = [
      `entity IN ('allocations','transfer_requests','allocation_batches','settings')`,
    ];
    if (studentId) {
      params.push(`%${studentId}%`);
      where.push(
        `(metadata->>'studentId' ILIKE $${params.length} OR metadata->>'studentCode' ILIKE $${params.length})`,
      );
    }
    if (action) {
      params.push(action.toUpperCase());
      where.push(`action = $${params.length}`);
    }
    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRows = await runSql(
      `SELECT COUNT(*)::int AS total FROM audit_logs ${whereClause}`,
      params,
    );
    const dataParams = [...params, l, (p - 1) * l];
    const items = await runSql(
      `SELECT id, user_id, action, entity, entity_id, metadata, created_at
       FROM audit_logs ${whereClause}
       ORDER BY created_at DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );
    return {
      items,
      total: Number(countRows[0]?.['total'] ?? 0),
      page: p,
      limit: l,
    };
  }
}
