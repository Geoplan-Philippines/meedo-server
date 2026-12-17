import { Injectable, Logger } from '@nestjs/common';
import { Resend } from 'resend';
import { env } from '../config/env.config';
import {
  buildTicketReceivedEmail,
  buildTicketReplyEmail,
  buildTicketResolvedEmail,
  type EmailContent,
  type TicketEmailContext,
  type TicketReplyEmailOptions,
  type TicketResolvedEmailOptions,
} from './ticket-email.templates';

export interface SendInvitationEmailOptions {
  to: string;
  inviterName: string;
  organizationName: string;
  role: string;
  acceptUrl: string;
  expiresAt: Date;
}

export interface MailResult {
  sent: boolean;
  error?: string;
}

function formatDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'Asia/Manila',
  });
}

function buildHtml(opts: SendInvitationEmailOptions): string {
  const expiry = formatDate(opts.expiresAt);
  const role = opts.role.charAt(0).toUpperCase() + opts.role.slice(1);
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>You've been invited to ${opts.organizationName}</title></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:'Segoe UI',Arial,sans-serif;color:#1a1a2e;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f5;padding:40px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:520px;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
        <tr><td style="background:#2563eb;padding:28px 32px;">
          <p style="margin:0;font-size:22px;font-weight:700;color:#ffffff;letter-spacing:-0.3px;">Meedo</p>
        </td></tr>
        <tr><td style="padding:32px;">
          <h1 style="margin:0 0 8px;font-size:20px;font-weight:700;color:#111827;">You've been invited</h1>
          <p style="margin:0 0 24px;font-size:15px;color:#4b5563;line-height:1.6;">
            <strong style="color:#111827;">${opts.inviterName}</strong> has invited you to join
            <strong style="color:#111827;">${opts.organizationName}</strong> as a
            <strong style="color:#111827;">${role}</strong>.
          </p>
          <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
            <tr><td style="background:#2563eb;border-radius:8px;">
              <a href="${opts.acceptUrl}" target="_blank"
                 style="display:inline-block;padding:12px 28px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">
                Accept invitation
              </a>
            </td></tr>
          </table>
          <p style="margin:0 0 8px;font-size:13px;color:#6b7280;">
            Or copy this link into your browser:
          </p>
          <p style="margin:0 0 24px;font-size:12px;color:#2563eb;word-break:break-all;">${opts.acceptUrl}</p>
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:0 0 20px;">
          <p style="margin:0;font-size:13px;color:#9ca3af;">
            This invitation expires on <strong style="color:#6b7280;">${expiry}</strong>.
            If you weren't expecting this, you can ignore it.
          </p>
        </td></tr>
        <tr><td style="background:#f9fafb;padding:16px 32px;border-top:1px solid #e5e7eb;">
          <p style="margin:0;font-size:12px;color:#9ca3af;text-align:center;">
            &copy; Meedo, Geoplan Philippines
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function buildText(opts: SendInvitationEmailOptions): string {
  const expiry = formatDate(opts.expiresAt);
  const role = opts.role.charAt(0).toUpperCase() + opts.role.slice(1);
  return [
    `You've been invited to ${opts.organizationName}`,
    '',
    `${opts.inviterName} has invited you to join ${opts.organizationName} as a ${role}.`,
    '',
    `Accept your invitation:`,
    opts.acceptUrl,
    '',
    `This invitation expires on ${expiry}.`,
    '',
    'If you were not expecting this invitation, ignore this email.',
    '',
    'Meedo, Geoplan Philippines',
  ].join('\n');
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  async sendInvitationEmail(opts: SendInvitationEmailOptions): Promise<MailResult> {
    if (!env.RESEND_API_KEY) {
      return { sent: false, error: 'Resend is not configured' };
    }
    if (!env.MAIL_FROM) {
      return { sent: false, error: 'MAIL_FROM is not configured' };
    }

    const resend = new Resend(env.RESEND_API_KEY);
    const role = opts.role.charAt(0).toUpperCase() + opts.role.slice(1);

    try {
      let result: Awaited<ReturnType<typeof resend.emails.send>>;

      if (env.RESEND_INVITE_TEMPLATE_ID) {
        result = await (resend.emails.send as (p: unknown) => ReturnType<typeof resend.emails.send>)({
          from: env.MAIL_FROM,
          to: opts.to,
          template: {
            id: env.RESEND_INVITE_TEMPLATE_ID,
            variables: {
              inviterName: opts.inviterName,
              organizationName: opts.organizationName,
              role,
              acceptUrl: opts.acceptUrl,
              expiresAt: formatDate(opts.expiresAt),
              recipientEmail: opts.to,
            },
          },
        });
      } else {
        result = await resend.emails.send({
          from: env.MAIL_FROM,
          to: opts.to,
          subject: `You've been invited to join ${opts.organizationName} on Meedo`,
          html: buildHtml(opts),
          text: buildText(opts),
        });
      }

      const { error } = result;
      if (error) {
        this.logger.warn(`Invitation email to ${opts.to} failed: ${error.message}`);
        return { sent: false, error: error.message };
      }

      return { sent: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      this.logger.warn(`Invitation email to ${opts.to} threw: ${message}`);
      return { sent: false, error: message };
    }
  }

  /** Tells a client their request was filed, with the link to follow it. Never throws. */
  async sendTicketReceivedEmail(opts: TicketEmailContext): Promise<MailResult> {
    return this.sendTicketEmail(opts, buildTicketReceivedEmail(opts));
  }

  /** Tells a client that staff replied publicly on their ticket. Never throws. */
  async sendTicketReplyEmail(opts: TicketReplyEmailOptions): Promise<MailResult> {
    return this.sendTicketEmail(opts, buildTicketReplyEmail(opts));
  }

  /** Tells a client their ticket is resolved and how long they can reopen it. Never throws. */
  async sendTicketResolvedEmail(opts: TicketResolvedEmailOptions): Promise<MailResult> {
    return this.sendTicketEmail(opts, buildTicketResolvedEmail(opts));
  }

  private async sendTicketEmail(context: TicketEmailContext, content: EmailContent): Promise<MailResult> {
    if (!env.RESEND_API_KEY) {
      return { sent: false, error: 'Resend is not configured' };
    }
    if (!env.MAIL_FROM) {
      return { sent: false, error: 'MAIL_FROM is not configured' };
    }

    try {
      const { error } = await new Resend(env.RESEND_API_KEY).emails.send({
        from: env.MAIL_FROM,
        to: context.to,
        ...content,
      });
      if (!error) return { sent: true };
      this.logger.warn(`Client email for ticket #${context.ticketNumber} failed: ${error.message}`);
      return { sent: false, error: error.message };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      this.logger.warn(`Client email for ticket #${context.ticketNumber} threw: ${message}`);
      return { sent: false, error: message };
    }
  }
}
