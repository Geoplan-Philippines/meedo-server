import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OrganizationStatus, Prisma, TicketActivityType, TicketCommentVisibility, TicketSource, TicketStatusCategory } from '@prisma/client';

import { PrismaService } from '../../../core/database/prisma.service';
import { CloudinaryService } from '../../../shared/cloudinary/cloudinary.service';
import { clientDisplayName, projectDisplayName } from '../../maintenance/projects/utils/display-name';
import { ExternalTicketNotificationType, NOTIFICATION_TYPES } from '../../notifications/notification.types';
import { NotificationsService } from '../../notifications/notifications.service';
import { TicketActivityService } from '../activity/ticket-activity.service';
import {
  assertOwnAttachments,
  externalAttachmentFolder,
  toAttachmentsJson,
  uploadTicketAttachment,
  type TicketAttachmentResult,
} from '../attachments/ticket-attachment';
import { isPublicToken } from '../external/client-links';
import { REOPEN_WINDOW_DAYS, clientTicketState } from '../external/client-ticket-state';
import { mentionsToPlainText } from '../mentions/comment-mentions';
import { findDefaultOpenStatusId } from '../utils/ticket-creation';
import { ReopenTrackedTicketDTO } from './dto/reopen-tracked-ticket.dto';
import { ReplyToTrackedTicketDTO } from './dto/reply-to-tracked-ticket.dto';

export interface PublicTicketComment {
  id: string;
  body: string;
  attachments: TicketAttachmentResult[];
  createdAt: Date;
  authorType: 'client' | 'staff';
  /** A staff member's display name, or the organization's name when there is none. */
  authorName: string;
}

/** Everything the public tracking page may know about a ticket. Add a field only if a client may read it. */
export interface PublicTrackedTicket {
  organization: { name: string; logo: string | null };
  ticketNumber: number;
  title: string;
  description: string | null;
  projectName: string | null;
  clientName: string | null;
  requesterName: string | null;
  status: { name: string; color: string | null; category: TicketStatusCategory } | null;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
  canReply: boolean;
  canReopen: boolean;
  reopenWindowEndsAt: Date | null;
  comments: PublicTicketComment[];
}

/** Loads only what the page shows, so internal fields never leave the database. */
const PUBLIC_COMMENT_SELECT = {
  id: true,
  body: true,
  attachments: true,
  createdAt: true,
  externalAuthorName: true,
  author: { select: { user: { select: { name: true } } } },
} satisfies Prisma.TicketCommentSelect;

