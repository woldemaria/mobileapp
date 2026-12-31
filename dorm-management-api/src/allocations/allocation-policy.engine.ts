import { randomUUID } from 'crypto';
import { Injectable, BadRequestException } from '@nestjs/common';
import { runSql } from '../prisma/db-queries.js';
import {
  AllocationPolicyRules,
  AllocationPlanEntry,
  AllocationPurposeRule,
  BedCandidate,
  DEFAULT_ALLOCATION_POLICY,
  POLICY_SETTING_KEY,
  StudentCandidate,
} from './allocation-policy.types.js';
import { jsonArray } from './allocation-utils.js';

/**
 * Loads the configured allocation policy from system_settings and merges it
 * over the safe defaults. Administrators may change any rule through
 * PUT /allocations/settings/policy.
 */
export async function loadAllocationPolicy(): Promise<AllocationPolicyRules> {
  const rows = await runSql(
    `SELECT value FROM system_settings WHERE key = $1 LIMIT 1`,
    [POLICY_SETTING_KEY],
  );
  if (!rows[0]) return stripPolicy(DEFAULT_ALLOCATION_POLICY);
  const stored = rows[0]['value'];
  const parsed =
    typeof stored === 'string'
      ? safeJson(stored)
      : (stored as Record<string, unknown>);
  return mergePolicy(parsed);
}

export function mergePolicy(input: unknown): AllocationPolicyRules {
  const base = stripPolicy(DEFAULT_ALLOCATION_POLICY);
  if (!input || typeof input !== 'object') return base;
  const raw = input as Record<string, unknown>;
  const merged: AllocationPolicyRules = { ...base };
  const booleanKeys: Array<keyof AllocationPolicyRules> = [
    'requireEligibility',
    'enforceGenderRestrictions',
    'enforceAcademicYearRestrictions',
    'enforceDepartmentRestrictions',
    'enforceAccessibility',
    'enforceSpecialAccommodation',
    'enforceRoomCapacity',
    'requireActiveAccommodation',
    'availableBedsOnly',
    'packRooms',
  ];
  for (const key of booleanKeys) {
    if (typeof raw[key] === 'boolean') {
      (merged as unknown as Record<string, unknown>)[key] = raw[key];
    }
  }
  if (
    raw['ordering'] === 'BUILDING_CODE_ASC' ||
    raw['ordering'] === 'PRIORITY_DESC'
  ) {
    merged.ordering = raw['ordering'];
  }
  if (Array.isArray(raw['priorities'])) {
    merged.priorities = raw['priorities']
      .filter((p): p is Record<string, unknown> =>
        Boolean(p && typeof p === 'object'),
      )
      .map((p) => ({
        key: String(p['key'] ?? ''),
        label: String(p['label'] ?? p['key'] ?? ''),
        weight: Number.isFinite(Number(p['weight'])) ? Number(p['weight']) : 0,
        enabled: p['enabled'] !== false,
      }))
      .filter((p) => p.key.length > 0);
    if (merged.priorities.length === 0) {
      merged.priorities = stripPolicy(DEFAULT_ALLOCATION_POLICY).priorities;
    }
  }
  if (Array.isArray(raw['allocationPurposes'])) {
    const purposes = raw['allocationPurposes']
      .filter((p): p is Record<string, unknown> =>
        Boolean(p && typeof p === 'object'),
      )
      .map((p) => {
        const returning = String(p['returningStudent'] ?? 'ANY').toUpperCase();
        return {
          key: String(p['key'] ?? '').trim().toUpperCase(),
          label: String(p['label'] ?? p['key'] ?? ''),
          enabled: p['enabled'] !== false,
          returningStudent: (returning === 'ONLY' || returning === 'NEVER'
            ? returning
            : 'ANY') as 'ANY' | 'ONLY' | 'NEVER',
          minYearOfStudy:
            p['minYearOfStudy'] == null || p['minYearOfStudy'] === ''
              ? null
              : Number(p['minYearOfStudy']),
          maxYearOfStudy:
            p['maxYearOfStudy'] == null || p['maxYearOfStudy'] === ''
              ? null
              : Number(p['maxYearOfStudy']),
          requiresSpecialAccommodation:
            p['requiresSpecialAccommodation'] === true,
          requiresAccessibility: p['requiresAccessibility'] === true,
          description: p['description'] ? String(p['description']) : undefined,
        };
      })
      .filter((p) => p.key.length > 0);
    if (purposes.length > 0) merged.allocationPurposes = purposes;
  }
  if (
    typeof raw['defaultPurpose'] === 'string' &&
    raw['defaultPurpose'].trim()
  ) {
    merged.defaultPurpose = raw['defaultPurpose'].trim().toUpperCase();
  }
  return merged;
}

