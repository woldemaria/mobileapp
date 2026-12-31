import { describe, expect, it, vi, afterEach } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { MailService } from '../src/auth/mail.service.js';

function config(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

describe('MailService (Brevo)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds a Woldia University branded OTP email containing the code and warnings', () => {
    const mail = new MailService(config({}));
    const built = mail.buildOtpEmail({
      fullName: 'Abebe Kebede',
      otp: '123456',
      expiresInMinutes: 5,
    });
    expect(built.subject).toContain('Woldia University');
    expect(built.htmlContent).toContain('WOLDIA UNIVERSITY');
    expect(built.htmlContent).toContain('123456');
    expect(built.htmlContent).toContain('5 minutes');
    expect(built.htmlContent.toLowerCase()).toContain('security warning');
    expect(built.textContent).toContain('123456');
    expect(built.textContent).toContain('Dear Abebe Kebede');
  });

  it('reports not configured when BREVO_API_KEY is missing', async () => {
    const mail = new MailService(
      config({ BREVO_SENDER_EMAIL: 'no-reply@woldia.edu.et' }),
    );
    expect(mail.isConfigured()).toBe(false);
    await expect(
      mail.sendTransactional({
        to: 'student@woldia.edu.et',
        subject: 's',
        htmlContent: 'h',
        textContent: 't',
      }),
    ).rejects.toThrow(/not configured/i);
  });

  it('sends via the Brevo v3 API endpoint with the api-key header and sender', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ messageId: 'abc' }), { status: 201 }),
      );
    const mail = new MailService(
      config({
        BREVO_API_KEY: 'xkeysib-test-secret',
        BREVO_SENDER_EMAIL: 'no-reply@woldia.edu.et',
        BREVO_SENDER_NAME: 'Woldia University Dormitory',
      }),
    );
    expect(mail.isConfigured()).toBe(true);

    const result = await mail.sendTransactional({
      to: 'student@woldia.edu.et',
      toName: 'Student',
      subject: 'Code',
      htmlContent: '<p>123456</p>',
      textContent: '123456',
    });
    expect(result.messageId).toBe('abc');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['api-key']).toBe('xkeysib-test-secret');
    expect(headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body['sender']).toEqual({
      email: 'no-reply@woldia.edu.et',
      name: 'Woldia University Dormitory',
    });
    expect(body['to']).toEqual([
      { email: 'student@woldia.edu.et', name: 'Student' },
    ]);
    expect(body['htmlContent']).toBe('<p>123456</p>');
  });

  it('does not leak the API key in the thrown error when Brevo rejects', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{"message":"unauthorized"}', { status: 401 }),
    );
    const mail = new MailService(
      config({
        BREVO_API_KEY: 'xkeysib-very-secret',
        BREVO_SENDER_EMAIL: 'no-reply@woldia.edu.et',
      }),
    );
    let message = '';
    try {
      await mail.sendTransactional({
        to: 'student@woldia.edu.et',
        subject: 's',
        htmlContent: 'h',
        textContent: 't',
      });
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    expect(message).toContain('Unable to send verification email');
    expect(message).not.toContain('xkeysib-very-secret');
  });
});
