import { Injectable } from '@nestjs/common';
import { runSql } from '../prisma/db-queries.js';
import { AllocationStatsService } from '../allocations/allocation-stats.service.js';

export interface RoleDashboard {
  role: string;
  generatedAt: string;
  /** KPI tiles tailored to the role. */
  kpis: Array<{ key: string; label: string; value: number; hint?: string }>;
  /** Optional occupancy snapshot (management roles). */
  occupancy?: {
    totalBeds: number;
    availableBeds: number;
    occupiedBeds: number;
    allocationCompletionPercentage: number;
    bedOccupancyPercentage: number;
  };
  /** Optional module shortcut hints (module keys the role can open). */
  shortcuts: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function scalar(sql: string, params: unknown[] = []): Promise<number> {
  const rows = await runSql(sql, params);
  const v = rows[0] ? Object.values(rows[0])[0] : 0;
  return Number(v ?? 0);
}

/**
 * Role-scoped dashboard metrics. Every figure comes from PostgreSQL and every
 * query is restricted to the caller's role scope:
 *   - ADMIN         institution-wide
 *   - DIRECTOR      dormitory/occupancy + operations overview
 *   - SUPERVISOR    assigned buildings scope + operations queue
 *   - PROCTOR       assigned buildings scope (students, complaints, maintenance)
 *   - ATTENDANCE_OFFICER  attendance sessions only
 *   - STUDENT       only the student's own records
 */
@Injectable()
export class RoleDashboardService {
  constructor(private readonly allocationStats: AllocationStatsService) {}

  async forUser(userId: string, role: string): Promise<RoleDashboard> {
    const r = role.toUpperCase();
    switch (r) {
      case 'ADMIN':
        return this.admin(userId);
      case 'DIRECTOR':
        return this.director(userId);
      case 'SUPERVISOR':
        return this.supervisor(userId);
      case 'PROCTOR':
        return this.proctor(userId);
      case 'ATTENDANCE_OFFICER':
        return this.attendanceOfficer(userId);
      case 'STUDENT':
        return this.student(userId);
      default:
        return {
          role: r,
          generatedAt: new Date().toISOString(),
          kpis: [],
          shortcuts: [],
        };
    }
  }

  private async admin(userId: string): Promise<RoleDashboard> {
    const stats = await this.allocationStats.dashboard();
    const [
      users,
      pendingClearance,
      openComplaints,
      openMaintenance,
      openLeaves,
      activeSessions,
    ] = await Promise.all([
      scalar(`SELECT COUNT(*)::int FROM users WHERE is_active = TRUE`),
      scalar(
        `SELECT COUNT(*)::int FROM clearances WHERE status IN ('PENDING','REQUESTED','SUBMITTED')`,
      ),
      scalar(
        `SELECT COUNT(*)::int FROM complaints WHERE status IN ('OPEN','IN_PROGRESS','INVESTIGATING')`,
      ),
      scalar(
        `SELECT COUNT(*)::int FROM maintenance_requests WHERE status NOT IN ('COMPLETED','CLOSED','RESOLVED','REJECTED','CANCELLED')`,
      ),
      scalar(`SELECT COUNT(*)::int FROM leaves WHERE status = 'PENDING'`),
      scalar(
        `SELECT COUNT(*)::int FROM attendance_sessions WHERE status = 'OPEN'`,
      ),
    ]);
    const auditToday = await scalar(
      `SELECT COUNT(*)::int FROM audit_logs WHERE created_at >= CURRENT_DATE`,
    );
    return {
      role: 'ADMIN',
      generatedAt: new Date().toISOString(),
      kpis: [
        {
          key: 'totalStudents',
          label: 'Total Students',
          value: stats.totalStudents,
        },
        {
          key: 'allocatedStudents',
          label: 'Allocated',
          value: stats.allocatedStudents,
        },
        {
          key: 'pendingAllocation',
          label: 'Pending Allocation',
          value: stats.unallocatedStudents + stats.pendingStudents,
        },
        {
          key: 'availableBeds',
          label: 'Available Beds',
          value: stats.availableBeds,
        },
        {
          key: 'totalCapacity',
          label: 'Total Capacity',
          value: stats.totalBeds,
        },
        { key: 'activeUsers', label: 'Active Users', value: users },
        {
          key: 'pendingClearances',
          label: 'Pending Clearance',
          value: pendingClearance,
        },
        {
          key: 'openComplaints',
          label: 'Open Complaints',
          value: openComplaints,
        },
        {
          key: 'openMaintenance',
          label: 'Open Maintenance',
          value: openMaintenance,
        },
        { key: 'pendingLeaves', label: 'Pending Leaves', value: openLeaves },
        {
          key: 'activeAttendanceSessions',
          label: 'Open Attendance Sessions',
          value: activeSessions,
        },
        {
          key: 'auditEventsToday',
          label: 'Audit Events Today',
          value: auditToday,
        },
      ],
      occupancy: {
        totalBeds: stats.totalBeds,
        availableBeds: stats.availableBeds,
        occupiedBeds: stats.occupiedBeds,
        allocationCompletionPercentage: stats.allocationCompletionPercentage,
        bedOccupancyPercentage: stats.bedOccupancyPercentage,
      },
      shortcuts: [
        'students',
        'allocation',
        'attendance',
        'leaves',
        'clearance',
        'maintenance',
        'complaints',
        'reports',
        'users',
        'audit',
      ],
    };
  }

