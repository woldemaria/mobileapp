import { Inject, Injectable, BadRequestException, NotFoundException, ForbiddenException } from '@nestjs/common';
import { DB_CLIENT } from '../prisma/prisma.module.js';
import { runSql } from '../prisma/db-queries.js';
import { CreateBuildingDto } from './dto/create-building.dto.js';
import { CreateFloorDto } from './dto/create-floor.dto.js';
import { CreateRoomDto } from './dto/create-room.dto.js';
import { CreateBedDto } from './dto/create-bed.dto.js';

export interface UpdateBedStatusInput {
  status: string;
}

@Injectable()
export class DormitoryService {
  constructor(@Inject(DB_CLIENT) private readonly db: unknown) {}

  private async assertBuildingAccess(
    buildingId: string,
    userId: string,
    role: string,
  ): Promise<void> {
    if (role === 'ADMIN') return;

    let table: string;
    let userColumn: string;

    if (role === 'SUPERVISOR') {
      table = 'supervisor_building_assignments';
      userColumn = 'supervisor_id';
    } else if (role === 'PROCTOR') {
      table = 'proctor_building_assignments';
      userColumn = 'proctor_id';
    } else {
      throw new ForbiddenException('Access denied');
    }

    const rows = await runSql(
      `SELECT 1 FROM ${table}
       WHERE ${userColumn} = $1::uuid
         AND building_id = $2::uuid
         AND is_active = TRUE
       LIMIT 1`,
      [userId, buildingId],
    );

    if (!rows[0]) {
      throw new ForbiddenException('You are not assigned to this building');
    }
  }

  private assignmentFilter(role: string): string {
    if (role === 'SUPERVISOR') {
      return `WHERE EXISTS (
        SELECT 1 FROM supervisor_building_assignments sba
        WHERE sba.supervisor_id = $1::uuid
          AND sba.building_id = b.id
          AND sba.is_active = TRUE
      )`;
    }

    if (role === 'PROCTOR') {
      return `WHERE EXISTS (
        SELECT 1 FROM proctor_building_assignments pba
        WHERE pba.proctor_id = $1::uuid
          AND pba.building_id = b.id
          AND pba.is_active = TRUE
      )`;
    }

    return '';
  }

  async createBuilding(dto: CreateBuildingDto) {
    void this.db;
    const rows = await runSql(
      `INSERT INTO buildings (name, code, gender)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO UPDATE
         SET name = EXCLUDED.name,
             gender = COALESCE(EXCLUDED.gender, buildings.gender)
       RETURNING id, name, code, gender`,
      [dto.name.trim(), dto.code.trim(), dto.gender ?? null],
    );
    return rows[0];
  }

  async listBuildings(userId?: string, role?: string) {
    const accessFilter = this.assignmentFilter(role ?? '');
    const params = role === 'SUPERVISOR' || role === 'PROCTOR'
      ? [userId]
      : [];

    return runSql(
      `SELECT b.id, b.name, b.code, b.gender,
              COUNT(DISTINCT f.id)::int AS floor_count,
              COUNT(DISTINCT r.id)::int AS room_count,
              COUNT(bd.id)::int AS bed_count
       FROM buildings b
       LEFT JOIN floors f ON f.building_id = b.id
       LEFT JOIN rooms r ON r.floor_id = f.id
       LEFT JOIN beds bd ON bd.room_id = r.id
       ${accessFilter}
       GROUP BY b.id, b.name, b.code, b.gender
       ORDER BY b.code ASC`,
      params,
    );
  }

  async findAllBuildings() {
    return this.listBuildings();
  }

  async createFloor(dto: CreateFloorDto, userId: string, role: string) {
    const rows = await runSql(
      `SELECT id FROM buildings WHERE id = $1 LIMIT 1`,
      [dto.buildingId],
    );

    if (!rows[0]) {
      throw new NotFoundException('Building not found');
    }

    await this.assertBuildingAccess(dto.buildingId, userId, role);

    const result = await runSql(
      `INSERT INTO floors (building_id, number)
       VALUES ($1, $2)
       ON CONFLICT (building_id, number)
       DO UPDATE SET number = EXCLUDED.number
       RETURNING id, building_id, number`,
      [dto.buildingId, dto.number],
    );

    return result[0];
  }

