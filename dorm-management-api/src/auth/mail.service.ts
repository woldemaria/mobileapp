import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface BrevoSendResult {
  messageId?: string;
}

/**
 * Transactional email delivery through the Brevo v3 HTTP API
 * (POST https://api.brevo.com/v3/smtp/email).
 *
 * Secrets are read from BREVO_API_KEY / BREVO_SENDER_EMAIL / BREVO_SENDER_NAME.
 * Neither the API key nor the email body (which carries OTP codes) is ever
 * written to logs.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private static readonly BREVO_ENDPOINT =
    'https://api.brevo.com/v3/smtp/email';

  constructor(private readonly configService: ConfigService) {}

  /** True when the Brevo integration is fully configured. */
  isConfigured(): boolean {
    return Boolean(
      this.configService.get<string>('BREVO_API_KEY') &&
      this.configService.get<string>('BREVO_SENDER_EMAIL'),
    );
  }

  async sendTransactional(params: {
    to: string;
    toName?: string;
    subject: string;
    htmlContent: string;
    textContent: string;
  }): Promise<BrevoSendResult> {
    const apiKey = this.configService.get<string>('BREVO_API_KEY');
    const senderEmail = this.configService.get<string>('BREVO_SENDER_EMAIL');
    const senderName =
      this.configService.get<string>('BREVO_SENDER_NAME') ??
      'Woldia University Dormitory';

    if (!apiKey || !senderEmail) {
      throw new InternalServerErrorException(
        'Email service is not configured (BREVO_API_KEY / BREVO_SENDER_EMAIL)',
      );
    }

    const payload = {
      sender: { email: senderEmail, name: senderName },
      to: [{ email: params.to, name: params.toName ?? params.to }],
      subject: params.subject,
      htmlContent: params.htmlContent,
      textContent: params.textContent,
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    let res: Response;
    try {
      res = await fetch(MailService.BREVO_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'api-key': apiKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      this.logger.error(
        `Brevo send failed (network): ${err instanceof Error ? err.message : 'unknown error'}`,
      );
      throw new InternalServerErrorException(
        'Unable to send verification email. Please try again later.',
      );
    } finally {
      clearTimeout(timeout);
    }

    if (!res.ok) {
      this.logger.error(
        `Brevo send failed (status ${res.status}) for recipient ${params.to}`,
      );
      throw new InternalServerErrorException(
        'Unable to send verification email. Please try again later.',
      );
    }

    try {
      const body = (await res.json()) as BrevoSendResult;
      return { messageId: body?.messageId };
    } catch {
      return {};
    }
  }

  /** Branded HTML template for the password-reset OTP code. */
  buildOtpEmail(params: {
    fullName?: string | null;
    otp: string;
    expiresInMinutes: number;
  }): { subject: string; htmlContent: string; textContent: string } {
    const name = (params.fullName ?? '').trim();
    const greeting = name ? `Dear ${name},` : 'Dear Student,';
    const subject = 'Woldia University — Your password reset code';
    const textContent = [
      greeting,
      '',
      'We received a request to reset your Woldia University Dormitory Management System password.',
      `Your verification code is: ${params.otp}`,
      `This code expires in ${params.expiresInMinutes} minutes and can be used only once.`,
      '',
      'Security warning: If you did not request this code, ignore this email and do not share it with anyone. Never give this code to another person, including anyone claiming to be University staff.',
      '',
      'Woldia University — Student Dormitory Management System',
    ].join('\n');

    const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${subject}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Segoe UI,Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 4px 16px rgba(15,23,42,0.08);">
          <tr>
            <td style="background:#0d2f6b;padding:28px 32px;color:#ffffff;">
              <div style="font-size:20px;font-weight:800;letter-spacing:0.3px;">WOLDIA UNIVERSITY</div>
              <div style="font-size:13px;opacity:0.85;margin-top:4px;">Student Dormitory Management System</div>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;color:#1e293b;font-size:15px;line-height:1.6;">
              <p style="margin:0 0 12px 0;">${greeting}</p>
              <p style="margin:0 0 16px 0;">We received a request to reset the password for your Woldia University Dormitory Management System account.</p>
              <p style="margin:0 0 8px 0;font-weight:600;">Your verification code is:</p>
              <div style="margin:0 0 18px 0;padding:18px 0;text-align:center;background:#eef4ff;border:1px solid #c7d9f5;border-radius:10px;font-size:34px;font-weight:800;letter-spacing:10px;color:#0d2f6b;">${params.otp}</div>
              <p style="margin:0 0 12px 0;">This code expires in <strong>${params.expiresInMinutes} minutes</strong> and can be used only once. If you need a new code, you can request a resend.</p>
              <div style="margin:18px 0;padding:14px 16px;background:#fff7ed;border-left:4px solid #f59e0b;border-radius:6px;color:#7c2d12;font-size:13px;">
                <strong>Security warning:</strong> If you did not request this password reset, ignore this email and do not share this code with anyone. Woldia University staff will never ask you for your verification code or password.
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;padding:18px 32px;color:#64748b;font-size:12px;text-align:center;">
              Woldia University &middot; Student Dormitory Management System<br/>
              This is an automated message, please do not reply.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    return { subject, htmlContent, textContent };
  }

  /** Branded HTML template for the student account activation code. */
  buildActivationEmail(params: {
    fullName?: string | null;
    otp: string;
    expiresInMinutes: number;
  }): { subject: string; htmlContent: string; textContent: string } {
    const name = (params.fullName ?? '').trim();
    const greeting = name ? `Dear ${name},` : 'Dear Student,';
    const subject = 'Woldia University — Activate your dormitory account';
    const textContent = [
      greeting,
      '',
      'Your Woldia University Dormitory Management System student account has been created.',
      `Your account activation code is: ${params.otp}`,
      `This code expires in ${params.expiresInMinutes} minutes and can be used only once.`,
      'After verifying the code, create your own permanent password. You can then sign in with your Student ID or university email and your password.',
      '',
      'Security warning: Woldia University staff will never ask you for your activation code or password. Do not share this code with anyone.',
      '',
      'Woldia University — Student Dormitory Management System',
    ].join('\n');

    const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${subject}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Segoe UI,Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 4px 16px rgba(15,23,42,0.08);">
          <tr>
            <td style="background:#0d2f6b;padding:28px 32px;color:#ffffff;">
              <div style="font-size:20px;font-weight:800;letter-spacing:0.3px;">WOLDIA UNIVERSITY</div>
              <div style="font-size:13px;opacity:0.85;margin-top:4px;">Student Dormitory Management System</div>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;color:#1e293b;font-size:15px;line-height:1.6;">
              <p style="margin:0 0 12px 0;">${greeting}</p>
              <p style="margin:0 0 16px 0;">Your Woldia University Dormitory Management System student account has been created. Activate it to start using the system.</p>
              <p style="margin:0 0 8px 0;font-weight:600;">Your account activation code is:</p>
              <div style="margin:0 0 18px 0;padding:18px 0;text-align:center;background:#eef4ff;border:1px solid #c7d9f5;border-radius:10px;font-size:34px;font-weight:800;letter-spacing:10px;color:#0d2f6b;">${params.otp}</div>
              <p style="margin:0 0 12px 0;">This code expires in <strong>${params.expiresInMinutes} minutes</strong> and can be used only once. After verifying the code, you will create your own permanent password. You can then sign in with your <strong>Student ID</strong> or university email and your password.</p>
              <div style="margin:18px 0;padding:14px 16px;background:#fff7ed;border-left:4px solid #f59e0b;border-radius:6px;color:#7c2d12;font-size:13px;">
                <strong>Security warning:</strong> Woldia University staff will never ask you for your activation code or password. If you did not expect this email, contact the Dormitory Office.
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;padding:18px 32px;color:#64748b;font-size:12px;text-align:center;">
              Woldia University &middot; Student Dormitory Management System<br/>
              This is an automated message, please do not reply.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    return { subject, htmlContent, textContent };
  }
}