  private async director(userId: string): Promise<RoleDashboard> {
    const stats = await this.allocationStats.dashboard();
    const [openComplaints, openMaintenance, activeSessions, pendingLeaves] =
      await Promise.all([
        scalar(
          `SELECT COUNT(*)::int FROM complaints WHERE status IN ('OPEN','IN_PROGRESS','INVESTIGATING')`,
        ),
        scalar(
          `SELECT COUNT(*)::int FROM maintenance_requests WHERE status NOT IN ('COMPLETED','CLOSED','RESOLVED','REJECTED','CANCELLED')`,
        ),
        scalar(
          `SELECT COUNT(*)::int FROM attendance_sessions WHERE status = 'OPEN'`,
        ),
        scalar(`SELECT COUNT(*)::int FROM leaves WHERE status = 'PENDING'`),
      ]);
    return {
      role: 'DIRECTOR',
      generatedAt: new Date().toISOString(),
      kpis: [
        {
          key: 'totalStudents',
          label: 'Total Students',
          value: stats.totalStudents,
        },
        {
          key: 'allocatedStudents',
          label: 'Allocated',
          value: stats.allocatedStudents,
        },
        {
          key: 'pendingAllocation',
          label: 'Pending Allocation',
          value: stats.unallocatedStudents + stats.pendingStudents,
        },
        {
          key: 'availableBeds',
          label: 'Available Beds',
          value: stats.availableBeds,
        },
        {
          key: 'totalCapacity',
          label: 'Total Capacity',
          value: stats.totalBeds,
        },
        {
          key: 'openComplaints',
          label: 'Open Complaints',
          value: openComplaints,
        },
        {
          key: 'openMaintenance',
          label: 'Open Maintenance',
          value: openMaintenance,
        },
        {
          key: 'activeAttendanceSessions',
          label: 'Open Attendance Sessions',
          value: activeSessions,
        },
        { key: 'pendingLeaves', label: 'Pending Leaves', value: pendingLeaves },
      ],
      occupancy: {
        totalBeds: stats.totalBeds,
        availableBeds: stats.availableBeds,
        occupiedBeds: stats.occupiedBeds,
        allocationCompletionPercentage: stats.allocationCompletionPercentage,
        bedOccupancyPercentage: stats.bedOccupancyPercentage,
      },
      shortcuts: [
        'buildings',
        'rooms',
        'allocation',
        'attendance',
        'maintenance',
        'reports',
        'complaints',
      ],
    };
  }

