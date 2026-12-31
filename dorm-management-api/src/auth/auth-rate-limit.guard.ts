import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Small fixed-window rate limiter for sensitive auth endpoints (login,
 * forgot-password, resend-otp, verify-otp, reset-password). Keyed by
 * IP + route + optional email so one client cannot brute force OTPs or spam
 * email delivery. In-memory: sufficient for a single API instance; swap for a
 * shared store (Redis) when horizontally scaled.
 */
@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, Bucket>();

  private readonly limits: Record<string, { max: number; windowMs: number }> = {
    login: { max: 20, windowMs: 15 * 60 * 1000 },
    'forgot-password': { max: 5, windowMs: 15 * 60 * 1000 },
    'resend-reset-otp': { max: 5, windowMs: 15 * 60 * 1000 },
    'verify-reset-otp': { max: 15, windowMs: 15 * 60 * 1000 },
    'reset-password': { max: 10, windowMs: 15 * 60 * 1000 },
    'change-password': { max: 10, windowMs: 15 * 60 * 1000 },
    'request-activation': { max: 5, windowMs: 15 * 60 * 1000 },
    'activate-account': { max: 15, windowMs: 15 * 60 * 1000 },
  };

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{
      ip?: string;
      path?: string;
      body?: Record<string, unknown>;
      user?: { userId?: string };
    }>();
    const route = (req.path ?? '').split('/').filter(Boolean).pop() ?? 'auth';
    const limit = this.limits[route];
    if (!limit) return true;

    const email =
      typeof req.body?.['email'] === 'string'
        ? (req.body['email'] as string).trim().toLowerCase()
        : typeof req.body?.['identifier'] === 'string'
          ? (req.body['identifier'] as string).trim().toLowerCase()
          : '';
    const subject = req.user?.userId ?? email;
    const key = `${route}|${req.ip ?? 'unknown'}|${subject}`;
    const now = Date.now();
    const bucket = this.buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + limit.windowMs });
      return true;
    }
    if (bucket.count >= limit.max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Too many requests. Please try again later.',
          retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    bucket.count += 1;
    if (this.buckets.size > 10_000) {
      for (const [k, b] of this.buckets) {
        if (b.resetAt <= now) this.buckets.delete(k);
      }
    }
    return true;
  }
}
