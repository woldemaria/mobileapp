import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { runSql } from '../prisma/db-queries.js';
import {
  AllocationPlanEntry,
  AllocationPurposeRule,
  DEFAULT_ALLOCATION_POLICY,
  StudentCandidate,
  resolveAllocationPurpose,
} from './allocation-policy.types.js';
import {
  runAllocationEngine,
  loadAllocationPolicy,
  loadBedCandidates,
  loadCurrentAcademicYear,
  loadStudentCandidates,
} from './allocation-policy.engine.js';
import {
  BulkConfirmResult,
  BulkPreview,
  ImportRowResult,
  buildBulkPreview,
  commitSingleAllocation,
  confirmBulkPreview,
  loadBatch,
} from './allocation-import.service.js';
import { AllocationReportService } from './allocation-report.service.js';

export type RowRegistrationStatus = 'REGISTERED' | 'INVALID';
export type RowAllocationStatus =
  | 'ALLOCATED'
  | 'NO_BED_AVAILABLE'
  | 'FAILED'
  | 'DUPLICATE_EXISTING'
  | 'INELIGIBLE'
  | 'PENDING';

export interface AllocationRowResult {
  rowNumber: number;
  studentId: string;
  fullName: string;
  gender: string;
  department: string | null;
  registrationStatus: RowRegistrationStatus;
  allocationStatus: RowAllocationStatus;
  building: string | null;
  room: string | null;
  bed: string | null;
  error: string | null;
}

export interface AutoAllocatePreview {
  batchId: string;
  totalStudents: number;
  eligibleStudents: number;
  invalidRows: number;
  report: AllocationRowResult[];
  summary?: BulkPreview['summary'];
  academicYear?: BulkPreview['academicYear'];
  previewAllocated?: number;
  noBedAvailable?: number;
  alreadyAllocated?: number;
  duplicateRows?: number;
  registeredStudents?: number;
}

export interface AutoAllocateResult {
  totalStudents: number;
  registeredStudents: number;
  allocatedStudents: number;
  awaitingAllocation: number;
  invalidRows: number;
  allocationFailures: number;
  batchId: string;
  report: AllocationRowResult[];
}

@Injectable()
export class AutoAllocateService {
  constructor(private readonly reporter: AllocationReportService) {}

  /**
   * Full pipeline: preview (validation + plan) then confirm. Kept for the
   * existing routes; new clients should call preview and confirm separately.
   */
  async autoAllocate(
    buffer: Buffer,
    format: 'xlsx' | 'csv',
    uploadedById: string,
    fileName?: string,
  ): Promise<AutoAllocateResult> {
    const preview = await this.previewAllocation(
      buffer,
      format,
      uploadedById,
      fileName,
    );
    const confirmed = await this.confirmAllocation(
      preview.batchId,
      uploadedById,
    );
    return {
      totalStudents: confirmed.totalRows,
      registeredStudents: confirmed.registeredStudents,
      allocatedStudents: confirmed.allocatedStudents,
      awaitingAllocation: confirmed.awaitingAllocation,
      invalidRows: confirmed.invalidRows,
      allocationFailures: confirmed.allocationFailures,
      batchId: confirmed.batchId,
      report: confirmed.report.map((r) => this.mapRow(r)),
    };
  }

  async previewAllocation(
    buffer: Buffer,
    format: 'xlsx' | 'csv',
    uploadedById: string,
    fileName?: string,
    purposeKey?: string,
  ): Promise<AutoAllocatePreview> {
    // File-based previews use the requested purpose explicitly; when omitted
    // the engine falls back to the policy's default purpose only for the
    // roster flow, so legacy upload behaviour (allocate every eligible row) is
    // preserved unless the caller selects a purpose.
    const preview = await buildBulkPreview(
      buffer,
      format,
      uploadedById,
      fileName,
      purposeKey && purposeKey.trim() ? purposeKey.trim() : 'GENERAL',
    );
    return {
      batchId: preview.batchId,
      totalStudents: preview.totalRows,
      eligibleStudents: preview.eligibleStudents,
      invalidRows: preview.invalidRows,
      report: preview.report.map((r) => this.mapRow(r)),
      summary: preview.summary,
      academicYear: preview.academicYear,
      previewAllocated: preview.previewAllocated,
      noBedAvailable: preview.noBedAvailable,
      alreadyAllocated: preview.alreadyAllocated,
      duplicateRows: preview.duplicateRows,
      registeredStudents: preview.registeredStudents,
    };
  }