  async listRooms(userId?: string, role?: string) {
    const accessFilter = this.assignmentFilter(role ?? '');
    const params = role === 'SUPERVISOR' || role === 'PROCTOR'
      ? [userId]
      : [];

    return runSql(
      `SELECT r.id, r.floor_id, r.room_number, r.room_type, r.capacity,
              f.number AS floor_number,
              b.id AS building_id, b.name AS building_name,
              b.code AS building_code,
              COALESCE(stats.occupied_beds, 0)::int AS occupied_beds,
              COALESCE(stats.total_beds, 0)::int AS total_beds,
              COALESCE(stats.maintenance_beds, 0)::int AS maintenance_beds,
              CASE
                WHEN COALESCE(stats.maintenance_beds, 0) > 0 THEN 'MAINTENANCE'
                WHEN COALESCE(stats.occupied_beds, 0) >= r.capacity THEN 'FULL'
                ELSE 'AVAILABLE'
              END AS status
       FROM rooms r
       INNER JOIN floors f ON f.id = r.floor_id
       INNER JOIN buildings b ON b.id = f.building_id
       LEFT JOIN (
         SELECT room_id,
                COUNT(*)::int AS total_beds,
                COUNT(*) FILTER (WHERE status = 'OCCUPIED')::int AS occupied_beds,
                COUNT(*) FILTER (WHERE status = 'MAINTENANCE')::int AS maintenance_beds
         FROM beds
         GROUP BY room_id
       ) stats ON stats.room_id = r.id
       ${accessFilter}
       ORDER BY b.code ASC, f.number ASC, r.room_number ASC`,
      params,
    );
  }

  async createRoom(dto: CreateRoomDto, userId: string, role: string) {
    const floors = await runSql(
      `SELECT id, building_id FROM floors WHERE id = $1 LIMIT 1`,
      [dto.floorId],
    );

    if (!floors[0]) {
      throw new NotFoundException('Floor not found');
    }

    await this.assertBuildingAccess(
      String(floors[0]['building_id']), userId, role,
    );

    const rows = await runSql(
      `INSERT INTO rooms (floor_id, room_number, room_type, capacity)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (floor_id, room_number)
       DO UPDATE SET room_type = EXCLUDED.room_type,
                     capacity = EXCLUDED.capacity
       RETURNING id, floor_id, room_number, room_type, capacity`,
      [dto.floorId, dto.roomNumber.trim(), dto.roomType, dto.capacity],
    );

    return rows[0];
  }

  async createBed(dto: CreateBedDto, userId: string, role: string) {
    const rooms = await runSql(
      `SELECT r.id, f.building_id
       FROM rooms r
       JOIN floors f ON f.id = r.floor_id
       WHERE r.id = $1
       LIMIT 1`,
      [dto.roomId],
    );

    if (!rooms[0]) {
      throw new NotFoundException('Room not found');
    }

    await this.assertBuildingAccess(
      String(rooms[0]['building_id']), userId, role,
    );

    const status = dto.status ?? 'AVAILABLE';

    const rows = await runSql(
      `INSERT INTO beds (room_id, bed_number, status)
       VALUES ($1, $2, $3)
       ON CONFLICT (room_id, bed_number)
       DO UPDATE SET status = EXCLUDED.status
       RETURNING id, room_id, bed_number, status`,
      [dto.roomId, dto.bedNumber.trim(), status],
    );

    return rows[0];
  }

