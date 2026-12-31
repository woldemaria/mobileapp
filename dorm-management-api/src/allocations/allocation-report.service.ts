import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { stringify } from 'csv-stringify/sync';
import { runSql } from '../prisma/db-queries.js';
import {
  ExcelJS,
  parseCsvFile,
  buildXlsxBuffer,
} from '../import-export/import-export.service.js';

const TEMPLATE_HEADERS = [
  'Student ID',
  'Full Name',
  'Gender',
  'Department',
  'Faculty',
  'Academic Year',
  'Special Accommodation',
  'Preferred Building',
  'Preferred Room',
];

const TEMPLATE_SAMPLE_ROWS = [
  [
    'STU-1001',
    'Abebe Kebede',
    'MALE',
    'Computer Science',
    'Faculty of Engineering',
    '2',
    '',
    '',
  ],
  [
    'STU-1002',
    'Birtukan Seyoum',
    'FEMALE',
    'Mechanical Engineering',
    'Faculty of Engineering',
    '3',
    '',
    '',
    '',
  ],
];

const TEMPLATE_NOTES = [
  ['Column', 'Required', 'Notes'],
  [
    'Student ID',
    'YES',
    'Must match an existing registered student. Students are never created by allocation imports.',
  ],
  ['Full Name', 'NO', 'For readability; the registered name is authoritative.'],
  ['Gender', 'NO', 'MALE or FEMALE. The registered value is authoritative.'],
  [
    'Department',
    'NO',
    'For reference only; the registered department is authoritative.',
  ],
  ['Faculty', 'NO', 'Optional, informational column.'],
  [
    'Academic Year',
    'NO',
    'Year of study (1-8) or an academic year label (YYYY/YYYY).',
  ],
  ['Special Accommodation', 'NO', 'Optional accommodation need label.'],
  ['Preferred Building', 'NO', 'Optional building code or building name.'],
  ['Preferred Room', 'NO', 'Optional room number or BUILDING/ROOM.'],
];

export interface ReportFilter {
  academicYearId?: string;
  buildingId?: string;
  departmentId?: string;
  gender?: string;
  yearOfStudy?: number;
  status?: string;
  from?: string;
  to?: string;
}

