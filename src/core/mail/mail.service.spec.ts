import { MailService } from './mail.service';

const mockSend = jest.fn();

jest.mock('resend', () => ({
  Resend: jest.fn().mockImplementation(() => ({
    emails: { send: mockSend },
  })),
}));

const mockEnv: {
  RESEND_API_KEY: string | undefined;
  MAIL_FROM: string | undefined;
  RESEND_INVITE_TEMPLATE_ID: string | undefined;
} = {
  RESEND_API_KEY: 're_test_key',
  MAIL_FROM: 'Meedo <no-reply@geoplanph.com>',
  RESEND_INVITE_TEMPLATE_ID: undefined,
};

jest.mock('../config/env.config', () => ({
  get env() {
    return mockEnv;
  },
}));

const baseOpts = {
  to: 'alex@example.com',
  inviterName: 'Alex Rivera',
  organizationName: 'Geoplan Philippines Inc.',
  role: 'member',
  acceptUrl: 'http://localhost:4200/invite/abc123',
  expiresAt: new Date('2026-12-10T12:00:00Z'),
};

describe('MailService', () => {
  let service: MailService;

  beforeEach(() => {
    service = new MailService();
    jest.clearAllMocks();
    mockEnv.RESEND_API_KEY = 're_test_key';
    mockEnv.MAIL_FROM = 'Meedo <no-reply@geoplanph.com>';
    mockEnv.RESEND_INVITE_TEMPLATE_ID = undefined;
    mockSend.mockResolvedValue({ data: { id: 'email-id' }, error: null });
  });

  it('returns sent: false when RESEND_API_KEY is absent', async () => {
    mockEnv.RESEND_API_KEY = undefined;
    const result = await service.sendInvitationEmail(baseOpts);
    expect(result).toEqual({ sent: false, error: 'Resend is not configured' });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('returns sent: false when MAIL_FROM is absent', async () => {
    mockEnv.MAIL_FROM = undefined;
    const result = await service.sendInvitationEmail(baseOpts);
    expect(result).toEqual({ sent: false, error: 'MAIL_FROM is not configured' });
    expect(mockSend).not.toHaveBeenCalled();
  });

  describe('inline HTML path (RESEND_INVITE_TEMPLATE_ID unset)', () => {
    it('sends with html, text, and subject — no template', async () => {
      await service.sendInvitationEmail(baseOpts);

      expect(mockSend).toHaveBeenCalledTimes(1);
      const call = mockSend.mock.calls[0][0];
      expect(call.html).toBeDefined();
      expect(call.text).toBeDefined();
      expect(call.subject).toContain('Geoplan Philippines Inc.');
      expect(call.template).toBeUndefined();
    });

    it('returns sent: true on success', async () => {
      const result = await service.sendInvitationEmail(baseOpts);
      expect(result).toEqual({ sent: true });
    });

    it('returns sent: false and error when Resend returns an error object', async () => {
      mockSend.mockResolvedValueOnce({ data: null, error: { message: 'invalid_api_key' } });
      const result = await service.sendInvitationEmail(baseOpts);
      expect(result).toEqual({ sent: false, error: 'invalid_api_key' });
    });

    it('returns sent: false and error when send throws', async () => {
      mockSend.mockRejectedValueOnce(new Error('network error'));
      const result = await service.sendInvitationEmail(baseOpts);
      expect(result).toEqual({ sent: false, error: 'network error' });
    });
  });

  describe('template path (RESEND_INVITE_TEMPLATE_ID set)', () => {
    beforeEach(() => {
      mockEnv.RESEND_INVITE_TEMPLATE_ID = '783a72d9-72a5-4106-aa00-be2c8589fe38';
    });

    it('sends with template id and all six variables', async () => {
      await service.sendInvitationEmail(baseOpts);

      expect(mockSend).toHaveBeenCalledTimes(1);
      const call = mockSend.mock.calls[0][0];
      expect(call.template).toBeDefined();
      expect(call.template.id).toBe('783a72d9-72a5-4106-aa00-be2c8589fe38');
      expect(call.template.variables.inviterName).toBe('Alex Rivera');
      expect(call.template.variables.organizationName).toBe('Geoplan Philippines Inc.');
      expect(call.template.variables.role).toBe('Member');
      expect(call.template.variables.acceptUrl).toBe('http://localhost:4200/invite/abc123');
      expect(call.template.variables.expiresAt).toMatch(/December 10, 2026/);
      expect(call.template.variables.recipientEmail).toBe('alex@example.com');
    });

    it('does not pass html, text, or subject', async () => {
      await service.sendInvitationEmail(baseOpts);

      const call = mockSend.mock.calls[0][0];
      expect(call.html).toBeUndefined();
      expect(call.text).toBeUndefined();
      expect(call.subject).toBeUndefined();
    });

    it('capitalizes role for admin', async () => {
      await service.sendInvitationEmail({ ...baseOpts, role: 'admin' });
      const call = mockSend.mock.calls[0][0];
      expect(call.template.variables.role).toBe('Admin');
    });

    it('uses MAIL_FROM for the from field', async () => {
      await service.sendInvitationEmail(baseOpts);
      const call = mockSend.mock.calls[0][0];
      expect(call.from).toBe('Meedo <no-reply@geoplanph.com>');
    });

    it('returns sent: true on success', async () => {
      const result = await service.sendInvitationEmail(baseOpts);
      expect(result).toEqual({ sent: true });
    });

    it('returns sent: false and error when Resend returns an error object', async () => {
      mockSend.mockResolvedValueOnce({ data: null, error: { message: 'template_not_found' } });
      const result = await service.sendInvitationEmail(baseOpts);
      expect(result).toEqual({ sent: false, error: 'template_not_found' });
    });

    it('returns sent: false and error when send throws', async () => {
      mockSend.mockRejectedValueOnce(new Error('network error'));
      const result = await service.sendInvitationEmail(baseOpts);
      expect(result).toEqual({ sent: false, error: 'network error' });
    });
  });

  describe('client ticket emails', () => {
    const context = {
      to: 'ana@example.com', requesterName: 'Ana Cruz', organizationName: 'Geoplan', ticketNumber: 123456,
      title: 'Login fails', trackingUrl: 'https://erp.example.com/track/token',
    };
    const sends: [string, () => ReturnType<MailService['sendTicketReceivedEmail']>, string][] = [
      ['received', () => service.sendTicketReceivedEmail(context), '[#123456] We received your request: Login fails'],
      ['reply', () => service.sendTicketReplyEmail({ ...context, authorName: 'Ben Reyes', body: 'Try again.', attachmentCount: 2 }), '[#123456] New reply: Login fails'],
      ['resolved', () => service.sendTicketResolvedEmail({ ...context, reopenWindowDays: 14 }), '[#123456] Resolved: Login fails'],
    ];
    const sent = () => (mockSend.mock.calls as [[{ subject: string; html: string; text: string; to: string }]])[0][0];

    it.each(sends)('%s: sends branded HTML and a plain-text version with the tracking link', async (_name, send, subject) => {
      await expect(send()).resolves.toEqual({ sent: true });
      const email = sent();
      expect(email).toMatchObject({ to: 'ana@example.com', subject });
      expect(email.html).toContain('#0B4EA2');
      expect(email.html).toContain('DM Sans');
      expect(email.html).not.toMatch(/box-shadow|gradient/);
      for (const body of [email.html, email.text]) {
        expect(body).toContain('#123456');
        expect(body).toContain(context.trackingUrl);
      }
      expect(email.text).not.toMatch(/<[a-z]/);
    });

    it.each(sends)('%s: reports instead of throwing when mail is off or failing', async (_name, send) => {
      mockSend.mockRejectedValueOnce(new Error('network error'));
      await expect(send()).resolves.toEqual({ sent: false, error: 'network error' });
      mockSend.mockResolvedValueOnce({ data: null, error: { message: 'bad key' } });
      await expect(send()).resolves.toEqual({ sent: false, error: 'bad key' });
      mockSend.mockClear();
      mockEnv.MAIL_FROM = undefined;
      await expect(send()).resolves.toEqual({ sent: false, error: 'MAIL_FROM is not configured' });
      mockEnv.RESEND_API_KEY = undefined;
      await expect(send()).resolves.toEqual({ sent: false, error: 'Resend is not configured' });
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('escapes text written by clients and staff, and keeps subjects on one line', async () => {
      await service.sendTicketReplyEmail({
        ...context, title: 'a\r\nBcc: x@example.com', requesterName: '<b>Ana</b>', authorName: 'Ben', body: '<script>alert(1)</script>\nline two', attachmentCount: 0,
      });
      const { html, subject } = sent();
      expect(html).not.toMatch(/<script>|<b>Ana/);
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;<br>line two');
      expect(subject).not.toMatch(/[\r\n]/);
    });

    it('tells the client how long they can reopen a resolved ticket', async () => {
      await service.sendTicketResolvedEmail({ ...context, reopenWindowDays: 14 });
      expect(sent().text).toContain('within 14 days');
    });
  });
});
