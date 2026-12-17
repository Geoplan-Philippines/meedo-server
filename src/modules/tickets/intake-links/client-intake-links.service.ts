import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TicketStatusCategory } from '@prisma/client';

import { PrismaService } from '../../../core/database/prisma.service';
import { resolveAdminActor } from '../../../common/utils/org-admin';
import { projectDisplayName } from '../../maintenance/projects/utils/display-name';
import { generatePublicToken, supportUrl } from '../external/client-links';
import { CreateClientIntakeLinkDTO } from './dto/create-client-intake-link.dto';
import { GetClientIntakeLinksQueryDTO } from './dto/get-client-intake-links-query.dto';
import { UpdateClientIntakeLinkDTO } from './dto/update-client-intake-link.dto';
import { normalizeEmailDomains } from './email-domains';

const INTAKE_LINK_SELECT = {
  id: true,
  clientId: true,
  projectId: true,
  project: { select: { id: true, displayName: true, quoteSubject: true, workOrderNumber: true } },
  defaultTeamId: true,
  defaultTeam: { select: { id: true, name: true } },
  defaultStatusId: true,
  token: true,
  label: true,
  isEnabled: true,
  allowedEmailDomains: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ClientIntakeLinkSelect;

type IntakeLinkRow = Prisma.ClientIntakeLinkGetPayload<{ select: typeof INTAKE_LINK_SELECT }>;

/** An intake link as admins see it, with the URL to share. */
export type ClientIntakeLinkView = Omit<IntakeLinkRow, 'project'> & {
  project: { id: string; name: string; workOrderNumber: string | null } | null;
  shareUrl: string;
};

type LinkTargets = Pick<CreateClientIntakeLinkDTO, 'projectId' | 'defaultTeamId' | 'defaultStatusId'>;

const ADMIN_ONLY_MESSAGE = 'Only organization owners and admins can manage client support links.';

/** Support links of one client. Every method is for organization owners and admins only. */
@Injectable()
export class ClientIntakeLinksService {
  constructor(private readonly prisma: PrismaService) {}

  async getClientIntakeLinks(
    clientId: string,
    query: GetClientIntakeLinksQueryDTO,
    organizationId: string,
    userId: string | undefined,
  ): Promise<ClientIntakeLinkView[]> {
    await this.assertAdmin(organizationId, userId);
    await this.findClient(clientId, organizationId);
    const links = await this.prisma.clientIntakeLink.findMany({
      where: { organizationId, clientId, ...(query.projectId ? { projectId: query.projectId } : {}) },
      select: INTAKE_LINK_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return links.map(toIntakeLinkView);
  }

  async createClientIntakeLink(
    clientId: string,
    body: CreateClientIntakeLinkDTO,
    organizationId: string,
    userId: string | undefined,
  ): Promise<ClientIntakeLinkView> {
    const createdByMemberId = await this.assertAdmin(organizationId, userId);
    const client = await this.findClient(clientId, organizationId);
    if (client.isArchived) throw new BadRequestException('This client is archived. Choose an active client.');
    await this.assertTargets(body, clientId, organizationId);

    const link = await this.prisma.clientIntakeLink.create({
      data: {
        organizationId,
        clientId,
        createdByMemberId,
        token: generatePublicToken(),
        label: body.label,
        isEnabled: body.isEnabled ?? true,
        projectId: body.projectId ?? null,
        defaultTeamId: body.defaultTeamId ?? null,
        defaultStatusId: body.defaultStatusId ?? null,
        allowedEmailDomains: normalizeEmailDomains(body.allowedEmailDomains ?? []),
      },
      select: INTAKE_LINK_SELECT,
    });
    return toIntakeLinkView(link);
  }

  async updateClientIntakeLink(
    clientId: string,
    linkId: string,
    body: UpdateClientIntakeLinkDTO,
    organizationId: string,
    userId: string | undefined,
  ): Promise<ClientIntakeLinkView> {
    await this.assertAdmin(organizationId, userId);
    const current = await this.findLink(clientId, linkId, organizationId);
    // Only new targets are checked, so re-sending one that was archived since still saves.
    await this.assertTargets(
      {
        projectId: body.projectId === current.projectId ? undefined : body.projectId,
        defaultTeamId: body.defaultTeamId === current.defaultTeamId ? undefined : body.defaultTeamId,
        defaultStatusId: body.defaultStatusId === current.defaultStatusId ? undefined : body.defaultStatusId,
      },
      clientId,
      organizationId,
    );

    const link = await this.prisma.clientIntakeLink.update({
      where: { id: linkId, organizationId, clientId },
      data: {
        label: body.label,
        isEnabled: body.isEnabled ?? undefined,
        projectId: body.projectId,
        defaultTeamId: body.defaultTeamId,
        defaultStatusId: body.defaultStatusId,
        allowedEmailDomains: body.allowedEmailDomains ? normalizeEmailDomains(body.allowedEmailDomains) : undefined,
      },
      select: INTAKE_LINK_SELECT,
    });
    return toIntakeLinkView(link);
  }

  /** Replaces the token, so the old URL stops working at once. */
  async rotateClientIntakeLink(
    clientId: string,
    linkId: string,
    organizationId: string,
    userId: string | undefined,
  ): Promise<ClientIntakeLinkView> {
    await this.assertAdmin(organizationId, userId);
    await this.findLink(clientId, linkId, organizationId);
    const link = await this.prisma.clientIntakeLink.update({
      where: { id: linkId, organizationId, clientId },
      data: { token: generatePublicToken() },
      select: INTAKE_LINK_SELECT,
    });
    return toIntakeLinkView(link);
  }

  /** Tickets already filed through the link, and their tracking URLs, are kept. */
  async deleteClientIntakeLink(
    clientId: string,
    linkId: string,
    organizationId: string,
    userId: string | undefined,
  ): Promise<void> {
    await this.assertAdmin(organizationId, userId);
    const { count } = await this.prisma.clientIntakeLink.deleteMany({ where: { id: linkId, organizationId, clientId } });
    if (!count) throw new NotFoundException('Support link not found for this client.');
  }

  private assertAdmin(organizationId: string, userId: string | undefined): Promise<string> {
    return resolveAdminActor(this.prisma, organizationId, userId, ADMIN_ONLY_MESSAGE);
  }

  private async findClient(clientId: string, organizationId: string): Promise<{ isArchived: boolean }> {
    const client = await this.prisma.client.findFirst({
      where: { id: clientId, organizationId },
      select: { isArchived: true },
    });
    if (!client) throw new NotFoundException('Client not found in this organization.');
    return client;
  }

  private async findLink(clientId: string, linkId: string, organizationId: string): Promise<IntakeLinkRow> {
    const link = await this.prisma.clientIntakeLink.findFirst({
      where: { id: linkId, organizationId, clientId },
      select: INTAKE_LINK_SELECT,
    });
    if (!link) throw new NotFoundException('Support link not found for this client.');
    return link;
  }

  private async assertTargets(targets: LinkTargets, clientId: string, organizationId: string): Promise<void> {
    const { projectId, defaultTeamId, defaultStatusId } = targets;
    if (projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: projectId, organizationId, clientId },
        select: { isArchived: true, isClosed: true },
      });
      if (!project) throw new NotFoundException('Project not found for this client.');
      if (project.isArchived || project.isClosed) {
        throw new BadRequestException('This project is closed or archived. Choose an active project.');
      }
    }
    if (defaultTeamId) {
      const team = await this.prisma.team.findFirst({ where: { id: defaultTeamId, organizationId }, select: { id: true } });
      if (!team) throw new NotFoundException('Team not found in this organization.');
    }
    if (defaultStatusId) {
      const status = await this.prisma.ticketStatus.findFirst({
        where: { id: defaultStatusId, organizationId },
        select: { isArchived: true, category: true },
      });
      if (!status) throw new NotFoundException('Ticket status not found in this organization.');
      const isClosing = status.category === TicketStatusCategory.COMPLETED || status.category === TicketStatusCategory.CANCELED;
      if (status.isArchived || isClosing) {
        throw new BadRequestException('New tickets need an active, open status. Choose a different default status.');
      }
    }
  }
}

function toIntakeLinkView({ project, ...link }: IntakeLinkRow): ClientIntakeLinkView {
  return {
    ...link,
    project: project && { id: project.id, name: projectDisplayName(project), workOrderNumber: project.workOrderNumber },
    shareUrl: supportUrl(link.token),
  };
}
