import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import { mkdirSync } from 'fs';
import { randomUUID } from 'crypto';
import type { Request } from 'express';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { StudentsService } from './students.service.js';
import { StudentsImportService } from './students-import.service.js';
import { CreateStudentDto } from './dto/create-student.dto.js';
import { UpdateStudentDto } from './dto/update-student.dto.js';
import { runSql } from '../prisma/db-queries.js';
import {
  buildCsvBuffer,
  buildXlsxBuffer,
  ImportResult,
} from '../import-export/import-export.service.js';

type UploadedPhoto = {
  filename: string;
  mimetype: string;
  originalname: string;
  size: number;
};

type StudentPhotoRow = {
  id: string;
  photo_url: string;
};

const ALLOWED_MIME = new Map<string, string>([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);

const studentPhotoStorage = diskStorage({
  destination: (_req, _file, cb) => {
    const dir = join(process.cwd(), 'uploads', 'students');
    mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const ext =
      ALLOWED_MIME.get(file.mimetype) ?? extname(file.originalname).toLowerCase();
    cb(null, `${randomUUID()}${ext}`);
  },
});

const photoUploadOptions = {
  storage: studentPhotoStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (
    _req: Request,
    file: Express.Multer.File,
    cb: (error: Error | null, acceptFile: boolean) => void,
  ) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      return cb(
        new BadRequestException('Only JPEG, PNG, or WebP images are allowed'),
        false,
      );
    }
    cb(null, true);
  },
};

@Controller('students')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StudentsController {
  constructor(
    private readonly studentsService: StudentsService,
    private readonly studentsImport: StudentsImportService,
  ) {}

  @Get()
  @Roles('ADMIN', 'SUPERVISOR', 'PROCTOR')
  async listStudents(
    @Req() req: { user: { userId: string; role: string } },
    @Query('search') search?: string,
    @Query('departmentId') departmentId?: string,
    @Query('yearOfStudy') yearOfStudy?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('accountStatus') accountStatus?: string,
    @Query('allocationStatus') allocationStatus?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: string,
  ) {
    if (req.user.role === 'PROCTOR') {
      const parsedPage = page === undefined ? 1 : Number(page);
      const parsedLimit = limit === undefined ? 20 : Number(limit);
      if (
        !Number.isInteger(parsedPage) || parsedPage < 1 ||
        !Number.isInteger(parsedLimit) || parsedLimit < 1
      ) {
        throw new BadRequestException('page and limit must be positive integers');
      }
      return this.studentsService.findAssignedToProctor(req.user.userId, {
        search,
        page: parsedPage,
        limit: parsedLimit,
      });
    }
    return this.studentsService.findAll({
      search,
      departmentId,
      yearOfStudy: yearOfStudy ? Number(yearOfStudy) : undefined,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      accountStatus,
      allocationStatus,
      sortBy,
      sortDir,
    });
  }

  /** Student-management dashboard statistics (admin). */
  @Get('statistics')
  @Roles('ADMIN')
  async statistics() {
    return this.studentsService.getStatistics();
  }

  /** Export the student roster (xlsx / csv) — admin/supervisor only. */
  @Get('export/xlsx')
  @Roles('ADMIN', 'SUPERVISOR')
  async exportStudentsXlsx(@Res() res: Response) {
    const rows = await runSql(
      `SELECT s.student_id, s.full_name, COALESCE(s.email, u.email) AS email,
              s.phone, d.name AS department, s.faculty, s.year_of_study,
              s.gender, s.status, s.created_at
       FROM students s
       LEFT JOIN departments d ON d.id = s.department_id
       LEFT JOIN users u ON u.id = s.user_id
       ORDER BY s.created_at DESC`,
    );
    const buffer = await buildXlsxBuffer(
      'Students',
      [
        'student_id',
        'full_name',
        'email',
        'phone',
        'department',
        'faculty',
        'year_of_study',
        'gender',
        'status',
        'created_at',
      ],
      rows,
    );
    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="students.xlsx"',
    });
    res.send(buffer);
  }

  @Get('export/csv')
  @Roles('ADMIN', 'SUPERVISOR')
  async exportStudentsCsv(@Res() res: Response) {
    const rows = await runSql(
      `SELECT s.student_id, s.full_name, COALESCE(s.email, u.email) AS email,
              s.phone, d.name AS department, s.faculty, s.year_of_study,
              s.gender, s.status, s.created_at
       FROM students s
       LEFT JOIN departments d ON d.id = s.department_id
       LEFT JOIN users u ON u.id = s.user_id
       ORDER BY s.created_at DESC`,
    );
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="students.csv"',
    });
    res.send(
      buildCsvBuffer(
        [
          'student_id',
          'full_name',
          'email',
          'phone',
          'department',
          'faculty',
          'year_of_study',
          'gender',
          'status',
          'created_at',
        ],
        rows,
      ),
    );
  }

  @Post()
  @Roles('ADMIN')
  async createStudent(@Body() dto: CreateStudentDto) {
    return this.studentsService.create(dto);
  }

  @Get(':id')
  @Roles('ADMIN', 'SUPERVISOR', 'PROCTOR')
  async getStudent(@Param('id') id: string) {
    return this.studentsService.findOne(id);
  }

  @Get(':id/history')
  @Roles('ADMIN', 'SUPERVISOR')
  async studentHistory(@Param('id') id: string) {
    return this.studentsService.history(id);
  }

  @Patch(':id')
  @Roles('ADMIN')
  async updateStudent(
    @Param('id') id: string,
    @Body() dto: UpdateStudentDto,
  ) {
    return this.studentsService.update(id, dto);
  }

  @Delete(':id')
  @Roles('ADMIN')
  async deleteStudent(@Param('id') id: string) {
    return this.studentsService.remove(id);
  }

  @Get('assigned')
  @Roles('PROCTOR')
  async listAssignedStudents(
    @Req() req: { user: { userId: string } },
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedPage = page === undefined ? 1 : Number(page);
    const parsedLimit = limit === undefined ? 20 : Number(limit);

    if (
      !Number.isInteger(parsedPage) || parsedPage < 1 ||
      !Number.isInteger(parsedLimit) || parsedLimit < 1
    ) {
      throw new BadRequestException('page and limit must be positive integers');
    }

    return this.studentsService.findAssignedToProctor(req.user.userId, {
      search,
      page: parsedPage,
      limit: parsedLimit,
    });
  }

  @Post('me/photo')
  @Roles('STUDENT', 'ADMIN')
  @UseInterceptors(FileInterceptor('photo', photoUploadOptions))
  async uploadMyPhoto(
    @Req() req: { user: { userId: string; role: string } },
    @UploadedFile() file?: UploadedPhoto,
  ) {
    if (!file) {
      throw new BadRequestException('Missing photo file field');
    }

    const photoUrl = `/uploads/students/${file.filename}`;
    const rows = (await runSql(
      `UPDATE students
       SET photo_url = $1
       WHERE user_id = $2
       RETURNING id, photo_url`,
      [photoUrl, req.user.userId],
    )) as StudentPhotoRow[];

    if (!rows.length) {
      throw new NotFoundException('Student profile is not linked to this account');
    }

    return {
      studentId: rows[0].id,
      photoUrl: rows[0].photo_url,
    };
  }

  @Post(':id/photo')
  @Roles('ADMIN', 'SUPERVISOR')
  @UseInterceptors(FileInterceptor('photo', photoUploadOptions))
  async uploadStudentPhoto(
    @Param('id') id: string,
    @UploadedFile() file?: UploadedPhoto,
  ) {
    if (!file) {
      throw new BadRequestException('Missing photo file field');
    }

    const photoUrl = `/uploads/students/${file.filename}`;
    const rows = (await runSql(
      `UPDATE students
       SET photo_url = $1
       WHERE id = $2
       RETURNING id, photo_url`,
      [photoUrl, id],
    )) as StudentPhotoRow[];

    if (!rows.length) {
      throw new NotFoundException('Student not found');
    }

    return {
      studentId: rows[0].id,
      photoUrl: rows[0].photo_url,
    };
  }