  async availabilitySummary(
    buildingId?: string,
    userId?: string,
    role?: string,
  ) {
    if (buildingId && role !== 'ADMIN') {
      if (!userId) {
        throw new ForbiddenException('Authenticated user required');
      }

      await this.assertBuildingAccess(buildingId, userId, role ?? '');
    }

    const params: unknown[] = [];
    const conditions: string[] = [];

    if (role === 'SUPERVISOR' || role === 'PROCTOR') {
      if (!userId) {
        throw new ForbiddenException('Authenticated user required');
      }

      params.push(userId);
      const index = params.length;

      if (role === 'SUPERVISOR') {
        conditions.push(`EXISTS (
          SELECT 1 FROM supervisor_building_assignments sba
          WHERE sba.supervisor_id = $${index}::uuid
            AND sba.building_id = b.id
            AND sba.is_active = TRUE
        )`);
      } else {
        conditions.push(`EXISTS (
          SELECT 1 FROM proctor_building_assignments pba
          WHERE pba.proctor_id = $${index}::uuid
            AND pba.building_id = b.id
            AND pba.is_active = TRUE
        )`);
      }
    }

    if (buildingId) {
      params.push(buildingId);
      conditions.push(`b.id = $${params.length}::uuid`);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '';

    const summaryRows = await runSql(
      `SELECT
         COUNT(bd.id)::int AS total_beds,
         COUNT(bd.id) FILTER (WHERE bd.status = 'AVAILABLE')::int AS available_beds,
         COUNT(bd.id) FILTER (WHERE bd.status = 'OCCUPIED')::int AS occupied_beds,
         COUNT(bd.id) FILTER (WHERE bd.status = 'MAINTENANCE')::int AS maintenance_beds
       FROM beds bd
       INNER JOIN rooms r ON r.id = bd.room_id
       INNER JOIN floors f ON f.id = r.floor_id
       INNER JOIN buildings b ON b.id = f.building_id
       ${whereClause}`,
      params,
    );

    const beds = await runSql(
      `SELECT bd.id, bd.bed_number, bd.status,
              r.id AS room_id, r.room_number, r.room_type, r.capacity,
              f.number AS floor_number,
              b.id AS building_id, b.name AS building_name,
              b.code AS building_code
       FROM beds bd
       INNER JOIN rooms r ON r.id = bd.room_id
       INNER JOIN floors f ON f.id = r.floor_id
       INNER JOIN buildings b ON b.id = f.building_id
       ${whereClause}
       ORDER BY b.code ASC, f.number ASC, r.room_number ASC, bd.bed_number ASC`,
      params,
    );

    const row = summaryRows[0] ?? {};

    return {
      buildingId: buildingId ?? null,
      totalBeds: Number(row['total_beds'] ?? 0),
      availableBeds: Number(row['available_beds'] ?? 0),
      occupiedBeds: Number(row['occupied_beds'] ?? 0),
      maintenanceBeds: Number(row['maintenance_beds'] ?? 0),
      beds,
    };
  }

  async getAvailability(buildingId?: string, userId?: string, role?: string) {
    return this.availabilitySummary(buildingId, userId, role);
  }

  async updateBedStatus(
    bedId: string,
    input: string | UpdateBedStatusInput,
    userId: string,
    role: string,
  ) {
    const status = (typeof input === 'string' ? input : input?.status ?? '')
      .toString()
      .trim()
      .toUpperCase();
    const allowed = ['AVAILABLE', 'OCCUPIED', 'MAINTENANCE', 'RESERVED'];
    if (!allowed.includes(status)) {
      throw new BadRequestException(
        `status must be one of: ${allowed.join(', ')}`,
      );
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bedId)) {
      throw new BadRequestException('bedId must be a valid UUID');
    }

    const beds = await runSql(
      `SELECT f.building_id
       FROM beds bd
       JOIN rooms r ON r.id = bd.room_id
       JOIN floors f ON f.id = r.floor_id
       WHERE bd.id = $1
       LIMIT 1`,
      [bedId],
    );

    if (!beds[0]) {
      throw new NotFoundException('Bed not found');
    }

    await this.assertBuildingAccess(
      String(beds[0]['building_id']), userId, role,
    );

    const rows = await runSql(
      `UPDATE beds
       SET status = $1
       WHERE id = $2
       RETURNING id, room_id, bed_number, status`,
      [status, bedId],
    );

    return rows[0];
  }

}
