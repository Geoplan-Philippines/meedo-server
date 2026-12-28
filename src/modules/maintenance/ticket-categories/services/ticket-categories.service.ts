import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { AuditAction, AuditModule, Prisma, TicketCategory } from "@prisma/client";

import { PaginatedResponse } from "../../../../common/responses/paginated-api.response";
import { containsInsensitive, pageArgs, termSearchWhere, toPage } from "../../../../common/utils/pagination.util";
import { GetTicketCategoriesQueryDTO } from "../dto/get-ticket-categories-query.dto";

import { PrismaService } from "../../../../core/database/prisma.service";
import { NotificationEvents } from "../../../notifications/notification-events";
import { CreateTicketCategoryDTO } from "../dto/create-ticket-category.dto";
import { UpdateTicketCategoryDTO } from "../dto/update-ticket-category.dto";
import { resolveAdminActor } from "../../../../common/utils/org-admin";
import { AuditLogLogger } from "../../../audit-log/audit-log.logger";

/** Socket events every open tab in the organization receives after a category write commits. */
export const TICKET_CATEGORY_EVENTS = {
  created: "ticket-category:created",
  updated: "ticket-category:updated",
  deleted: "ticket-category:deleted",
} as const;

const ADMIN_ONLY_MESSAGE = "Only organization owners and admins can manage ticket categories.";

@Injectable()
export class TicketCategoriesService {
  constructor(
    private prisma: PrismaService,
    private events: NotificationEvents,
    private auditLogger: AuditLogLogger,
  ) {}

  async createTicketCategory(
    createTicketCategoryDTO: CreateTicketCategoryDTO,
    organizationId: string,
    userId?: string,
  ): Promise<TicketCategory> {
    const actorMemberId = await resolveAdminActor(this.prisma, organizationId, userId, ADMIN_ONLY_MESSAGE);
    const titlePrefix = createTicketCategoryDTO.titlePrefix ?? null;
    await this.assertUnique(organizationId, { name: createTicketCategoryDTO.name, titlePrefix });
    const category = await this.withConflictMessages(organizationId, { name: createTicketCategoryDTO.name, titlePrefix }, () =>
      this.prisma.ticketCategory.create({
        data: {
          name: createTicketCategoryDTO.name,
          description: createTicketCategoryDTO.description,
          titlePrefix,
          organization: {
            connect: {
              id: organizationId,
            },
          },
        },
      }),
    );
    this.events.emitToOrganization(organizationId, TICKET_CATEGORY_EVENTS.created, category);
    await this.auditLogger.log({
      organizationId, module: AuditModule.SETTINGS, action: AuditAction.TICKET_CATEGORY_CHANGED,
      description: `Ticket category created: ${category.name}`, actorMemberId, entityType: 'ticket_category', entityId: category.id,
    });
    return category;
  }

  async getAllTicketCategories(
    query: GetTicketCategoriesQueryDTO,
    organizationId: string,
  ): Promise<PaginatedResponse<TicketCategory>> {
    const where: Prisma.TicketCategoryWhereInput = {
      organizationId,
      ...termSearchWhere<Prisma.TicketCategoryWhereInput>(query.search, (term) => [
        { name: containsInsensitive(term) },
        { description: containsInsensitive(term) },
        { titlePrefix: containsInsensitive(term) },
      ]),
    };
    const field = query.sortField ?? "name";
    const order = query.sortOrder ?? (field === "name" ? "asc" : "desc");
    const [categories, total] = await Promise.all([
      this.prisma.ticketCategory.findMany({ where, orderBy: [{ [field]: order }, { id: "asc" }], ...pageArgs(query) }),
      this.prisma.ticketCategory.count({ where }),
    ]);
    return toPage(categories, total, query);
  }

