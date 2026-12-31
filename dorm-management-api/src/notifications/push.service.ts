import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { runSql } from '../prisma/db-queries.js';

/**
 * Best-effort Firebase Cloud Messaging delivery.
 *
 * The in-app `notifications` row is always the source of truth and is written
 * by callers before push is attempted. Push delivery runs only when
 * `FCM_SERVER_KEY` (legacy HTTP API) or `FCM_PROJECT_ID` + `GOOGLE_APPLICATION_CREDENTIALS`
 * (HTTP v1) is configured; otherwise it is silently skipped so the system works
 * without Firebase infrastructure. Delivery failures are logged, never thrown.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  constructor(private readonly config: ConfigService) {}

  private get enabled(): boolean {
    return Boolean(
      this.config.get<string>('FCM_SERVER_KEY') ||
      (this.config.get<string>('FCM_PROJECT_ID') &&
        this.config.get<string>('GOOGLE_APPLICATION_CREDENTIALS')),
    );
  }

  /** Send a push to every active device of a user. Never throws. */
  async sendToUser(userId: string, title: string, body: string): Promise<void> {
    if (!this.enabled) return;
    try {
      const tokens = await runSql(
        `SELECT token FROM device_tokens WHERE user_id = $1 AND is_active = TRUE`,
        [userId],
      );
      for (const row of tokens) {
        const token = String(row['token'] ?? '');
        if (token) await this.sendToToken(token, title, body);
      }
    } catch (e) {
      this.logger.warn(
        `push to user ${userId} failed: ${(e as Error).message}`,
      );
    }
  }

  private async sendToToken(
    token: string,
    title: string,
    body: string,
  ): Promise<void> {
    const serverKey = this.config.get<string>('FCM_SERVER_KEY');
    if (!serverKey) return; // v1-only config not implemented here; skip safely.
    const res = await fetch('https://fcm.googleapis.com/fcm/send', {
      method: 'POST',
      headers: {
        Authorization: `key=${serverKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ to: token, notification: { title, body } }),
    });
    if (!res.ok) {
      // A 404/400 usually means the token is stale — deactivate it.
      if (res.status === 404 || res.status === 400) {
        await runSql(
          `UPDATE device_tokens SET is_active = FALSE WHERE token = $1`,
          [token],
        );
      }
      this.logger.warn(
        `FCM send failed (${res.status}) for token ${token.slice(0, 8)}…`,
      );
    }
  }
}
