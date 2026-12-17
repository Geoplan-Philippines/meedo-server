import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OrganizationStatus, Prisma, TicketActivityType, TicketPriority, TicketSource, TicketStatusCategory } from '@prisma/client';

import { consumePublicSubmitCap, isHoneypotFilled } from '../../../common/utils/public-submit-cap';
import { PrismaService } from '../../../core/database/prisma.service';
import { CloudinaryService } from '../../../shared/cloudinary/cloudinary.service';
import { clientDisplayName, projectDisplayName } from '../../maintenance/projects/utils/display-name';
import { NOTIFICATION_TYPES } from '../../notifications/notification.types';
import { NotificationsService } from '../../notifications/notifications.service';
import { TicketActivityService } from '../activity/ticket-activity.service';
import {
  appendAttachmentsMarkdown,
  assertOwnAttachments,
  externalAttachmentFolder,
  uploadTicketAttachment,
  type TicketAttachmentResult,
} from '../attachments/ticket-attachment';
import { TICKET_DESCRIPTION_MAX_LENGTH } from '../constants/ticket.constants';
import { generatePublicToken, isPublicToken, trackingUrl } from '../external/client-links';
import { TicketClientMailService } from '../external/ticket-client-mail.service';
import { isEmailDomainAllowed } from '../intake-links/email-domains';
import { createWithTicketNumber, findDefaultOpenStatusId, generateTicketNumber, titleForNewTicket } from '../utils/ticket-creation';
import { SubmitSupportTicketDTO } from './dto/submit-support-ticket.dto';

export interface PublicProject {
  id: string;
  name: string;
  workOrderNumber: string | null;
}

/** Everything the public support page may know. Nothing about staff, settings, or other clients. */
export interface PublicSupportPage {
  organization: { name: string; logo: string | null };
  client: { name: string };
  label: string;
  lockedProject: PublicProject | null;
  projects: PublicProject[];
  categories: { id: string; name: string; description: string | null }[];
  hasDomainRestriction: boolean;
}

export interface SubmittedSupportTicket {
  ticketNumber: number;
  title: string;
  trackingToken: string;
  trackingUrl: string;
  emailSent: boolean;
}

const PUBLIC_PROJECT_SELECT = {
  id: true,
  displayName: true,
  quoteSubject: true,
  workOrderNumber: true,
} satisfies Prisma.ProjectSelect;

const ACTIVE_INTAKE_LINK_SELECT = {
  id: true,
  organizationId: true,
  clientId: true,
  projectId: true,
  defaultTeamId: true,
  defaultStatus: { select: { id: true, isArchived: true, category: true } },
  label: true,
  allowedEmailDomains: true,
  organization: { select: { name: true, logo: true } },
  client: { select: { customerName: true, displayName: true } },
  project: { select: { ...PUBLIC_PROJECT_SELECT, clientId: true, isArchived: true, isClosed: true } },
} satisfies Prisma.ClientIntakeLinkSelect;

type ActiveIntakeLink = Prisma.ClientIntakeLinkGetPayload<{ select: typeof ACTIVE_INTAKE_LINK_SELECT }>;

