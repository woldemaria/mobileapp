import { randomUUID } from 'crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { runInTx, runSql } from '../prisma/db-queries.js';
import {
  AllocationPlanEntry,
  AllocationPolicyRules,
  BedCandidate,
  StudentCandidate,
  resolveAllocationPurpose,
} from './allocation-policy.types.js';
import {
  AcademicYearInfo,
  loadAllocationPolicy,
  loadBedCandidates,
  loadCurrentAcademicYear,
  loadStudentCandidates,
  runAllocationEngine,
} from './allocation-policy.engine.js';
import {
  cellText,
  parseCsvFile,
  parseXlsxFile,
} from '../import-export/import-export.service.js';

export type ImportRowStatus =
  | 'ALLOCATED'
  | 'NO_BED_AVAILABLE'
  | 'DUPLICATE_EXISTING'
  | 'INELIGIBLE'
  | 'INVALID'
  | 'DUPLICATE_IN_FILE'
  | 'FAILED';

export interface ImportRowResult {
  rowNumber: number;
  studentId: string;
  fullName: string;
  gender: string;
  department: string | null;
  faculty: string | null;
  academicYear: string | null;
  specialAccommodation: string | null;
  preferredBuilding: string | null;
  preferredRoom: string | null;
  registrationStatus: 'REGISTERED' | 'INVALID';
  allocationStatus: ImportRowStatus;
  building: string | null;
  room: string | null;
  bed: string | null;
  priorityScore: number | null;
  reason: string | null;
  error: string | null;
  suitability: string[];
  buildingId?: string | null;
  roomId?: string | null;
  bedId?: string | null;
  decision?: string;
  priorityBreakdown?: Array<{
    key: string;
    label: string;
    weight: number;
    matched: boolean;
  }>;
}

export interface BulkPreview {
  batchId: string;
  academicYear: { id: string; name: string } | null;
  totalRows: number;
  registeredStudents: number;
  eligibleStudents: number;
  invalidRows: number;
  duplicateRows: number;
  alreadyAllocated: number;
  previewAllocated: number;
  noBedAvailable: number;
  report: ImportRowResult[];
  rows: ImportRowResult[];
  summary: {
    totalRows: number;
    validRows: number;
    invalidRows: number;
    duplicatesInFile: number;
    notRegistered: number;
    ineligible: number;
    alreadyAllocated: number;
    previewAllocated: number;
    noBedAvailable: number;
  };
}

export interface BulkConfirmResult {
  batchId: string;
  totalRows: number;
  registeredStudents: number;
  allocatedStudents: number;
  awaitingAllocation: number;
  invalidRows: number;
  allocationFailures: number;
  report: ImportRowResult[];
  rows: ImportRowResult[];
}

interface ParsedImportRow {
  rowNumber: number;
  studentId: string;
  fullName: string;
  gender: string;
  department: string;
  faculty: string;
  academicYear: string;
  specialAccommodation: string;
  preferredBuilding: string;
  preferredRoom: string;
  errors: string[];
}

const COLUMN_ALIASES: Record<string, string[]> = {
  studentId: [
    'student id',
    'student_id',
    'studentid',
    'student number',
    'student_number',
    'student no',
    'matric_number',
    'matric no',
    'id',
  ],
  fullName: [
    'full name',
    'full_name',
    'fullname',
    'name',
    'student name',
    'student_name',
  ],
  gender: ['gender', 'sex'],
  department: ['department', 'dept', 'department name', 'course'],
  faculty: ['faculty', 'school', 'college'],
  academicYear: [
    'academic year',
    'academic_year',
    'year of study',
    'year_of_study',
    'year',
    'level',
  ],
  specialAccommodation: [
    'special accommodation',
    'special_accommodation',
    'accommodation',
    'special needs',
    'special_needs',
  ],
  preferredBuilding: [
    'preferred building',
    'preferred_building',
    'building',
    'building code',
    'preferred building code',
  ],
  preferredRoom: [
    'preferred room',
    'preferred_room',
    'room',
    'room number',
    'preferred room number',
  ],
};

