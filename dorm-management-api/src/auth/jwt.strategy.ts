import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { createHash } from 'crypto';
import { DB_CLIENT } from '../prisma/prisma.module.js';
import { runSql } from '../prisma/db-queries.js';
import { UserRole } from './roles.decorator.js';

export interface JwtPayload {
  sub: string;
  email: string;
  role: UserRole;
  /** Password-generation fingerprint: changes whenever the password changes. */
  pv?: string;
}

const ALLOWED_ROLES = new Set<string>([
  'ADMIN',
  'DIRECTOR',
  'SUPERVISOR',
  'PROCTOR',
  'ATTENDANCE_OFFICER',
  'STUDENT',
]);

/** Short, non-reversible fingerprint of the stored password hash. */
export function passwordVersion(passwordHash: string): string {
  return createHash('sha256').update(passwordHash).digest('hex').slice(0, 16);
}

function requiredJwtSecret(config: ConfigService): string {
  const secret = config.get<string>('JWT_SECRET');
  if (!secret || secret.length < 32) {
    throw new Error(
      'JWT_SECRET must be configured and contain at least 32 characters',
    );
  }
  return secret;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    @Inject(DB_CLIENT) private readonly db: unknown,
  ) {
    void db;
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: requiredJwtSecret(configService),
    });
  }

  async validate(payload: JwtPayload) {
    if (
      !payload ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      typeof payload.email !== 'string' ||
      !ALLOWED_ROLES.has(payload.role)
    ) {
      throw new UnauthorizedException('Invalid access token');
    }

    const rows = await runSql(
      `SELECT u.id, u.email, u.is_active, u.password_hash, r.name AS role
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1
       LIMIT 1`,
      [payload.sub],
    );

    const user = rows[0];
    if (!user || !Boolean(user['is_active'])) {
      throw new UnauthorizedException('Account unavailable');
    }

    const currentRole = String(user['role']);
    if (
      !ALLOWED_ROLES.has(currentRole) ||
      currentRole !== payload.role ||
      String(user['email']) !== payload.email
    ) {
      throw new UnauthorizedException('Access token is no longer valid');
    }

    // Password-change session invalidation: tokens minted before the last
    // password change (reset or change-password) are rejected.
    const currentVersion = passwordVersion(String(user['password_hash'] ?? ''));
    if (typeof payload.pv !== 'string' || payload.pv !== currentVersion) {
      throw new UnauthorizedException('Access token is no longer valid');
    }

    return {
      userId: String(user['id']),
      email: String(user['email']),
      role: currentRole as UserRole,
    };
  }
}