  /**
   * Automatic allocation of all registered students (no file upload needed).
   * Runs the same engine against the whole student roster.
   */
  async previewAllRegistered(
    uploadedById: string,
    query: {
      academicYearId?: string;
      departmentId?: string;
      gender?: string;
      yearOfStudy?: number;
      studentIds?: string[];
      importBatchId?: string;
      purpose?: string;
    } = {},
  ): Promise<
    BulkPreview & {
      policyApplied: string;
      purpose: { key: string; label: string } | null;
    }
  > {
    let scopedStudentIds = query.studentIds;
    if (query.importBatchId) {
      const batchStudents = await runSql(
        `SELECT id FROM students WHERE import_batch_id = $1::uuid`,
        [query.importBatchId],
      );
      const ids = batchStudents.map((r) => String(r['id']));
      scopedStudentIds = scopedStudentIds
        ? scopedStudentIds.filter((id) => ids.includes(id))
        : ids;
      if (scopedStudentIds.length === 0) {
        scopedStudentIds = ['00000000-0000-0000-0000-000000000000'];
      }
    }
    const [students, beds, policy, academicYear] = await Promise.all([
      loadStudentCandidates(),
      loadBedCandidates(),
      loadAllocationPolicy(),
      loadCurrentAcademicYear(query.academicYearId),
    ]);

    const purpose = resolveAllocationPurpose(policy, query.purpose);

    const filtered = students.filter((student) => {
      if (query.departmentId && student.departmentId !== query.departmentId)
        return false;
      if (query.gender && student.gender !== query.gender.toUpperCase())
        return false;
      if (query.yearOfStudy && student.yearOfStudy !== query.yearOfStudy)
        return false;
      if (scopedStudentIds?.length && !scopedStudentIds.includes(student.id))
        return false;
      return true;
    });

    return this.persistPlanPreview(
      filtered,
      beds,
      policy,
      academicYear,
      uploadedById,
      undefined,
      purpose,
    );
  }

