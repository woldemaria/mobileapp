import { BadRequestException, Injectable } from '@nestjs/common';
import { stringify } from 'csv-stringify/sync';
import { runInTx, runSql } from '../prisma/db-queries.js';
import { AuthService } from '../auth/auth.service.js';
import { MailService } from '../auth/mail.service.js';
import {
  ExcelJS,
  cellText,
  parseCsvFile,
  parseXlsxFile,
} from '../import-export/import-export.service.js';

/** Canonical import column definitions (order used in templates & reports). */
export const STUDENT_IMPORT_COLUMNS: Array<{
  key: string;
  header: string;
  aliases: string[];
  required: boolean;
  note: string;
}> = [
  {
    key: 'studentId',
    header: 'Student ID',
    aliases: ['student id', 'student_id', 'studentid', 'student number', 'id'],
    required: true,
    note: 'University student number (unique).',
  },
  {
    key: 'fullName',
    header: 'Full Name',
    aliases: ['full name', 'full_name', 'fullname', 'name'],
    required: true,
    note: 'Student full name.',
  },
  {
    key: 'gender',
    header: 'Gender',
    aliases: ['gender', 'sex'],
    required: true,
    note: 'MALE or FEMALE.',
  },
  {
    key: 'department',
    header: 'Department',
    aliases: ['department', 'dept', 'department code', 'department_code'],
    required: true,
    note: 'Department code or name (must exist in the system).',
  },
  {
    key: 'faculty',
    header: 'Faculty',
    aliases: ['faculty', 'school', 'college'],
    required: false,
    note: 'Faculty / school name (stored on the student profile).',
  },
  {
    key: 'academicYear',
    header: 'Academic Year',
    aliases: [
      'academic year',
      'academic_year',
      'academic year label',
      'academic_year_label',
    ],
    required: false,
    note: 'Academic year label (e.g. 2026/2027). Defaults to current year.',
  },
  {
    key: 'yearOfStudy',
    header: 'Year of Study',
    aliases: ['year of study', 'year_of_study', 'yearofstudy', 'year', 'level'],
    required: true,
    note: 'Integer 1-8.',
  },
  {
    key: 'email',
    header: 'Email Address',
    aliases: ['email address', 'email_address', 'email'],
    required: true,
    note: 'University email; the login account is provisioned with this address.',
  },
  {
    key: 'phone',
    header: 'Phone Number',
    aliases: ['phone number', 'phone_number', 'phone', 'telephone'],
    required: true,
    note: 'Contact phone number.',
  },
];

const SAMPLE_ROWS: Record<string, string>[] = [
  {
    'Student ID': 'WU-2026-001',
    'Full Name': 'Abebe Kebede',
    Gender: 'MALE',
    Department: 'CS',
    Faculty: 'Faculty of Computing',
    'Academic Year': '2026/2027',
    'Year of Study': '1',
    'Email Address': 'abebe.kebede@woldia.edu.et',
    'Phone Number': '+251911111111',
  },
];

function normalize(value: string): string {
  return String(value)
    .replace(/^\ufeff/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-()]+/g, ' ');
}

function canonicalFor(header: string): string | null {
  const n = normalize(header);
  for (const col of STUDENT_IMPORT_COLUMNS) {
    for (const alias of col.aliases) {
      if (normalize(alias) === n) return col.key;
    }
  }
  return null;
}

export interface StudentImportRowReport {
  rowNumber: number;
  studentId: string;
  fullName: string;
  gender: string;
  department: string;
  faculty: string;
  academicYear: string;
  yearOfStudy: number | null;
  email: string;
  phone: string;
  /** VALID = ready to import; INVALID = has validation errors */
  validationStatus: 'VALID' | 'INVALID';
  errors: string[];
  /** Populated after confirm */
  importStatus?: 'IMPORTED' | 'SKIPPED' | 'FAILED';
  /** Populated after confirm */
  accountStatus?: 'ACTIVE' | 'PENDING' | 'NOT_CREATED' | 'FAILED';
  emailStatus?: 'SENT' | 'FAILED' | 'PENDING' | 'NOT_SENT';
  emailError?: string | null;
  allocated?: boolean;
  allocationMessage?: string | null;
  studentDbId?: string | null;
}

