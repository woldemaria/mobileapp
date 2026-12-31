import { Injectable } from '@nestjs/common';
import { runSql } from '../prisma/db-queries.js';
import { loadCurrentAcademicYear } from './allocation-policy.engine.js';

export interface AllocationStatistics {
  academicYear: { id: string; name: string } | null;
  totalStudents: number;
  eligibleStudents: number;
  ineligibleStudents: number;
  allocatedStudents: number;
  pendingStudents: number;
  unallocatedStudents: number;
  studentsAwaitingReassignment: number;
  totalBeds: number;
  totalCapacity: number;
  availableBeds: number;
  occupiedBeds: number;
  reservedBeds: number;
  maintenanceBeds: number;
  allocationCompletionPercentage: number;
  bedOccupancyPercentage: number;
  buildings: BuildingOccupancy[];
  rooms: RoomOccupancySummary;
  genderOccupancy: Array<{
    gender: string;
    totalStudents: number;
    allocatedStudents: number;
  }>;
  departmentOccupancy: Array<{
    department: string;
    totalStudents: number;
    allocatedStudents: number;
  }>;
  recentAllocations: Array<Record<string, unknown>>;
  generatedAt: string;
}

export interface BuildingOccupancy {
  id: string;
  name: string;
  code: string;
  gender: string | null;
  totalRooms: number;
  totalBeds: number;
  occupiedBeds: number;
  availableBeds: number;
  reservedBeds: number;
  maintenanceBeds: number;
  occupancyPercentage: number;
}

export interface RoomOccupancySummary {
  totalRooms: number;
  fullyOccupied: number;
  partiallyOccupied: number;
  empty: number;
  maintenance: number;
  occupancyPercentage: number;
}

@Injectable()
export class AllocationStatsService {
  async dashboard(academicYearId?: string): Promise<AllocationStatistics> {
    const year = await loadCurrentAcademicYear(academicYearId);

    const [
      studentRows,
      bedRows,
      allocationRows,
      buildingRows,
      roomRows,
      genderRows,
      departmentRows,
      recentRows,
    ] = await Promise.all([
      runSql(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE eligible_for_allocation = TRUE)::int AS eligible,
                COUNT(*) FILTER (WHERE eligible_for_allocation = FALSE)::int AS ineligible,
                (SELECT COUNT(DISTINCT tr.student_id)::int FROM transfer_requests tr
                  WHERE tr.status = 'PENDING')
                + (SELECT COUNT(DISTINCT a.student_id)::int FROM allocations a
                    WHERE a.status = 'PENDING') AS awaiting_reassignment
         FROM students`,
      ),
      runSql(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'AVAILABLE')::int AS available,
                COUNT(*) FILTER (WHERE status = 'OCCUPIED')::int AS occupied,
                COUNT(*) FILTER (WHERE status = 'RESERVED')::int AS reserved,
                COUNT(*) FILTER (WHERE status = 'MAINTENANCE')::int AS maintenance
         FROM beds`,
      ),
      year
        ? runSql(
            `SELECT
               COUNT(DISTINCT student_id) FILTER (WHERE status = 'ACTIVE')::int AS active,
               COUNT(DISTINCT student_id) FILTER (WHERE status = 'PENDING')::int AS pending
             FROM allocations
             WHERE academic_year_id = $1::uuid`,
            [year.id],
          )
        : runSql(
            `SELECT
               COUNT(DISTINCT student_id) FILTER (WHERE status = 'ACTIVE')::int AS active,
               COUNT(DISTINCT student_id) FILTER (WHERE status = 'PENDING')::int AS pending
             FROM allocations`,
          ),
      runSql(
        `SELECT b.id, b.name, b.code, b.gender,
                COUNT(DISTINCT r.id)::int AS total_rooms,
                COUNT(bd.id)::int AS total_beds,
                COUNT(bd.id) FILTER (WHERE bd.status = 'OCCUPIED')::int AS occupied,
                COUNT(bd.id) FILTER (WHERE bd.status = 'AVAILABLE')::int AS available,
                COUNT(bd.id) FILTER (WHERE bd.status = 'RESERVED')::int AS reserved,
                COUNT(bd.id) FILTER (WHERE bd.status = 'MAINTENANCE')::int AS maintenance
         FROM buildings b
         LEFT JOIN floors f ON f.building_id = b.id
         LEFT JOIN rooms r ON r.floor_id = f.id
         LEFT JOIN beds bd ON bd.room_id = r.id
         GROUP BY b.id, b.name, b.code, b.gender
         ORDER BY b.code ASC`,
      ),
      runSql(
        `SELECT COUNT(*)::int AS total_rooms,
                COUNT(*) FILTER (WHERE occ.occupied >= r.capacity AND r.capacity > 0)::int AS fully_occupied,
                COUNT(*) FILTER (WHERE occ.occupied > 0 AND occ.occupied < r.capacity)::int AS partially_occupied,
                COUNT(*) FILTER (WHERE occ.occupied = 0 AND occ.maintenance = 0)::int AS empty_rooms,
                COUNT(*) FILTER (WHERE occ.maintenance > 0)::int AS maintenance_rooms,
                COALESCE(SUM(occ.occupied), 0)::int AS occupied_beds,
                COALESCE(SUM(r.capacity), 0)::int AS capacity
         FROM rooms r
         LEFT JOIN LATERAL (
           SELECT COUNT(*) FILTER (WHERE status = 'OCCUPIED')::int AS occupied,
                  COUNT(*) FILTER (WHERE status = 'MAINTENANCE')::int AS maintenance
           FROM beds bd WHERE bd.room_id = r.id
         ) occ ON TRUE`,
      ),
      runSql(
        `SELECT s.gender,
                COUNT(*)::int AS total_students,
                COUNT(a.id) FILTER (WHERE a.status = 'ACTIVE')::int AS allocated_students
         FROM students s
         LEFT JOIN allocations a ON a.student_id = s.id
         GROUP BY s.gender
         ORDER BY s.gender ASC`,
      ),
      runSql(
        `SELECT COALESCE(d.name, 'Unassigned') AS department,
                COUNT(DISTINCT s.id)::int AS total_students,
                COUNT(DISTINCT a.student_id) FILTER (WHERE a.status = 'ACTIVE')::int AS allocated_students
         FROM students s
         LEFT JOIN departments d ON d.id = s.department_id
         LEFT JOIN allocations a ON a.student_id = s.id
         GROUP BY d.name
         ORDER BY d.name ASC`,
      ),
      runSql(
        `SELECT a.id, a.status, a.allocated_at, a.released_at, a.source,
                s.student_id, s.full_name,
                b.code AS building_code, r.room_number, bd.bed_number
         FROM allocations a
         INNER JOIN students s ON s.id = a.student_id
         LEFT JOIN beds bd ON bd.id = a.bed_id
         LEFT JOIN rooms r ON r.id = bd.room_id
         LEFT JOIN floors f ON f.id = r.floor_id
         LEFT JOIN buildings b ON b.id = f.building_id
         ORDER BY a.allocated_at DESC
         LIMIT 10`,
      ),
    ]);

