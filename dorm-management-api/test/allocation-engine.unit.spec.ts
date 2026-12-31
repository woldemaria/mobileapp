import { describe, it, expect } from 'vitest';
import {
  DEFAULT_ALLOCATION_POLICY,
  resolveAllocationPurpose,
  type BedCandidate,
  type StudentCandidate,
} from '../src/allocations/allocation-policy.types.js';
import {
  isBedAvailableFor,
  isStudentEligibleForPurpose,
  runAllocationEngine,
  scoreStudent,
} from '../src/allocations/allocation-policy.engine.js';

function makeStudent(
  overrides: Partial<StudentCandidate> = {},
): StudentCandidate {
  return {
    id: `s-${Math.random().toString(36).slice(2, 9)}`,
    studentId: 'STU-0001',
    fullName: 'Test Student',
    gender: 'MALE',
    departmentId: 'dept-1',
    departmentName: 'Computer Science',
    departmentCode: 'CS',
    yearOfStudy: 2,
    isEligible: true,
    eligibilityReason: null,
    accessibilityRequired: false,
    hasDisability: false,
    specialAccommodation: null,
    isReturningStudent: false,
    activeAllocationId: null,
    activeBedId: null,
    activeBuildingId: null,
    activeRoomId: null,
    preferences: {},
    ...overrides,
  };
}

function makeBed(overrides: Partial<BedCandidate> = {}): BedCandidate {
  return {
    id: `b-${Math.random().toString(36).slice(2, 9)}`,
    bedNumber: '1',
    status: 'AVAILABLE',
    isAccessible: false,
    roomId: 'r-1',
    roomNumber: '101',
    roomType: 'DOUBLE',
    capacity: 2,
    roomIsActive: true,
    roomIsAccessible: false,
    roomGenderRestriction: null,
    roomMinYear: null,
    roomMaxYear: null,
    roomDepartmentRestriction: [],
    roomSpecialNeeds: null,
    roomPriority: 0,
    floorNumber: 1,
    buildingId: 'bld-1',
    buildingCode: 'BLD-A',
    buildingName: 'Block A',
    buildingGender: null,
    buildingIsActive: true,
    buildingIsAccessible: false,
    buildingMinYear: null,
    buildingMaxYear: null,
    buildingDepartmentRestriction: [],
    buildingAcademicYearRestriction: [],
    roomUsed: 0,
    ...overrides,
  };
}