const PUBLIC_TICKET_SELECT = {
  ticketNumber: true,
  title: true,
  description: true,
  requesterName: true,
  createdAt: true,
  updatedAt: true,
  resolvedAt: true,
  organization: { select: { name: true, logo: true } },
  client: { select: { customerName: true, displayName: true } },
  project: { select: { displayName: true, quoteSubject: true, workOrderNumber: true } },
  ticketStatus: { select: { name: true, color: true, category: true } },
  comments: {
    where: { visibility: TicketCommentVisibility.PUBLIC },
    select: PUBLIC_COMMENT_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.TicketsSelect;

/** What the client's own actions need; never returned. */
const ACTION_TICKET_SELECT = {
  id: true,
  organizationId: true,
  organization: { select: { name: true } },
  requesterName: true,
  requesterEmail: true,
  resolvedAt: true,
  ticketStatusId: true,
  ticketStatus: { select: { category: true } },
} satisfies Prisma.TicketsSelect;

type PublicCommentRow = Prisma.TicketCommentGetPayload<{ select: typeof PUBLIC_COMMENT_SELECT }>;
type ActionTicket = Prisma.TicketsGetPayload<{ select: typeof ACTION_TICKET_SELECT }>;

/** The anonymous tracking page of one client ticket. The token is the only credential. */
@Injectable()
export class PublicTrackingService {
  private readonly logger = new Logger(PublicTrackingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: TicketActivityService,
    private readonly notifications: NotificationsService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  async getTrackedTicket(token: string): Promise<PublicTrackedTicket> {
    const ticket = isPublicToken(token)
      ? await this.prisma.tickets.findFirst({ where: activeTrackingWhere(token), select: PUBLIC_TICKET_SELECT })
      : null;
    if (!ticket) throw trackingNotFound();

    const { canReply, canReopen, reopenWindowEndsAt } = clientTicketState(ticket.ticketStatus?.category, ticket.resolvedAt);
    return {
      organization: { name: ticket.organization.name, logo: ticket.organization.logo },
      ticketNumber: ticket.ticketNumber,
      title: ticket.title,
      description: ticket.description !== null ? mentionsToPlainText(ticket.description) : null,
      projectName: ticket.project && projectDisplayName(ticket.project),
      clientName: ticket.client && clientDisplayName(ticket.client),
      requesterName: ticket.requesterName,
      status: ticket.ticketStatus && {
        name: ticket.ticketStatus.name,
        color: ticket.ticketStatus.color,
        category: ticket.ticketStatus.category,
      },
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      resolvedAt: ticket.resolvedAt,
      canReply,
      canReopen,
      reopenWindowEndsAt,
      comments: ticket.comments.map((comment) => toPublicComment(comment, ticket.organization.name)),
    };
  }

  async uploadTrackingAttachment(token: string, file: Express.Multer.File): Promise<TicketAttachmentResult> {
    const ticket = await this.findActionTicket(token, this.prisma);
    assertCanReply(ticket);
    return uploadTicketAttachment(this.cloudinary, file, externalAttachmentFolder(ticket.organizationId));
  }

  async replyToTrackedTicket(token: string, body: ReplyToTrackedTicketDTO): Promise<PublicTicketComment> {
    const { ticket, comment } = await this.prisma.$transaction(async (tx) => {
      const ticket = await this.findActionTicket(token, tx);
      assertCanReply(ticket);
      const attachments = assertOwnAttachments(body.attachments, [externalAttachmentFolder(ticket.organizationId)]);
      const comment = await this.addClientComment(tx, ticket, body.body, attachments);
      await this.activity.record(tx, {
        ticketId: ticket.id,
        actorMemberId: null,
        type: TicketActivityType.CLIENT_REPLIED,
        meta: { commentId: comment.id },
      });
      return { ticket, comment };
    });
    await this.notifyStaff(ticket, NOTIFICATION_TYPES.externalTicketReplied);
    return toPublicComment(comment, ticket.organization.name);
  }

  async reopenTrackedTicket(token: string, body: ReopenTrackedTicketDTO): Promise<PublicTrackedTicket> {
    const ticket = await this.prisma.$transaction(async (tx) => {
      const ticket = await this.findActionTicket(token, tx);
      assertCanReopen(ticket);
      const ticketStatusId = await findDefaultOpenStatusId(tx, ticket.organizationId);
      // Matching the status read above lets only one of two simultaneous requests reopen the ticket.
      const { count } = await tx.tickets.updateMany({
        where: { id: ticket.id, ticketStatusId: ticket.ticketStatusId },
        data: { ticketStatusId, resolvedAt: null },
      });
      if (!count) throw new BadRequestException('This request was just updated. Refresh the page to see its status.');

      const comment = body.reason ? await this.addClientComment(tx, ticket, body.reason, []) : null;
      await this.activity.record(tx, {
        ticketId: ticket.id,
        actorMemberId: null,
        type: TicketActivityType.CLIENT_REOPENED,
        meta: comment ? { commentId: comment.id } : undefined,
      });
      await this.activity.record(tx, {
        ticketId: ticket.id,
        actorMemberId: null,
        type: TicketActivityType.STATUS_CHANGED,
        meta: { from: ticket.ticketStatusId, to: ticketStatusId },
      });
      return ticket;
    });
    await this.notifyStaff(ticket, NOTIFICATION_TYPES.externalTicketReopened);
    return this.getTrackedTicket(token);
  }

  private async findActionTicket(token: string, client: Pick<Prisma.TransactionClient, 'tickets'>): Promise<ActionTicket> {
    const ticket = isPublicToken(token)
      ? await client.tickets.findFirst({ where: activeTrackingWhere(token), select: ACTION_TICKET_SELECT })
      : null;
    if (!ticket) throw trackingNotFound();
    return ticket;
  }

  private addClientComment(
    tx: Prisma.TransactionClient,
    ticket: ActionTicket,
    body: string,
    attachments: TicketAttachmentResult[],
  ): Promise<PublicCommentRow> {
    return tx.ticketComment.create({
      data: {
        ticketId: ticket.id,
        // A typed "@[Name](id)" is plain text here: a client can't mention staff.
        body: mentionsToPlainText(body),
        visibility: TicketCommentVisibility.PUBLIC,
        authorMemberId: null,
        externalAuthorName: ticket.requesterName ?? 'Client',
        externalAuthorEmail: ticket.requesterEmail,
        attachments: toAttachmentsJson(attachments),
      },
      select: PUBLIC_COMMENT_SELECT,
    });
  }

  private async notifyStaff(ticket: ActionTicket, type: ExternalTicketNotificationType): Promise<void> {
    try { await this.notifications.externalTicketEvent(ticket.id, ticket.organizationId, type); }
    catch { this.logger.warn('Client ticket notification failed after commit.'); }
  }
}

function activeTrackingWhere(token: string): Prisma.TicketsWhereInput {
  return {
    trackingToken: token,
    source: TicketSource.EXTERNAL,
    trackingRevokedAt: null,
    isArchived: false,
    organization: { status: OrganizationStatus.ACTIVE },
  };
}

function trackingNotFound(): NotFoundException {
  return new NotFoundException('This tracking link is invalid or no longer active.');
}

function assertCanReply(ticket: ActionTicket): void {
  const state = clientTicketState(ticket.ticketStatus?.category, ticket.resolvedAt);
  if (state.canReply) return;
  throw new BadRequestException(
    state.canReopen
      ? 'This request is resolved. Reopen it to reply.'
      : 'This request is closed. Submit a new request if you still need help.',
  );
}

function assertCanReopen(ticket: ActionTicket): void {
  const state = clientTicketState(ticket.ticketStatus?.category, ticket.resolvedAt);
  if (state.canReopen) return;
  if (!state.isClosed) throw new BadRequestException('This request is already open.');
  throw new BadRequestException(
    ticket.ticketStatus?.category === TicketStatusCategory.COMPLETED
      ? `Requests can be reopened within ${REOPEN_WINDOW_DAYS} days of being resolved. Submit a new request instead.`
      : 'This request was canceled, so it can\'t be reopened. Submit a new request instead.',
  );
}

function toPublicComment(comment: PublicCommentRow, organizationName: string): PublicTicketComment {
  const isStaff = comment.externalAuthorName === null;
  return {
    id: comment.id,
    body: mentionsToPlainText(comment.body),
    attachments: (comment.attachments as unknown as TicketAttachmentResult[] | null) ?? [],
    createdAt: comment.createdAt,
    authorType: isStaff ? 'staff' : 'client',
    authorName: comment.externalAuthorName ?? (comment.author?.user.name || organizationName),
  };
}
