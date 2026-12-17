import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ORG_ADMIN_ROLES } from '../../common/constants/org-roles.constants';
import { PrismaService } from '../../core/database/prisma.service';
import { buildPaginationMeta } from '../../common/responses/paginated-api.response';
import { NotificationEvents } from './notification-events';
import { CreateNotification, ExternalTicketNotificationType, NOTIFICATION_TYPES, NotificationType } from './notification.types';
import { ListNotificationsDTO } from './dto/list-notifications.dto';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  constructor(private readonly prisma: PrismaService, private readonly events: NotificationEvents) {}

  /** Call after the business transaction commits. This boundary never throws. */
  async create(input: CreateNotification) {
    try {
      if (input.recipientUserId === input.actorUserId) return null;
      if (!input.link.startsWith('/') || input.link.startsWith('//')) return null;
      const membership = await this.prisma.member.findUnique({ where: { organizationId_userId: { organizationId: input.organizationId, userId: input.recipientUserId } }, select: { id: true } });
      if (!membership) return null;
      const notification = await this.prisma.notification.create({ data: input });
      this.events.emit(input.recipientUserId, 'notification:new', notification);
      await this.publishCount(input.recipientUserId);
      return notification;
    } catch { this.logger.warn('Notification creation or delivery failed after the action committed.'); return null; }
  }

  async createMany(inputs: CreateNotification[]) {
    const unique = new Map(inputs.map(input => [`${input.recipientUserId}:${input.type}:${input.entityId}`, input]));
    return Promise.all([...unique.values()].map(input => this.create(input)));
  }

  private identity(userId: string) { if (!userId) throw new ForbiddenException('Sign in to continue.'); }

  async list(userId: string, query: ListNotificationsDTO) {
    this.identity(userId);
    const where = { recipientUserId: userId, ...(query.unreadOnly ? { readAt: null } : {}) };
    const [data, total] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.limit, take: query.limit }),
      this.prisma.notification.count({ where }),
    ]);
    return { data, meta: buildPaginationMeta(total, query.page, query.limit) };
  }

  async unreadCount(userId: string) {
    this.identity(userId);
    return this.prisma.notification.count({ where: { recipientUserId: userId, readAt: null } });
  }

  async publishCount(userId: string) {
    try { this.events.emit(userId, 'notification:unread-count', { count: await this.unreadCount(userId) }); }
    catch { this.logger.warn('Notification unread-count delivery failed.'); }
  }

  async read(userId: string, id: string) {
    this.identity(userId);
    const notification = await this.prisma.notification.findFirst({ where: { id, recipientUserId: userId } });
    if (!notification) throw new NotFoundException('Notification not found.');
    await this.prisma.notification.updateMany({ where: { id, recipientUserId: userId, readAt: null }, data: { readAt: new Date() } });
    // Both emissions go to every tab belonging to this user, after the write commits.
    this.events.emit(userId, 'notification:read', { id });
    await this.publishCount(userId);
    return { id };
  }

  async readAll(userId: string) {
    this.identity(userId);
    await this.prisma.notification.updateMany({ where: { recipientUserId: userId, readAt: null }, data: { readAt: new Date() } });
    this.events.emit(userId, 'notification:read-all', {});
    await this.publishCount(userId);
    return { count: await this.unreadCount(userId) };
  }

  /**
   * Resolve recipients after commit; reporter is createdById, with the original CREATED activity as a legacy fallback.
   * `excludeUserIds` skips people who get a more specific notification for the same action (e.g. a mention).
   */
  async ticketEvent(ticketId: string, organizationId: string, actorUserId: string | undefined, type: NotificationType, newAssigneeIds?: string[], excludeUserIds: readonly string[] = []) {
    try {
      const ticket = await this.prisma.tickets.findFirst({ where: { id: ticketId, organizationId }, include: { assignees: { include: { member: true } } } });
      if (!ticket) return;
      const reporter = type === NOTIFICATION_TYPES.ticketAssigned ? null : ticket.createdById ? { actor: { userId: ticket.createdById } } : await this.prisma.ticketActivity.findFirst({ where: { ticketId, type: 'CREATED' }, orderBy: { createdAt: 'asc' }, select: { actor: { select: { userId: true } } } });
      const recipients = type === NOTIFICATION_TYPES.ticketAssigned
        ? ticket.assignees.filter(row => newAssigneeIds?.includes(row.memberId)).map(row => row.member.userId)
        : [...ticket.assignees.map(row => row.member.userId), ...(reporter?.actor?.userId ? [reporter.actor.userId] : [])];
      const title = type === NOTIFICATION_TYPES.ticketAssigned ? 'Ticket assigned to you' : type === NOTIFICATION_TYPES.ticketComment ? 'New ticket comment' : 'Ticket status changed';
      const excluded = new Set(excludeUserIds);
      await this.createMany(recipients.filter(recipientUserId => !excluded.has(recipientUserId)).map(recipientUserId => ({ organizationId, recipientUserId, actorUserId, type, title, body: ticket.title, link: `/tickets/${ticketId}`, entityType: 'ticket', entityId: ticketId })));
    } catch { this.logger.warn('Ticket notification failed after the action committed.'); }
  }

  /**
   * Tell each mentioned person, after the comment commits. The caller passes only people
   * who can open the ticket; `create` skips the author, so mentioning yourself sends nothing.
   */
  async ticketMention(ticketId: string, organizationId: string, actorUserId: string | undefined, recipientUserIds: readonly string[], commentText: string) {
    try {
      if (!recipientUserIds.length) return;
      const [ticket, actor] = await Promise.all([
        this.prisma.tickets.findFirst({ where: { id: ticketId, organizationId }, select: { title: true, ticketNumber: true } }),
        actorUserId ? this.prisma.user.findUnique({ where: { id: actorUserId }, select: { name: true, email: true } }) : null,
      ]);
      if (!ticket) return;
      const title = truncate(`${actor?.name || actor?.email || 'Someone'} mentioned you on #${ticket.ticketNumber}`, NOTIFICATION_TITLE_MAX_LENGTH);
      const body = truncate(`${ticket.title}: ${commentText.replace(/\s+/g, ' ').trim()}`, MENTION_BODY_MAX_LENGTH);
      await this.createMany(recipientUserIds.map(recipientUserId => ({
        organizationId, recipientUserId, actorUserId, type: NOTIFICATION_TYPES.ticketMention, title, body,
        link: `/tickets/${ticketId}`, entityType: 'ticket', entityId: ticketId,
      })));
    } catch { this.logger.warn('Mention notification failed after the comment committed.'); }
  }

  /**
   * Tell staff what a client did from the public pages, after it commits.
   * A reply goes to the assignees, a new ticket to the desk (the team's leads plus the
   * organization's owners and admins), and a reopened one to both. With nobody assigned,
   * a reply goes to the desk too, so it is never missed.
   */
  async externalTicketEvent(ticketId: string, organizationId: string, type: ExternalTicketNotificationType) {
    try {
      const ticket = await this.prisma.tickets.findFirst({
        where: { id: ticketId, organizationId },
        select: {
          title: true, ticketNumber: true, teamId: true, requesterName: true,
          assignees: { select: { member: { select: { userId: true } } } },
        },
      });
      if (!ticket) return;
      const assignees = ticket.assignees.map(({ member }) => member.userId);
      const isReplyToAssignees = type === NOTIFICATION_TYPES.externalTicketReplied && assignees.length > 0;
      const recipients = isReplyToAssignees ? assignees : [...assignees, ...(await this.supportDesk(organizationId, ticket.teamId))];
      const title = truncate(`${ticket.requesterName ?? 'A client'} ${EXTERNAL_TICKET_ACTIONS[type]} #${ticket.ticketNumber}`, NOTIFICATION_TITLE_MAX_LENGTH);
      await this.createMany(recipients.map(recipientUserId => ({
        organizationId, recipientUserId, type, title, body: ticket.title,
        link: `/tickets/${ticketId}`, entityType: 'ticket', entityId: ticketId,
      })));
    } catch { this.logger.warn('Client ticket notification failed after the action committed.'); }
  }

  /** User ids of the team's leads (when there is a team) and the organization's owners and admins. */
  private async supportDesk(organizationId: string, teamId: string | null): Promise<string[]> {
    const [leads, admins] = await Promise.all([
      teamId
        ? this.prisma.teamMember.findMany({ where: { teamId, isLead: true, team: { organizationId } }, select: { userId: true } })
        : [],
      this.prisma.member.findMany({ where: { organizationId, role: { in: [...ORG_ADMIN_ROLES] } }, select: { userId: true } }),
    ]);
    return [...leads, ...admins].map(({ userId }) => userId);
  }
}

const EXTERNAL_TICKET_ACTIONS: Record<ExternalTicketNotificationType, string> = {
  [NOTIFICATION_TYPES.externalTicketCreated]: 'submitted',
  [NOTIFICATION_TYPES.externalTicketReplied]: 'replied on',
  [NOTIFICATION_TYPES.externalTicketReopened]: 'reopened',
};

/** The notifications.title column is VARCHAR(200). */
const NOTIFICATION_TITLE_MAX_LENGTH = 200;
/** Enough of the comment to read in the inbox without opening the ticket. */
const MENTION_BODY_MAX_LENGTH = 280;

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}