  /** Changing the prefix applies to tickets created or re-categorized afterwards; existing titles stay as they are. */
  async updateTicketCategory(
    id: string,
    data: UpdateTicketCategoryDTO,
    organizationId: string,
    userId?: string,
  ): Promise<TicketCategory> {
    const actorMemberId = await resolveAdminActor(this.prisma, organizationId, userId, ADMIN_ONLY_MESSAGE);
    await this.ensureExists(id, organizationId);
    await this.assertUnique(organizationId, data, id);
    const category = await this.withConflictMessages(organizationId, data, () =>
      this.prisma.ticketCategory.update({
        where: { id },
        data,
      }),
    );
    this.events.emitToOrganization(organizationId, TICKET_CATEGORY_EVENTS.updated, category);
    await this.auditLogger.log({
      organizationId, module: AuditModule.SETTINGS, action: AuditAction.TICKET_CATEGORY_CHANGED,
      description: `Ticket category updated: ${category.name}`, actorMemberId, entityType: 'ticket_category', entityId: id,
    });
    return category;
  }

  async deleteTicketCategory(
    id: string,
    organizationId: string,
    userId?: string,
  ): Promise<TicketCategory> {
    const actorMemberId = await resolveAdminActor(this.prisma, organizationId, userId, ADMIN_ONLY_MESSAGE);
    await this.ensureExists(id, organizationId);
    const category = await this.prisma.ticketCategory.delete({
      where: { id },
    });
    this.events.emitToOrganization(organizationId, TICKET_CATEGORY_EVENTS.deleted, { id: category.id });
    await this.auditLogger.log({
      organizationId, module: AuditModule.SETTINGS, action: AuditAction.TICKET_CATEGORY_CHANGED,
      description: `Ticket category deleted: ${category.name}`, actorMemberId, entityType: 'ticket_category', entityId: id,
    });
    return category;
  }

  private async ensureExists(
    id: string,
    organizationId: string,
  ): Promise<void> {
    const category = await this.prisma.ticketCategory.findFirst({
      where: { id, organizationId },
      select: { id: true },
    });
    if (!category) {
      throw new NotFoundException(
        "Ticket category not found in this organization.",
      );
    }
  }

  /** Names and prefixes are unique per organization; say which one clashes, and with what. */
  private async assertUnique(
    organizationId: string,
    values: { name?: string; titlePrefix?: string | null },
    excludeId?: string,
  ): Promise<void> {
    const clauses: Prisma.TicketCategoryWhereInput[] = [];
    if (values.name !== undefined) clauses.push({ name: values.name });
    if (values.titlePrefix) clauses.push({ titlePrefix: values.titlePrefix });
    if (!clauses.length) return;

    const clash = await this.prisma.ticketCategory.findFirst({
      where: { organizationId, OR: clauses, ...(excludeId ? { NOT: { id: excludeId } } : {}) },
      select: { name: true, titlePrefix: true },
    });
    if (!clash) return;
    if (values.titlePrefix && clash.titlePrefix === values.titlePrefix) throw this.prefixTaken(values.titlePrefix, clash.name);
    throw this.nameTaken(clash.name);
  }

  /** A concurrent write can still hit the unique indexes; turn that into the same messages. */
  private async withConflictMessages<T>(
    organizationId: string,
    values: { name?: string; titlePrefix?: string | null },
    write: () => Promise<T>,
  ): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      const target = JSON.stringify(error.meta?.target ?? "");
      if (values.titlePrefix && /title_?prefix/i.test(target)) {
        const owner = await this.prisma.ticketCategory.findFirst({
          where: { organizationId, titlePrefix: values.titlePrefix },
          select: { name: true },
        });
        throw this.prefixTaken(values.titlePrefix, owner?.name ?? "another category");
      }
      throw this.nameTaken(values.name ?? "");
    }
  }

  private prefixTaken(prefix: string, owner: string): ConflictException {
    return new ConflictException(`The prefix ${prefix} is already used by "${owner}". Choose another prefix.`);
  }

  private nameTaken(name: string): ConflictException {
    return new ConflictException(`A category named "${name}" already exists. Choose another name.`);
  }
}