/** The anonymous support page behind a client intake link. The token is the only credential. */
@Injectable()
export class PublicSupportService {
  private readonly logger = new Logger(PublicSupportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: TicketActivityService,
    private readonly notifications: NotificationsService,
    private readonly clientMail: TicketClientMailService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  async getSupportPage(token: string): Promise<PublicSupportPage> {
    const link = await this.findActiveLink(token);
    const lockedProject = link.project && toPublicProject(link.project);
    const [projects, categories] = await Promise.all([
      lockedProject ? [lockedProject] : this.getActiveProjects(link),
      this.prisma.ticketCategory.findMany({
        where: { organizationId: link.organizationId },
        select: { id: true, name: true, description: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      organization: { name: link.organization.name, logo: link.organization.logo },
      client: { name: clientDisplayName(link.client) },
      label: link.label,
      lockedProject,
      projects,
      categories,
      hasDomainRestriction: link.allowedEmailDomains.length > 0,
    };
  }

  async uploadSupportAttachment(token: string, file: Express.Multer.File): Promise<TicketAttachmentResult> {
    const { organizationId } = await this.findActiveLink(token);
    return uploadTicketAttachment(this.cloudinary, file, externalAttachmentFolder(organizationId));
  }

  async submitSupportTicket(token: string, body: SubmitSupportTicketDTO): Promise<SubmittedSupportTicket> {
    const link = await this.findActiveLink(token);
    if (isHoneypotFilled(body.website)) return discardedSubmission(body.title);
    if (!isEmailDomainAllowed(body.requesterEmail, link.allowedEmailDomains)) {
      throw new BadRequestException('Please use an authorized company email address for this support link.');
    }
    const { organizationId } = link;
    await consumePublicSubmitCap(this.prisma, organizationId);

    const description = this.buildDescription(body, organizationId);
    const [projectId, category, ticketStatusId] = await Promise.all([
      this.resolveProjectId(link, body.projectId),
      this.resolveCategory(organizationId, body.categoryId),
      this.resolveStatusId(link),
    ]);
    const titlePrefix = category?.titlePrefix ?? null;
    const title = await titleForNewTicket(this.prisma, organizationId, body.title, titlePrefix);
    const trackingToken = generatePublicToken();

    const ticket = await createWithTicketNumber((ticketNumber) => this.prisma.$transaction(async (tx) => {
      const created = await tx.tickets.create({
        data: {
          ticketNumber,
          title,
          appliedTitlePrefix: titlePrefix,
          description,
          priority: TicketPriority.MEDIUM,
          source: TicketSource.EXTERNAL,
          organizationId,
          clientId: link.clientId,
          projectId,
          teamId: link.defaultTeamId,
          categoryId: category?.id ?? null,
          ticketStatusId,
          requesterName: body.requesterName,
          requesterEmail: body.requesterEmail,
          trackingToken,
          createdById: null,
        },
        select: { id: true, ticketNumber: true, title: true },
      });
      await this.activity.record(tx, {
        ticketId: created.id,
        actorMemberId: null,
        type: TicketActivityType.CREATED,
        meta: { source: TicketSource.EXTERNAL, intakeLinkId: link.id },
      });
      return created;
    }));

    await this.notifyStaff(ticket.id, organizationId);
    const { sent } = await this.clientMail.sendTicketReceived(ticket.id);
    return {
      ticketNumber: ticket.ticketNumber,
      title: ticket.title,
      trackingToken,
      trackingUrl: trackingUrl(trackingToken),
      emailSent: sent,
    };
  }

  /** 404 for an unknown, disabled or rotated token, and whenever its organization, client or locked project is inactive. */
  private async findActiveLink(token: string): Promise<ActiveIntakeLink> {
    const link = isPublicToken(token)
      ? await this.prisma.clientIntakeLink.findFirst({
          where: {
            token,
            isEnabled: true,
            organization: { status: OrganizationStatus.ACTIVE },
            client: { isArchived: false },
          },
          select: ACTIVE_INTAKE_LINK_SELECT,
        })
      : null;
    // A locked project that moved to another client no longer belongs on this client's link.
    const isProjectInactive = link?.project
      && (link.project.isArchived || link.project.isClosed || link.project.clientId !== link.clientId);
    if (!link || isProjectInactive) throw new NotFoundException('This support link is invalid or no longer active.');
    return link;
  }

  private async getActiveProjects(link: ActiveIntakeLink): Promise<PublicProject[]> {
    const projects = await this.prisma.project.findMany({
      where: { organizationId: link.organizationId, clientId: link.clientId, isArchived: false, isClosed: false },
      select: PUBLIC_PROJECT_SELECT,
    });
    return projects.map(toPublicProject).sort((a, b) => a.name.localeCompare(b.name));
  }

  private async resolveProjectId(link: ActiveIntakeLink, projectId: string | null | undefined): Promise<string | null> {
    if (link.projectId) return link.projectId;
    if (!projectId) return null;
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, organizationId: link.organizationId, clientId: link.clientId, isArchived: false, isClosed: false },
      select: { id: true },
    });
    if (!project) throw new BadRequestException('This project isn\'t available here. Choose one from the list.');
    return project.id;
  }

  private async resolveCategory(
    organizationId: string,
    categoryId: string | null | undefined,
  ): Promise<{ id: string; titlePrefix: string | null } | null> {
    if (!categoryId) return null;
    const category = await this.prisma.ticketCategory.findFirst({
      where: { id: categoryId, organizationId },
      select: { id: true, titlePrefix: true },
    });
    if (!category) throw new BadRequestException('This category isn\'t available here. Choose one from the list.');
    return category;
  }

  /** The link's status while it is still an active open one, else the organization's default. */
  private async resolveStatusId(link: ActiveIntakeLink): Promise<string | null> {
    const status = link.defaultStatus;
    const isUsable = status && !status.isArchived
      && status.category !== TicketStatusCategory.COMPLETED && status.category !== TicketStatusCategory.CANCELED;
    return isUsable ? status.id : findDefaultOpenStatusId(this.prisma, link.organizationId);
  }

  /** Files go into the description the way staff attachments do, so both read the same in the ticket. */
  private buildDescription(body: SubmitSupportTicketDTO, organizationId: string): string {
    const attachments = assertOwnAttachments(body.attachments, [externalAttachmentFolder(organizationId)]);
    const description = appendAttachmentsMarkdown(body.description, attachments);
    // Staff edits re-send the whole description, so it must stay within the limit they are held to.
    if (description.length > TICKET_DESCRIPTION_MAX_LENGTH) {
      const excess = description.length - TICKET_DESCRIPTION_MAX_LENGTH;
      throw new BadRequestException(`With its attachments, the description is ${excess} characters too long. Shorten it and try again.`);
    }
    return description;
  }

  private async notifyStaff(ticketId: string, organizationId: string): Promise<void> {
    try { await this.notifications.externalTicketEvent(ticketId, organizationId, NOTIFICATION_TYPES.externalTicketCreated); }
    catch { this.logger.warn('Client ticket notification failed after commit.'); }
  }
}

function toPublicProject(project: Prisma.ProjectGetPayload<{ select: typeof PUBLIC_PROJECT_SELECT }>): PublicProject {
  return { id: project.id, name: projectDisplayName(project), workOrderNumber: project.workOrderNumber };
}

/** Looks like a real answer, so a bot that filled the hidden field learns nothing. */
function discardedSubmission(title: string): SubmittedSupportTicket {
  const trackingToken = generatePublicToken();
  return { ticketNumber: generateTicketNumber(), title, trackingToken, trackingUrl: trackingUrl(trackingToken), emailSent: false };
}