function stripPolicy(policy: AllocationPolicyRules): AllocationPolicyRules {
  return JSON.parse(JSON.stringify(policy)) as AllocationPolicyRules;
}

function safeJson(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function saveAllocationPolicy(
  input: Partial<AllocationPolicyRules>,
): Promise<AllocationPolicyRules> {
  const merged = mergePolicy({ ...(await loadAllocationPolicy()), ...input });
  validatePolicy(merged);
  await runSql(
    `INSERT INTO system_settings (key, value, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [POLICY_SETTING_KEY, JSON.stringify(merged)],
  );
  return merged;
}

function validatePolicy(policy: AllocationPolicyRules): void {
  for (const p of policy.priorities) {
    if (!Number.isFinite(p.weight) || p.weight < 0) {
      throw new BadRequestException(
        `Priority '${p.key}' must have a non-negative weight`,
      );
    }
  }
  for (const purpose of policy.allocationPurposes) {
    if (
      purpose.minYearOfStudy != null &&
      purpose.maxYearOfStudy != null &&
      purpose.minYearOfStudy > purpose.maxYearOfStudy
    ) {
      throw new BadRequestException(
        `Purpose '${purpose.key}': minYearOfStudy cannot exceed maxYearOfStudy`,
      );
    }
  }
  if (
    policy.allocationPurposes.length > 0 &&
    !policy.allocationPurposes.some((p) => p.key === policy.defaultPurpose)
  ) {
    throw new BadRequestException(
      `defaultPurpose '${policy.defaultPurpose}' is not a configured purpose`,
    );
  }
}

// ---------------------------------------------------------------------------
// Data loaders
// ---------------------------------------------------------------------------

export interface AcademicYearInfo {
  id: string;
  name: string;
  semester: string;
  isCurrent: boolean;
}

export async function loadCurrentAcademicYear(
  requested?: string,
): Promise<AcademicYearInfo | null> {
  const value = String(requested ?? '').trim();
  if (value) {
    const uuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const byId = uuid.test(value)
      ? await runSql(
          `SELECT id, name, semester, is_current FROM academic_years WHERE id = $1 LIMIT 1`,
          [value],
        )
      : [];
    if (byId[0]) return toAcademicYear(byId[0]);
    const byName = await runSql(
      `SELECT id, name, semester, is_current FROM academic_years
       WHERE LOWER(name) = LOWER($1) ORDER BY is_current DESC LIMIT 1`,
      [value],
    );
    if (byName[0]) return toAcademicYear(byName[0]);
  }
  const current = await runSql(
    `SELECT id, name, semester, is_current FROM academic_years
     WHERE is_current = TRUE ORDER BY start_date DESC LIMIT 1`,
  );
  if (current[0]) return toAcademicYear(current[0]);
  const fallback = await runSql(
    `SELECT id, name, semester, is_current FROM academic_years
     ORDER BY start_date DESC LIMIT 1`,
  );
  return fallback[0] ? toAcademicYear(fallback[0]) : null;
}

function toAcademicYear(row: Record<string, unknown>): AcademicYearInfo {
  return {
    id: String(row['id']),
    name: String(row['name'] ?? ''),
    semester: String(row['semester'] ?? ''),
    isCurrent: Boolean(row['is_current']),
  };
}

export async function loadBedCandidates(): Promise<BedCandidate[]> {
  const rows = await runSql(
    `SELECT bd.id, bd.bed_number, bd.status, bd.is_accessible,
            r.id AS room_id, r.room_number, r.room_type, r.capacity,
            r.is_active AS room_is_active, r.is_accessible AS room_is_accessible,
            r.gender_restriction, r.min_year_of_study AS room_min_year,
            r.max_year_of_study AS room_max_year,
            r.department_restriction AS room_dept_restriction,
            r.special_needs AS room_special_needs, r.priority AS room_priority,
            f.number AS floor_number,
            b.id AS building_id, b.code AS building_code, b.name AS building_name,
            b.gender AS building_gender, b.is_active AS building_is_active,
            b.is_accessible AS building_is_accessible,
            b.min_year_of_study AS building_min_year,
            b.max_year_of_study AS building_max_year,
            b.department_restriction AS building_dept_restriction,
            b.academic_year_restriction AS building_year_restriction,
            COALESCE(occ.used, 0)::int AS room_used
     FROM beds bd
     INNER JOIN rooms r ON r.id = bd.room_id
     INNER JOIN floors f ON f.id = r.floor_id
     INNER JOIN buildings b ON b.id = f.building_id
     LEFT JOIN (
       SELECT bd2.room_id, COUNT(*)::int AS used
       FROM beds bd2
       WHERE bd2.status IN ('OCCUPIED','RESERVED')
          OR EXISTS (
            SELECT 1 FROM allocations a2
            WHERE a2.bed_id = bd2.id AND a2.status IN ('ACTIVE','PENDING')
          )
       GROUP BY bd2.room_id
     ) occ ON occ.room_id = r.id
     ORDER BY b.code ASC, f.number ASC, r.room_number ASC, bd.bed_number ASC`,
  );
  return rows.map((row) => ({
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
    roomGenderRestriction: row['gender_restriction']
      ? String(row['gender_restriction'])
      : null,
    roomMinYear:
      row['room_min_year'] == null ? null : Number(row['room_min_year']),
    roomMaxYear:
      row['room_max_year'] == null ? null : Number(row['room_max_year']),
    roomDepartmentRestriction: jsonArray(row['room_dept_restriction']),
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
    buildingDepartmentRestriction: jsonArray(row['building_dept_restriction']),
    buildingAcademicYearRestriction: jsonArray(
      row['building_year_restriction'],
    ),
    roomUsed: Number(row['room_used'] ?? 0),
  }));
}

export async function loadStudentCandidates(
  filters: { studentIds?: string[]; studentCode?: string } = {},
): Promise<StudentCandidate[]> {
  const params: unknown[] = [];
  const where: string[] = [];
  if (filters.studentIds?.length) {
    params.push(filters.studentIds);
    where.push(`s.id = ANY($${params.length}::uuid[])`);
  }
  if (filters.studentCode) {
    params.push(filters.studentCode);
    where.push(`LOWER(s.student_id) = LOWER($${params.length})`);
  }
  const rows = await runSql(
    `SELECT s.id, s.student_id, s.full_name, s.gender, s.year_of_study,
            s.department_id, d.name AS department_name, d.code AS department_code,
            s.status, s.eligible_for_allocation, s.eligible_for_allocation_reason,
            s.accessibility_required, s.has_disability, s.special_accommodation,
            s.is_returning_student, s.preferences,
            act.id AS active_allocation_id, act.bed_id AS active_bed_id,
            act.building_id AS active_building_id, act.room_id AS active_room_id
     FROM students s
     LEFT JOIN departments d ON d.id = s.department_id
     LEFT JOIN LATERAL (
       SELECT a.id, a.bed_id, a.building_id, a.room_id
       FROM (
         SELECT a2.id, a2.bed_id,
                fl.building_id, r2.id AS room_id
         FROM allocations a2
         INNER JOIN beds bd2 ON bd2.id = a2.bed_id
         INNER JOIN rooms r2 ON r2.id = bd2.room_id
         INNER JOIN floors fl ON fl.id = r2.floor_id
         WHERE a2.student_id = s.id AND a2.status IN ('ACTIVE','PENDING')
         ORDER BY a2.allocated_at DESC LIMIT 1
       ) a
     ) act ON TRUE
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY s.student_id ASC`,
    params,
  );
  return rows.map((row) => {
    const genderRaw = String(row['gender'] ?? '').toUpperCase();
    const prefs =
      typeof row['preferences'] === 'string'
        ? (safeJson(row['preferences']) ?? {})
        : ((row['preferences'] as Record<string, unknown> | null) ?? {});
    return {
      id: String(row['id']),
      studentId: String(row['student_id'] ?? ''),
      fullName: String(row['full_name'] ?? ''),
      gender: genderRaw === 'FEMALE' ? 'FEMALE' : 'MALE',
      departmentId: row['department_id'] ? String(row['department_id']) : null,
      departmentName: row['department_name']
        ? String(row['department_name'])
        : null,
      departmentCode: row['department_code']
        ? String(row['department_code'])
        : null,
      yearOfStudy: Number(row['year_of_study'] ?? 1),
      isEligible: row['eligible_for_allocation'] !== false,
      eligibilityReason: row['eligible_for_allocation_reason']
        ? String(row['eligible_for_allocation_reason'])
        : null,
      accessibilityRequired:
        Boolean(row['accessibility_required']) ||
        Boolean(row['has_disability']),
      hasDisability: Boolean(row['has_disability']),
      specialAccommodation: row['special_accommodation']
        ? String(row['special_accommodation'])
        : null,
      isReturningStudent: Boolean(row['is_returning_student']),
      activeAllocationId: row['active_allocation_id']
        ? String(row['active_allocation_id'])
        : null,
      activeBedId: row['active_bed_id'] ? String(row['active_bed_id']) : null,
      activeBuildingId: row['active_building_id']
        ? String(row['active_building_id'])
        : null,
      activeRoomId: row['active_room_id']
        ? String(row['active_room_id'])
        : null,
      preferences: {
        preferredBuildingId: prefs['preferredBuildingId']
          ? String(prefs['preferredBuildingId'])
          : null,
        preferredRoomId: prefs['preferredRoomId']
          ? String(prefs['preferredRoomId'])
          : null,
      },
    };
  });
}

// ---------------------------------------------------------------------------
// Deterministic allocation engine
// ---------------------------------------------------------------------------

export interface EngineInput {
  students: StudentCandidate[];
  beds: BedCandidate[];
  policy: AllocationPolicyRules;
  academicYear?: AcademicYearInfo | null;
  /** Beds already held by other students (excluding 'AVAILABLE' status). */
  reservedBedIds?: Set<string>;
  /** Allocation purpose key; when set, eligibility is scoped to it. */
  purpose?: AllocationPurposeRule | null;
}

/**
 * Returns whether a student satisfies the purpose's category rules
 * (returning/new, year of study, special accommodation, accessibility).
 * The `eligible_for_allocation` flag is checked separately by the engine.
 */
export function isStudentEligibleForPurpose(
  student: StudentCandidate,
  purpose: AllocationPurposeRule | null | undefined,
): { ok: boolean; reason: string | null } {
  if (!purpose) return { ok: true, reason: null };
  if (!purpose.enabled) {
    return {
      ok: false,
      reason: `Allocation purpose '${purpose.label}' is disabled`,
    };
  }
  if (purpose.returningStudent === 'ONLY' && !student.isReturningStudent) {
    return {
      ok: false,
      reason: `Purpose '${purpose.label}' is for returning students only`,
    };
  }
  if (purpose.returningStudent === 'NEVER' && student.isReturningStudent) {
    return {
      ok: false,
      reason: `Purpose '${purpose.label}' is for new (non-returning) students only`,
    };
  }
  if (
    purpose.minYearOfStudy != null &&
    student.yearOfStudy < purpose.minYearOfStudy
  ) {
    return {
      ok: false,
      reason: `Purpose '${purpose.label}' requires year of study >= ${purpose.minYearOfStudy}`,
    };
  }
  if (
    purpose.maxYearOfStudy != null &&
    student.yearOfStudy > purpose.maxYearOfStudy
  ) {
    return {
      ok: false,
      reason: `Purpose '${purpose.label}' requires year of study <= ${purpose.maxYearOfStudy}`,
    };
  }
  if (
    purpose.requiresSpecialAccommodation &&
    !(student.specialAccommodation && student.specialAccommodation.trim())
  ) {
    return {
      ok: false,
      reason: `Purpose '${purpose.label}' requires a special accommodation need`,
    };
  }
  if (purpose.requiresAccessibility && !student.accessibilityRequired) {
    return {
      ok: false,
      reason: `Purpose '${purpose.label}' requires an accessibility need`,
    };
  }
  return { ok: true, reason: null };
}

export interface EngineResult {
  entries: AllocationPlanEntry[];
  allocatedCount: number;
  noBedCount: number;
  duplicateCount: number;
  ineligibleCount: number;
}

export function scoreStudent(
  student: StudentCandidate,
  policy: AllocationPolicyRules,
): { score: number; breakdown: AllocationPlanEntry['priorityBreakdown'] } {
  const breakdown: AllocationPlanEntry['priorityBreakdown'] = [];
  let score = 0;
  for (const rule of policy.priorities) {
    if (!rule.enabled) continue;
    let matched = false;
    switch (rule.key) {
      case 'ACCESSIBILITY':
        matched = student.accessibilityRequired || student.hasDisability;
        break;
      case 'SPECIAL_ACCOMMODATION':
        matched = Boolean(
          student.specialAccommodation && student.specialAccommodation.trim(),
        );
        break;
      case 'SENIORITY':
        // Higher academic year => higher priority, bounded so it can never
        // outrank a configured accessibility requirement.
        if (student.yearOfStudy > 0) {
          const multiplier = Math.min(student.yearOfStudy, 4);
          const weight = Math.round((rule.weight * multiplier) / 4);
          breakdown.push({
            key: rule.key,
            label: rule.label,
            weight,
            matched: true,
          });
          score += weight;
          continue;
        }
        break;
      case 'RETURNING_STUDENT':
        matched = student.isReturningStudent;
        break;
      case 'DEPARTMENT':
        matched = Boolean(student.departmentCode || student.departmentName);
        break;
      case 'OTHER':
        matched = false;
        break;
      default:
        matched = false;
    }
    breakdown.push({
      key: rule.key,
      label: rule.label,
      weight: rule.weight,
      matched,
    });
    if (matched) score += rule.weight;
  }
  return { score, breakdown };
}

export function isBedAvailableFor(
  bed: BedCandidate,
  student: StudentCandidate,
  policy: AllocationPolicyRules,
  academicYear: AcademicYearInfo | null | undefined,
): { ok: boolean; reasons: string[]; suitability: string[] } {
  const reasons: string[] = [];
  const suitability: string[] = [];

  if (
    policy.requireActiveAccommodation &&
    (!bed.buildingIsActive || !bed.roomIsActive)
  ) {
    reasons.push('Building or room is inactive');
  }

  if (policy.availableBedsOnly && bed.status !== 'AVAILABLE') {
    reasons.push(`Bed status is ${bed.status}`);
  }

  if (policy.enforceGenderRestrictions) {
    const restriction = bed.roomGenderRestriction ?? bed.buildingGender;
    if (restriction && restriction.toUpperCase() !== student.gender) {
      reasons.push(`Gender mismatch (${restriction} only)`);
    } else if (restriction) {
      suitability.push(`gender-eligible building ${bed.buildingCode}`);
    }
  }

  if (policy.enforceAcademicYearRestrictions) {
    const minYear = bed.roomMinYear ?? bed.buildingMinYear;
    const maxYear = bed.roomMaxYear ?? bed.buildingMaxYear;
    if (minYear != null && student.yearOfStudy < minYear) {
      reasons.push(`Requires year of study >= ${minYear}`);
    }
    if (maxYear != null && student.yearOfStudy > maxYear) {
      reasons.push(`Requires year of study <= ${maxYear}`);
    }
    if (bed.buildingAcademicYearRestriction.length > 0 && academicYear) {
      if (
        !bed.buildingAcademicYearRestriction.includes(academicYear.id) &&
        !bed.buildingAcademicYearRestriction.includes(academicYear.name)
      ) {
        reasons.push(
          `Building not available for academic year ${academicYear.name}`,
        );
      }
    }
  }

  if (policy.enforceDepartmentRestrictions) {
    const restriction = [
      ...bed.buildingDepartmentRestriction,
      ...bed.roomDepartmentRestriction,
    ];
    if (restriction.length > 0) {
      const deptKeys = [
        student.departmentId,
        student.departmentCode,
        student.departmentName,
      ]
        .filter((v): v is string => Boolean(v))
        .map((v) => v.toLowerCase());
      const allowed = restriction.map((d) => String(d).toLowerCase());
      if (!deptKeys.some((k) => allowed.includes(k))) {
        reasons.push(`Department not permitted (${restriction.join(', ')})`);
      } else {
        suitability.push('department restriction satisfied');
      }
    }
  }

  if (policy.enforceAccessibility) {
    if (
      student.accessibilityRequired &&
      !(bed.isAccessible || bed.roomIsAccessible || bed.buildingIsAccessible)
    ) {
      reasons.push(
        'Bed is not accessible for student accessibility requirement',
      );
    } else if (student.accessibilityRequired) {
      suitability.push('accessible bed');
    }
  }

  if (policy.enforceSpecialAccommodation && student.specialAccommodation) {
    const need = student.specialAccommodation.trim().toLowerCase();
    const roomNeed = (bed.roomSpecialNeeds ?? '').trim().toLowerCase();
    if (roomNeed && roomNeed !== need) {
      reasons.push(`Special accommodation mismatch (${bed.roomSpecialNeeds})`);
    } else if (roomNeed && roomNeed === need) {
      suitability.push(
        `special accommodation matched: ${bed.roomSpecialNeeds}`,
      );
    }
  }

  if (policy.enforceRoomCapacity) {
    if (bed.roomUsed >= bed.capacity) {
      reasons.push(
        `Room ${bed.roomNumber} is at capacity (${bed.roomUsed}/${bed.capacity})`,
      );
    }
  }

  return { ok: reasons.length === 0, reasons, suitability };
}

export function runAllocationEngine(input: EngineInput): EngineResult {
  const { students, beds, policy } = input;
  const academicYear = input.academicYear ?? null;

  const entries: AllocationPlanEntry[] = [];
  const occupied = new Set<string>(input.reservedBedIds ?? []);
  const tentativelyUsedBeds = new Set<string>();
  const roomUsage = new Map<string, number>();

  for (const bed of beds) {
    if (bed.status !== 'AVAILABLE') occupied.add(bed.id);
    roomUsage.set(bed.roomId, bed.roomUsed);
  }

  const scored = students.map((student) => ({
    student,
    ...scoreStudent(student, policy),
  }));

  // Deterministic order: highest priority score first, then student code.
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.student.studentId.localeCompare(b.student.studentId);
  });

  for (const { student, score, breakdown } of scored) {
    const baseEntry: AllocationPlanEntry = {
      student,
      priorityScore: score,
      priorityBreakdown: breakdown,
      decision: 'FAILED',
      building: null,
      room: null,
      bed: null,
      buildingId: null,
      roomId: null,
      bedId: null,
      reason: { code: 'UNASSIGNED', message: 'Not evaluated' },
      suitability: [],
    };

    if (policy.requireEligibility && !student.isEligible) {
      baseEntry.decision = 'INELIGIBLE';
      baseEntry.reason = {
        code: 'INELIGIBLE',
        message:
          student.eligibilityReason ?? 'Student is not eligible for allocation',
      };
      entries.push(baseEntry);
      continue;
    }

    const purposeCheck = isStudentEligibleForPurpose(student, input.purpose);
    if (!purposeCheck.ok) {
      baseEntry.decision = 'INELIGIBLE';
      baseEntry.reason = {
        code: 'PURPOSE_MISMATCH',
        message: purposeCheck.reason ?? 'Student does not match the allocation purpose',
      };
      entries.push(baseEntry);
      continue;
    }

    if (student.activeAllocationId) {
      baseEntry.decision = 'DUPLICATE_EXISTING';
      baseEntry.reason = {
        code: 'DUPLICATE_EXISTING',
        message: 'Student already has an active allocation',
      };
      entries.push(baseEntry);
      continue;
    }

    // Rank available beds for this student deterministically.
    let chosen: { bed: BedCandidate; suitability: string[] } | null = null;
    let lastRejectionReason = 'No available bed in any eligible building';

    const orderedBeds = [...beds].sort((a, b) => {
      // Fill rooms that already have occupants first (packing) when enabled.
      const usedA = roomUsage.get(a.roomId) ?? 0;
      const usedB = roomUsage.get(b.roomId) ?? 0;
      const prefA =
        a.buildingId === student.preferences.preferredBuildingId ? 1 : 0;
      const prefB =
        b.buildingId === student.preferences.preferredBuildingId ? 1 : 0;
      if (prefB !== prefA) return prefB - prefA;
      const roomPrefA =
        a.roomId === student.preferences.preferredRoomId ? 1 : 0;
      const roomPrefB =
        b.roomId === student.preferences.preferredRoomId ? 1 : 0;
      if (roomPrefB !== roomPrefA) return roomPrefB - roomPrefA;
      if (policy.packRooms && usedA !== usedB) return usedB - usedA;
      if (policy.ordering === 'PRIORITY_DESC') {
        const pa = roomUsage.get(a.roomId) ?? 0;
        if (a.roomPriority !== b.roomPriority)
          return b.roomPriority - a.roomPriority;
        void pa;
      }
      if (a.buildingCode !== b.buildingCode)
        return a.buildingCode.localeCompare(b.buildingCode);
      if (a.floorNumber !== b.floorNumber) return a.floorNumber - b.floorNumber;
      if (a.roomNumber !== b.roomNumber)
        return a.roomNumber.localeCompare(b.roomNumber);
      return a.bedNumber.localeCompare(b.bedNumber);
    });

    for (const bed of orderedBeds) {
      if (tentativelyUsedBeds.has(bed.id) || occupied.has(bed.id)) continue;
      const check = isBedAvailableFor(bed, student, policy, academicYear);
      if (!check.ok) {
        if (!occupied.has(bed.id))
          lastRejectionReason = check.reasons[0] ?? lastRejectionReason;
        continue;
      }
      chosen = { bed, suitability: check.suitability };
      break;
    }

    if (!chosen) {
      baseEntry.decision = 'NO_BED_AVAILABLE';
      baseEntry.reason = {
        code: 'NO_BED_AVAILABLE',
        message: lastRejectionReason,
      };
      entries.push(baseEntry);
      continue;
    }

    const bed = chosen.bed;
    tentativelyUsedBeds.add(bed.id);
    occupied.add(bed.id);
    roomUsage.set(bed.roomId, (roomUsage.get(bed.roomId) ?? 0) + 1);

    const appliedRules =
      chosen.suitability.length > 0 ? chosen.suitability : ['default ordering'];
    baseEntry.decision = 'ALLOCATED';
    baseEntry.building = bed.buildingCode;
    baseEntry.room = bed.roomNumber;
    baseEntry.bed = bed.bedNumber;
    baseEntry.buildingId = bed.buildingId;
    baseEntry.roomId = bed.roomId;
    baseEntry.bedId = bed.id;
    baseEntry.suitability = chosen.suitability;
    baseEntry.reason = {
      code: 'ALLOCATED',
      message:
        `Assigned to ${bed.buildingCode} / ${bed.roomNumber} / ${bed.bedNumber} ` +
        `(priority ${score}) — ${appliedRules.join('; ')}`,
    };
    entries.push(baseEntry);
  }

  return {
    entries,
    allocatedCount: entries.filter((e) => e.decision === 'ALLOCATED').length,
    noBedCount: entries.filter((e) => e.decision === 'NO_BED_AVAILABLE').length,
    duplicateCount: entries.filter((e) => e.decision === 'DUPLICATE_EXISTING')
      .length,
    ineligibleCount: entries.filter((e) => e.decision === 'INELIGIBLE').length,
  };
}

/**
 * Compute which registered students are eligible (used by statistics and the
 * student allocation list). Eligibility is a property of the student row that
 * administrators can toggle. Additional checks are applied at allocation time.
 */
@Injectable()
export class AllocationPolicyEngine {
  async getPolicy(): Promise<AllocationPolicyRules> {
    return loadAllocationPolicy();
  }

  async updatePolicy(
    patch: Partial<AllocationPolicyRules>,
  ): Promise<AllocationPolicyRules> {
    return saveAllocationPolicy(patch);
  }

  async loadData(filters: { studentIds?: string[] } = {}) {
    const [students, beds, policy, academicYear] = await Promise.all([
      loadStudentCandidates(filters),
      loadBedCandidates(),
      loadAllocationPolicy(),
      loadCurrentAcademicYear(),
    ]);
    return { students, beds, policy, academicYear };
  }
}