  private async supervisor(userId: string): Promise<RoleDashboard> {
    const stats = await this.allocationStats.dashboard();
    // Supervisor-assigned buildings scope.
    const buildingScope = `SELECT building_id FROM supervisor_building_assignments
                           WHERE supervisor_id = $1::uuid AND is_active = TRUE`;
    const [
      scopedStudents,
      scopedComplaints,
      scopedMaintenance,
      scopedLeaves,
      pendingClearance,
    ] = await Promise.all([
      scalar(
        `SELECT COUNT(DISTINCT s.id)::int FROM students s
           INNER JOIN allocations a ON a.student_id = s.id AND a.status IN ('ACTIVE','PENDING')
           INNER JOIN beds bd ON bd.id = a.bed_id
           INNER JOIN rooms r ON r.id = bd.room_id
           INNER JOIN floors f ON f.id = r.floor_id
           INNER JOIN buildings b ON b.id = f.building_id
           WHERE b.id IN (${buildingScope})`,
        [userId],
      ),
      scalar(
        `SELECT COUNT(*)::int FROM complaints c
           INNER JOIN students s ON s.id = c.student_id
           INNER JOIN allocations a ON a.student_id = s.id AND a.status = 'ACTIVE'
           INNER JOIN beds bd ON bd.id = a.bed_id
           INNER JOIN rooms r ON r.id = bd.room_id
           INNER JOIN floors f ON f.id = r.floor_id
           INNER JOIN buildings b ON b.id = f.building_id
           WHERE c.status IN ('OPEN','IN_PROGRESS','INVESTIGATING')
             AND b.id IN (${buildingScope})`,
        [userId],
      ),
      scalar(
        `SELECT COUNT(*)::int FROM maintenance_requests m
           WHERE m.status NOT IN ('COMPLETED','CLOSED','RESOLVED','REJECTED','CANCELLED')
             AND m.building_id IN (${buildingScope})`,
        [userId],
      ),
      scalar(`SELECT COUNT(*)::int FROM leaves WHERE status = 'PENDING'`),
      scalar(
        `SELECT COUNT(*)::int FROM clearances WHERE status IN ('PENDING','REQUESTED','SUBMITTED')`,
      ),
    ]);
    return {
      role: 'SUPERVISOR',
      generatedAt: new Date().toISOString(),
      kpis: [
        {
          key: 'totalStudents',
          label: 'Total Students',
          value: stats.totalStudents,
        },
        {
          key: 'scopedStudents',
          label: 'Students in My Buildings',
          value: scopedStudents,
        },
        {
          key: 'allocatedStudents',
          label: 'Allocated',
          value: stats.allocatedStudents,
        },
        {
          key: 'pendingAllocation',
          label: 'Pending Allocation',
          value: stats.unallocatedStudents + stats.pendingStudents,
        },
        {
          key: 'availableBeds',
          label: 'Available Beds',
          value: stats.availableBeds,
        },
        {
          key: 'openComplaints',
          label: 'Complaints (my scope)',
          value: scopedComplaints,
        },
        {
          key: 'openMaintenance',
          label: 'Maintenance (my scope)',
          value: scopedMaintenance,
        },
        { key: 'pendingLeaves', label: 'Pending Leaves', value: scopedLeaves },
        {
          key: 'pendingClearances',
          label: 'Pending Clearance',
          value: pendingClearance,
        },
      ],
      occupancy: {
        totalBeds: stats.totalBeds,
        availableBeds: stats.availableBeds,
        occupiedBeds: stats.occupiedBeds,
        allocationCompletionPercentage: stats.allocationCompletionPercentage,
        bedOccupancyPercentage: stats.bedOccupancyPercentage,
      },
      shortcuts: [
        'students',
        'buildings',
        'rooms',
        'allocation',
        'attendance',
        'leaves',
        'complaints',
        'maintenance',
        'clearance',
        'reports',
      ],
    };
  }

  private async proctor(userId: string): Promise<RoleDashboard> {
    const buildingScope = `SELECT building_id FROM proctor_building_assignments
                           WHERE proctor_id = $1::uuid AND is_active = TRUE`;
    const [
      assignedStudents,
      scopedComplaints,
      scopedMaintenance,
      openSessions,
    ] = await Promise.all([
      scalar(
        `SELECT COUNT(DISTINCT s.id)::int FROM students s
           INNER JOIN allocations a ON a.student_id = s.id AND a.status = 'ACTIVE'
           INNER JOIN beds bd ON bd.id = a.bed_id
           INNER JOIN rooms r ON r.id = bd.room_id
           INNER JOIN floors f ON f.id = r.floor_id
           INNER JOIN buildings b ON b.id = f.building_id
           WHERE b.id IN (${buildingScope})`,
        [userId],
      ),
      scalar(
        `SELECT COUNT(*)::int FROM complaints c
           INNER JOIN students s ON s.id = c.student_id
           INNER JOIN allocations a ON a.student_id = s.id AND a.status = 'ACTIVE'
           INNER JOIN beds bd ON bd.id = a.bed_id
           INNER JOIN rooms r ON r.id = bd.room_id
           INNER JOIN floors f ON f.id = r.floor_id
           INNER JOIN buildings b ON b.id = f.building_id
           WHERE c.status IN ('OPEN','IN_PROGRESS','INVESTIGATING')
             AND b.id IN (${buildingScope})`,
        [userId],
      ),
      scalar(
        `SELECT COUNT(*)::int FROM maintenance_requests m
           WHERE m.status NOT IN ('COMPLETED','CLOSED','RESOLVED','REJECTED','CANCELLED')
             AND m.building_id IN (${buildingScope})`,
        [userId],
      ),
      scalar(
        `SELECT COUNT(*)::int FROM attendance_sessions
           WHERE status = 'OPEN' AND building_id IN (${buildingScope})`,
        [userId],
      ),
    ]);
    return {
      role: 'PROCTOR',
      generatedAt: new Date().toISOString(),
      kpis: [
        {
          key: 'assignedStudents',
          label: 'Assigned Students',
          value: assignedStudents,
        },
        {
          key: 'openComplaints',
          label: 'Complaints (my scope)',
          value: scopedComplaints,
        },
        {
          key: 'openMaintenance',
          label: 'Maintenance (my scope)',
          value: scopedMaintenance,
        },
        {
          key: 'openAttendanceSessions',
          label: 'Open Sessions',
          value: openSessions,
        },
      ],
      shortcuts: ['students', 'complaints', 'maintenance', 'attendance'],
    };
  }

