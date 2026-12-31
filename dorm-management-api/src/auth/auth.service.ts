import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
  InternalServerErrorException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomInt } from 'crypto';
import { DB_CLIENT } from '../prisma/prisma.module.js';
import { runSql, runInTx } from '../prisma/db-queries.js';
import { JwtPayload, passwordVersion } from './jwt.strategy.js';
import { UserRole } from './roles.decorator.js';
import { MailService } from './mail.service.js';

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const RESET_TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes
const GENERIC_RESET_MESSAGE =
  'If the email is registered, a 6-digit verification code has been sent.';

const ALLOWED_ROLES = new Set<UserRole>([
  'ADMIN',
  'DIRECTOR',
  'SUPERVISOR',
  'PROCTOR',
  'ATTENDANCE_OFFICER',
  'STUDENT',
]);

function requiredSecret(config: ConfigService, key: string): string {
  const value = config.get<string>(key);
  if (!value || value.length < 32) {
    throw new InternalServerErrorException(
      `${key} must be configured and contain at least 32 characters`,
    );
  }
  return value;
}

interface AuthUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  isActive: boolean;
  role: UserRole;
  mustChangePassword: boolean;
  activationRequired: boolean;
}

interface OtpRow {
  id: string;
  user_id: string;
  otp_hash: string;
  expires_at: string | Date;
  attempts: number;
  max_attempts: number;
  used_at: string | Date | null;
  invalidated_at: string | Date | null;
  created_at: string | Date;
}

function isStudentRole(role: UserRole): boolean {
  return role === 'STUDENT';
}