export interface StudentImportPreview {
  batchId: string;
  format: 'xlsx' | 'csv';
  sourceFileName: string | null;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateInFile: number;
  duplicateInDatabase: number;
  rows: StudentImportRowReport[];
}

export interface StudentImportConfirmResult {
  batchId: string;
  totalRows: number;
  imported: number;
  skipped: number;
  failed: number;
  accountsCreated: number;
  emailsSent: number;
  emailsFailed: number;
  rows: StudentImportRowReport[];
}

@Injectable()
export class StudentsImportService {
  constructor(
    private readonly authService: AuthService,
    private readonly mailService: MailService,
  ) {}

  /** Excel template with columns, sample rows and an instructions sheet. */
  async buildTemplateXlsx(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Woldia University Dormitory Management System';
    const sheet = workbook.addWorksheet('Students');
    sheet.addRow(STUDENT_IMPORT_COLUMNS.map((c) => c.header));
    sheet.getRow(1).font = { bold: true };
    for (const row of SAMPLE_ROWS) {
      sheet.addRow(STUDENT_IMPORT_COLUMNS.map((c) => row[c.header] ?? ''));
    }
    sheet.columns = STUDENT_IMPORT_COLUMNS.map((c) => ({
      width: Math.max(16, c.header.length + 4),
    }));

    const instructions = workbook.addWorksheet('Instructions');
    instructions.addRow(['Column', 'Required', 'Notes']);
    instructions.getRow(1).font = { bold: true };
    for (const c of STUDENT_IMPORT_COLUMNS) {
      instructions.addRow([c.header, c.required ? 'YES' : 'NO', c.note]);
    }
    instructions.columns = [{ width: 24 }, { width: 12 }, { width: 80 }];

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer as ArrayBuffer);
  }

  buildTemplateCsv(): Buffer {
    const rows = SAMPLE_ROWS.map((row) =>
      Object.fromEntries(
        STUDENT_IMPORT_COLUMNS.map((c) => [c.header, row[c.header] ?? '']),
      ),
    );
    const csv = stringify(rows, {
      header: true,
      columns: STUDENT_IMPORT_COLUMNS.map((c) => c.header),
    });
    return Buffer.from(`\ufeff${csv}`);
  }

  private async parseRows(
    buffer: Buffer,
    format: 'xlsx' | 'csv',
  ): Promise<Array<Record<string, unknown>>> {
    if (!buffer || buffer.length === 0) {
      throw new BadRequestException('Uploaded file is empty');
    }
    const rows =
      format === 'xlsx' ? await parseXlsxFile(buffer) : parseCsvFile(buffer);
    if (!rows.length) {
      throw new BadRequestException('File contains no data rows');
    }
    return rows;
  }

  private mapHeaders(
    rows: Array<Record<string, unknown>>,
  ): Map<string, string> | null {
    const keys = Object.keys(rows[0] ?? {});
    const map = new Map<string, string>();
    for (const key of keys) {
      const canonical = canonicalFor(key);
      if (canonical && !map.has(canonical)) map.set(canonical, key);
    }
    return map.size ? map : null;
  }

  private validateRow(
    raw: Record<string, unknown>,
    headerMap: Map<string, string>,
  ): { values: Record<string, string>; errors: string[] } {
    const get = (key: string): string => {
      const header = headerMap.get(key);
      return header ? cellText(raw[header]).trim() : '';
    };
    const values: Record<string, string> = {
      studentId: get('studentId'),
      fullName: get('fullName'),
      gender: get('gender').toUpperCase(),
      department: get('department'),
      faculty: get('faculty'),
      academicYear: get('academicYear'),
      yearOfStudy: get('yearOfStudy'),
      email: get('email').toLowerCase(),
      phone: get('phone'),
    };
    const errors: string[] = [];

    const anyReal = Object.values(values).some((v) => v !== '');
    if (!anyReal) {
      errors.push('Empty row');
      return { values, errors };
    }
    if (!values.studentId) errors.push('Student ID is required');
    if (!values.fullName) errors.push('Full Name is required');
    if (!values.gender) errors.push('Gender is required');
    else if (!['MALE', 'FEMALE', 'M', 'F'].includes(values.gender)) {
      errors.push("Gender must be 'MALE' or 'FEMALE'");
    } else if (values.gender === 'M') values.gender = 'MALE';
    else if (values.gender === 'F') values.gender = 'FEMALE';

    if (!values.department) errors.push('Department is required');
    if (!values.yearOfStudy) errors.push('Year of Study is required');
    else {
      const n = Number(values.yearOfStudy);
      if (!Number.isInteger(n) || n < 1 || n > 8) {
        errors.push('Year of Study must be an integer between 1 and 8');
      }
    }
    if (!values.email) {
      errors.push('Email Address is required');
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
      errors.push('Email Address is not a valid email');
    }
    if (!values.phone) {
      errors.push('Phone Number is required');
    } else if (!/^\+?[0-9\s\-()]{7,20}$/.test(values.phone)) {
      errors.push('Phone Number is not valid');
    }
    if (values.academicYear) {
      const yearNum = Number(values.academicYear);
      if (
        !Number.isFinite(yearNum) &&
        !/^\d{4}\/\d{4}$/.test(values.academicYear)
      ) {
        errors.push('Academic Year must be a label like 2026/2027');
      }
    }
    return { values, errors };
  }

  /**
   * Parses and validates an uploaded file, detects duplicates (within the file
   * and against existing students/accounts) and stores a preview batch. Nothing
   * is imported at this stage.
   */
  async preview(
    buffer: Buffer,
    format: 'xlsx' | 'csv',
    uploadedBy: string,
    fileName?: string | null,
  ): Promise<StudentImportPreview> {
    const parsed = await this.parseRows(buffer, format);
    const headerMap = this.mapHeaders(parsed);
    if (!headerMap) {
      throw new BadRequestException('No recognizable header row found');
    }
    const missingRequired = STUDENT_IMPORT_COLUMNS.filter(
      (c) => c.required && !headerMap.has(c.key),
    );
    if (missingRequired.length > 0) {
      throw new BadRequestException(
        `Missing required columns: ${missingRequired
          .map((c) => c.header)
          .join(', ')}`,
      );
    }

    const rows: StudentImportRowReport[] = [];
    const seenInFile = new Map<string, number>();

    for (let i = 0; i < parsed.length; i++) {
      const rowNumber = i + 2;
      const { values, errors } = this.validateRow(parsed[i], headerMap);

      if (values.studentId) {
        const key = values.studentId.toLowerCase();
        const first = seenInFile.get(key);
        if (first !== undefined) {
          errors.push(
            `Duplicate Student ID in file (first seen at row ${first})`,
          );
        } else {
          seenInFile.set(key, rowNumber);
        }
      }

      rows.push({
        rowNumber,
        studentId: values.studentId,
        fullName: values.fullName,
        gender: values.gender,
        department: values.department,
        faculty: values.faculty,
        academicYear: values.academicYear,
        yearOfStudy: values.yearOfStudy ? Number(values.yearOfStudy) : null,
        email: values.email,
        phone: values.phone,
        validationStatus: errors.length ? 'INVALID' : 'VALID',
        errors,
      });
    }

    // Validate against the database: departments, existing students, emails.
    const departments = (await runSql(
      `SELECT id, code, name FROM departments`,
    )) as Array<Record<string, unknown>>;
    const deptByKey = new Map<string, string>();
    for (const d of departments) {
      deptByKey.set(String(d['code']).toLowerCase(), String(d['id']));
      deptByKey.set(String(d['name']).toLowerCase(), String(d['id']));
    }

    const validCodes = rows
      .filter((r) => r.validationStatus === 'VALID')
      .map((r) => r.studentId.toLowerCase());
    const validEmails = rows
      .filter((r) => r.validationStatus === 'VALID' && r.email)
      .map((r) => r.email);

    const existingStudentIds = await this.lookupExistingStudentIds(validCodes);
    const existingEmails = await this.lookupExistingEmails(validEmails);

    let duplicateInDatabase = 0;
    for (const row of rows) {
      if (row.validationStatus !== 'VALID') continue;
      const code = row.studentId.toLowerCase();
      if (!deptByKey.has(row.department.toLowerCase())) {
        row.errors.push(`Department '${row.department}' not found`);
      }
      if (existingStudentIds.has(code)) {
        row.errors.push(`Student ID '${row.studentId}' already exists`);
        duplicateInDatabase++;
      }
      if (row.email && existingEmails.has(row.email)) {
        row.errors.push(`Email '${row.email}' is already registered`);
      }
      if (row.errors.length) row.validationStatus = 'INVALID';
    }

    const duplicateInFile = rows.filter((r) =>
      r.errors.some((e) => e.startsWith('Duplicate Student ID in file')),
    ).length;
    const validRows = rows.filter((r) => r.validationStatus === 'VALID').length;

    const batchId = await this.createPreviewBatch(
      format,
      fileName ?? null,
      uploadedBy,
      rows,
      {
        totalRows: rows.length,
        validRows,
        invalidRows: rows.length - validRows,
        duplicateInFile,
        duplicateInDatabase,
      },
    );

    return {
      batchId,
      format,
      sourceFileName: fileName ?? null,
      totalRows: rows.length,
      validRows,
      invalidRows: rows.length - validRows,
      duplicateInFile,
      duplicateInDatabase,
      rows,
    };
  }

  private async lookupExistingStudentIds(
    codes: string[],
  ): Promise<Set<string>> {
    const result = new Set<string>();
    if (!codes.length) return result;
    const unique = Array.from(new Set(codes));
    const rows = (await runSql(
      `SELECT LOWER(student_id) AS code FROM students WHERE LOWER(student_id) = ANY($1::text[])`,
      [unique],
    )) as Array<Record<string, unknown>>;
    for (const r of rows) result.add(String(r['code']));
    return result;
  }

  private async lookupExistingEmails(emails: string[]): Promise<Set<string>> {
    const result = new Set<string>();
    if (!emails.length) return result;
    const unique = Array.from(new Set(emails.map((e) => e.toLowerCase())));
    // Check users.email (accounts) OR students.email.
    const userRows = (await runSql(
      `SELECT LOWER(email) AS email FROM users WHERE LOWER(email) = ANY($1::text[])`,
      [unique],
    )) as Array<Record<string, unknown>>;
    for (const r of userRows) result.add(String(r['email']));
    const studentRows = (await runSql(
      `SELECT LOWER(email) AS email FROM students WHERE email IS NOT NULL AND LOWER(email) = ANY($1::text[])`,
      [unique],
    )) as Array<Record<string, unknown>>;
    for (const r of studentRows) result.add(String(r['email']));
    return result;
  }

  private async createPreviewBatch(
    format: string,
    fileName: string | null,
    uploadedBy: string,
    rows: StudentImportRowReport[],
    summary: Record<string, number>,
  ): Promise<string> {
    const batchId = (
      await runSql(
        `INSERT INTO student_import_batches
           (batch_id, format, source_file_name, uploaded_by, status, summary, rows)
         VALUES (gen_random_uuid(), $1, $2, $3, 'PREVIEW', $4::jsonb, $5::jsonb)
         RETURNING batch_id`,
        [
          format,
          fileName,
          uploadedBy,
          JSON.stringify(summary),
          JSON.stringify(rows),
        ],
      )
    )[0]?.['batch_id'];
    // batch_id column must equal the generated UUID; use the id as batch_id.
    const id = String(batchId);
    await runSql(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
       VALUES ($1, 'STUDENT_IMPORT_PREVIEW', 'student_import_batches', $2, $3::jsonb)`,
      [uploadedBy, id, JSON.stringify({ format, fileName, ...summary })],
    );
    return id;
  }

  /**
   * Confirms a preview batch: imports every VALID row in its own transaction,
   * provisions a student account (activation_required = TRUE), sends the
   * activation email (best-effort — failures never roll back the import), and
   * records the outcome. Idempotent: a confirmed batch cannot be confirmed
   * again, and re-uploading the same file skips duplicates (already-existing
   * Student IDs/emails are flagged during preview).
   */
  async confirm(
    batchId: string,
    actorId: string,
    options?: { excludeRowNumbers?: number[] },
  ): Promise<StudentImportConfirmResult> {
    const batchRows = await runSql(
      `SELECT id, batch_id, status, rows, summary, format, source_file_name
       FROM student_import_batches
       WHERE batch_id = $1
       LIMIT 1`,
      [batchId],
    );
    if (!batchRows[0]) throw new BadRequestException('Import batch not found');
    if (String(batchRows[0]['status']) !== 'PREVIEW') {
      throw new BadRequestException(
        `Import batch is already ${String(batchRows[0]['status'])}`,
      );
    }
    const rawRows = batchRows[0]['rows'];
    const rows: StudentImportRowReport[] =
      typeof rawRows === 'string' ? JSON.parse(rawRows) : rawRows;
    const exclude = new Set(options?.excludeRowNumbers ?? []);

    const departments = (await runSql(
      `SELECT id, code, name FROM departments`,
    )) as Array<Record<string, unknown>>;
    const deptByKey = new Map<string, string>();
    for (const d of departments) {
      deptByKey.set(String(d['code']).toLowerCase(), String(d['id']));
      deptByKey.set(String(d['name']).toLowerCase(), String(d['id']));
    }
    const currentYearRows = (await runSql(
      `SELECT id, name FROM academic_years
       WHERE is_current = TRUE ORDER BY start_date DESC LIMIT 1`,
    )) as Array<Record<string, unknown>>;
    const allYears = (await runSql(
      `SELECT id, name FROM academic_years`,
    )) as Array<Record<string, unknown>>;

    const resolveYear = (label: string): string | null => {
      const value = (label ?? '').trim();
      if (value) {
        const match = allYears.find(
          (y) => String(y['name']).toLowerCase() === value.toLowerCase(),
        );
        if (match) return String(match['id']);
      }
      if (currentYearRows[0]) return String(currentYearRows[0]['id']);
      return allYears[0] ? String(allYears[0]['id']) : null;
    };

    let imported = 0;
    let skipped = 0;
    let failed = 0;
    let accountsCreated = 0;
    let emailsSent = 0;
    let emailsFailed = 0;
    const results: StudentImportRowReport[] = [];

    for (const row of rows) {
      if (row.validationStatus !== 'VALID') {
        results.push({
          ...row,
          importStatus: 'SKIPPED',
          accountStatus: 'NOT_CREATED',
          emailStatus: 'NOT_SENT',
        });
        skipped++;
        continue;
      }
      if (exclude.has(row.rowNumber)) {
        results.push({
          ...row,
          importStatus: 'SKIPPED',
          accountStatus: 'NOT_CREATED',
          emailStatus: 'NOT_SENT',
          errors: [...row.errors, 'Excluded by administrator'],
        });
        skipped++;
        continue;
      }

      const departmentId = deptByKey.get(row.department.toLowerCase()) ?? null;
      const academicYearId = resolveYear(row.academicYear);
      if (!departmentId || !academicYearId) {
        failed++;
        results.push({
          ...row,
          importStatus: 'FAILED',
          accountStatus: 'NOT_CREATED',
          emailStatus: 'NOT_SENT',
          errors: [
            ...row.errors,
            !departmentId
              ? `Department '${row.department}' not found`
              : 'Academic year not configured',
          ],
        });
        continue;
      }

      try {
        const outcome = await this.importSingleStudent({
          row,
          departmentId,
          academicYearId,
          batchId,
        });
        if (outcome.duplicate) {
          skipped++;
          results.push({
            ...row,
            importStatus: 'SKIPPED',
            accountStatus: outcome.accountStatus,
            emailStatus: 'NOT_SENT',
            studentDbId: outcome.studentDbId,
            errors: [...row.errors, 'Already exists (skipped)'],
          });
          continue;
        }
        imported++;
        if (outcome.accountCreated) accountsCreated++;

        // Activation email is best-effort & independent from the import tx.
        let emailStatus: StudentImportRowReport['emailStatus'] = 'NOT_SENT';
        let emailError: string | null = null;
        if (outcome.accountCreated && outcome.userId) {
          try {
            await this.authService.issueActivationForUser(
              { id: outcome.userId, email: row.email },
              row.fullName,
            );
            emailStatus = 'SENT';
            emailsSent++;
            await runSql(
              `UPDATE students SET email_status = 'SENT', email_delivery_error = NULL,
                      last_email_sent_at = NOW()
               WHERE id = $1`,
              [outcome.studentDbId],
            );
          } catch (e) {
            emailStatus = 'FAILED';
            emailError = e instanceof Error ? e.message : String(e);
            emailsFailed++;
            await runSql(
              `UPDATE students SET email_status = 'FAILED', email_delivery_error = $2
               WHERE id = $1`,
              [outcome.studentDbId, emailError],
            );
          }
        }
        results.push({
          ...row,
          importStatus: 'IMPORTED',
          accountStatus: outcome.accountCreated ? 'PENDING' : 'ACTIVE',
          emailStatus,
          emailError,
          studentDbId: outcome.studentDbId,
        });
      } catch (e) {
        failed++;
        const message = e instanceof Error ? e.message : String(e);
        results.push({
          ...row,
          importStatus: 'FAILED',
          accountStatus: 'FAILED',
          emailStatus: 'NOT_SENT',
          errors: [...row.errors, message],
        });
      }
    }

    const summary = {
      totalRows: rows.length,
      imported,
      skipped,
      failed,
      accountsCreated,
      emailsSent,
      emailsFailed,
      invalidRows: rows.filter((r) => r.validationStatus === 'INVALID').length,
    };

    await runSql(
      `UPDATE student_import_batches
       SET status = 'CONFIRMED', confirmed_by = $2, confirmed_at = NOW(),
           summary = $3::jsonb, rows = $4::jsonb, updated_at = NOW()
       WHERE batch_id = $1 AND status = 'PREVIEW'`,
      [batchId, actorId, JSON.stringify(summary), JSON.stringify(results)],
    );

    await runSql(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
       VALUES ($1, 'STUDENT_IMPORT', 'student_import_batches', $2, $3::jsonb)`,
      [actorId, batchId, JSON.stringify(summary)],
    );

    return { batchId, ...summary, rows: results };
  }

  private async importSingleStudent(input: {
    row: StudentImportRowReport;
    departmentId: string;
    academicYearId: string;
    batchId: string;
  }): Promise<{
    duplicate: boolean;
    accountCreated: boolean;
    accountStatus: 'ACTIVE' | 'PENDING' | 'NOT_CREATED';
    studentDbId: string | null;
    userId: string | null;
  }> {
    void this.mailService;
    const { row, departmentId, academicYearId, batchId } = input;
    const studentId = row.studentId.trim();
    const email = row.email.trim().toLowerCase();
    const bcrypt = await import('bcrypt');
    // Unusable random placeholder; the student activates and sets their own
    // password via the activation OTP. Never a guessable password such as the
    // Student ID.
    const placeholderHash = await bcrypt.hash(
      `activation-pending-${studentId}-${Math.random()}-${Date.now()}`,
      10,
    );

    return runInTx(async (txRun) => {
      const existingStudent = await txRun(
        `SELECT id FROM students WHERE LOWER(student_id) = LOWER($1) LIMIT 1`,
        [studentId],
      );
      if (existingStudent[0]) {
        return {
          duplicate: true,
          accountCreated: false,
          accountStatus: 'NOT_CREATED' as const,
          studentDbId: String(existingStudent[0]['id']),
          userId: null,
        };
      }
      const existingUser = await txRun(
        `SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [email],
      );
      if (existingUser[0]) {
        // Email already used by an existing account — treat as duplicate, do
        // not create a second account.
        return {
          duplicate: true,
          accountCreated: false,
          accountStatus: 'NOT_CREATED' as const,
          studentDbId: null,
          userId: null,
        };
      }

      const roleRows = await txRun(
        `SELECT id FROM roles WHERE name = 'STUDENT' LIMIT 1`,
      );
      const roleId = roleRows[0]?.['id'];
      if (!roleId) throw new BadRequestException('STUDENT role not configured');

      const userRows = await txRun(
        `INSERT INTO users
           (email, password_hash, role_id, is_active, must_change_password,
            activation_required)
         VALUES ($1, $2, $3::uuid, TRUE, FALSE, TRUE)
         RETURNING id`,
        [email, placeholderHash, String(roleId)],
      );
      const userId = String(userRows[0]['id']);

      const studentRows = await txRun(
        `INSERT INTO students
           (user_id, student_id, full_name, phone, department_id, academic_year_id,
            year_of_study, gender, status, faculty, email, email_status,
            import_batch_id)
         VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6::uuid, $7, $8, 'ACTIVE', $9, $10, 'PENDING', $11::uuid)
         RETURNING id`,
        [
          userId,
          studentId,
          row.fullName.trim(),
          row.phone.trim(),
          departmentId,
          academicYearId,
          row.yearOfStudy ?? 1,
          row.gender,
          row.faculty.trim() || null,
          email,
          batchId,
        ],
      );
      const studentDbId = String(studentRows[0]['id']);

      await txRun(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
         VALUES (NULL, 'STUDENT_IMPORT_CREATE', 'students', $1, $2::jsonb)`,
        [
          studentDbId,
          JSON.stringify({
            batchId,
            studentId,
            email,
            accountProvisioned: true,
          }),
        ],
      );

      return {
        duplicate: false,
        accountCreated: true,
        accountStatus: 'PENDING' as const,
        studentDbId,
        userId,
      };
    });
  }

  /** Load a stored batch (preview or confirmed) for reports / UI re-display. */
  async loadBatch(batchId: string): Promise<{
    batchId: string;
    status: string;
    format: string;
    sourceFileName: string | null;
    summary: unknown;
    rows: StudentImportRowReport[];
    createdAt: string;
    confirmedAt: string | null;
  }> {
    const found = await runSql(
      `SELECT batch_id, status, format, source_file_name, summary, rows,
              created_at, confirmed_at
       FROM student_import_batches WHERE batch_id = $1 LIMIT 1`,
      [batchId],
    );
    if (!found[0]) throw new BadRequestException('Import batch not found');
    const r = found[0];
    const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);
    return {
      batchId: String(r['batch_id']),
      status: String(r['status']),
      format: String(r['format']),
      sourceFileName: r['source_file_name']
        ? String(r['source_file_name'])
        : null,
      summary: parse(r['summary']),
      rows: (parse(r['rows']) ?? []) as StudentImportRowReport[],
      createdAt: String(r['created_at'] ?? ''),
      confirmedAt: r['confirmed_at'] ? String(r['confirmed_at']) : null,
    };
  }
}