// ------------------------------------------------------------------------
  // Student bulk import (preview → confirm) with automatic account creation
  // ------------------------------------------------------------------------

  @Get('import/template/xlsx')
  @Roles('ADMIN')
  async downloadImportTemplateXlsx(@Res() res: Response) {
    const buffer = await this.studentsImport.buildTemplateXlsx();
    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition':
        'attachment; filename="student_import_template.xlsx"',
    });
    res.send(buffer);
  }

  @Get('import/template/csv')
  @Roles('ADMIN')
  downloadImportTemplateCsv(@Res() res: Response) {
    const buffer = this.studentsImport.buildTemplateCsv();
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="student_import_template.csv"',
    });
    res.send(buffer);
  }

  @Post('import/preview/xlsx')
  @Roles('ADMIN')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async previewImportXlsx(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Missing file');
    return this.studentsImport.preview(
      file.buffer,
      'xlsx',
      req.user.userId,
      file.originalname,
    );
  }

  @Post('import/preview/csv')
  @Roles('ADMIN')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async previewImportCsv(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Missing file');
    return this.studentsImport.preview(
      file.buffer,
      'csv',
      req.user.userId,
      file.originalname,
    );
  }

  @Post('import/confirm/:batchId')
  @Roles('ADMIN')
  async confirmImport(
    @Req() req: { user: { userId: string } },
    @Param('batchId') batchId: string,
    @Body() body?: { excludeRowNumbers?: number[] },
  ) {
    return this.studentsImport.confirm(batchId, req.user.userId, {
      excludeRowNumbers: Array.isArray(body?.excludeRowNumbers)
        ? body?.excludeRowNumbers?.map((n) => Number(n))
        : undefined,
    });
  }

  @Get('import/batches/:batchId')
  @Roles('ADMIN', 'SUPERVISOR')
  async getImportBatch(@Param('batchId') batchId: string) {
    return this.studentsImport.loadBatch(batchId);
  }

  @Get('import/batches/:batchId/report/:format')
  @Roles('ADMIN', 'SUPERVISOR')
  async downloadImportReport(
    @Param('batchId') batchId: string,
    @Param('format') format: string,
    @Res() res: Response,
  ) {
    const batch = await this.studentsImport.loadBatch(batchId);
    const rows = batch.rows.map((r) => ({
      row_number: r.rowNumber,
      student_id: r.studentId,
      full_name: r.fullName,
      gender: r.gender,
      department: r.department,
      faculty: r.faculty,
      academic_year: r.academicYear,
      year_of_study: r.yearOfStudy ?? '',
      email: r.email,
      phone: r.phone,
      validation_status: r.validationStatus,
      import_status: r.importStatus ?? '',
      account_status: r.accountStatus ?? '',
      email_status: r.emailStatus ?? '',
      email_error: r.emailError ?? '',
      errors: r.errors.join('; '),
    }));
    const headers = [
      'row_number',
      'student_id',
      'full_name',
      'gender',
      'department',
      'faculty',
      'academic_year',
      'year_of_study',
      'email',
      'phone',
      'validation_status',
      'import_status',
      'account_status',
      'email_status',
      'email_error',
      'errors',
    ];
    if (format === 'csv') {
      res.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="student_import_${batchId}.csv"`,
      });
      res.send(buildCsvBuffer(headers, rows));
      return;
    }
    const buffer = await buildXlsxBuffer('Student Import Report', headers, rows);
    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="student_import_${batchId}.xlsx"`,
    });
    res.send(buffer);
  }

  /** Direct import (legacy contract preserved): validates, imports and returns
   * a row-level result. Uses the preview+confirm pipeline internally. */
  @Post('import/xlsx')
  @Roles('ADMIN')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async importStudentsXlsx(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<ImportResult> {
    if (!file) throw new BadRequestException('Missing file');
    return this.importDirect(file.buffer, 'xlsx', req.user.userId);
  }

  @Post('import/csv')
  @Roles('ADMIN')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async importStudentsCsv(
    @Req() req: { user: { userId: string } },
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<ImportResult> {
    if (!file) throw new BadRequestException('Missing file');
    return this.importDirect(file.buffer, 'csv', req.user.userId);
  }

  private async importDirect(
    buffer: Buffer,
    format: 'xlsx' | 'csv',
    uploadedById: string,
  ): Promise<ImportResult> {
    const preview = await this.studentsImport.preview(
      buffer,
      format,
      uploadedById,
      null,
    );
    const confirmed = await this.studentsImport.confirm(
      preview.batchId,
      uploadedById,
    );
    const rows = confirmed.rows.map((r) => ({
      rowNumber: r.rowNumber,
      isSuccess: r.importStatus === 'IMPORTED',
      data: r.importStatus === 'IMPORTED'
        ? { studentId: r.studentId, fullName: r.fullName }
        : undefined,
      errorMessage: r.importStatus === 'IMPORTED'
        ? undefined
        : (r.errors.join('; ') ||
            (r.importStatus === 'SKIPPED'
              ? 'Skipped (duplicate or excluded)'
              : 'Import failed')),
    }));
    const successCount = confirmed.imported;
    const failedCount = confirmed.failed + confirmed.skipped;
    return {
      totalRows: confirmed.totalRows,
      successCount,
      failedCount,
      batchId: confirmed.batchId,
      status:
        failedCount === 0
          ? 'COMPLETED'
          : successCount === 0
            ? 'FAILED'
            : 'PARTIAL',
      rows,
    };
  }

  // ------------------------------------------------------------------------
  // Account & allocation status management
  // ------------------------------------------------------------------------

  /** Resend the account activation email for a student (admin). */
  @Post(':id/account/resend-activation')
  @Roles('ADMIN')
  async resendActivation(@Param('id') id: string) {
    return this.studentsService.resendActivation(id);
  }

  /** Manually allocate a student to a specific bed (admin / supervisor). */
  @Post(':id/allocate')
  @Roles('ADMIN', 'SUPERVISOR')
  async manualAllocate(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Body() body: { bedId?: string; roomId?: string; notes?: string },
  ) {
    return this.studentsService.manualAllocate(id, req.user.userId, {
      bedId: body?.bedId,
      roomId: body?.roomId,
      notes: body?.notes,
    });
  }

  /** Full allocation/account status for a single student (admin). */
  @Get(':id/status')
  @Roles('ADMIN', 'SUPERVISOR', 'PROCTOR')
  async getStudentStatus(@Param('id') id: string) {
    return this.studentsService.getStatus(id);
  }

  /** Downloadable admission reports (xlsx/csv) for the admin dashboard. */
  @Get('reports/:type/:format')
  @Roles('ADMIN')
  async downloadAdmissionReport(
    @Param('type') type: string,
    @Param('format') format: string,
    @Res() res: Response,
  ) {
    const { headers, rows } = await this.studentsService.admissionReport(type);
    if (format === 'csv') {
      res.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${type}.csv"`,
      });
      res.send(buildCsvBuffer(headers, rows));
      return;
    }
    const buffer = await buildXlsxBuffer(type, headers, rows);
    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${type}.xlsx"`,
    });
    res.send(buffer);
  }
}