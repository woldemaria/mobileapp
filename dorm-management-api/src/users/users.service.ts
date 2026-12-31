import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { DB_CLIENT } from '../prisma/prisma.module.js';
import { runSql, runInTx } from '../prisma/db-queries.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { UserRoleDto } from './dto/user-role.dto.js';
import { UserStatusDto } from './dto/user-status.dto.js';

const ALLOWED_ROLE_NAMES = [
  'ADMIN',
  'DIRECTOR',
  'SUPERVISOR',
  'PROCTOR',
  'ATTENDANCE_OFFICER',
  'STUDENT',
];

export interface UserListItem {
  id: string;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserDetail {
  id: string;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedUsers {
  users: UserListItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

@Injectable()
export class UsersService {
  constructor(@Inject(DB_CLIENT) private readonly db: unknown) {}

  async list({
    page = 1,
    limit = 10,
    search,
    role,
    isActive,
    sortBy = 'created_at',
    sortOrder = 'desc',
  }: {
    page?: number;
    limit?: number;
    search?: string;
    role?: string;
    isActive?: boolean;
    sortBy?: string;
    sortOrder?: string;
  }): Promise<PaginatedUsers> {
    const offset = (page - 1) * limit;

    const allowedSortColumns = [
      'id',
      'email',
      'role',
      'is_active',
      'created_at',
      'updated_at',
    ];
    const safeSortBy = allowedSortColumns.includes(sortBy)
      ? sortBy
      : 'created_at';
    const safeSortOrder = sortOrder.toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (search) {
      params.push(`%${search.toLowerCase()}%`);
      conditions.push(
        `(LOWER(u.email) LIKE $${params.length} OR LOWER(r.name) LIKE $${params.length})`,
      );
    }

    if (role) {
      params.push(role);
      conditions.push(`r.name = $${params.length}`);
    }

    if (isActive !== undefined) {
      params.push(isActive);
      conditions.push(`u.is_active = $${params.length}`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRows = await runSql(
      `SELECT COUNT(*)::int AS total
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       ${whereClause}`,
      params,
    );
    const total = Number(countRows[0]?.['total'] ?? 0);

    const queryParams = [...params, limit, offset];
    const rows = await runSql(
      `SELECT u.id, u.email, r.name AS role,
              u.is_active, u.created_at, u.updated_at
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       ${whereClause}
       ORDER BY ${safeSortBy} ${safeSortOrder}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      queryParams,
    );

    return {
      users: rows.map((row) => ({
        id: String(row['id']),
        email: String(row['email']),
        role: String(row['role'] ?? 'STUDENT'),
        isActive: Boolean(row['is_active']),
        createdAt: String(row['created_at']),
        updatedAt: String(row['updated_at']),
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(id: string): Promise<UserDetail> {
    const rows = await runSql(
      `SELECT u.id, u.email, r.name AS role,
              u.is_active, u.created_at, u.updated_at
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1
       LIMIT 1`,
      [id],
    );
    if (!rows[0]) {
      throw new NotFoundException('User not found');
    }
    const row = rows[0];
    return {
      id: String(row['id']),
      email: String(row['email']),
      role: String(row['role'] ?? 'STUDENT'),
      isActive: Boolean(row['is_active']),
      createdAt: String(row['created_at']),
      updatedAt: String(row['updated_at']),
    };
  }

  async create(dto: CreateUserDto, actorId?: string): Promise<UserDetail> {
    const existing = await runSql(
      `SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [dto.email.trim()],
    );
    if (existing[0]) {
      throw new ConflictException(`Email '${dto.email}' is already in use`);
    }

    const roleRows = await runSql(
      `SELECT id, name FROM roles WHERE id = $1 LIMIT 1`,
      [dto.roleId],
    );
    if (
      !roleRows[0] ||
      !ALLOWED_ROLE_NAMES.includes(String(roleRows[0]['name']))
    ) {
      throw new BadRequestException('Invalid or unsupported role');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);

    const rows = await runInTx(async (txRun) => {
      const inserted = await txRun(
        `INSERT INTO users (email, password_hash, role_id, is_active)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, role_id, is_active, created_at, updated_at`,
        [dto.email.trim(), passwordHash, dto.roleId, dto.isActive ?? true],
      );
      if (!inserted[0]) {
        throw new ConflictException('Failed to create user');
      }

      const userId = String(inserted[0]['id']);
      if (actorId) {
        await txRun(
          `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            actorId,
            'CREATE_USER',
            'users',
            userId,
            JSON.stringify({ email: dto.email.trim(), roleId: dto.roleId }),
          ],
        );
      }

      return inserted;
    });

    const roleName = await this.resolveRoleName(String(rows[0]['role_id']));

    return {
      id: String(rows[0]['id']),
      email: String(rows[0]['email']),
      role: roleName,
      isActive: Boolean(rows[0]['is_active']),
      createdAt: String(rows[0]['created_at']),
      updatedAt: String(rows[0]['updated_at']),
    };
  }

  async update(
    id: string,
    dto: UpdateUserDto,
    actorId?: string,
  ): Promise<UserDetail> {
    const existing = await this.findOne(id);

    const updates: string[] = [];
    const params: unknown[] = [];

    if (dto.email !== undefined && dto.email !== existing.email) {
      const emailCheck = await runSql(
        `SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2 LIMIT 1`,
        [dto.email.trim(), id],
      );
      if (emailCheck[0]) {
        throw new ConflictException(`Email '${dto.email}' is already in use`);
      }
      params.push(dto.email.trim());
      updates.push(`email = $${params.length}`);
    }

    if (dto.roleId !== undefined) {
      const roleRows = await runSql(
        `SELECT id, name FROM roles WHERE id = $1 LIMIT 1`,
        [dto.roleId],
      );
      if (
        !roleRows[0] ||
        !ALLOWED_ROLE_NAMES.includes(String(roleRows[0]['name']))
      ) {
        throw new BadRequestException('Invalid or unsupported role');
      }
      params.push(dto.roleId);
      updates.push(`role_id = $${params.length}`);
    }

    if (dto.isActive !== undefined) {
      params.push(dto.isActive);
      updates.push(`is_active = $${params.length}`);
    }

    if (updates.length === 0) {
      return existing;
    }

    params.push(id);
    updates.push(`updated_at = NOW()`);

    const rows = await runInTx(async (txRun) => {
      const updated = await txRun(
        `UPDATE users
         SET ${updates.join(', ')}
         WHERE id = $${params.length}
         RETURNING id, email, role_id, is_active, created_at, updated_at`,
        params,
      );
      if (!updated[0]) {
        throw new NotFoundException('User not found');
      }

      if (actorId) {
        await txRun(
          `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            actorId,
            'UPDATE_USER',
            'users',
            id,
            JSON.stringify({
              email: dto.email,
              roleId: dto.roleId,
              isActive: dto.isActive,
            }),
          ],
        );
      }

      return updated;
    });

    const roleName =
      dto.roleId !== undefined
        ? await this.resolveRoleName(String(rows[0]['role_id']))
        : existing.role;

    return {
      id: String(rows[0]['id']),
      email: String(rows[0]['email']),
      role: roleName,
      isActive: Boolean(rows[0]['is_active']),
      createdAt: String(rows[0]['created_at']),
      updatedAt: String(rows[0]['updated_at']),
    };
  }

  async changeRole(
    id: string,
    dto: UserRoleDto,
    actorId: string,
  ): Promise<UserDetail> {
    const existing = await this.findOne(id);

    const roleRows = await runSql(
      `SELECT id, name FROM roles WHERE id = $1 LIMIT 1`,
      [dto.roleId],
    );
    if (
      !roleRows[0] ||
      !ALLOWED_ROLE_NAMES.includes(String(roleRows[0]['name']))
    ) {
      throw new BadRequestException('Invalid or unsupported role');
    }

    const rows = await runInTx(async (txRun) => {
      const updated = await txRun(
        `UPDATE users
         SET role_id = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING id, email, role_id, is_active, created_at, updated_at`,
        [dto.roleId, id],
      );
      if (!updated[0]) {
        throw new NotFoundException('User not found');
      }

      await txRun(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          actorId,
          'CHANGE_ROLE',
          'users',
          id,
          JSON.stringify({ fromRole: existing.role, toRoleId: dto.roleId }),
        ],
      );

      return updated;
    });

    return {
      id: String(rows[0]['id']),
      email: String(rows[0]['email']),
      role: String(roleRows[0]['name']),
      isActive: Boolean(rows[0]['is_active']),
      createdAt: String(rows[0]['created_at']),
      updatedAt: String(rows[0]['updated_at']),
    };
  }

  async changeStatus(
    id: string,
    dto: UserStatusDto,
    actorId: string,
    currentUserId?: string,
  ): Promise<UserDetail> {
    const _existing = await this.findOne(id);

    if (id === currentUserId && !dto.isActive) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    if (!dto.isActive && _existing.role === 'ADMIN') {
      const activeAdmins = await runSql(
        `SELECT COUNT(*)::int AS cnt
         FROM users u
         LEFT JOIN roles r ON r.id = u.role_id
         WHERE r.name = 'ADMIN' AND u.is_active = TRUE`,
      );
      const count = Number(activeAdmins[0]?.['cnt'] ?? 0);
      if (count <= 1) {
        throw new BadRequestException(
          'Cannot deactivate the last active administrator',
        );
      }
    }

    const rows = await runInTx(async (txRun) => {
      const updated = await txRun(
        `UPDATE users
         SET is_active = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING id, email, role_id, is_active, created_at, updated_at`,
        [dto.isActive, id],
      );
      if (!updated[0]) {
        throw new NotFoundException('User not found');
      }

      await txRun(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          actorId,
          dto.isActive ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
          'users',
          id,
          JSON.stringify({ isActive: dto.isActive }),
        ],
      );

      return updated;
    });

    return {
      id: String(rows[0]['id']),
      email: String(rows[0]['email']),
      role: _existing.role,
      isActive: Boolean(rows[0]['is_active']),
      createdAt: String(rows[0]['created_at']),
      updatedAt: String(rows[0]['updated_at']),
    };
  }

  async changePassword(
    id: string,
    dto: ChangePasswordDto,
    actorId?: string,
  ): Promise<void> {
    await this.findOne(id);

    const passwordHash = await bcrypt.hash(dto.password, 10);

    await runSql(
      `UPDATE users
       SET password_hash = $1, updated_at = NOW()
       WHERE id = $2`,
      [passwordHash, id],
    );

    if (actorId) {
      await runSql(
        `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          actorId,
          'CHANGE_PASSWORD',
          'users',
          id,
          JSON.stringify({ targetUserId: id }),
        ],
      );
    }
  }

  async remove(
    id: string,
    actorId: string,
    currentUserId?: string,
  ): Promise<void> {
    const existing = await this.findOne(id);

    if (id === currentUserId) {
      throw new BadRequestException('You cannot delete your own account');
    }

    if (existing.role === 'ADMIN') {
      const activeAdmins = await runSql(
        `SELECT COUNT(*)::int AS cnt
         FROM users u
         LEFT JOIN roles r ON r.id = u.role_id
         WHERE r.name = 'ADMIN' AND u.is_active = TRUE`,
      );
      const count = Number(activeAdmins[0]?.['cnt'] ?? 0);
      if (count <= 1) {
        throw new BadRequestException(
          'Cannot delete the last active administrator',
        );
      }
    }

    const studentLink = await runSql(
      `SELECT id FROM students WHERE user_id = $1 LIMIT 1`,
      [id],
    );
    if (studentLink[0]) {
      throw new BadRequestException(
        'User has an associated student record. Deactivate the account instead.',
      );
    }

    await runSql(`DELETE FROM users WHERE id = $1`, [id]);

    await runSql(
      `INSERT INTO audit_logs (user_id, action, entity, entity_id, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        actorId,
        'DELETE_USER',
        'users',
        id,
        JSON.stringify({ email: existing.email, role: existing.role }),
      ],
    );
  }

  private async resolveRoleName(roleId: string): Promise<string> {
    const rows = await runSql(`SELECT name FROM roles WHERE id = $1 LIMIT 1`, [
      roleId,
    ]);
    return rows[0] ? String(rows[0]['name']) : 'STUDENT';
  }

  async getRoles(): Promise<{ id: string; name: string }[]> {
    const rows = await runSql(
      `SELECT id, name
       FROM roles
       WHERE name = ANY($1::text[])
       ORDER BY name ASC`,
      [ALLOWED_ROLE_NAMES],
    );
    return rows.map((row) => ({
      id: String(row['id']),
      name: String(row['name']),
    }));
  }
}