  private async persistPlanPreview(
    students: StudentCandidate[],
    beds: Awaited<ReturnType<typeof loadBedCandidates>>,
    policy: Awaited<ReturnType<typeof loadAllocationPolicy>>,
    academicYear: Awaited<ReturnType<typeof loadCurrentAcademicYear>>,
    uploadedById: string,
    seed?: Array<Record<string, unknown>>,
    purpose?: AllocationPurposeRule | null,
  ): Promise<
    BulkPreview & {
      policyApplied: string;
      purpose: { key: string; label: string } | null;
    }
  > {
    const result = runAllocationEngine({
      students,
      beds,
      policy,
      academicYear,
      purpose,
    });

    const rows = result.entries.map((entry, idx) => {
      const seedRow = seed?.[idx] ?? {};
      return {
        rowNumber: idx + 2,
        studentId: entry.student.studentId,
        fullName: entry.student.fullName,
        gender: entry.student.gender,
        department: entry.student.departmentName,
        faculty: (seedRow['faculty'] as string | undefined) ?? null,
        academicYear:
          (seedRow['academicYear'] as string | undefined) ??
          String(entry.student.yearOfStudy),
        specialAccommodation: entry.student.specialAccommodation,
        preferredBuilding:
          (seedRow['preferredBuilding'] as string | undefined) ?? null,
        preferredRoom: (seedRow['preferredRoom'] as string | undefined) ?? null,
        registrationStatus: 'REGISTERED' as const,
        allocationStatus: entry.decision,
        building: entry.building,
        room: entry.room,
        bed: entry.bed,
        // Required by confirmBulkPreview to commit each planned allocation.
        buildingId: entry.buildingId,
        roomId: entry.roomId,
        bedId: entry.bedId,
        priorityScore: entry.priorityScore,
        reason: entry.reason.message,
        error: entry.decision === 'ALLOCATED' ? null : entry.reason.message,
        suitability: entry.suitability,
        decision: entry.decision,
        priorityBreakdown: entry.priorityBreakdown,
      };
    });

    const summary = {
      totalRows: rows.length,
      validRows: rows.length,
      invalidRows: 0,
      duplicatesInFile: 0,
      notRegistered: 0,
      ineligible: result.ineligibleCount,
      alreadyAllocated: result.duplicateCount,
      previewAllocated: result.allocatedCount,
      noBedAvailable: result.noBedCount,
    };

    const batchId = randomUUID();
    await runSql(
      `INSERT INTO allocation_batches
         (batch_id, kind, format, source_file_name, uploaded_by, academic_year_id,
          payload, summary, status)
       VALUES ($1, 'AUTO_ALLOCATE_ALL', 'JSON', $2, $3, $4, $5::jsonb, $6::jsonb, 'PREVIEW')`,
      [
        batchId,
        'all-registered-students',
        uploadedById,
        academicYear?.id ?? null,
        JSON.stringify({ policy, academicYear, rows }),
        JSON.stringify(summary),
      ],
    );

    return {
      batchId,
      academicYear: academicYear
        ? { id: academicYear.id, name: academicYear.name }
        : null,
      totalRows: rows.length,
      registeredStudents: rows.length,
      eligibleStudents:
        rows.length - result.ineligibleCount - result.duplicateCount,
      invalidRows: 0,
      duplicateRows: 0,
      alreadyAllocated: result.duplicateCount,
      previewAllocated: result.allocatedCount,
      noBedAvailable: result.noBedCount,
      report: rows,
      rows,
      summary,
      policyApplied: policy.ordering,
      purpose: purpose ? { key: purpose.key, label: purpose.label } : null,
    };
  }

  async confirmAllocation(
    batchId: string,
    uploadedById: string,
  ): Promise<BulkConfirmResult> {
    return confirmBulkPreview(batchId, uploadedById);
  }

  /** Legacy: load a batch stored under the old audit_logs preview format. */
  private async loadLegacyReport(batchId: string): Promise<AutoAllocateResult> {
    const rows = await runSql(
      `SELECT metadata FROM audit_logs
       WHERE entity = 'students' AND action = 'AUTO_ALLOCATE' AND entity_id = $1 LIMIT 1`,
      [batchId],
    );
    if (!rows[0]) throw new NotFoundException('Batch not found');
    const meta = JSON.parse(String(rows[0]['metadata'])) as Record<
      string,
      unknown
    >;
    return {
      totalStudents: Number(meta['totalStudents'] ?? 0),
      registeredStudents: Number(meta['registeredStudents'] ?? 0),
      allocatedStudents: Number(meta['allocatedStudents'] ?? 0),
      awaitingAllocation: Number(meta['awaitingAllocation'] ?? 0),
      invalidRows: Number(meta['invalidRows'] ?? 0),
      allocationFailures: Number(meta['allocationFailures'] ?? 0),
      batchId,
      report: (meta['report'] ?? []) as AllocationRowResult[],
    };
  }

