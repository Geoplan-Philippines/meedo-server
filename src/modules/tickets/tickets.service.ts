import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { NOTIFICATION_TYPES } from '../notifications/notification.types';
import { AuditAction, AuditModule, Prisma, TicketActivityType, TicketPriority, TicketSource, TicketStatusCategory } from '@prisma/client';
import { AuditLogLogger } from '../audit-log/audit-log.logger';

import { PrismaService } from '../../core/database/prisma.service';
import { PaginatedResponse, buildPaginationMeta } from 'src/common/responses/paginated-api.response';
import { CreateTicketDTO } from './dto/create-ticket.dto';
import { UpdateTicketDTO } from './dto/update-ticket.dto';
import { GetAllTicketsQueryDTO } from './dto/get-all-tickets-query.dto';
import { GetTicketFacetsQueryDTO } from './dto/get-ticket-facets-query.dto';
import { TicketActivityService } from './activity/ticket-activity.service';
import {
  TICKET_INCLUDE,
  TICKET_SORTABLE_FIELDS,
  TICKET_VIEW_CATEGORIES,
  TicketDetail,
  TicketFacets,
  TicketResponse,
  TicketSortField,
  TicketStats,
  TicketView,
  TicketWithRelations,
  serializeTicketDetail,
} from './constants/ticket.constants';
import { TicketDepartmentAccessService, TicketDepartmentScope } from './access/ticket-department-access.service';
import { assertProjectAssignable } from '../maintenance/projects/utils/assert-project-assignable';
import {
  createWithTicketNumber,
  organizationTitlePrefixes,
  prefixedTicketTitle,
  titleForNewTicket,
} from './utils/ticket-creation';
import { extractMentionIds } from './utils/ticket-mentions';
import { activeTrackingUrl, generatePublicToken } from './external/client-links';
import { TicketClientMailService } from './external/ticket-client-mail.service';
import {
  ACTIVE_SLA_POLICY_WHERE,
  SLA_POLICY_RULE_SELECT,
  SlaPolicyRule,
  SlaTicketFields,
  computeTicketSla,
} from '../sla/sla-state';

/** The columns only an EXTERNAL ticket fills. */
type ClientRequester = Pick<Prisma.TicketsCreateInput, 'source' | 'requesterName' | 'requesterEmail' | 'trackingToken'>;

/** What a loaded ticket needs to become a response. */
type TicketResponseFields = SlaTicketFields & {
  trackingToken: string | null;
  trackingRevokedAt: Date | null;
};

