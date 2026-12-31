import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DB_CLIENT } from '../prisma/prisma.module.js';
import { runSql } from '../prisma/db-queries.js';
import { CreateAnnouncementDto } from './dto/create-announcement.dto.js';
import { RegisterDeviceTokenDto } from './dto/register-device-token.dto.js';
import { PushService } from './push.service.js';

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: unknown,
    private readonly push: PushService,
  ) {}

  async createAnnouncement(dto: CreateAnnouncementDto, userId: string) {
    void this.db;
    const raw = dto as unknown as Record<string, unknown>;
    const title = String(raw['title'] ?? raw['subject'] ?? '');
    const body = String(raw['body'] ?? raw['message'] ?? raw['content'] ?? '');
    const targetRole = (raw['targetRole'] ??
      raw['target_role'] ??
      raw['audience'] ??
      null) as string | null;

    if (!title || !body) {
      throw new BadRequestException('title and body are required');
    }

    const rows = await runSql(
      `INSERT INTO announcements (title, body, target_role, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id, title, body, target_role, created_by, created_at`,
      [title, body, targetRole, userId],
    );
    const announcement = rows[0];

    // Fan the announcement out to each targeted user's in-app notifications so
    // it is actually visible in the Notifications screen. Role targeting uses
    // the roles table; a null target notifies every active user.
    const recipients = await this.findRecipients(targetRole);
    for (const recipientId of recipients) {
      await this.notifyUser(recipientId, `Announcement: ${title}`, body);
    }

    return {
      ...(announcement as Record<string, unknown>),
      notified: recipients.length,
    };
  }

  private async findRecipients(targetRole: string | null): Promise<string[]> {
    if (targetRole) {
      const rows = await runSql(
        `SELECT u.id FROM users u
         INNER JOIN roles r ON r.id = u.role_id
         WHERE LOWER(r.name) = LOWER($1) AND u.is_active = TRUE`,
        [targetRole],
      );
      return rows.map((r) => String(r['id']));
    }
    const rows = await runSql(`SELECT id FROM users WHERE is_active = TRUE`);
    return rows.map((r) => String(r['id']));
  }

  /** Insert an in-app notification and attempt best-effort push delivery. */
  async notifyUser(
    userId: string,
    title: string,
    message: string,
  ): Promise<void> {
    await runSql(
      `INSERT INTO notifications (user_id, title, message) VALUES ($1, $2, $3)`,
      [userId, title, message],
    );
    await this.push.sendToUser(userId, title, message);
  }

  async listAnnouncements() {
    return runSql(
      `SELECT a.id, a.title, a.body, a.target_role, a.created_by, a.created_at,
              u.email AS created_by_email
       FROM announcements a
       LEFT JOIN users u ON u.id = a.created_by
       ORDER BY a.created_at DESC`,
    );
  }

  async listUserNotifications(userId: string) {
    return runSql(
      `SELECT id, user_id, title, message, is_read, read_at, created_at
       FROM notifications
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [userId],
    );
  }

  async markAsRead(id: string, userId: string) {
    const rows = await runSql(
      `UPDATE notifications
       SET is_read = TRUE,
           read_at = COALESCE(read_at, NOW()),
           updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING id, user_id, title, message, is_read, read_at, created_at`,
      [id, userId],
    );
    if (!rows[0]) {
      throw new NotFoundException('Notification not found');
    }
    return rows[0];
  }

  async markAllAsRead(userId: string) {
    const rows = await runSql(
      `UPDATE notifications
       SET is_read = TRUE,
           read_at = COALESCE(read_at, NOW()),
           updated_at = NOW()
       WHERE user_id = $1 AND is_read = FALSE
       RETURNING id`,
      [userId],
    );
    return { updated: rows.length };
  }

  async registerDeviceToken(userId: string, dto: RegisterDeviceTokenDto) {
    const token = dto.token.trim();
    if (!token) throw new BadRequestException('token is required');
    const rows = await runSql(
      `INSERT INTO device_tokens (user_id, token, platform)
       VALUES ($1, $2, $3)
       ON CONFLICT (token) DO UPDATE
         SET user_id = EXCLUDED.user_id,
             platform = EXCLUDED.platform,
             is_active = TRUE,
             last_seen_at = NOW(),
             updated_at = NOW()
       RETURNING id, user_id, token, platform, is_active, last_seen_at, updated_at`,
      [userId, token, (dto.platform ?? 'ANDROID').toUpperCase()],
    );
    return rows[0];
  }

  async unregisterDeviceToken(userId: string, token: string) {
    const rows = await runSql(
      `UPDATE device_tokens
       SET is_active = FALSE, updated_at = NOW()
       WHERE user_id = $1 AND token = $2 AND is_active = TRUE
       RETURNING id`,
      [userId, token],
    );
    return { removed: rows.length > 0 };
  }
}