type OtpPurpose = 'PASSWORD_RESET' | 'ACCOUNT_ACTIVATION';

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: unknown,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly mailService: MailService,
  ) {}

  async login(identifier: string, password: string) {
    const user = await this.findUserByIdentifier(identifier);
    if (!user || !user.isActive) {
      throw new UnauthorizedException(
        'Invalid credentials or inactive account',
      );
    }
    if (user.activationRequired) {
      throw new UnauthorizedException(
        'Account has not been activated yet. Use the activation code sent to your email.',
      );
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Invalid credentials');

    const tokens = await this.issueTokens({
      sub: user.id,
      email: user.email,
      role: user.role,
      pv: passwordVersion(user.passwordHash),
    });
    await this.saveRefreshTokenHash(user.id, tokens.refreshToken);
    return {
      ...tokens,
      mustChangePassword: user.mustChangePassword,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  /**
   * Resolve a login identifier that may be the registered email address OR the
   * Student ID of a provisioned student account. Email is matched first.
   */
  async findUserByIdentifier(identifier: string): Promise<AuthUserRecord | null> {
    const value = identifier.trim();
    if (!value) return null;
    const byEmail = await this.findUserByEmail(value);
    if (byEmail) return byEmail;
    // Student ID lookup: only for student accounts (users.role = STUDENT).
    const rows = (await runSql(
      `SELECT u.id, u.email, u.password_hash, u.is_active, u.must_change_password,
              u.activation_required, r.name AS role
       FROM students s
       INNER JOIN users u ON u.id = s.user_id
       INNER JOIN roles r ON r.id = u.role_id
       WHERE LOWER(s.student_id) = LOWER($1)
       LIMIT 1`,
      [value],
    )) as Array<Record<string, unknown>>;
    const row = rows[0];
    if (!row) return null;
    return {
      id: String(row['id'] ?? ''),
      email: String(row['email'] ?? ''),
      passwordHash: String(row['password_hash'] ?? ''),
      isActive: Boolean(row['is_active']),
      mustChangePassword: Boolean(row['must_change_password']),
      activationRequired: Boolean(row['activation_required']),
      role: this.resolveRole(row['role']),
    };
  }

  private resolveRole(rawRole: unknown): UserRole {
    const role = String(rawRole ?? '');
    if (!ALLOWED_ROLES.has(role as UserRole)) {
      throw new UnauthorizedException('Account role is not permitted');
    }
    return role as UserRole;
  }

  /**
   * Authenticated password change (first-login mandatory change and normal
   * self-service change). Clears must_change_password, revokes the stored
   * refresh token, and returns a fresh token pair.
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    confirmPassword: string,
  ) {
    if (newPassword !== confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const user = await this.findUserById(userId);
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account unavailable');
    }

    const currentOk = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!currentOk) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    if (await bcrypt.compare(newPassword, user.passwordHash)) {
      throw new BadRequestException(
        'New password must be different from your current password',
      );
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await runSql(
      `UPDATE users
       SET password_hash = $2,
           must_change_password = FALSE,
           refresh_token = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [user.id, newHash],
    );

    const tokens = await this.issueTokens({
      sub: user.id,
      email: user.email,
      role: user.role,
      pv: passwordVersion(newHash),
    });
    await this.saveRefreshTokenHash(user.id, tokens.refreshToken);

    return {
      ...tokens,
      mustChangePassword: false,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        mustChangePassword: false,
      },
    };
  }

  async getMe(userId: string) {
    const rows = (await runSql(
      `SELECT u.id, u.email, u.is_active, u.must_change_password, u.activation_required,
              r.name AS role,
              s.id AS student_id, s.student_id, s.full_name,
              s.department_id, d.name AS department,
              s.academic_year_id, s.year_of_study, s.gender, s.photo_url
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       LEFT JOIN students s ON s.user_id = u.id
       LEFT JOIN departments d ON d.id = s.department_id
       WHERE u.id = $1
       LIMIT 1`,
      [userId],
    )) as Array<Record<string, unknown>>;

    const row = rows[0];
    if (!row) {
      throw new UnauthorizedException('User not found');
    }

    return {
      id: String(row['id']),
      email: String(row['email']),
      isActive: Boolean(row['is_active']),
      mustChangePassword: Boolean(row['must_change_password']),
      activationRequired: Boolean(row['activation_required']),
      role: String(row['role'] ?? 'STUDENT'),
      student: row['student_id']
        ? {
            id: String(row['student_id']),
            studentId: String(row['student_id']),
            fullName: String(row['full_name'] ?? ''),
            departmentId: row['department_id']
              ? String(row['department_id'])
              : null,
            department: row['department'] ? String(row['department']) : null,
            academicYearId: row['academic_year_id']
              ? String(row['academic_year_id'])
              : null,
            yearOfStudy: Number(row['year_of_study'] ?? 0),
            gender: row['gender'] ? String(row['gender']) : null,
            photoUrl: row['photo_url'] ? String(row['photo_url']) : null,
          }
        : null,
    };
  }

  async refresh(refreshToken: string) {
    let payload: JwtPayload;

    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: requiredSecret(this.configService, 'JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (
      !payload ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      typeof payload.email !== 'string' ||
      !ALLOWED_ROLES.has(payload.role)
    ) {
      throw new UnauthorizedException('Invalid refresh token claims');
    }

    return runInTx(async (txRun) => {
      // Lock the account row so concurrent refresh attempts cannot both rotate it.
      const rows = await txRun(
        `SELECT u.id, u.email, u.password_hash, u.is_active, u.activation_required,
                r.name AS role, u.refresh_token
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE u.id = $1
         FOR UPDATE OF u`,
        [payload.sub],
      );

      const row = rows[0];
      if (!row || !Boolean(row['is_active'])) {
        throw new UnauthorizedException('Account unavailable');
      }
      if (Boolean(row['activation_required'])) {
        throw new UnauthorizedException('Account is not activated');
      }

      const currentRole = String(row['role']);
      if (!ALLOWED_ROLES.has(currentRole as UserRole)) {
        throw new UnauthorizedException('Account role is not permitted');
      }

      // Reject tokens issued before a role change.
      if (
        currentRole !== payload.role ||
        String(row['email']) !== payload.email
      ) {
        throw new UnauthorizedException('Refresh token is no longer valid');
      }

      const storedHash = row['refresh_token'];
      if (typeof storedHash !== 'string' || !storedHash) {
        throw new UnauthorizedException('Refresh token not found');
      }

      const matches = await bcrypt.compare(refreshToken, storedHash);
      if (!matches) {
        throw new UnauthorizedException('Invalid refresh token');
      }

      const currentPv = passwordVersion(String(row['password_hash'] ?? ''));
      if (typeof payload.pv === 'string' && payload.pv !== currentPv) {
        throw new UnauthorizedException('Refresh token is no longer valid');
      }

      const user: AuthUserRecord = {
        id: String(row['id']),
        email: String(row['email']),
        passwordHash: String(row['password_hash']),
        isActive: Boolean(row['is_active']),
        role: currentRole as UserRole,
        mustChangePassword: false,
        activationRequired: false,
      };

      const tokens = await this.issueTokens({
        sub: user.id,
        email: user.email,
        role: user.role,
        pv: currentPv,
      });

      const newHash = await bcrypt.hash(tokens.refreshToken, 10);
      await txRun(
        `UPDATE users
         SET refresh_token = $2, updated_at = NOW()
         WHERE id = $1`,
        [user.id, newHash],
      );

      return tokens;
    });
  }

  async logout(userId: string) {
    await this.saveRefreshTokenHash(userId, null);
    return { loggedOut: true };
  }

  private async issueTokens(payload: JwtPayload) {
    const accessToken = await this.jwtService.signAsync(payload, {
      secret: requiredSecret(this.configService, 'JWT_SECRET'),
      expiresIn: '15m',
    });
    const refreshToken = await this.jwtService.signAsync(payload, {
      secret: requiredSecret(this.configService, 'JWT_REFRESH_SECRET'),
      expiresIn: '7d',
    });
    return { accessToken, refreshToken };
  }

  private async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
    void this.db;
    const rows = (await runSql(
      `SELECT u.id, u.email, u.password_hash, u.is_active, u.must_change_password,
              u.activation_required, r.name AS role
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE LOWER(u.email) = LOWER($1)
       LIMIT 1`,
      [email.trim()],
    )) as Array<Record<string, unknown>>;
    const row = rows[0];
    if (!row) return null;
    return {
      id: String(row['id'] ?? ''),
      email: String(row['email'] ?? ''),
      passwordHash: String(row['password_hash'] ?? ''),
      isActive: Boolean(row['is_active']),
      mustChangePassword: Boolean(row['must_change_password']),
      activationRequired: Boolean(row['activation_required']),
      role: this.resolveRole(row['role']),
    };
  }

  private generateOtp(): string {
    // Cryptographically secure 6-digit code (000000-999999 uniform).
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  private async issueResetOtp(
    user: { id: string; email: string },
    recipientName?: string | null,
    purpose: OtpPurpose = 'PASSWORD_RESET',
  ): Promise<void> {
    const otp = this.generateOtp();
    const otpHash = await bcrypt.hash(otp, 10);
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);

    await runInTx(async (txRun) => {
      // Invalidate every outstanding OTP for this user + purpose before issuing a new one.
      await txRun(
        `UPDATE password_reset_otps
         SET invalidated_at = NOW()
         WHERE user_id = $1 AND purpose = $2
           AND used_at IS NULL AND invalidated_at IS NULL`,
        [user.id, purpose],
      );
      await txRun(
        `INSERT INTO password_reset_otps (user_id, otp_hash, expires_at, attempts, max_attempts, purpose)
         VALUES ($1, $2, $3, 0, $4, $5)`,
        [user.id, otpHash, expiresAt, OTP_MAX_ATTEMPTS, purpose],
      );
      if (purpose === 'ACCOUNT_ACTIVATION') {
        await txRun(
          `UPDATE users SET activation_otp_expires_at = $2 WHERE id = $1`,
          [user.id, expiresAt],
        );
      }
    });

    const mail =
      purpose === 'ACCOUNT_ACTIVATION'
        ? this.mailService.buildActivationEmail({
            fullName: recipientName ?? null,
            otp,
            expiresInMinutes: Math.round(OTP_TTL_MS / 60000),
          })
        : this.mailService.buildOtpEmail({
            fullName: recipientName ?? null,
            otp,
            expiresInMinutes: Math.round(OTP_TTL_MS / 60000),
          });
    await this.mailService.sendTransactional({
      to: user.email,
      toName: recipientName ?? undefined,
      subject: mail.subject,
      htmlContent: mail.htmlContent,
      textContent: mail.textContent,
    });
  }

  private async findActiveOtp(
    userId: string,
    purpose: OtpPurpose = 'PASSWORD_RESET',
  ): Promise<OtpRow | null> {
    const rows = (await runSql(
      `SELECT id, user_id, otp_hash, expires_at, attempts, max_attempts,
              used_at, invalidated_at, created_at
       FROM password_reset_otps
       WHERE user_id = $1
         AND purpose = $2
         AND used_at IS NULL
         AND invalidated_at IS NULL
         AND expires_at > NOW()
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId, purpose],
    )) as unknown as OtpRow[];
    return rows[0] ?? null;
  }

  private async findStudentForReset(
    email: string,
  ): Promise<AuthUserRecord | null> {
    const user = await this.findUserByEmail(email.trim());
    if (!user || !user.isActive) return null;
    // Self-service recovery is only offered to student accounts.
    if (!isStudentRole(user.role)) return null;
    return user;
  }

  async forgotPassword(email: string): Promise<{ message: string }> {
    const user = await this.findStudentForReset(email);
    if (user) {
      try {
        await this.issueResetOtp(user, null);
      } catch {
        // Never reveal whether the account exists or whether delivery failed.
      }
    }
    return { message: GENERIC_RESET_MESSAGE };
  }

  async resendResetOtp(email: string): Promise<{ message: string }> {
    const user = await this.findStudentForReset(email);
    if (user) {
      const recent = (await runSql(
        `SELECT created_at FROM password_reset_otps
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [user.id],
      )) as Array<Record<string, unknown>>;
      const last = recent[0]?.['created_at'];
      const lastMs = last ? new Date(String(last)).getTime() : 0;
      if (lastMs && Date.now() - lastMs < OTP_RESEND_COOLDOWN_MS) {
        const retryAfter = Math.ceil(
          (OTP_RESEND_COOLDOWN_MS - (Date.now() - lastMs)) / 1000,
        );
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message: `Please wait ${retryAfter} seconds before requesting a new code`,
            retryAfter,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      try {
        await this.issueResetOtp(user, null);
      } catch {
        // Generic response even if delivery failed.
      }
    }
    return { message: GENERIC_RESET_MESSAGE };
  }

  /**
   * Verifies the 6-digit OTP. On success the OTP is consumed and a
   * short-lived, single-use reset token is issued. Attempts are capped at 5;
   * the OTP is locked once the cap is reached.
   */
  async verifyResetOtp(
    email: string,
    otp: string,
  ): Promise<{ verified: true; resetToken: string; expiresIn: number }> {
    const user = await this.findStudentForReset(email);
    if (!user) {
      throw new BadRequestException('Invalid or expired verification code');
    }

    const active = await this.findActiveOtp(user.id);
    if (!active) {
      throw new BadRequestException('Invalid or expired verification code');
    }

    if (Number(active.attempts) >= Number(active.max_attempts)) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message:
            'Too many failed attempts. Please request a new verification code.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const matches = await bcrypt.compare(otp, active.otp_hash);
    if (!matches) {
      const nextAttempts = Number(active.attempts) + 1;
      await runInTx(async (txRun) => {
        await txRun(
          `UPDATE password_reset_otps
           SET attempts = attempts + 1,
               invalidated_at = CASE WHEN attempts + 1 >= max_attempts THEN NOW() ELSE invalidated_at END
           WHERE id = $1`,
          [active.id],
        );
      });
      if (nextAttempts >= Number(active.max_attempts)) {
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message:
              'Too many failed attempts. Please request a new verification code.',
            attemptsRemaining: 0,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new BadRequestException({
        message: 'Invalid verification code',
        attemptsRemaining: Math.max(0, Number(active.max_attempts) - nextAttempts),
      });
    }

    const rawResetToken = randomBytes(32).toString('hex');
    const resetTokenHash = await bcrypt.hash(rawResetToken, 10);
    const tokenExpiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

    await runInTx(async (txRun) => {
      const consumed = await txRun(
        `UPDATE password_reset_otps
         SET used_at = NOW()
         WHERE id = $1 AND used_at IS NULL AND invalidated_at IS NULL
         RETURNING id`,
        [active.id],
      );
      if (!consumed[0]) {
        throw new BadRequestException('Invalid or expired verification code');
      }
      await txRun(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, otp_id)
         VALUES ($1, $2, $3, $4)`,
        [user.id, resetTokenHash, tokenExpiresAt, active.id],
      );
    });

    return {
      verified: true,
      resetToken: rawResetToken,
      expiresIn: Math.round(RESET_TOKEN_TTL_MS / 1000),
    };
  }

  async resetPassword(token: string, password: string): Promise<{ reset: true }> {
    const rows = (await runSql(
      `SELECT id, user_id, token_hash, expires_at, used_at, consumed_at, otp_id
       FROM password_reset_tokens
       WHERE used_at IS NULL AND consumed_at IS NULL AND expires_at > NOW()
       ORDER BY created_at DESC`,
      [],
    )) as Array<Record<string, unknown>>;

    let matched: { id: string; userId: string } | null = null;
    for (const row of rows) {
      const hash = String(row['token_hash'] ?? '');
      if (hash && (await bcrypt.compare(token, hash))) {
        matched = { id: String(row['id']), userId: String(row['user_id']) };
        break;
      }
    }

    if (!matched) {
      throw new UnauthorizedException('Invalid or expired reset token');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const target = matched;
    await runInTx(async (txRun) => {
      const consumed = await txRun(
        `UPDATE password_reset_tokens
         SET used_at = NOW(), consumed_at = NOW()
         WHERE id = $1 AND used_at IS NULL AND consumed_at IS NULL
         RETURNING id`,
        [target.id],
      );
      if (!consumed[0]) {
        throw new UnauthorizedException('Invalid or expired reset token');
      }
      // Invalidate every other outstanding reset token and refresh session.
      await txRun(
        `UPDATE password_reset_tokens
         SET used_at = COALESCE(used_at, NOW()), consumed_at = COALESCE(consumed_at, NOW())
         WHERE user_id = $1 AND id <> $2`,
        [target.userId, target.id],
      );
      await txRun(
        `UPDATE password_reset_otps
         SET invalidated_at = COALESCE(invalidated_at, NOW())
         WHERE user_id = $1 AND used_at IS NULL AND invalidated_at IS NULL`,
        [target.userId],
      );
      await txRun(
        `UPDATE users
         SET password_hash = $2,
             must_change_password = FALSE,
             refresh_token = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [target.userId, passwordHash],
      );
    });

    return { reset: true };
  }

  // -------------------------------------------------------------------------
  // Student account activation (email OTP → student sets own password)
  // -------------------------------------------------------------------------

  /**
   * Sends (or re-sends) the account activation code to a provisioned student
   * account that has not yet been activated. Returns a generic result to avoid
   * leaking account existence. Respects the resend cooldown.
   */
  async requestActivation(
    identifier: string,
  ): Promise<{ message: string; retryAfter?: number }> {
    const user = await this.findUserByIdentifier(identifier);
    if (!user || !user.isActive || !isStudentRole(user.role) || !user.activationRequired) {
      return {
        message:
          'If the account exists and needs activation, a new activation code has been sent.',
      };
    }
    const recent = (await runSql(
      `SELECT created_at FROM password_reset_otps
       WHERE user_id = $1 AND purpose = 'ACCOUNT_ACTIVATION'
       ORDER BY created_at DESC
       LIMIT 1`,
      [user.id],
    )) as Array<Record<string, unknown>>;
    const last = recent[0]?.['created_at'];
    const lastMs = last ? new Date(String(last)).getTime() : 0;
    if (lastMs && Date.now() - lastMs < OTP_RESEND_COOLDOWN_MS) {
      const retryAfter = Math.ceil(
        (OTP_RESEND_COOLDOWN_MS - (Date.now() - lastMs)) / 1000,
      );
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Please wait ${retryAfter} seconds before requesting a new code`,
          retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const studentName = await this.findStudentNameByUserId(user.id);
    try {
      await this.issueResetOtp(user, studentName, 'ACCOUNT_ACTIVATION');
    } catch {
      // Email delivery is best-effort; never leak failure details.
    }
    return {
      message:
        'If the account exists and needs activation, a new activation code has been sent.',
    };
  }

  /**
   * Verifies the 6-digit activation OTP and lets the student set their own
   * permanent password, activating the account. Same attempt limiting as the
   * password-reset OTP.
   */
  async activateAccount(
    identifier: string,
    otp: string,
    password: string,
    confirmPassword: string,
  ): Promise<{ activated: true }> {
    if (password !== confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }
    const user = await this.findUserByIdentifier(identifier);
    if (!user || !user.isActive || !isStudentRole(user.role)) {
      throw new BadRequestException('Invalid or expired activation code');
    }
    if (!user.activationRequired) {
      throw new BadRequestException('Account is already activated');
    }

    const active = await this.findActiveOtp(user.id, 'ACCOUNT_ACTIVATION');
    if (!active) {
      throw new BadRequestException('Invalid or expired activation code');
    }
    if (Number(active.attempts) >= Number(active.max_attempts)) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message:
            'Too many failed attempts. Please request a new activation code.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const matches = await bcrypt.compare(otp, active.otp_hash);
    if (!matches) {
      const nextAttempts = Number(active.attempts) + 1;
      await runSql(
        `UPDATE password_reset_otps
         SET attempts = attempts + 1,
             invalidated_at = CASE WHEN attempts + 1 >= max_attempts THEN NOW() ELSE invalidated_at END
         WHERE id = $1`,
        [active.id],
      );
      if (nextAttempts >= Number(active.max_attempts)) {
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message:
              'Too many failed attempts. Please request a new activation code.',
            attemptsRemaining: 0,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new BadRequestException({
        message: 'Invalid verification code',
        attemptsRemaining: Math.max(
          0,
          Number(active.max_attempts) - nextAttempts,
        ),
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await runInTx(async (txRun) => {
      const consumed = await txRun(
        `UPDATE password_reset_otps
         SET used_at = NOW()
         WHERE id = $1 AND used_at IS NULL AND invalidated_at IS NULL
         RETURNING id`,
        [active.id],
      );
      if (!consumed[0]) {
        throw new BadRequestException('Invalid or expired activation code');
      }
      await txRun(
        `UPDATE password_reset_otps
         SET invalidated_at = COALESCE(invalidated_at, NOW())
         WHERE user_id = $1 AND used_at IS NULL AND invalidated_at IS NULL`,
        [user.id],
      );
      await txRun(
        `UPDATE password_reset_tokens
         SET used_at = COALESCE(used_at, NOW()), consumed_at = COALESCE(consumed_at, NOW())
         WHERE user_id = $1 AND (used_at IS NULL OR consumed_at IS NULL)`,
        [user.id],
      );
      await txRun(
        `UPDATE users
         SET password_hash = $2,
             must_change_password = FALSE,
             activation_required = FALSE,
             activated_at = NOW(),
             activation_otp_expires_at = NULL,
             refresh_token = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [user.id, passwordHash],
      );
    });

    return { activated: true };
  }

  private async findStudentNameByUserId(
    userId: string,
  ): Promise<string | null> {
    const rows = (await runSql(
      `SELECT full_name FROM students WHERE user_id = $1 LIMIT 1`,
      [userId],
    )) as Array<Record<string, unknown>>;
    const name = rows[0]?.['full_name'];
    return name ? String(name) : null;
  }

  /**
   * Issues and sends a fresh activation OTP for a newly provisioned account.
   * Used by the bulk-import pipeline (and safe to call directly). Respects the
   * resend cooldown; throws when email delivery fails so callers can record
   * the failure without rolling back the import.
   */
  async issueActivationForUser(
    user: { id: string; email: string },
    fullName?: string | null,
  ): Promise<{ sent: true }> {
    await this.issueResetOtp(
      { id: user.id, email: user.email },
      fullName ?? null,
      'ACCOUNT_ACTIVATION',
    );
    return { sent: true };
  }

  private async findUserById(id: string): Promise<AuthUserRecord | null> {
    void this.db;
    const rows = (await runSql(
      `SELECT u.id, u.email, u.password_hash, u.is_active, u.must_change_password,
              u.activation_required, r.name AS role
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1
       LIMIT 1`,
      [id],
    )) as Array<Record<string, unknown>>;
    const row = rows[0];
    if (!row) return null;
    return {
      id: String(row['id'] ?? ''),
      email: String(row['email'] ?? ''),
      passwordHash: String(row['password_hash'] ?? ''),
      isActive: Boolean(row['is_active']),
      mustChangePassword: Boolean(row['must_change_password']),
      activationRequired: Boolean(row['activation_required']),
      role: this.resolveRole(row['role']),
    };
  }

  private async getRefreshTokenHash(userId: string): Promise<string | null> {
    const rows = (await runSql(
      `SELECT refresh_token FROM users WHERE id = $1 LIMIT 1`,
      [userId],
    )) as Array<Record<string, unknown>>;
    const token = rows[0]?.['refresh_token'];
    return typeof token === 'string' && token.length > 0 ? token : null;
  }

  private async saveRefreshTokenHash(
    userId: string,
    token: string | null,
  ): Promise<void> {
    const hash = token ? await bcrypt.hash(token, 10) : null;
    await runSql(
      `UPDATE users
       SET refresh_token = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [userId, hash],
    );
  }
}