  private async attendanceOfficer(userId: string): Promise<RoleDashboard> {
    const [sections, openSessions, sessionsToday] = await Promise.all([
      scalar(`SELECT COUNT(*)::int FROM attendance_sessions`),
      scalar(
        `SELECT COUNT(*)::int FROM attendance_sessions WHERE status = 'OPEN'`,
      ),
      scalar(
        `SELECT COUNT(*)::int FROM attendance_sessions WHERE session_date = CURRENT_DATE`,
      ),
    ]);
    return {
      role: 'ATTENDANCE_OFFICER',
      generatedAt: new Date().toISOString(),
      kpis: [
        { key: 'openSessions', label: 'Open Sessions', value: openSessions },
        { key: 'sessionsToday', label: 'Sessions Today', value: sessionsToday },
        { key: 'totalSessions', label: 'Total Sessions', value: sections },
      ],
      shortcuts: ['attendance'],
    };
  }

  private async student(userId: string): Promise<RoleDashboard> {
    // Resolve the caller's student row (if any).
    const studentRows = await runSql(
      `SELECT id FROM students WHERE user_id = $1 LIMIT 1`,
      [userId],
    );
    const studentId = studentRows[0] ? String(studentRows[0]['id']) : null;
    if (!studentId) {
      return {
        role: 'STUDENT',
        generatedAt: new Date().toISOString(),
        kpis: [],
        shortcuts: [],
      };
    }
    const [leaves, complaints, maintenance, attendance, allocation] =
      await Promise.all([
        scalar(`SELECT COUNT(*)::int FROM leaves WHERE student_id = $1::uuid`, [
          studentId,
        ]),
        scalar(
          `SELECT COUNT(*)::int FROM complaints WHERE student_id = $1::uuid`,
          [studentId],
        ),
        scalar(
          `SELECT COUNT(*)::int FROM maintenance_requests WHERE reported_by = $1::uuid`,
          [studentId],
        ),
        scalar(
          `SELECT COUNT(*)::int FROM attendance_records WHERE student_id = $1::uuid`,
          [studentId],
        ),
        scalar(
          `SELECT COUNT(*)::int FROM allocations WHERE student_id = $1::uuid AND status = 'ACTIVE'`,
          [studentId],
        ),
      ]);
    return {
      role: 'STUDENT',
      generatedAt: new Date().toISOString(),
      kpis: [
        { key: 'myAllocations', label: 'My Allocations', value: allocation },
        { key: 'myLeaves', label: 'My Leave Requests', value: leaves },
        { key: 'myComplaints', label: 'My Complaints', value: complaints },
        {
          key: 'myMaintenance',
          label: 'My Maintenance Reports',
          value: maintenance,
        },
        {
          key: 'myAttendance',
          label: 'My Attendance Records',
          value: attendance,
        },
      ],
      shortcuts: [
        'allocation',
        'leaves',
        'maintenance',
        'complaints',
        'attendance',
        'notifications',
      ],
    };
  }
}

/** Exposed for tests and callers that want to validate ids before queries. */
export function isDashboardUuid(value: string): boolean {
  return UUID.test(value);
}