@Injectable()
export class AllocationReportService {
  /** Official Excel template for bulk allocation import. */
  async buildTemplateXlsx(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Dormitory Management System';
    const sheet = workbook.addWorksheet('Students');
    sheet.addRow(TEMPLATE_HEADERS);
    sheet.getRow(1).font = { bold: true };
    for (const row of TEMPLATE_SAMPLE_ROWS) sheet.addRow(row);

    const notes = workbook.addWorksheet('Instructions');
    for (const row of TEMPLATE_NOTES) notes.addRow(row);
    notes.getRow(1).font = { bold: true };
    notes.columns = [{ width: 28 }, { width: 12 }, { width: 90 }];

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer as ArrayBuffer);
  }

  buildTemplateCsv(): Buffer {
    const csv = stringify(
      TEMPLATE_SAMPLE_ROWS.map((row) =>
        Object.fromEntries(TEMPLATE_HEADERS.map((h, i) => [h, row[i] ?? ''])),
      ),
      { header: true, columns: TEMPLATE_HEADERS },
    );
    return Buffer.from(`\ufeff${csv}`);
  }

  async buildBatchReportXlsx(batchId: string): Promise<Buffer> {
    const batch = await this.loadBatchForReport(batchId);
    const sheetRows = batch.rows.map((r) => ({
      Row: r.rowNumber ?? '',
      'Student ID': r.studentId ?? '',
      'Full Name': r.fullName ?? '',
      Gender: r.gender ?? '',
      Department: r.department ?? '',
      AcademicYear: r.academicYear ?? '',
      Priority: r.priorityScore ?? '',
      Registration: r.registrationStatus ?? '',
      Allocation: r.allocationStatus ?? '',
      Building: r.building ?? '',
      Room: r.room ?? '',
      Bed: r.bed ?? '',
      Reason: r.reason ?? r.error ?? '',
      Success: r.allocationStatus === 'ALLOCATED' ? 'YES' : 'NO',
      Error: r.error ?? '',
    }));
    const headers = Object.keys(
      sheetRows[0] ?? {
        Row: '',
        'Student ID': '',
        'Full Name': '',
        Gender: '',
        Department: '',
        AcademicYear: '',
        Priority: '',
        Registration: '',
        Allocation: '',
        Building: '',
        Room: '',
        Bed: '',
        Reason: '',
        Success: '',
        Error: '',
      },
    );
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Allocation Result');
    sheet.addRow(headers);
    sheet.getRow(1).font = { bold: true };
    for (const row of sheetRows) {
      sheet.addRow(
        headers.map((h) => (row as Record<string, unknown>)[h] ?? ''),
      );
    }
    const summary = workbook.addWorksheet('Summary');
    summary.addRow(['Batch ID', batch.batchId]);
    summary.addRow(['Status', batch.status]);
    summary.addRow(['Source file', batch.sourceFileName ?? '']);
    summary.addRow(['Created', batch.createdAt]);
    summary.addRow(['Confirmed', batch.confirmedAt ?? '']);
    summary.addRow([]);
    summary.addRow(['Metric', 'Count']);
    const summaryRows = batch.summary ?? {};
    for (const [key, value] of Object.entries(summaryRows)) {
      summary.addRow([key, String(value ?? '')]);
    }
    summary.columns = [{ width: 30 }, { width: 30 }];
    sheet.columns = headers.map((h) => ({ width: Math.max(14, h.length + 4) }));
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer as ArrayBuffer);
  }

  buildBatchReportCsv(batchId: string): Promise<Buffer> {
    return this.loadBatchForReport(batchId).then((batch) => {
      const records = batch.rows.map((r) => ({
        row: r.rowNumber ?? '',
        student_id: r.studentId ?? '',
        full_name: r.fullName ?? '',
        gender: r.gender ?? '',
        department: r.department ?? '',
        priority_score: r.priorityScore ?? '',
        registration_status: r.registrationStatus ?? '',
        allocation_status: r.allocationStatus ?? '',
        building: r.building ?? '',
        room: r.room ?? '',
        bed: r.bed ?? '',
        reason: r.reason ?? r.error ?? '',
      }));
      const headers = Object.keys(
        records[0] ?? {
          row: '',
          student_id: '',
          full_name: '',
          gender: '',
          department: '',
          priority_score: '',
          registration_status: '',
          allocation_status: '',
          building: '',
          room: '',
          bed: '',
          reason: '',
        },
      );
      return Buffer.from(
        `\ufeff${stringify(records, { header: true, columns: headers })}`,
      );
    });
  }

  private async loadBatchForReport(batchId: string) {
    if (
      !batchId ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        batchId,
      )
    ) {
      throw new BadRequestException('batchId must be a valid UUID');
    }
    const found = await runSql(
      `SELECT batch_id, status, source_file_name, summary, payload, created_at, confirmed_at
       FROM allocation_batches WHERE batch_id = $1 LIMIT 1`,
      [batchId],
    );
    if (!found[0]) {
      const legacy = await runSql(
        `SELECT entity_id, metadata, created_at FROM audit_logs
         WHERE entity = 'students' AND action IN ('AUTO_ALLOCATE','AUTO_ALLOCATE_PREVIEW')
           AND entity_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [batchId],
      );
      if (!legacy[0]) throw new NotFoundException('Batch not found');
      const meta = JSON.parse(String(legacy[0]['metadata'] ?? '{}'));
      return {
        batchId,
        status: 'CONFIRMED',
        sourceFileName: null as string | null,
        rows: (meta.report ?? []) as Array<Record<string, unknown>>,
        summary: meta as Record<string, unknown>,
        createdAt: String(legacy[0]['created_at'] ?? ''),
        confirmedAt: null as string | null,
      };
    }
    const row = found[0];
    const payload =
      typeof row['payload'] === 'string'
        ? JSON.parse(row['payload'])
        : row['payload'];
    const summary =
      typeof row['summary'] === 'string'
        ? JSON.parse(row['summary'])
        : row['summary'];
    return {
      batchId: String(row['batch_id']),
      status: String(row['status']),
      sourceFileName: row['source_file_name']
        ? String(row['source_file_name'])
        : null,
      rows: (payload?.rows ?? payload?.confirmedRows ?? []) as Array<
        Record<string, unknown>
      >,
      summary: summary as Record<string, unknown>,
      createdAt: String(row['created_at'] ?? ''),
      confirmedAt: row['confirmed_at'] ? String(row['confirmed_at']) : null,
    };
  }

  // -------------------------------------------------------------------------
  // Reports
  // -------------------------------------------------------------------------

  async reportDataset(
    type: string,
    filter: ReportFilter,
  ): Promise<{
    columns: string[];
    title: string;
    rows: Array<Record<string, unknown>>;
  }> {
    const params: unknown[] = [];
    const where: string[] = [];
    const appendDate = (column: string): void => {
      if (filter.from) {
        params.push(filter.from);
        where.push(`${column} >= $${params.length}::timestamptz`);
      }
      if (filter.to) {
        params.push(filter.to);
        where.push(`${column} <= $${params.length}::timestamptz`);
      }
    };

    const withAnd = (extra: string[]): string => {
      const all = [...where, ...extra];
      return all.length ? `WHERE ${all.join(' AND ')}` : '';
    };

    const kind = String(type).replace(/_/g, '-').toLowerCase();

    if (kind === 'allocated-students' || kind === 'allocated' || type === 'ALLOCATED_STUDENTS') {
      appendDate('a.allocated_at');
      const extra: string[] = [`a.status = 'ACTIVE'`];
      if (filter.academicYearId) {
        params.push(filter.academicYearId);
        extra.push(`a.academic_year_id = $${params.length}::uuid`);
      }
      const rows = await runSql(
        `SELECT s.student_id, s.full_name, d.name AS department, s.year_of_study,
                s.gender, b.code AS building_code, b.name AS building_name,
                r.room_number, bd.bed_number, a.status, a.allocated_at,
                a.released_at, a.notes, a.source
         FROM allocations a
         INNER JOIN students s ON s.id = a.student_id
         LEFT JOIN departments d ON d.id = s.department_id
         LEFT JOIN beds bd ON bd.id = a.bed_id
         LEFT JOIN rooms r ON r.id = bd.room_id
         LEFT JOIN floors f ON f.id = r.floor_id
         LEFT JOIN buildings b ON b.id = f.building_id
         ${withAnd(extra)}
         ORDER BY b.code ASC, r.room_number ASC, bd.bed_number ASC`,
        params,
      );
      return {
        columns: [
          'student_id', 'full_name', 'department', 'year_of_study', 'gender',
          'building_code', 'building_name', 'room_number', 'bed_number', 'status',
          'allocated_at', 'released_at', 'notes', 'source',
        ],
        title: 'Allocated Students',
        rows,
      };
    }

    if (kind === 'unallocated-students' || kind === 'unallocated') {
      const extra: string[] = [];
      if (filter.departmentId) {
        params.push(filter.departmentId);
        extra.push(`s.department_id = $${params.length}::uuid`);
      }
      if (filter.gender) {
        params.push(filter.gender);
        extra.push(`UPPER(s.gender) = UPPER($${params.length})`);
      }
      const rows = await runSql(
        `SELECT s.student_id, s.full_name, d.name AS department, s.year_of_study,
                s.gender, s.status AS student_status, s.eligible_for_allocation,
                s.eligible_for_allocation_reason
         FROM students s
         LEFT JOIN departments d ON d.id = s.department_id
         WHERE NOT EXISTS (
           SELECT 1 FROM allocations a
           WHERE a.student_id = s.id AND a.status IN ('ACTIVE','PENDING')
         ) ${extra.length ? `AND ${extra.join(' AND ')}` : ''}
         ORDER BY s.student_id ASC`,
        params,
      );
      return {
        columns: [
          'student_id', 'full_name', 'department', 'year_of_study', 'gender',
          'student_status', 'eligible_for_allocation', 'eligible_for_allocation_reason',
        ],
        title: 'Unallocated Students',
        rows,
      };
    }

    if (kind === 'building-occupancy' || kind === 'building') {
      const extra: string[] = [];
      if (filter.buildingId) {
        params.push(filter.buildingId);
        extra.push(`b.id = $${params.length}::uuid`);
      }
      const rows = await runSql(
        `SELECT b.code AS building_code, b.name AS building_name, b.gender,
                COUNT(DISTINCT r.id)::int AS rooms,
                COUNT(bd.id)::int AS total_beds,
                COUNT(bd.id) FILTER (WHERE bd.status = 'OCCUPIED')::int AS occupied_beds,
                COUNT(bd.id) FILTER (WHERE bd.status = 'AVAILABLE')::int AS available_beds,
                COUNT(bd.id) FILTER (WHERE bd.status = 'RESERVED')::int AS reserved_beds,
                COUNT(bd.id) FILTER (WHERE bd.status = 'MAINTENANCE')::int AS maintenance_beds,
                CASE WHEN COUNT(bd.id) = 0 THEN 0
                     ELSE ROUND(100.0 * COUNT(bd.id) FILTER (WHERE bd.status = 'OCCUPIED') / COUNT(bd.id), 1)
                END AS occupancy_percent
         FROM buildings b
         LEFT JOIN floors f ON f.building_id = b.id
         LEFT JOIN rooms r ON r.floor_id = f.id
         LEFT JOIN beds bd ON bd.room_id = r.id
         ${withAnd(extra)}
         GROUP BY b.id, b.code, b.name, b.gender
         ORDER BY b.code ASC`,
        params,
      );
      return {
        columns: [
          'building_code', 'building_name', 'gender', 'rooms', 'total_beds',
          'occupied_beds', 'available_beds', 'reserved_beds', 'maintenance_beds',
          'occupancy_percent',
        ],
        title: 'Building Occupancy',
        rows,
      };
    }

    if (kind === 'room-occupancy' || kind === 'room') {
      const extra: string[] = [];
      if (filter.buildingId) {
        params.push(filter.buildingId);
        extra.push(`b.id = $${params.length}::uuid`);
      }
      const rows = await runSql(
        `SELECT b.code AS building_code, b.name AS building_name,
                f.number AS floor_number, r.room_number, r.room_type, r.capacity,
                COUNT(bd.id)::int AS total_beds,
                COUNT(bd.id) FILTER (WHERE bd.status = 'OCCUPIED')::int AS occupied_beds,
                COUNT(bd.id) FILTER (WHERE bd.status = 'AVAILABLE')::int AS available_beds,
                COUNT(bd.id) FILTER (WHERE bd.status = 'RESERVED')::int AS reserved_beds,
                COUNT(bd.id) FILTER (WHERE bd.status = 'MAINTENANCE')::int AS maintenance_beds
         FROM rooms r
         INNER JOIN floors f ON f.id = r.floor_id
         INNER JOIN buildings b ON b.id = f.building_id
         LEFT JOIN beds bd ON bd.room_id = r.id
         ${withAnd(extra)}
         GROUP BY b.id, b.code, b.name, f.number, r.id, r.room_number, r.room_type, r.capacity
         ORDER BY b.code ASC, f.number ASC, r.room_number ASC`,
        params,
      );
      return {
        columns: [
          'building_code', 'building_name', 'floor_number', 'room_number',
          'room_type', 'capacity', 'total_beds', 'occupied_beds', 'available_beds',
          'reserved_beds', 'maintenance_beds',
        ],
        title: 'Room Occupancy',
        rows,
      };
    }

    if (kind === 'available-beds') {
      const extra: string[] = [`bd.status = 'AVAILABLE'`];
      if (filter.buildingId) {
        params.push(filter.buildingId);
        extra.push(`b.id = $${params.length}::uuid`);
      }
      const rows = await runSql(
        `SELECT b.code AS building_code, b.name AS building_name,
                f.number AS floor_number, r.room_number, r.room_type, r.capacity,
                bd.bed_number, bd.status, bd.is_accessible
         FROM beds bd
         INNER JOIN rooms r ON r.id = bd.room_id
         INNER JOIN floors f ON f.id = r.floor_id
         INNER JOIN buildings b ON b.id = f.building_id
         ${withAnd(extra)}
         ORDER BY b.code ASC, f.number ASC, r.room_number ASC, bd.bed_number ASC`,
        params,
      );
      return {
        columns: [
          'building_code', 'building_name', 'floor_number', 'room_number',
          'room_type', 'capacity', 'bed_number', 'status', 'is_accessible',
        ],
        title: 'Available Beds',
        rows,
      };
    }

    if (kind === 'gender-distribution') {
      const rows = await runSql(
        `SELECT s.gender,
                COUNT(*)::int AS total_students,
                COUNT(a.id) FILTER (WHERE a.status = 'ACTIVE')::int AS allocated_students
         FROM students s
         LEFT JOIN allocations a ON a.student_id = s.id
         GROUP BY s.gender
         ORDER BY s.gender ASC`,
      );
      return {
        columns: ['gender', 'total_students', 'allocated_students'],
        title: 'Gender Distribution',
        rows,
      };
    }

    if (kind === 'department-distribution') {
      const rows = await runSql(
        `SELECT d.code AS department_code, d.name AS department_name,
                COUNT(DISTINCT s.id)::int AS total_students,
                COUNT(DISTINCT a.student_id) FILTER (WHERE a.status = 'ACTIVE')::int AS allocated_students
         FROM departments d
         LEFT JOIN students s ON s.department_id = d.id
         LEFT JOIN allocations a ON a.student_id = s.id
         GROUP BY d.id, d.code, d.name
         ORDER BY d.name ASC`,
      );
      return {
        columns: [
          'department_code', 'department_name', 'total_students', 'allocated_students',
        ],
        title: 'Department Distribution',
        rows,
      };
    }

    if (kind === 'allocation-history') {
      const extra: string[] = [];
      if (filter.academicYearId) {
        params.push(filter.academicYearId);
        extra.push(`a.academic_year_id = $${params.length}::uuid`);
      }
      if (filter.buildingId) {
        params.push(filter.buildingId);
        extra.push(`b.id = $${params.length}::uuid`);
      }
      appendDate('a.allocated_at');
      const rows = await runSql(
        `SELECT a.id AS allocation_id, s.student_id, s.full_name,
                b.code AS building_code, r.room_number, bd.bed_number,
                a.status, a.allocated_at, a.released_at, a.source,
                a.notes, a.rejection_reason, a.cancel_reason
         FROM allocations a
         INNER JOIN students s ON s.id = a.student_id
         LEFT JOIN beds bd ON bd.id = a.bed_id
         LEFT JOIN rooms r ON r.id = bd.room_id
         LEFT JOIN floors f ON f.id = r.floor_id
         LEFT JOIN buildings b ON b.id = f.building_id
         ${withAnd(extra)}
         ORDER BY a.allocated_at DESC`,
        params,
      );
      return {
        columns: [
          'allocation_id', 'student_id', 'full_name', 'building_code', 'room_number',
          'bed_number', 'status', 'allocated_at', 'released_at', 'source', 'notes',
          'rejection_reason', 'cancel_reason',
        ],
        title: 'Allocation History',
        rows,
      };
    }

    if (kind === 'transfer-history' || kind === 'transfers') {
      const rows = await runSql(
        `SELECT a.id AS allocation_id, s.student_id, s.full_name,
                prev_loc.building_code AS previous_building,
                prev_loc.room_number AS previous_room,
                prev_loc.bed_number AS previous_bed,
                b.code AS new_building, r.room_number AS new_room,
                bd.bed_number AS new_bed,
                a.status, a.allocated_at, a.released_at, a.notes
         FROM allocations a
         INNER JOIN students s ON s.id = a.student_id
         LEFT JOIN beds bd ON bd.id = a.bed_id
         LEFT JOIN rooms r ON r.id = bd.room_id
         LEFT JOIN floors f ON f.id = r.floor_id
         LEFT JOIN buildings b ON b.id = f.building_id
         LEFT JOIN LATERAL (
           SELECT pb.code AS building_code, pr.room_number, pbd.bed_number
           FROM allocations pa
           INNER JOIN beds pbd ON pbd.id = pa.bed_id
           INNER JOIN rooms pr ON pr.id = pbd.room_id
           INNER JOIN floors pf ON pf.id = pr.floor_id
           INNER JOIN buildings pb ON pb.id = pf.building_id
           WHERE pa.student_id = a.student_id
             AND pa.status = 'TRANSFERRED'
             AND pa.released_at IS NOT NULL
           ORDER BY pa.released_at DESC LIMIT 1
         ) prev_loc ON TRUE
         WHERE a.source = 'TRANSFER'
            OR EXISTS (
              SELECT 1 FROM allocations p
              WHERE p.student_id = a.student_id
                AND p.status = 'TRANSFERRED'
            )
         ORDER BY a.allocated_at DESC`,
      );
      return {
        columns: [
          'allocation_id', 'student_id', 'full_name', 'previous_building',
          'previous_room', 'previous_bed', 'new_building', 'new_room', 'new_bed',
          'status', 'allocated_at', 'released_at', 'notes',
        ],
        title: 'Transfer History',
        rows,
      };
    }

    if (kind === 'failed-allocations' || kind === 'failed') {
      const batchRows = await runSql(
        `SELECT batch_id, status, source_file_name, summary, created_at, confirmed_at
         FROM allocation_batches
         WHERE COALESCE((summary->>'allocationFailures')::int, 0) > 0
            OR COALESCE((summary->>'noBedAvailable')::int, 0) > 0
         ORDER BY created_at DESC`,
      );
      const flat: Record<string, unknown>[] = batchRows.map((r) => {
        const rawSummary =
          typeof r['summary'] === 'string' ? JSON.parse(r['summary']) : (r['summary'] ?? {});
        const summary = rawSummary as Record<string, unknown>;
        return {
          batch_id: r['batch_id'],
          status: r['status'],
          source_file_name: r['source_file_name'],
          no_bed_available: Number(summary['noBedAvailable'] ?? 0),
          allocation_failures: Number(summary['allocationFailures'] ?? 0),
          invalid_rows: Number(summary['invalidRows'] ?? 0),
          created_at: r['created_at'],
          confirmed_at: r['confirmed_at'],
        };
      });
      return {
        columns: [
          'batch_id', 'status', 'source_file_name', 'no_bed_available',
          'allocation_failures', 'invalid_rows', 'created_at', 'confirmed_at',
        ],
        title: 'Failed Allocations',
        rows: flat,
      };
    }

    throw new BadRequestException(`Unsupported report type: ${type}`);
  }

  async renderXlsx(
    type: string,
    filter: ReportFilter,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const dataset = await this.reportDataset(type, filter);
    const buffer = await buildXlsxBuffer(
      dataset.title,
      dataset.columns,
      dataset.rows,
    );
    return { buffer, filename: `${type}.xlsx` };
  }

  async renderCsv(
    type: string,
    filter: ReportFilter,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const dataset = await this.reportDataset(type, filter);
    const records = dataset.rows.map((row) =>
      Object.fromEntries(dataset.columns.map((c) => [c, row[c] ?? ''])),
    );
    const csv = stringify(records, { header: true, columns: dataset.columns });
    return { buffer: Buffer.from(`\ufeff${csv}`), filename: `${type}.csv` };
  }

  /**
   * Minimal, standards-compliant PDF export (no external PDF dependency).
   * Renders a title, generated timestamp, summary and table rows as text.
   */
  async renderPdf(
    type: string,
    filter: ReportFilter,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const dataset = await this.reportDataset(type, filter);
    const lines: string[] = [];
    lines.push(dataset.title);
    lines.push(`Generated: ${new Date().toISOString()}`);
    lines.push(`Rows: ${dataset.rows.length}`);
    lines.push('');
    const cols = dataset.columns;
    lines.push(cols.join(' | '));
    lines.push('-'.repeat(Math.min(110, cols.join(' | ').length)));
    for (const row of dataset.rows) {
      const line = cols
        .map((c) =>
          String(row[c] ?? '')
            .replace(/\s+/g, ' ')
            .slice(0, 40),
        )
        .join(' | ');
      lines.push(line.slice(0, 160));
    }
    const buffer = buildSimplePdf(lines);
    return { buffer, filename: `${type}.pdf` };
  }
}

/** Build a minimal valid PDF document from plain-text lines. */
export function buildSimplePdf(lines: string[]): Buffer {
  const escape = (text: string) =>
    text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const contentLines: string[] = ['BT', '/F1 9 Tf', '50 800 Td', '14 TL'];
  for (const line of lines) {
    contentLines.push(`(${escape(line)}) Tj`);
    contentLines.push('T*');
  }
  contentLines.push('ET');
  const stream = contentLines.join('\n');

  const objects: string[] = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  objects.push(
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  );
  objects.push(
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
  );
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

// Re-export so callers can parse uploaded CSV buffers through one module.
export { parseCsvFile };