describe('allocation engine', () => {
  it('allocates a single eligible student to an available bed', () => {
    const student = makeStudent();
    const bed = makeBed();
    const result = runAllocationEngine({
      students: [student],
      beds: [bed],
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    expect(result.allocatedCount).toBe(1);
    expect(result.entries[0].decision).toBe('ALLOCATED');
    expect(result.entries[0].bedId).toBe(bed.id);
    expect(result.entries[0].reason.code).toBe('ALLOCATED');
  });

  it('rejects ineligible students', () => {
    const student = makeStudent({
      isEligible: false,
      eligibilityReason: 'Suspended',
    });
    const result = runAllocationEngine({
      students: [student],
      beds: [makeBed()],
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    expect(result.allocatedCount).toBe(0);
    expect(result.entries[0].decision).toBe('INELIGIBLE');
    expect(result.entries[0].reason.message).toBe('Suspended');
  });

  it('rejects students who already have an active allocation', () => {
    const student = makeStudent({ activeAllocationId: 'alloc-1' });
    const result = runAllocationEngine({
      students: [student],
      beds: [makeBed()],
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    expect(result.duplicateCount).toBe(1);
    expect(result.entries[0].decision).toBe('DUPLICATE_EXISTING');
  });

  it('enforces gender restrictions', () => {
    const female = makeStudent({ studentId: 'STU-F', gender: 'FEMALE' });
    const maleOnlyBed = makeBed({ buildingGender: 'MALE' });
    const result = runAllocationEngine({
      students: [female],
      beds: [maleOnlyBed],
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    expect(result.allocatedCount).toBe(0);
    expect(result.entries[0].decision).toBe('NO_BED_AVAILABLE');
    expect(result.entries[0].reason.message).toContain('Gender mismatch');
  });

  it('does not allocate into inactive buildings or maintenance beds', () => {
    const bedInactive = makeBed({
      buildingId: 'inactive',
      buildingIsActive: false,
    });
    const maintenance = makeBed({ id: 'maint', status: 'MAINTENANCE' });
    const result = runAllocationEngine({
      students: [makeStudent()],
      beds: [bedInactive, maintenance],
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    expect(result.allocatedCount).toBe(0);
  });

  it('respects room capacity', () => {
    const roomBed1 = makeBed({
      id: 'bed-1',
      roomId: 'r-full',
      capacity: 1,
      roomUsed: 1,
    });
    const result = runAllocationEngine({
      students: [makeStudent()],
      beds: [roomBed1],
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    expect(result.allocatedCount).toBe(0);
    expect(result.entries[0].reason.message).toContain('capacity');
  });

  it('never assigns the same bed twice within a batch', () => {
    const s1 = makeStudent({ studentId: 'STU-A' });
    const s2 = makeStudent({ studentId: 'STU-B' });
    const bed = makeBed();
    const result = runAllocationEngine({
      students: [s1, s2],
      beds: [bed],
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    expect(result.allocatedCount).toBe(1);
    const allocated = result.entries.filter((e) => e.decision === 'ALLOCATED');
    expect(allocated).toHaveLength(1);
    expect(result.noBedCount).toBe(1);
  });

  it('respects accessibility requirements', () => {
    const student = makeStudent({ accessibilityRequired: true });
    const regular = makeBed();
    const accessible = makeBed({
      id: 'acc',
      isAccessible: true,
      bedNumber: '2',
    });
    const result = runAllocationEngine({
      students: [student],
      beds: [regular, accessible],
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    expect(result.entries[0].bedId).toBe('acc');
  });

  it('prioritises accessibility then seniority deterministically', () => {
    const junior = makeStudent({ studentId: 'STU-1', yearOfStudy: 1 });
    const senior = makeStudent({ studentId: 'STU-2', yearOfStudy: 4 });
    const accessible = makeStudent({
      studentId: 'STU-3',
      yearOfStudy: 1,
      accessibilityRequired: true,
    });
    const beds = [
      makeBed({ id: 'bed-1', bedNumber: '1', isAccessible: true }),
      makeBed({ id: 'bed-2', bedNumber: '2' }),
    ];
    const result = runAllocationEngine({
      students: [junior, senior, accessible],
      beds,
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    const order = result.entries.map((e) => e.student.studentId);
    // Accessibility first, then senior, then junior (last one gets no bed).
    expect(order[0]).toBe('STU-3');
    expect(order[1]).toBe('STU-2');
    expect(
      result.entries.find((e) => e.student.studentId === 'STU-3')?.bedId,
    ).toBe('bed-1');
  });

  it('honours department restrictions', () => {
    const student = makeStudent({ departmentCode: 'CS' });
    const bed = makeBed({ buildingDepartmentRestriction: ['ENG'] });
    const check = isBedAvailableFor(
      bed,
      student,
      DEFAULT_ALLOCATION_POLICY,
      null,
    );
    expect(check.ok).toBe(false);
    expect(check.reasons.join(' ')).toContain('Department');
  });

  it('honours academic year restrictions on buildings', () => {
    const student = makeStudent({ yearOfStudy: 1 });
    const bed = makeBed({ buildingMinYear: 3 });
    const check = isBedAvailableFor(
      bed,
      student,
      DEFAULT_ALLOCATION_POLICY,
      null,
    );
    expect(check.ok).toBe(false);
    expect(check.reasons.join(' ')).toContain('year of study');
  });

  it('scores priority weights from configured rules', () => {
    const student = makeStudent({
      accessibilityRequired: true,
      isReturningStudent: true,
      yearOfStudy: 3,
    });
    const { score, breakdown } = scoreStudent(
      student,
      DEFAULT_ALLOCATION_POLICY,
    );
    const keys = breakdown.filter((b) => b.matched).map((b) => b.key);
    expect(keys).toContain('ACCESSIBILITY');
    expect(keys).toContain('RETURNING_STUDENT');
    expect(keys).toContain('SENIORITY');
    expect(score).toBeGreaterThan(100);
  });

  it('is deterministic regardless of input order', () => {
    const students = [
      makeStudent({ studentId: 'STU-B', yearOfStudy: 2 }),
      makeStudent({ studentId: 'STU-A', yearOfStudy: 2 }),
    ];
    const beds = [
      makeBed({ id: 'bed-1' }),
      makeBed({ id: 'bed-2', bedNumber: '2' }),
    ];
    const first = runAllocationEngine({
      students,
      beds,
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    const second = runAllocationEngine({
      students: [...students].reverse(),
      beds: [...beds].reverse(),
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
    });
    expect(first.entries.map((e) => [e.student.studentId, e.bedId])).toEqual(
      second.entries.map((e) => [e.student.studentId, e.bedId]),
    );
  });
});

describe('allocation purposes', () => {
  const purposeByKey = (key: string) =>
    resolveAllocationPurpose(DEFAULT_ALLOCATION_POLICY, key);

  it('resolves configured purposes and falls back to defaultPurpose', () => {
    expect(purposeByKey('NEW_STUDENT')?.key).toBe('NEW_STUDENT');
    expect(purposeByKey('returning_student')?.key).toBe('RETURNING_STUDENT');
    expect(resolveAllocationPurpose(DEFAULT_ALLOCATION_POLICY, undefined)?.key).toBe(
      DEFAULT_ALLOCATION_POLICY.defaultPurpose,
    );
  });

  it('NEW_STUDENT matches non-returning year 1-2 students only', () => {
    const p = purposeByKey('NEW_STUDENT');
    expect(isStudentEligibleForPurpose(makeStudent({ yearOfStudy: 1 }), p).ok).toBe(true);
    expect(isStudentEligibleForPurpose(makeStudent({ yearOfStudy: 2 }), p).ok).toBe(true);
    expect(isStudentEligibleForPurpose(makeStudent({ yearOfStudy: 3 }), p).ok).toBe(false);
    expect(isStudentEligibleForPurpose(makeStudent({ yearOfStudy: 1, isReturningStudent: true }), p).ok).toBe(false);
  });

  it('RETURNING_STUDENT matches returning students only', () => {
    const p = purposeByKey('RETURNING_STUDENT');
    expect(isStudentEligibleForPurpose(makeStudent({ isReturningStudent: true, yearOfStudy: 4 }), p).ok).toBe(true);
    expect(isStudentEligibleForPurpose(makeStudent({ isReturningStudent: false }), p).ok).toBe(false);
  });

  it('SPECIAL_ACCOMMODATION requires a special accommodation need', () => {
    const p = purposeByKey('SPECIAL_ACCOMMODATION');
    expect(isStudentEligibleForPurpose(makeStudent({ specialAccommodation: 'Wheelchair' }), p).ok).toBe(true);
    expect(isStudentEligibleForPurpose(makeStudent({ specialAccommodation: null }), p).ok).toBe(false);
  });

  it('GENERAL matches any student', () => {
    const p = purposeByKey('GENERAL');
    expect(isStudentEligibleForPurpose(makeStudent({ yearOfStudy: 5, isReturningStudent: true }), p).ok).toBe(true);
  });

  it('engine marks purpose-mismatched students INELIGIBLE with a reason', () => {
    const students = [
      makeStudent({ studentId: 'A', yearOfStudy: 1 }),
      makeStudent({ studentId: 'B', yearOfStudy: 4, isReturningStudent: true }),
    ];
    const beds = [makeBed({ id: 'bed-1' }), makeBed({ id: 'bed-2', bedNumber: '2' })];
    const result = runAllocationEngine({
      students,
      beds,
      policy: DEFAULT_ALLOCATION_POLICY,
      academicYear: null,
      purpose: purposeByKey('NEW_STUDENT'),
    });
    const a = result.entries.find((e) => e.student.studentId === 'A');
    const b = result.entries.find((e) => e.student.studentId === 'B');
    expect(a?.decision).toBe('ALLOCATED');
    expect(b?.decision).toBe('INELIGIBLE');
    expect(b?.reason.code).toBe('PURPOSE_MISMATCH');
    expect(result.allocatedCount).toBe(1);
  });
});