@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);
  constructor(
    private prisma: PrismaService,
    private activity: TicketActivityService,
    private access: TicketDepartmentAccessService,
    private notifications: NotificationsService,
    private clientMail: TicketClientMailService,
    private auditLogger: AuditLogLogger,
  ) {}

  async getAllTickets(
    query: GetAllTicketsQueryDTO,
    organizationId: string,
    userId?: string,
  ): Promise<PaginatedResponse<TicketResponse<TicketWithRelations>>> {
    const scope = await this.access.resolve(organizationId, userId);
    const { page, limit, ticketStatusId, priority, teamId, categoryId, assigneeId, projectId, source, search, includeArchived, view } = query;
    if (!scope.isAdmin) await this.assertMemberProject(projectId, organizationId, scope.userId);

    const orderBy = this.buildOrderBy(query.sortField, query.sortOrder);

    const where = this.access.where(scope, {
      organizationId,
      ...(includeArchived ? {} : { isArchived: false }),
      ...this.buildViewWhere(view),
      ...(query.noStatus ? { ticketStatusId: null } : ticketStatusId?.length ? { ticketStatusId: { in: ticketStatusId } } : {}),
      ...(priority?.length ? { priority: { in: priority } } : {}),
      ...this.buildScopeWhere({ teamId, categoryId, assigneeId, projectId, source }),
      ...this.buildSearchWhere(search),
    });

    const [tickets, total, policies] = await Promise.all([
      this.prisma.tickets.findMany({
        where,
        include: TICKET_INCLUDE,
        skip: (page - 1) * limit,
        take: limit,
        orderBy,
      }),
      this.prisma.tickets.count({ where }),
      this.loadSlaPolicies(organizationId),
    ]);

    return { data: this.toResponses(tickets, policies), meta: buildPaginationMeta(total, page, limit) };
  }

  async getTicketById(id: string, organizationId: string, userId?: string): Promise<TicketResponse<TicketDetail>> {
    const scope = await this.access.resolve(organizationId, userId);
    const [ticket, policies] = await Promise.all([
      this.prisma.tickets.findFirst({
        where: this.access.where(scope, { id }),
        include: this.access.detailInclude(scope),
      }),
      this.loadSlaPolicies(organizationId),
    ]);
    if (!ticket) {
      throw new NotFoundException('Ticket not found in this organization.');
    }
    return this.toResponses([serializeTicketDetail(ticket)], policies)[0];
  }

  async getTicketStats(organizationId: string, userId?: string): Promise<TicketStats> {
    const scope = await this.access.resolve(organizationId, userId);
    const baseWhere = this.access.where(scope, { isArchived: false });

    const [total, urgent, high, overdue] = await Promise.all([
      this.prisma.tickets.count({ where: baseWhere }),
      this.prisma.tickets.count({ where: { ...baseWhere, priority: TicketPriority.URGENT } }),
      this.prisma.tickets.count({ where: { ...baseWhere, priority: TicketPriority.HIGH } }),
      this.prisma.tickets.count({
        where: { ...baseWhere, resolvedAt: null, dueDate: { lt: new Date() } },
      }),
    ]);

    return { total, urgent, high, overdue };
  }

  async getFacets(query: GetTicketFacetsQueryDTO, organizationId: string, userId?: string): Promise<TicketFacets> {
    const scope = await this.access.resolve(organizationId, userId);
    const { search, includeArchived, view, teamId, categoryId, assigneeId, projectId, source } = query;
    if (!scope.isAdmin) await this.assertMemberProject(projectId, organizationId, scope.userId);

    // Context shared by every count: org + archived scope + the active search and
    // scope filters (team/category/assignee/project/source), so badge counts match the list.
    // Optional board priority selections scope status totals below; priority
    // option counts themselves continue to omit the priority selection.
    const contextWhere = this.access.where(scope, {
      organizationId,
      ...(includeArchived ? {} : { isArchived: false }),
      ...this.buildScopeWhere({ teamId, categoryId, assigneeId, projectId, source }),
      ...this.buildSearchWhere(search),
    });

    // Status/priority badges reflect the current view, so they match the list.
    const viewWhere: Prisma.TicketsWhereInput = { ...contextWhere, ...this.buildViewWhere(view) };

    const [open, closed, all, statusGroups, priorityGroups] = await Promise.all([
      this.prisma.tickets.count({ where: { ...contextWhere, ...this.buildViewWhere('open') } }),
      this.prisma.tickets.count({ where: { ...contextWhere, ...this.buildViewWhere('closed') } }),
      this.prisma.tickets.count({ where: contextWhere }),
      this.prisma.tickets.groupBy({ by: ['ticketStatusId'], where: {
        ...viewWhere,
        ...(query.priority?.length ? { priority: { in: query.priority } } : {}),
      }, _count: { _all: true } }),
      this.prisma.tickets.groupBy({ by: ['priority'], where: viewWhere, _count: { _all: true } }),
    ]);

    return {
      views: { open, closed, all },
      noStatusCount: statusGroups.find((group) => group.ticketStatusId === null)?._count._all ?? 0,
      statuses: statusGroups
        .filter((group): group is typeof group & { ticketStatusId: string } => group.ticketStatusId !== null)
        .map((group) => ({ ticketStatusId: group.ticketStatusId, count: group._count._all })),
      priorities: priorityGroups.map((group) => ({ priority: group.priority, count: group._count._all })),
    };
  }

  async createTicket(
    data: CreateTicketDTO,
    organizationId: string,
    userId?: string,
  ): Promise<TicketResponse<TicketWithRelations>> {
    const scope = await this.access.resolve(organizationId, userId);
    if (scope.isAdmin || data.teamId) this.access.assertTeam(scope, data.teamId);
    if (!scope.isAdmin) {
      await this.assertMemberProject(data.projectId, organizationId, scope.userId);
      if (data.assigneeIds?.some(id => id !== scope.memberId)) throw new ForbiddenException('Members can assign their own tickets only to themselves.');
    }
    this.assertDueDateNotPast(data.dueDate);
    const { category, projectClientId, statusCategory } = await this.validateReferences(data, organizationId, null);
    const clientId = await this.resolveClientId(data.clientId, projectClientId, scope);
    const requester = data.source === TicketSource.EXTERNAL ? this.buildClientRequester(data, clientId) : undefined;
    // A prefixed category puts "[PREFIX] " in front; any other known prefix the title starts with is replaced, never stacked.
    const titlePrefix = category?.titlePrefix ?? null;
    const title = await titleForNewTicket(this.prisma, organizationId, data.title, titlePrefix);

    const uniqueAssigneeIds = data.assigneeIds?.length ? [...new Set(data.assigneeIds)] : scope.isAdmin ? [] : [scope.memberId];
    const actorMemberId = scope.memberId;

    // Create the ticket and its CREATED activity atomically so the audit
    // trail can never start without the opening event (and a failed activity
    // insert rolls back the orphan ticket instead of leaving it behind).
    const ticket = await createWithTicketNumber((ticketNumber) => this.prisma.$transaction(async (tx) => {
      const created = await tx.tickets.create({
        data: {
          ticketNumber,
          title,
          appliedTitlePrefix: titlePrefix,
          description: data.description,
          priority: data.priority,
          dueDate: data.dueDate,
          ...requester,
          // First response = first assignment to an employee. A client's ticket waits for a public reply instead.
          firstRespondedAt: !requester && uniqueAssigneeIds.length > 0 ? new Date() : undefined,
          resolvedAt:
            statusCategory === TicketStatusCategory.COMPLETED || statusCategory === TicketStatusCategory.CANCELED
              ? new Date()
              : undefined,
          organization: { connect: { id: organizationId } },
          createdBy: { connect: { id: scope.userId } },
          ticketStatus: data.ticketStatusId ? { connect: { id: data.ticketStatusId } } : undefined,
          category: data.categoryId ? { connect: { id: data.categoryId } } : undefined,
          project: data.projectId ? { connect: { id: data.projectId } } : undefined,
          client: clientId ? { connect: { id: clientId } } : undefined,
          team: data.teamId ? { connect: { id: data.teamId } } : undefined,
          assignees: uniqueAssigneeIds.length
            ? { createMany: { data: uniqueAssigneeIds.map((memberId) => ({ memberId })) } }
            : undefined,
        },
        include: TICKET_INCLUDE,
      });

      await this.activity.record(tx, {
        ticketId: created.id,
        actorMemberId,
        type: TicketActivityType.CREATED,
      });

      await this.auditLogger.log({
        organizationId,
        module: AuditModule.TICKETS,
        action: AuditAction.TICKET_CREATED,
        description: `Ticket #${created.ticketNumber} created: ${created.title}`,
        actorMemberId,
        entityType: 'ticket',
        entityId: created.id,
      }, tx);

      return created;
    }));

    await this.notify(ticket.id, organizationId, userId, NOTIFICATION_TYPES.ticketAssigned, uniqueAssigneeIds);
    if (requester && data.sendTrackingEmail !== false) await this.clientMail.sendTicketReceived(ticket.id);
    const mentionIds = extractMentionIds(data.description);
    if (mentionIds.length) {
      const mentionUserIds = await this.resolveMentionUserIds(mentionIds, organizationId);
      const descriptionPreview = (data.description ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      await this.notifications.ticketMention(ticket.id, organizationId, userId, mentionUserIds, descriptionPreview);
    }
    return this.toResponses([ticket], await this.loadSlaPolicies(organizationId))[0];
  }

  async updateTicket(
    id: string,
    data: UpdateTicketDTO,
    organizationId: string,
    userId?: string,
  ): Promise<TicketResponse<TicketDetail>> {
    let newAssigneeIds: string[] = [];
    let statusChanged = false;
    let becameCompleted = false;
    let existingDescription: string | null = null;
    const updated = await this.prisma.$transaction(async (tx) => {
      const scope = await this.access.resolve(organizationId, userId, tx);
      const existing = await tx.tickets.findFirst({
        where: this.access.where(scope, { id }),
        select: {
          id: true,
          teamId: true,
          createdById: true,
          ticketStatusId: true,
          resolvedAt: true,
          firstRespondedAt: true,
          priority: true,
          dueDate: true,
          projectId: true,
          clientId: true,
          source: true,
          isArchived: true,
          ticketStatus: { select: { category: true } },
          title: true,
          ticketNumber: true,
          categoryId: true,
          appliedTitlePrefix: true,
          category: { select: { titlePrefix: true } },
          assignees: { select: { memberId: true } },
          description: true,
        },
      });
      if (!existing) {
        throw new NotFoundException('Ticket not found in this organization.');
      }
      existingDescription = existing.description;
      if (!scope.isAdmin) {
        if (existing.createdById !== scope.userId) throw new ForbiddenException('Members can edit only tickets they created.');
        if (data.projectId !== undefined) {
          // Knowing a ticket's project name does not permit changing or clearing its link.
          await this.assertMemberProject(existing.projectId, organizationId, scope.userId);
          if (data.projectId !== existing.projectId) await this.assertMemberProject(data.projectId, organizationId, scope.userId);
        }
        if (data.assigneeIds?.some(memberId => memberId !== scope.memberId)) throw new ForbiddenException('Members can assign their own tickets only to themselves.');
      }
      if (scope.isAdmin || existing.teamId || (data.teamId !== undefined && data.teamId !== existing.teamId)) this.access.assertTeam(scope, data.teamId !== undefined ? data.teamId : existing.teamId);

      this.assertDueDateNotPastOnChange(data.dueDate, existing.dueDate);
      const { category, projectClientId } = await this.validateReferences(data, organizationId, existing.projectId);
      const isExternal = existing.source === TicketSource.EXTERNAL;
      // The ticket follows its project's client. Without one, a client's own ticket keeps the client it came from.
      const movedClient = data.projectId !== undefined && data.projectId !== existing.projectId
        ? { clientId: projectClientId ?? (isExternal ? existing.clientId : null) }
        : {};
      const retitled = data.categoryId !== undefined && data.categoryId !== existing.categoryId
        ? await this.retitleForCategory(tx, organizationId, existing, data.title ?? existing.title, category?.titlePrefix ?? null)
        : {};

      const { assigneeIds, relatedTicketIds, ...ticketData } = data;
      if (relatedTicketIds !== undefined) {
        await this.validateRelatedTickets(id, relatedTicketIds, scope, tx);
      }

      const actorMemberId = scope.memberId;
      // First response = first assignment to an employee; later reassignments keep it. On a
      // client's ticket only a public staff reply counts, so assignment never stamps it. Only a
      // save that actually adds an assignee counts, so re-sending an unchanged list on an
      // older ticket (assigned before this was tracked) doesn't stamp it with "now".
      const currentAssigneeIds = new Set(existing.assignees.map((assignee) => assignee.memberId));
      newAssigneeIds = [...new Set(data.assigneeIds ?? [])].filter(memberId => !currentAssigneeIds.has(memberId));
      statusChanged = data.ticketStatusId !== undefined && data.ticketStatusId !== existing.ticketStatusId;
      const addsAssignee = assigneeIds?.some((memberId) => !currentAssigneeIds.has(memberId)) ?? false;
      const firstRespondedAt = !isExternal && !existing.firstRespondedAt && addsAssignee ? new Date() : undefined;
      // Only a status transition maintains resolution time; ordinary edits and
      // terminal-to-terminal moves preserve the original timestamp.
      let resolvedAt: Date | null | undefined;
      if (data.ticketStatusId !== undefined && data.ticketStatusId !== existing.ticketStatusId) {
        const status = data.ticketStatusId ? await tx.ticketStatus.findFirst({
          where: { id: data.ticketStatusId, organizationId },
          select: { category: true },
        }) : null;
        const terminal = status?.category === 'COMPLETED' || status?.category === 'CANCELED';
        becameCompleted = status?.category === TicketStatusCategory.COMPLETED
          && existing.ticketStatus?.category !== TicketStatusCategory.COMPLETED;
        resolvedAt = terminal ? existing.resolvedAt ?? new Date() : null;
      }
      await tx.tickets.update({
        where: { id, AND: this.access.where(scope) },
        data: {
          ...ticketData,
          ...movedClient,
          ...retitled,
          ...(resolvedAt !== undefined ? { resolvedAt } : {}),
          ...(firstRespondedAt ? { firstRespondedAt } : {}),
        },
      });

      if (assigneeIds !== undefined) {
        await tx.ticketAssignee.deleteMany({ where: { ticketId: id } });

        const uniqueIds = [...new Set(assigneeIds)];
        if (uniqueIds.length > 0) {
          await tx.ticketAssignee.createMany({
            data: uniqueIds.map((memberId) => ({ ticketId: id, memberId })),
          });
        }
      }

      if (relatedTicketIds !== undefined) {
        await this.syncTicketRelations(tx, id, relatedTicketIds, scope);
      }

      await this.recordUpdateActivities(tx, id, actorMemberId, existing, data, assigneeIds);
      await this.recordTicketAuditLogs(tx, id, organizationId, actorMemberId, existing, data, assigneeIds, currentAssigneeIds);

      return tx.tickets.findUniqueOrThrow({
        where: { id },
        include: this.access.detailInclude(scope),
      });
    });

    if (newAssigneeIds.length) await this.notify(id, organizationId, userId, NOTIFICATION_TYPES.ticketAssigned, newAssigneeIds);
    if (statusChanged) await this.notify(id, organizationId, userId, NOTIFICATION_TYPES.ticketStatusChanged);
    if (becameCompleted && updated.source === TicketSource.EXTERNAL) await this.clientMail.sendTicketResolved(id);
    if (data.description !== undefined) {
      const oldIds = new Set(extractMentionIds(existingDescription));
      const newMentionIds = extractMentionIds(data.description).filter(mid => !oldIds.has(mid));
      if (newMentionIds.length) {
        const mentionUserIds = await this.resolveMentionUserIds(newMentionIds, organizationId);
        const descriptionPreview = data.description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        await this.notifications.ticketMention(id, organizationId, userId, mentionUserIds, descriptionPreview);
      }
    }
    return this.toResponses([serializeTicketDetail(updated)], await this.loadSlaPolicies(organizationId))[0];
  }

  private async assertMemberProject(projectId: string | null | undefined, organizationId: string, userId: string) {
    if (!projectId) return;
    const project = await this.prisma.project.findFirst({ where: { id: projectId, organizationId, members: { some: { organizationId, userId } } }, select: { id: true } });
    if (!project) throw new ForbiddenException('Choose a project you are a member of, or create the ticket without a project.');
  }

  /**
   * On a category change, swaps the title's old prefix for the new category's, or
   * takes it off when the new category has none. The old prefix is the one the
   * server applied and the old category's current one; editing a category's prefix
   * later never renames tickets, so both can differ.
   */
  private async retitleForCategory(
    tx: Prisma.TransactionClient,
    organizationId: string,
    existing: { appliedTitlePrefix: string | null; category: { titlePrefix: string | null } | null },
    title: string,
    prefix: string | null,
  ): Promise<{ title: string; appliedTitlePrefix: string | null }> {
    const previous = [existing.appliedTitlePrefix, existing.category?.titlePrefix ?? null];
    const removable = prefix ? [...previous, ...(await organizationTitlePrefixes(tx, organizationId))] : previous;
    return { title: prefixedTicketTitle(title, prefix, removable), appliedTitlePrefix: prefix };
  }

  private async resolveMentionUserIds(memberIds: string[], organizationId: string): Promise<string[]> {
    if (!memberIds.length) return [];
    const members = await this.prisma.member.findMany({
      where: { id: { in: memberIds }, organizationId },
      select: { userId: true },
    });
    return members.map((m) => m.userId);
  }

  private async notify(...args: Parameters<NotificationsService['ticketEvent']>) {
    try { await this.notifications.ticketEvent(...args); }
    catch { this.logger.warn('Ticket notification failed after commit.'); }
  }

  /** Active SLA policies of the organization; small enough to load once per request. */
  private loadSlaPolicies(organizationId: string): Promise<SlaPolicyRule[]> {
    return this.prisma.slaPolicy.findMany({
      where: { organizationId, ...ACTIVE_SLA_POLICY_WHERE },
      select: SLA_POLICY_RULE_SELECT,
    });
  }

  private toResponses<T extends TicketResponseFields>(tickets: T[], policies: SlaPolicyRule[]): TicketResponse<T>[] {
    const now = new Date();
    return tickets.map((ticket) => ({
      ...ticket,
      trackingUrl: activeTrackingUrl(ticket),
      sla: computeTicketSla(ticket, policies, now),
    }));
  }

  /**
   * The client of a new ticket: its project's client, else the one picked directly.
   * Members may pick only a client they can already see, i.e. one of their projects' clients.
   */
  private async resolveClientId(
    clientId: string | undefined,
    projectClientId: string | null,
    scope: TicketDepartmentScope,
  ): Promise<string | null> {
    if (!clientId || clientId === projectClientId) return projectClientId;
    if (projectClientId) throw new BadRequestException('This project belongs to a different client. Choose a matching client and project.');

    const { organizationId, userId } = scope;
    const client = await this.prisma.client.findFirst({
      where: {
        id: clientId,
        organizationId,
        isArchived: false,
        ...(scope.isAdmin ? {} : { projects: { some: { organizationId, members: { some: { organizationId, userId } } } } }),
      },
      select: { id: true },
    });
    if (!client) throw new NotFoundException('Choose an active client in this organization.');
    return client.id;
  }

  private buildClientRequester(data: CreateTicketDTO, clientId: string | null): ClientRequester {
    if (!data.requesterName || !data.requesterEmail) {
      throw new BadRequestException('Add the client requester\'s name and email for a client ticket.');
    }
    if (!clientId) {
      throw new BadRequestException('Choose a client, or a project that has a client, for a client ticket.');
    }
    return {
      source: TicketSource.EXTERNAL,
      requesterName: data.requesterName,
      requesterEmail: data.requesterEmail,
      trackingToken: generatePublicToken(),
    };
  }

  /** Reconcile a ticket's links to exactly `relatedTicketIds`, keeping the mirror
   *  row on each partner in sync so relations stay symmetric on both sides. */
  private async syncTicketRelations(
    tx: Prisma.TransactionClient,
    ticketId: string,
    relatedTicketIds: string[],
    scope: TicketDepartmentScope,
  ): Promise<void> {
    const desired = new Set([...new Set(relatedTicketIds)].filter((relatedId) => relatedId !== ticketId));

    const current = await tx.ticketRelation.findMany({
      // Hidden relations are preserved when a member replaces their visible links.
      where: { ticketId, relatedTicket: this.access.where(scope) },
      select: { relatedTicketId: true },
    });
    const currentIds = new Set(current.map((relation) => relation.relatedTicketId));

    const toRemove = [...currentIds].filter((relatedId) => !desired.has(relatedId));
    const toAdd = [...desired].filter((relatedId) => !currentIds.has(relatedId));

    if (toRemove.length > 0) {
      // Drop both directions of each removed pair.
      await tx.ticketRelation.deleteMany({
        where: {
          OR: [
            { ticketId, relatedTicketId: { in: toRemove } },
            { relatedTicketId: ticketId, ticketId: { in: toRemove } },
          ],
        },
      });
    }

    if (toAdd.length > 0) {
      await tx.ticketRelation.createMany({
        data: toAdd.flatMap((relatedId) => [
          { ticketId, relatedTicketId: relatedId },
          { ticketId: relatedId, relatedTicketId: ticketId },
        ]),
        skipDuplicates: true,
      });
    }
  }

  private async recordUpdateActivities(
    tx: Prisma.TransactionClient,
    ticketId: string,
    actorMemberId: string | null,
    existing: { ticketStatusId: string | null; priority: TicketPriority; assignees: { memberId: string }[] },
    data: UpdateTicketDTO,
    assigneeIds: string[] | undefined,
  ): Promise<void> {
    if (data.ticketStatusId !== undefined && data.ticketStatusId !== existing.ticketStatusId) {
      await this.activity.record(tx, {
        ticketId,
        actorMemberId,
        type: TicketActivityType.STATUS_CHANGED,
        meta: { from: existing.ticketStatusId, to: data.ticketStatusId },
      });
    }

    if (data.priority !== undefined && data.priority !== existing.priority) {
      await this.activity.record(tx, {
        ticketId,
        actorMemberId,
        type: TicketActivityType.PRIORITY_CHANGED,
        meta: { from: existing.priority, to: data.priority },
      });
    }

    if (assigneeIds !== undefined) {
      const before = [...new Set(existing.assignees.map((a) => a.memberId))].sort();
      const after = [...new Set(assigneeIds)].sort();
      if (before.join(',') !== after.join(',')) {
        await this.activity.record(tx, {
          ticketId,
          actorMemberId,
          type: TicketActivityType.ASSIGNEE_CHANGED,
          meta: { from: before, to: after },
        });
      }
    }
  }

  private async recordTicketAuditLogs(
    tx: Prisma.TransactionClient,
    ticketId: string,
    organizationId: string,
    actorMemberId: string | null,
    existing: {
      ticketStatusId: string | null;
      priority: TicketPriority;
      assignees: { memberId: string }[];
      title: string;
      ticketNumber?: number;
    },
    data: UpdateTicketDTO,
    assigneeIds: string[] | undefined,
    currentAssigneeIds: Set<string>,
  ): Promise<void> {
    const base = {
      organizationId,
      module: AuditModule.TICKETS,
      actorMemberId,
      entityType: 'ticket',
      entityId: ticketId,
    };

    if (data.ticketStatusId !== undefined && data.ticketStatusId !== existing.ticketStatusId) {
      await this.auditLogger.log({
        ...base,
        action: AuditAction.STATUS_CHANGED,
        description: `Ticket status changed`,
        changes: { ticketStatusId: { from: existing.ticketStatusId, to: data.ticketStatusId } },
      }, tx);
    }

    if (data.priority !== undefined && data.priority !== existing.priority) {
      await this.auditLogger.log({
        ...base,
        action: AuditAction.PRIORITY_CHANGED,
        description: `Ticket priority changed`,
        changes: { priority: { from: existing.priority, to: data.priority } },
      }, tx);
    }

    if (assigneeIds !== undefined) {
      const before = [...new Set(existing.assignees.map((a) => a.memberId))].sort();
      const after = [...new Set(assigneeIds)].sort();
      if (before.join(',') !== after.join(',')) {
        await this.auditLogger.log({
          ...base,
          action: AuditAction.ASSIGNEES_CHANGED,
          description: `Ticket assignees changed`,
          changes: { assignees: { from: before, to: after } },
        }, tx);
      }
    }

    const { ticketStatusId, priority, assigneeIds: _a, relatedTicketIds: _r, ...rest } = data;
    const editedKeys = Object.keys(rest).filter((k) => rest[k as keyof typeof rest] !== undefined);
    if (editedKeys.length > 0) {
      await this.auditLogger.log({ ...base, action: AuditAction.TICKET_EDITED, description: `Ticket updated: ${existing.title}` }, tx);
    }
  }

  /**
   * `currentProjectId` is the ticket's project before this save (null on create).
   * Returns the chosen category (for its title prefix) and the chosen project's client, when the save sets them.
   */
  private async validateReferences(
    data: Partial<CreateTicketDTO>,
    organizationId: string,
    currentProjectId: string | null,
  ): Promise<{
    category: { id: string; titlePrefix: string | null } | null;
    projectClientId: string | null;
    statusCategory: TicketStatusCategory | null;
  }> {
    let statusCategory: TicketStatusCategory | null = null;
    if (data.ticketStatusId) {
      const status = await this.prisma.ticketStatus.findFirst({
        where: { id: data.ticketStatusId, organizationId },
        select: { id: true, category: true },
      });
      if (!status) {
        throw new NotFoundException('Ticket status not found in this organization.');
      }
      statusCategory = status.category;
    }

    let category: { id: string; titlePrefix: string | null } | null = null;
    if (data.categoryId) {
      category = await this.prisma.ticketCategory.findFirst({
        where: { id: data.categoryId, organizationId },
        select: { id: true, titlePrefix: true },
      });
      if (!category) {
        throw new NotFoundException('Ticket category not found in this organization.');
      }
    }

    if (data.teamId) {
      const team = await this.prisma.team.findFirst({
        where: { id: data.teamId, organizationId },
        select: { id: true },
      });
      if (!team) {
        throw new NotFoundException('Team not found in this organization.');
      }
    }

    if (data.assigneeIds?.length) {
      const uniqueIds = [...new Set(data.assigneeIds)];
      const count = await this.prisma.member.count({
        where: { id: { in: uniqueIds }, organizationId },
      });
      if (count !== uniqueIds.length) {
        throw new NotFoundException('One or more assignees not found in this organization.');
      }
    }

    const project = data.projectId
      ? await assertProjectAssignable(this.prisma, data.projectId, organizationId, currentProjectId)
      : null;
    return { category, projectClientId: project?.clientId ?? null, statusCategory };
  }

  private async validateRelatedTickets(
    ticketId: string,
    relatedTicketIds: string[],
    scope: TicketDepartmentScope,
    client: Prisma.TransactionClient,
  ): Promise<void> {
    const uniqueIds = [...new Set(relatedTicketIds)];
    if (uniqueIds.includes(ticketId)) {
      throw new BadRequestException('A ticket cannot be related to itself.');
    }
    if (uniqueIds.length === 0) {
      return;
    }
    const count = await client.tickets.count({
      where: this.access.where(scope, { id: { in: uniqueIds } }),
    });
    if (count !== uniqueIds.length) {
      throw new NotFoundException('One or more related tickets not found in this organization.');
    }
  }

  /** Restrict to the statuses a board view covers; `all`/undefined adds nothing.
   *  Tickets without a status never match a view filter (only "All" shows them). */
  private buildViewWhere(view: TicketView | undefined): Prisma.TicketsWhereInput {
    if (!view || view === 'all') {
      return {};
    }
    return { ticketStatus: { is: { category: { in: TICKET_VIEW_CATEGORIES[view] } } } };
  }

  /** Scope filters shared by the ticket list and its facet counts, so both agree
   *  on which tickets are in view. Absent filters contribute nothing. */
  private buildScopeWhere(scope: {
    teamId?: string[];
    categoryId?: string;
    assigneeId?: string[];
    projectId?: string;
    source?: TicketSource;
  }): Prisma.TicketsWhereInput {
    return {
      ...(scope.source ? { source: scope.source } : {}),
      ...(scope.teamId?.length ? { teamId: { in: scope.teamId } } : {}),
      ...(scope.categoryId ? { categoryId: scope.categoryId } : {}),
      ...(scope.projectId ? { projectId: scope.projectId } : {}),
      ...(scope.assigneeId?.length ? { assignees: { some: { memberId: { in: scope.assigneeId } } } } : {}),
    };
  }

  private buildSearchWhere(search: string | undefined): Prisma.TicketsWhereInput {
    if (!search) {
      return {};
    }
    return {
      OR: [
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ],
    };
  }

  private buildOrderBy(
    sortField: string | undefined,
    sortOrder: 'asc' | 'desc' | undefined,
  ): Prisma.TicketsOrderByWithRelationInput | Prisma.TicketsOrderByWithRelationInput[] {
    if (sortField === 'board') {
      return [{ priority: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }];
    }
    const field = (TICKET_SORTABLE_FIELDS as readonly string[]).includes(sortField ?? '')
      ? (sortField as TicketSortField)
      : 'createdAt';
    const direction: Prisma.SortOrder = sortOrder === 'asc' ? 'asc' : 'desc';
    // The id tiebreak keeps pages stable when tickets share a sort value (bulk imports, equal priorities).
    return [{ [field]: direction }, { id: 'asc' }];
  }

  private assertDueDateNotPast(dueDate: string | undefined): void {
    if (!dueDate) {
      return;
    }
    const due = new Date(dueDate);
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    if (due.getTime() < startOfToday.getTime()) {
      throw new BadRequestException('Due date cannot be in the past.');
    }
  }

  /** Only enforce the not-past rule when the due date is actually being changed,
   *  so editing a ticket that already has a past due date stays possible. */
  private assertDueDateNotPastOnChange(dueDate: string | null | undefined, existing: Date | null): void {
    if (!dueDate) {
      // not provided, or being cleared. Nothing to validate.
      return;
    }
    if (existing && new Date(dueDate).getTime() === existing.getTime()) {
      return;
    }
    this.assertDueDateNotPast(dueDate);
  }
}