export function normalizeHeader(value: string): string {
  return String(value)
    .replace(/^\ufeff/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-()]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function canonicalKey(key: string): string | null {
  const normalized = normalizeHeader(key);
  const normalizedSpaces = normalized.replace(/_/g, ' ');
  for (const [canonical, aliases] of Object.entries(COLUMN_ALIASES)) {
    for (const alias of aliases) {
      const aliasNorm = normalizeHeader(alias);
      if (
        normalized === aliasNorm ||
        normalizedSpaces === aliasNorm.replace(/_/g, ' ')
      ) {
        return canonical;
      }
    }
  }
  return null;
}

export function parseImportBuffer(
  buffer: Buffer,
  format: 'xlsx' | 'csv',
): Promise<Array<Record<string, unknown>>> {
  if (!buffer || buffer.length === 0) {
    return Promise.reject(new BadRequestException('Uploaded file is empty'));
  }
  return format === 'xlsx'
    ? parseXlsxFile(buffer)
    : Promise.resolve(parseCsvFile(buffer));
}

export function mapImportRows(
  rows: Array<Record<string, unknown>>,
): ParsedImportRow[] {
  if (rows.length === 0) {
    throw new BadRequestException('File contains no data rows');
  }
  const firstRow = rows[0];
  const keys = Object.keys(firstRow ?? {});
  const headerMap = new Map<string, string>();
  for (const key of keys) {
    const canonical = canonicalKey(key);
    if (canonical && !headerMap.has(canonical)) headerMap.set(canonical, key);
  }
  if (!headerMap.has('studentId')) {
    throw new BadRequestException('Missing required column: Student ID');
  }

  return rows.map((row, index) => {
    const rowNumber = index + 2;
    const get = (canonical: string): string => {
      const header = headerMap.get(canonical);
      if (!header) return '';
      return cellText(row[header]).trim();
    };

    const parsed: ParsedImportRow = {
      rowNumber,
      studentId: get('studentId'),
      fullName: get('fullName'),
      gender: get('gender').toUpperCase(),
      department: get('department'),
      faculty: get('faculty'),
      academicYear: get('academicYear'),
      specialAccommodation: get('specialAccommodation'),
      preferredBuilding: get('preferredBuilding'),
      preferredRoom: get('preferredRoom'),
      errors: [],
    };

    // If the row is completely empty it is a malformed row, keep it visible.
    const anyValue = Object.values(parsed).some(
      (v) => typeof v === 'string' && v.length > 0,
    );
    if (!anyValue) {
      parsed.errors.push('Empty row');
    } else if (!parsed.studentId) {
      parsed.errors.push('Student ID is required');
    }
    if (
      parsed.gender &&
      !['MALE', 'FEMALE', 'M', 'F'].includes(parsed.gender)
    ) {
      parsed.errors.push("Gender must be 'MALE' or 'FEMALE'");
    }
    if (parsed.gender === 'M' || parsed.academicYear === 'F') {
      // Normalize shorthand values.
    }
    if (parsed.gender === 'M') parsed.gender = 'MALE';
    if (parsed.gender === 'F') parsed.gender = 'FEMALE';
    if (parsed.academicYear) {
      const yearNum = Number(parsed.academicYear);
      if (
        !Number.isFinite(yearNum) &&
        !/^\d{4}\/\d{4}$/.test(parsed.academicYear)
      ) {
        parsed.errors.push(
          'Academic year must be a year of study or YYYY/YYYY',
        );
      }
    }
    return parsed;
  });
}

function resolvePreferredBuildingId(
  preference: string,
  buildings: Map<string, string>,
): string | null {
  if (!preference) return null;
  const value = preference.trim().toLowerCase();
  return buildings.get(value) ?? null;
}

function resolvePreferredRoomId(
  preference: string,
  beds: BedCandidate[],
): string | null {
  if (!preference) return null;
  const value = preference.trim().toLowerCase();
  const match = beds.find(
    (b) =>
      b.roomNumber.toLowerCase() === value ||
      `${b.buildingCode}/${b.roomNumber}`.toLowerCase() === value ||
      `${b.buildingCode}-${b.roomNumber}`.toLowerCase() === value,
  );
  return match?.roomId ?? null;
}

/**
 * Build the full import preview: validates file structure, student
 * registration status, duplicates, eligibility, existing allocations, then
 * runs the deterministic engine to produce the allocation plan.
 */
export async function buildBulkPreview(
  buffer: Buffer,
  format: 'xlsx' | 'csv',
  uploadedBy: string,
  sourceFileName?: string,
  purposeKey?: string,
): Promise<BulkPreview> {
  const rows = await parseImportBuffer(buffer, format);
  const parsedRows = mapImportRows(rows);
  const policy = await loadAllocationPolicy();
  const academicYear = await loadCurrentAcademicYear();
  const purpose = resolveAllocationPurpose(policy, purposeKey);

  const beds = await loadBedCandidates();
  const buildings = new Map<string, string>();
  for (const bed of beds) {
    buildings.set(bed.buildingCode.toLowerCase(), bed.buildingId);
    buildings.set(bed.buildingName.toLowerCase(), bed.buildingId);
  }

  // Detect duplicates within the file first (first occurrence wins).
  const seen = new Map<string, number>();
  const duplicateInFile = new Set<number>();
  for (const row of parsedRows) {
    if (!row.studentId) continue;
    const key = row.studentId.toLowerCase();
    const firstRow = seen.get(key);
    if (firstRow !== undefined) {
      duplicateInFile.add(row.rowNumber);
      row.errors.push(
        `Duplicate Student ID in file (first seen at row ${firstRow})`,
      );
    } else {
      seen.set(key, row.rowNumber);
    }
  }

  const studentIds = parsedRows
    .filter((r) => r.studentId)
    .map((r) => r.studentId.toLowerCase());
  // Load candidates in bulk by code using a single query is more efficient,
  // but loadStudentCandidates supports per-code lookup; fetch all students
  // that appear in the file with one query.
  const uniqueCodes = Array.from(new Set(studentIds));
  const loaded = await loadStudentsByCodes(uniqueCodes);

  // Apply optional preferred building/room from file as student preferences
  // for the preview without persisting them (unless student row already has one).
  const candidates: StudentCandidate[] = [];
  const reportByRow = new Map<number, ImportRowResult>();
  const candidateByCode = new Map<string, StudentCandidate>();
  const reports: ImportRowResult[] = [];

  for (const row of parsedRows) {
    const code = row.studentId.toLowerCase();
    const base: ImportRowResult = {
      rowNumber: row.rowNumber,
      studentId: row.studentId,
      fullName: row.fullName,
      gender: row.gender,
      department: row.department || null,
      faculty: row.faculty || null,
      academicYear: row.academicYear || null,
      specialAccommodation: row.specialAccommodation || null,
      preferredBuilding: row.preferredBuilding || null,
      preferredRoom: row.preferredRoom || null,
      registrationStatus: 'INVALID',
      allocationStatus: 'INVALID',
      building: null,
      room: null,
      bed: null,
      priorityScore: null,
      reason: null,
      error: null,
      suitability: [],
    };

    // A duplicate Student ID inside the file invalidates everything except
    // empty rows: report it before any other validation error.
    if (duplicateInFile.has(row.rowNumber)) {
      base.error = row.errors.join('; ');
      base.allocationStatus = 'DUPLICATE_IN_FILE';
      reportByRow.set(row.rowNumber, base);
      reports.push(base);
      continue;
    }

    if (row.errors.length > 0) {
      base.error = row.errors.join('; ');
      reportByRow.set(row.rowNumber, base);
      reports.push(base);
      continue;
    }

    const dbStudent = loaded.get(code);
    if (!dbStudent) {
      base.error = `Student '${row.studentId}' is not registered. Registration and allocation are separate operations.`;
      reportByRow.set(row.rowNumber, base);
      reports.push(base);
      continue;
    }

    base.fullName = dbStudent.fullName || row.fullName;
    base.gender = dbStudent.gender;
    base.department = dbStudent.departmentName;
    base.faculty = row.faculty || base.faculty;
    base.registrationStatus = 'REGISTERED';

    const candidate: StudentCandidate = {
      ...dbStudent,
      preferences: {
        preferredBuildingId:
          dbStudent.preferences.preferredBuildingId ??
          resolvePreferredBuildingId(row.preferredBuilding, buildings),
        preferredRoomId:
          dbStudent.preferences.preferredRoomId ??
          resolvePreferredRoomId(row.preferredRoom, beds),
      },
    };
    candidates.push(candidate);
    candidateByCode.set(code, candidate);
    reportByRow.set(row.rowNumber, base);
    reports.push(base);
  }

  const engineResult = runAllocationEngine({
    students: candidates,
    beds,
    policy,
    academicYear,
    purpose,
  });

  const decisionByStudentId = new Map<string, AllocationPlanEntry>();
  for (const entry of engineResult.entries) {
    decisionByStudentId.set(entry.student.id, entry);
  }

  // Second pass: attach engine decisions to the report rows (in file order).
  for (const report of reports) {
    if (report.registrationStatus !== 'REGISTERED') continue;
    if (report.allocationStatus === 'DUPLICATE_IN_FILE') continue;
    const candidate = candidateByCode.get(report.studentId.toLowerCase());
    if (!candidate) continue;
    const decision = decisionByStudentId.get(candidate.id);
    if (!decision) continue;
    report.decision = decision.decision;
    report.allocationStatus = decision.decision;
    report.building = decision.building;
    report.room = decision.room;
    report.bed = decision.bed;
    report.buildingId = decision.buildingId;
    report.roomId = decision.roomId;
    report.bedId = decision.bedId;
    report.priorityScore = decision.priorityScore;
    report.reason = decision.reason.message;
    report.error =
      decision.decision === 'ALLOCATED' ? null : decision.reason.message;
    report.suitability = decision.suitability;
    report.priorityBreakdown = decision.priorityBreakdown;
  }

  const summary = {
    totalRows: reports.length,
    validRows: reports.filter((r) => r.registrationStatus === 'REGISTERED')
      .length,
    invalidRows: reports.filter((r) => r.registrationStatus === 'INVALID')
      .length,
    duplicatesInFile: reports.filter(
      (r) => r.allocationStatus === 'DUPLICATE_IN_FILE',
    ).length,
    notRegistered: reports.filter(
      (r) =>
        r.registrationStatus === 'INVALID' &&
        r.error?.includes('not registered'),
    ).length,
    ineligible: reports.filter((r) => r.allocationStatus === 'INELIGIBLE')
      .length,
    alreadyAllocated: reports.filter(
      (r) => r.allocationStatus === 'DUPLICATE_EXISTING',
    ).length,
    previewAllocated: reports.filter((r) => r.allocationStatus === 'ALLOCATED')
      .length,
    noBedAvailable: reports.filter(
      (r) => r.allocationStatus === 'NO_BED_AVAILABLE',
    ).length,
  };

  const batchId = randomUUID();
  await runSql(
    `INSERT INTO allocation_batches
       (batch_id, kind, format, source_file_name, uploaded_by, academic_year_id,
        payload, summary, status)
     VALUES ($1, 'AUTO_ALLOCATE', $2, $3, $4, $5, $6::jsonb, $7::jsonb, 'PREVIEW')`,
    [
      batchId,
      format,
      sourceFileName ?? null,
      uploadedBy,
      academicYear?.id ?? null,
      JSON.stringify({
        policy,
        academicYear,
        rows: reports,
        parsedRows,
      }),
      JSON.stringify(summary),
    ],
  );

  await runSql(
    `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
     VALUES ($1, 'AUTO_ALLOCATE_PREVIEW', 'allocation_batches', $2, $3::jsonb)`,
    [
      uploadedBy,
      batchId,
      JSON.stringify({
        format,
        fileName: sourceFileName ?? null,
        ...summary,
        academicYearId: academicYear?.id ?? null,
      }),
    ],
  );

  return {
    batchId,
    academicYear: academicYear
      ? { id: academicYear.id, name: academicYear.name }
      : null,
    totalRows: summary.totalRows,
    registeredStudents: summary.validRows,
    eligibleStudents:
      summary.validRows - summary.ineligible - summary.alreadyAllocated,
    invalidRows: summary.invalidRows,
    duplicateRows: summary.duplicatesInFile,
    alreadyAllocated: summary.alreadyAllocated,
    previewAllocated: summary.previewAllocated,
    noBedAvailable: summary.noBedAvailable,
    report: reports,
    rows: reports,
    summary,
  };
}

async function loadStudentsByCodes(
  codes: string[],
): Promise<Map<string, StudentCandidate>> {
  const result = new Map<string, StudentCandidate>();
  if (codes.length === 0) return result;
  // Load all students in one query; filtering in JS avoids UUID casting issues.
  const all = await loadStudentCandidates();
  for (const student of all) {
    result.set(student.studentId.toLowerCase(), student);
  }
  return result;
}

/**
 * Confirms a previously built bulk preview. Each allocation is committed in its
 * own database transaction; beds are locked and revalidated inside the
 * transaction so concurrent allocations cannot double-assign.
 */
export async function confirmBulkPreview(
  batchId: string,
  actorId: string,
): Promise<BulkConfirmResult> {
  const rows = await runSql(
    `SELECT batch_id, status, payload, academic_year_id
     FROM allocation_batches
     WHERE batch_id = $1
     LIMIT 1`,
    [batchId],
  );
  if (!rows[0]) {
    throw new NotFoundException('Allocation preview not found');
  }
  if (String(rows[0]['status']) !== 'PREVIEW') {
    throw new BadRequestException(
      `Preview batch is already ${String(rows[0]['status'])}`,
    );
  }
  const payloadRaw = rows[0]['payload'];
  const payload =
    typeof payloadRaw === 'string' ? JSON.parse(payloadRaw) : payloadRaw;
  const academicYearId = rows[0]['academic_year_id']
    ? String(rows[0]['academic_year_id'])
    : String(payload?.academicYear?.id ?? '');
  if (!academicYearId) {
    throw new BadRequestException('No academic year configured for this batch');
  }
  const policy: AllocationPolicyRules =
    payload?.policy ?? (await loadAllocationPolicy());
  const reports: ImportRowResult[] = payload?.rows ?? [];
  const results: ImportRowResult[] = [];
  let allocated = 0;
  let failures = 0;
  let awaiting = 0;

  for (const report of reports) {
    if (report.allocationStatus !== 'ALLOCATED' || !report.bedId) {
      results.push(report);
      if (report.allocationStatus === 'NO_BED_AVAILABLE') awaiting++;
      continue;
    }

    try {
      const outcome = await commitSingleAllocation({
        studentCode: report.studentId,
        bedId: report.bedId,
        academicYearId,
        actorId,
        policy,
        source: 'AUTO_ALLOCATE',
        batchId,
      });
      if (outcome.status === 'ALLOCATED') {
        allocated++;
        results.push({ ...report, allocationStatus: 'ALLOCATED', error: null });
      } else {
        failures++;
        results.push({
          ...report,
          allocationStatus: 'FAILED',
          building: outcome.building,
          room: outcome.room,
          bed: outcome.bed,
          error: outcome.error,
        });
      }
    } catch (e) {
      failures++;
      results.push({
        ...report,
        allocationStatus: 'FAILED',
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  const summary = {
    totalRows: reports.length,
    registeredStudents: reports.filter(
      (r) => r.registrationStatus === 'REGISTERED',
    ).length,
    allocatedStudents: allocated,
    awaitingAllocation: awaiting,
    invalidRows: reports.filter((r) => r.registrationStatus === 'INVALID')
      .length,
    allocationFailures: failures,
  };

  await runSql(
    `UPDATE allocation_batches
     SET status = 'CONFIRMED', confirmed_by = $2, confirmed_at = NOW(),
         payload = $3::jsonb, summary = $4::jsonb
     WHERE batch_id = $1 AND status = 'PREVIEW'`,
    [
      batchId,
      actorId,
      JSON.stringify({ ...payload, rows: results, confirmedRows: results }),
      JSON.stringify(summary),
    ],
  );

  await runSql(
    `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
     VALUES ($1, 'AUTO_ALLOCATE', 'allocation_batches', $2, $3::jsonb)`,
    [actorId, batchId, JSON.stringify(summary)],
  );

  return {
    batchId,
    ...summary,
    report: results,
    rows: results,
  };
}

export interface SingleCommitInput {
  studentCode: string;
  bedId: string;
  academicYearId: string;
  actorId: string;
  policy: AllocationPolicyRules;
  source: string;
  batchId?: string;
  notes?: string;
}

export interface SingleCommitOutcome {
  status:
    | 'ALLOCATED'
    | 'NO_BED_AVAILABLE'
    | 'DUPLICATE_EXISTING'
    | 'INELIGIBLE'
    | 'FAILED';
  building: string | null;
  room: string | null;
  bed: string | null;
  error: string | null;
  allocationId?: string;
}

/**
 * Atomic allocation of one student to one bed. Locks the bed row, revalidates
 * availability, status, gender/capacity rules and duplicate allocations inside
 * the same transaction, then creates the allocation and marks the bed occupied.
 */
export async function commitSingleAllocation(
  input: SingleCommitInput,
): Promise<SingleCommitOutcome> {
  return runInTx(async (txRun) => {
    const studentRows = await txRun(
      `SELECT s.id, s.gender, s.year_of_study, s.department_id, s.status,
              s.eligible_for_allocation, s.eligible_for_allocation_reason,
              s.accessibility_required, s.has_disability, s.special_accommodation,
              s.is_returning_student
       FROM students s
       WHERE LOWER(s.student_id) = LOWER($1)
       LIMIT 1
       FOR UPDATE OF s`,
      [input.studentCode],
    );
    if (!studentRows[0]) {
      return fail('Student not found');
    }
    const student = studentRows[0];
    const studentId = String(student['id']);

    if (
      input.policy.requireEligibility &&
      student['eligible_for_allocation'] === false
    ) {
      return {
        status: 'INELIGIBLE',
        building: null,
        room: null,
        bed: null,
        error: String(
          student['eligible_for_allocation_reason'] ??
            'Student is not eligible for allocation',
        ),
      };
    }

    const activeAlloc = await txRun(
      `SELECT id FROM allocations
       WHERE student_id = $1 AND status IN ('ACTIVE','PENDING')
       LIMIT 1
       FOR UPDATE`,
      [studentId],
    );
    if (activeAlloc.length > 0) {
      return {
        status: 'DUPLICATE_EXISTING',
        building: null,
        room: null,
        bed: null,
        error: 'Student already has an active allocation',
      };
    }

    const bedRows = await txRun(
      `SELECT bd.id, bd.status, bd.is_accessible,
              b.id AS building_id, b.code AS building_code, b.gender AS building_gender,
              b.is_active AS building_is_active, b.is_accessible AS building_is_accessible,
              b.min_year_of_study AS building_min_year, b.max_year_of_study AS building_max_year,
              b.department_restriction AS building_dept_restriction,
              b.academic_year_restriction AS building_year_restriction,
              r.id AS room_id, r.room_number, r.room_type, r.capacity,
              r.is_active AS room_is_active, r.is_accessible AS room_is_accessible,
              r.gender_restriction, r.min_year_of_study AS room_min_year,
              r.max_year_of_study AS room_max_year,
              r.department_restriction AS room_dept_restriction,
              r.special_needs AS room_special_needs,
              f.id AS floor_id
       FROM beds bd
       INNER JOIN rooms r ON r.id = bd.room_id
       INNER JOIN floors f ON f.id = r.floor_id
       INNER JOIN buildings b ON b.id = f.building_id
       WHERE bd.id = $1
       FOR UPDATE OF bd`,
      [input.bedId],
    );
    if (!bedRows[0]) return fail('Bed not found');
    const bed = bedRows[0];

    if (
      bed['building_is_active'] === false ||
      bed['room_is_active'] === false
    ) {
      return fail('Building or room is inactive');
    }
    if (String(bed['status']) !== 'AVAILABLE') {
      return {
        status: 'NO_BED_AVAILABLE',
        building: String(bed['building_code']),
        room: String(bed['room_number']),
        bed: null,
        error: `Bed is ${String(bed['status'])}`,
      };
    }

    const gender = String(student['gender'] ?? '').toUpperCase();
    if (input.policy.enforceGenderRestrictions) {
      const restriction = String(
        bed['gender_restriction'] ?? bed['building_gender'] ?? '',
      ).toUpperCase();
      if (restriction && restriction !== gender) {
        return fail(`Gender mismatch: bed is restricted to ${restriction}`);
      }
    }

    const yearOfStudy = Number(student['year_of_study'] ?? 0);
    if (input.policy.enforceAcademicYearRestrictions) {
      const minYear = bed['room_min_year'] ?? bed['building_min_year'];
      const maxYear = bed['room_max_year'] ?? bed['building_max_year'];
      if (minYear != null && yearOfStudy < Number(minYear)) {
        return fail(`Requires year of study >= ${String(minYear)}`);
      }
      if (maxYear != null && yearOfStudy > Number(maxYear)) {
        return fail(`Requires year of study <= ${String(maxYear)}`);
      }
    }

    if (
      input.policy.enforceAccessibility &&
      (student['accessibility_required'] === true ||
        student['has_disability'] === true)
    ) {
      if (
        bed['is_accessible'] !== true &&
        bed['room_is_accessible'] !== true &&
        bed['building_is_accessible'] !== true
      ) {
        return fail(
          'Bed is not accessible for student accessibility requirement',
        );
      }
    }

    if (input.policy.enforceRoomCapacity) {
      const usageRows = await txRun(
        `SELECT COUNT(*)::int AS used
         FROM beds bd2
         WHERE bd2.room_id = $1
           AND (bd2.status IN ('OCCUPIED','RESERVED')
                OR EXISTS (SELECT 1 FROM allocations a2
                           WHERE a2.bed_id = bd2.id AND a2.status IN ('ACTIVE','PENDING')))`,
        [String(bed['room_id'])],
      );
      const used = Number(usageRows[0]?.['used'] ?? 0);
      const capacity = Number(bed['capacity'] ?? 0);
      if (used >= capacity) {
        return fail(
          `Room ${String(bed['room_number'])} is at capacity (${used}/${capacity})`,
        );
      }
    }

    const inserted = await txRun(
      `INSERT INTO allocations
         (student_id, bed_id, academic_year_id, status, notes, source, created_by)
       VALUES ($1, $2, $3, 'ACTIVE', $4, $5, $6)
       RETURNING id`,
      [
        studentId,
        input.bedId,
        input.academicYearId,
        input.notes ?? 'Auto-allocated',
        input.source,
        input.actorId,
      ],
    );

    const allocationId = String(inserted[0]['id']);
    await txRun(
      `UPDATE beds SET status = 'OCCUPIED' WHERE id = $1 AND status = 'AVAILABLE'`,
      [input.bedId],
    );

    await txRun(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
       VALUES ($1, 'ALLOCATION_CREATE', 'allocations', $2, $3::jsonb)`,
      [
        input.actorId,
        allocationId,
        JSON.stringify({
          studentId,
          studentCode: input.studentCode,
          buildingId: String(bed['building_id']),
          building: String(bed['building_code']),
          roomId: String(bed['room_id']),
          room: String(bed['room_number']),
          bedId: input.bedId,
          bed: String(bed['bed_number'] ?? ''),
          academicYearId: input.academicYearId,
          source: input.source,
          batchId: input.batchId ?? null,
        }),
      ],
    );

    return {
      status: 'ALLOCATED',
      building: String(bed['building_code']),
      room: String(bed['room_number']),
      bed: String(bed['bed_number'] ?? ''),
      error: null,
      allocationId,
    };

    function fail(message: string): SingleCommitOutcome {
      return {
        status: 'FAILED',
        building: null,
        room: null,
        bed: null,
        error: message,
      };
    }
  });
}

/** Load an existing preview/report batch (for report downloads). */
export async function loadBatch(batchId: string): Promise<{
  batchId: string;
  status: string;
  kind: string;
  format: string | null;
  sourceFileName: string | null;
  summary: unknown;
  payload: unknown;
  createdAt: string;
  confirmedAt: string | null;
}> {
  const rows = await runSql(
    `SELECT batch_id, kind, format, source_file_name, status, summary, payload,
            created_at, confirmed_at
     FROM allocation_batches WHERE batch_id = $1 LIMIT 1`,
    [batchId],
  );
  if (!rows[0]) throw new NotFoundException('Batch not found');
  const row = rows[0];
  return {
    batchId: String(row['batch_id']),
    status: String(row['status']),
    kind: String(row['kind']),
    format: row['format'] ? String(row['format']) : null,
    sourceFileName: row['source_file_name']
      ? String(row['source_file_name'])
      : null,
    summary:
      typeof row['summary'] === 'string'
        ? JSON.parse(row['summary'])
        : row['summary'],
    payload:
      typeof row['payload'] === 'string'
        ? JSON.parse(row['payload'])
        : row['payload'],
    createdAt: String(row['created_at'] ?? ''),
    confirmedAt: row['confirmed_at'] ? String(row['confirmed_at']) : null,
  };
}

export async function loadCurrentYearOrThrow(
  requested?: string,
): Promise<AcademicYearInfo> {
  const year = await loadCurrentAcademicYear(requested);
  if (!year) throw new BadRequestException('No academic year configured');
  return year;
}
