import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { runSql } from '../prisma/db-queries.js';

interface JwtLike {
  sub?: string;
}

/**
 * Defence-in-depth for the mandatory first-login password change: while
 * `users.must_change_password` is TRUE the account may only call the
 * change-password / profile / logout endpoints. The client also blocks the
 * dashboard, but this guard guarantees server-side enforcement.
 *
 * Runs as a global guard (before route-level JwtAuthGuard), so it verifies the
 * bearer token itself with the same JWT secret.
 */
@Injectable()
export class MustChangePasswordGuard implements CanActivate {
  private static readonly ALLOWED_PREFIXES = [
    '/auth/change-password',
    '/auth/me',
    '/auth/logout',
    '/auth/refresh',
    '/auth/forgot-password',
    '/auth/resend-reset-otp',
    '/auth/verify-reset-otp',
    '/auth/reset-password',
    '/auth/request-activation',
    '/auth/activate-account',
    '/auth/login',
  ];

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{
      path?: string;
      headers?: Record<string, string | undefined>;
      user?: { userId?: string };
    }>();

    const path = (req.path ?? '').toLowerCase();
    if (
      MustChangePasswordGuard.ALLOWED_PREFIXES.some((prefix) =>
        path.startsWith(prefix),
      )
    ) {
      return true;
    }

    const header =
      req.headers?.['authorization'] ?? req.headers?.['Authorization'];
    if (!header || !header.toLowerCase().startsWith('bearer ')) {
      return true; // unauthenticated requests are rejected by JwtAuthGuard
    }
    const token = header.slice('bearer '.length).trim();
    if (!token) return true;

    const secret = this.configService.get<string>('JWT_SECRET');
    if (!secret || secret.length < 32) return true;

    let payload: JwtLike | null = null;
    try {
      payload = await this.jwtService.verifyAsync<JwtLike>(token, { secret });
    } catch {
      return true; // invalid/expired token -> JwtAuthGuard responds 401
    }
    const userId = payload?.sub;
    if (typeof userId !== 'string' || !userId) return true;

    const rows = await runSql(
      `SELECT must_change_password FROM users WHERE id = $1 LIMIT 1`,
      [userId],
    );
    if (rows[0] && Boolean(rows[0]['must_change_password'])) {
      throw new ForbiddenException({
        statusCode: 403,
        message: 'Password change is required before accessing the dashboard',
        code: 'MUST_CHANGE_PASSWORD',
      });
    }
    return true;
  }
}