    const students = studentRows[0] ?? {};
    const beds = bedRows[0] ?? {};
    const allocations = allocationRows[0] ?? {};
    const rooms = roomRows[0] ?? {};

    const totalStudents = Number(students['total'] ?? 0);
    const eligibleStudents = Number(students['eligible'] ?? 0);
    const ineligibleStudents = Number(students['ineligible'] ?? 0);
    const studentsAwaitingReassignment = Number(
      students['awaiting_reassignment'] ?? 0,
    );
    const allocatedStudents = Number(allocations['active'] ?? 0);
    const pendingStudents = Number(allocations['pending'] ?? 0);
    const unallocatedStudents = Math.max(
      0,
      eligibleStudents - allocatedStudents - pendingStudents,
    );

    const totalBeds = Number(beds['total'] ?? 0);
    const availableBeds = Number(beds['available'] ?? 0);
    const occupiedBeds = Number(beds['occupied'] ?? 0);
    const reservedBeds = Number(beds['reserved'] ?? 0);
    const maintenanceBeds = Number(beds['maintenance'] ?? 0);

    const buildings: BuildingOccupancy[] = buildingRows.map((row) => {
      const totalBedsForBuilding = Number(row['total_beds'] ?? 0);
      const occupied = Number(row['occupied'] ?? 0);
      return {
        id: String(row['id']),
        name: String(row['name'] ?? ''),
        code: String(row['code'] ?? ''),
        gender: row['gender'] ? String(row['gender']) : null,
        totalRooms: Number(row['total_rooms'] ?? 0),
        totalBeds: totalBedsForBuilding,
        occupiedBeds: occupied,
        availableBeds: Number(row['available'] ?? 0),
        reservedBeds: Number(row['reserved'] ?? 0),
        maintenanceBeds: Number(row['maintenance'] ?? 0),
        occupancyPercentage:
          totalBedsForBuilding === 0
            ? 0
            : Number(((occupied / totalBedsForBuilding) * 100).toFixed(1)),
      };
    });

    const roomCapacity = Number(rooms['capacity'] ?? 0);
    const roomOccupied = Number(rooms['occupied_beds'] ?? 0);

    return {
      academicYear: year ? { id: year.id, name: year.name } : null,
      totalStudents,
      eligibleStudents,
      ineligibleStudents,
      allocatedStudents,
      pendingStudents,
      unallocatedStudents,
      studentsAwaitingReassignment,
      totalBeds,
      totalCapacity: totalBeds,
      availableBeds,
      occupiedBeds,
      reservedBeds,
      maintenanceBeds,
      allocationCompletionPercentage:
        eligibleStudents === 0
          ? 0
          : Number(((allocatedStudents / eligibleStudents) * 100).toFixed(1)),
      bedOccupancyPercentage:
        totalBeds === 0
          ? 0
          : Number(((occupiedBeds / totalBeds) * 100).toFixed(1)),
      buildings,
      rooms: {
        totalRooms: Number(rooms['total_rooms'] ?? 0),
        fullyOccupied: Number(rooms['fully_occupied'] ?? 0),
        partiallyOccupied: Number(rooms['partially_occupied'] ?? 0),
        empty: Number(rooms['empty_rooms'] ?? 0),
        maintenance: Number(rooms['maintenance_rooms'] ?? 0),
        occupancyPercentage:
          roomCapacity === 0
            ? 0
            : Number(((roomOccupied / roomCapacity) * 100).toFixed(1)),
      },
      genderOccupancy: genderRows.map((row) => ({
        gender: String(row['gender'] ?? 'UNKNOWN'),
        totalStudents: Number(row['total_students'] ?? 0),
        allocatedStudents: Number(row['allocated_students'] ?? 0),
      })),
      departmentOccupancy: departmentRows.map((row) => ({
        department: String(row['department'] ?? 'Unassigned'),
        totalStudents: Number(row['total_students'] ?? 0),
        allocatedStudents: Number(row['allocated_students'] ?? 0),
      })),
      recentAllocations: recentRows,
      generatedAt: new Date().toISOString(),
    };
  }
}
