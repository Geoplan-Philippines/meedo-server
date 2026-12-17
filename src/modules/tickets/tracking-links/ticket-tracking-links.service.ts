import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { TicketSource } from '@prisma/client';

import { PrismaService } from '../../../core/database/prisma.service';
import type { MailResult } from '../../../core/mail/mail.service';
import { TicketDepartmentAccessService } from '../access/ticket-department-access.service';
import { activeTrackingUrl, generatePublicToken } from '../external/client-links';
import { TicketClientMailService } from '../external/ticket-client-mail.service';

/** A client ticket's public link. `trackingUrl` is null while the link is revoked. */
export interface TicketTrackingLink {
  trackingToken: string | null;
  trackingRevokedAt: Date | null;
  trackingUrl: string | null;
}

const TRACKING_LINK_SELECT = { trackingToken: true, trackingRevokedAt: true } as const;

/** Staff controls for the link a client uses to follow their ticket. */
@Injectable()
export class TicketTrackingLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TicketDepartmentAccessService,
    private readonly clientMail: TicketClientMailService,
  ) {}

  /** Issues a new link and reactivates a revoked one. The old URL stops working at once. */
  async rotateTrackingLink(ticketId: string, organizationId: string, userId: string | undefined): Promise<TicketTrackingLink> {
    await this.assertEditable(ticketId, organizationId, userId);
    return this.updateLink(ticketId, { trackingToken: generatePublicToken(), trackingRevokedAt: null });
  }

  /** Closes public access to the ticket until a new link is issued. */
  async revokeTrackingLink(ticketId: string, organizationId: string, userId: string | undefined): Promise<TicketTrackingLink> {
    await this.assertEditable(ticketId, organizationId, userId);
    return this.updateLink(ticketId, { trackingRevokedAt: new Date() });
  }

  async resendTrackingLink(ticketId: string, organizationId: string, userId: string | undefined): Promise<MailResult> {
    const ticket = await this.assertEditable(ticketId, organizationId, userId);
    if (!ticket.trackingToken || ticket.trackingRevokedAt) {
      throw new BadRequestException('This tracking link is revoked. Create a new link first.');
    }
    return this.clientMail.sendTicketReceived(ticketId);
  }

  /** Same rule as editing the ticket: admins, and members on tickets they created. */
  private async assertEditable(ticketId: string, organizationId: string, userId: string | undefined) {
    const scope = await this.access.resolve(organizationId, userId);
    const ticket = await this.prisma.tickets.findFirst({
      where: this.access.where(scope, { id: ticketId }),
      select: { source: true, createdById: true, ...TRACKING_LINK_SELECT },
    });
    if (!ticket) throw new NotFoundException('Ticket not found in this organization.');
    if (!scope.isAdmin && ticket.createdById !== scope.userId) {
      throw new ForbiddenException('Members can manage the tracking link only on tickets they created.');
    }
    if (ticket.source !== TicketSource.EXTERNAL) {
      throw new BadRequestException('Only client tickets have a tracking link.');
    }
    return ticket;
  }

  private async updateLink(
    ticketId: string,
    data: { trackingToken?: string; trackingRevokedAt: Date | null },
  ): Promise<TicketTrackingLink> {
    const link = await this.prisma.tickets.update({ where: { id: ticketId }, data, select: TRACKING_LINK_SELECT });
    return { ...link, trackingUrl: activeTrackingUrl(link) };
  }
}