  async getReport(batchId: string): Promise<AutoAllocateResult> {
    const found = await runSql(
      `SELECT batch_id, status, source_file_name, summary, payload, created_at, confirmed_at
       FROM allocation_batches WHERE batch_id = $1 LIMIT 1`,
      [batchId],
    );
    if (!found[0]) {
      try {
        return await this.loadLegacyReport(batchId);
      } catch {
        const legacyPreview = await runSql(
          `SELECT metadata FROM audit_logs
           WHERE entity = 'students' AND action = 'AUTO_ALLOCATE_PREVIEW' AND entity_id = $1 LIMIT 1`,
          [batchId],
        );
        if (!legacyPreview[0]) throw new NotFoundException('Batch not found');
        const meta = JSON.parse(String(legacyPreview[0]['metadata']));
        const report: AllocationRowResult[] = meta.report ?? [];
        return {
          totalStudents: report.length,
          registeredStudents: report.filter(
            (r) => r.registrationStatus === 'REGISTERED',
          ).length,
          allocatedStudents: report.filter(
            (r) => r.allocationStatus === 'ALLOCATED',
          ).length,
          awaitingAllocation: report.filter(
            (r) => r.allocationStatus === 'NO_BED_AVAILABLE',
          ).length,
          invalidRows: report.filter((r) => r.registrationStatus === 'INVALID')
            .length,
          allocationFailures: report.filter(
            (r) => r.allocationStatus === 'FAILED',
          ).length,
          batchId,
          report,
        };
      }
    }
    const row = found[0];
    const status = String(row['status']);
    const batch = await loadBatch(batchId);
    const payload = batch.payload as
      | {
          rows?: Array<Record<string, unknown>>;
          confirmedRows?: Array<Record<string, unknown>>;
        }
      | undefined;
    const rows =
      (status === 'CONFIRMED'
        ? (payload?.confirmedRows ?? payload?.rows)
        : payload?.rows) ?? [];
    const summary = (batch.summary ?? {}) as Record<string, number>;
    return {
      totalStudents: summary['totalRows'] ?? rows.length,
      registeredStudents:
        summary['registeredStudents'] ??
        rows.filter((r) => r['registrationStatus'] === 'REGISTERED').length,
      allocatedStudents:
        summary['allocatedStudents'] ??
        rows.filter((r) => r['allocationStatus'] === 'ALLOCATED').length,
      awaitingAllocation:
        summary['awaitingAllocation'] ??
        rows.filter((r) => r['allocationStatus'] === 'NO_BED_AVAILABLE').length,
      invalidRows:
        summary['invalidRows'] ??
        rows.filter((r) => r['registrationStatus'] === 'INVALID').length,
      allocationFailures: summary['allocationFailures'] ?? 0,
      batchId,
      report: rows.map((r) => this.mapRow(r as Record<string, unknown>)),
    };
  }

  async buildReportXlsx(result: AutoAllocateResult): Promise<Buffer> {
    return this.reporter.buildBatchReportXlsx(result.batchId);
  }

  async buildReportCsv(result: AutoAllocateResult): Promise<Buffer> {
    return this.reporter.buildBatchReportCsv(result.batchId);
  }

  private mapRow(
    row: ImportRowResult | Record<string, unknown>,
  ): AllocationRowResult {
    return {
      rowNumber: Number(row['rowNumber'] ?? 0),
      studentId: String(row['studentId'] ?? ''),
      fullName: String(row['fullName'] ?? ''),
      gender: String(row['gender'] ?? ''),
      department: row['department'] ? String(row['department']) : null,
      registrationStatus:
        (row['registrationStatus'] as RowRegistrationStatus) ?? 'INVALID',
      allocationStatus:
        (row['allocationStatus'] as RowAllocationStatus) ?? 'FAILED',
      building: row['building'] ? String(row['building']) : null,
      room: row['room'] ? String(row['room']) : null,
      bed: row['bed'] ? String(row['bed']) : null,
      error: row['error'] ? String(row['error']) : null,
    };
  }

  // Kept for backwards compatibility with code that referenced the old helpers.
  static readonly defaultPolicy = DEFAULT_ALLOCATION_POLICY;
  static readonly planEntryType = undefined as unknown as AllocationPlanEntry;
}
