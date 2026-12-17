import { Injectable, Logger } from '@nestjs/common';
import { TicketSource } from '@prisma/client';

import { env } from '../../../core/config/env.config';
import { PrismaService } from '../../../core/database/prisma.service';
import { MailResult, MailService } from '../../../core/mail/mail.service';
import type { TicketEmailContext } from '../../../core/mail/ticket-email.templates';
import { trackingUrl } from './client-links';
import { REOPEN_WINDOW_DAYS } from './client-ticket-state';

/**
 * Emails the client who requested a ticket. Call after the business transaction
 * commits: these methods never throw, and send nothing for an INTERNAL ticket or
 * one whose tracking link is revoked.
 */
@Injectable()
export class TicketClientMailService {
  private readonly logger = new Logger(TicketClientMailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async sendTicketReceived(ticketId: string): Promise<MailResult> {
    return this.deliver(ticketId, (context) => this.mail.sendTicketReceivedEmail(context));
  }

  async sendTicketReply(
    ticketId: string,
    reply: { authorName: string | null | undefined; body: string; attachmentCount: number },
  ): Promise<MailResult> {
    return this.deliver(ticketId, (context) =>
      this.mail.sendTicketReplyEmail({
        ...context,
        authorName: reply.authorName || context.organizationName,
        body: reply.body,
        attachmentCount: reply.attachmentCount,
      }),
    );
  }

  async sendTicketResolved(ticketId: string): Promise<MailResult> {
    return this.deliver(ticketId, (context) =>
      this.mail.sendTicketResolvedEmail({ ...context, reopenWindowDays: REOPEN_WINDOW_DAYS }),
    );
  }

  private async deliver(ticketId: string, send: (context: TicketEmailContext) => Promise<MailResult>): Promise<MailResult> {
    try {
      const ticket = await this.prisma.tickets.findUnique({
        where: { id: ticketId },
        select: {
          ticketNumber: true,
          title: true,
          source: true,
          isArchived: true,
          requesterName: true,
          requesterEmail: true,
          trackingToken: true,
          trackingRevokedAt: true,
          organization: { select: { name: true } },
        },
      });
      if (ticket?.source !== TicketSource.EXTERNAL || !ticket.requesterEmail) {
        return { sent: false, error: 'This ticket has no client requester' };
      }
      if (!ticket.trackingToken || ticket.trackingRevokedAt || ticket.isArchived) {
        return { sent: false, error: 'This ticket has no active tracking link' };
      }
      // A relative link is useless in an inbox, so wait for a real origin (same rule as invitations).
      if (!env.CLIENT_URL) return { sent: false, error: 'CLIENT_URL is not configured' };

      return await send({
        to: ticket.requesterEmail,
        requesterName: ticket.requesterName ?? 'there',
        organizationName: ticket.organization.name,
        ticketNumber: ticket.ticketNumber,
        title: ticket.title,
        trackingUrl: trackingUrl(ticket.trackingToken),
      });
    } catch (error) {
      this.logger.warn(`Client email failed after commit: ${error instanceof Error ? error.message : 'Unknown error'}`);
      return { sent: false, error: 'The email could not be sent' };
    }
  }
}
