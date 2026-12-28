import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, AuditModule, Prisma } from '@prisma/client';

import { PrismaService } from '../../../core/database/prisma.service';
import { resolveAdminActor } from '../../../common/utils/org-admin';
import { PaginatedResponse } from '../../../common/responses/paginated-api.response';
import { containsInsensitive, pageArgs, toPage } from '../../../common/utils/pagination.util';
import { GetTeamsQueryDTO } from './dto/get-teams-query.dto';
import { UpdateTeamMemberDTO } from './dto/update-team-member.dto';
import { UpdateTeamDTO } from './dto/update-team.dto';
import { TeamParentChangeDTO } from './dto/update-team-hierarchy.dto';
import { AuditLogLogger } from '../../audit-log/audit-log.logger';

/** Team member shape returned to the client. It includes the link row and the linked user. */
const TEAM_MEMBER_SELECT = {
  id: true,
  teamId: true,
  userId: true,
  isLead: true,
  createdAt: true,
  user: { select: { id: true, name: true, email: true, image: true } },
} as const;

const TEAM_LIST_SELECT = {
  id: true,
  name: true,
  organizationId: true,
  parentTeamId: true,
  parentTeam: { select: { id: true, name: true } },
  description: true,
  welcomeMessage: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
  teamMembers: {
    where: { isLead: true },
    orderBy: { createdAt: 'asc' as const },
    select: {
      userId: true,
      user: { select: { name: true, email: true, image: true } },
    },
  },
  _count: { select: { teamMembers: true } },
} satisfies Prisma.TeamSelect;

export interface TeamLead {
  userId: string;
  name: string | null;
  email: string;
  image: string | null;
}

type TeamListRecord = Prisma.TeamGetPayload<{ select: typeof TEAM_LIST_SELECT }>;

export type TeamListRow = Omit<TeamListRecord, '_count' | 'teamMembers'> & {
  memberCount: number;
  leads: TeamLead[];
};

const TEAM_ADMIN_MESSAGE = 'Only organization owners and admins can change team members.';
const TEAM_UPDATE_ADMIN_MESSAGE = 'Only organization owners and admins can update teams.';

function toTeamListRow({ _count, teamMembers, ...team }: TeamListRecord): TeamListRow {
  return {
    ...team,
    memberCount: _count.teamMembers,
    leads: (teamMembers ?? []).map((tm) => ({
      userId: tm.userId,
      name: tm.user.name,
      email: tm.user.email,
      image: tm.user.image,
    })),
  };
}

/** True when following the parents up from a team leads back to a team already passed. */
function reportsToItself(teamId: string, parentById: ReadonlyMap<string, string | null>): boolean {
  const visited = new Set<string>();
  let current: string | null = teamId;
  while (current) {
    if (visited.has(current)) return true;
    visited.add(current);
    current = parentById.get(current) ?? null;
  }
  return false;
}

@Injectable()
export class TeamsService {
  constructor(
    private prisma: PrismaService,
    private auditLogger: AuditLogLogger,
  ) {}

  /** One page of the organization's teams with member counts; `mine` keeps the caller's own teams. */
  async listTeams(query: GetTeamsQueryDTO, organizationId: string, userId?: string): Promise<PaginatedResponse<TeamListRow>> {
    if (!userId) throw new ForbiddenException('Sign in as a member of this organization.');
    await this.assertOrgMember(userId, organizationId, ForbiddenException);
    const where: Prisma.TeamWhereInput = {
      organizationId,
      ...(query.mine ? { teamMembers: { some: { userId } } } : {}),
      ...(query.search ? { name: containsInsensitive(query.search) } : {}),
    };
    const field = query.sortField ?? 'name';
    const order = query.sortOrder ?? (field === 'createdAt' ? 'desc' : 'asc');
    const orderBy: Prisma.TeamOrderByWithRelationInput =
      field === 'memberCount' ? { teamMembers: { _count: order } } : { [field]: order };

    const [teams, total] = await Promise.all([
      this.prisma.team.findMany({ where, select: TEAM_LIST_SELECT, orderBy: [orderBy, { id: 'asc' }], ...pageArgs(query) }),
      this.prisma.team.count({ where }),
    ]);
    return toPage(teams.map(toTeamListRow), total, query);
  }

  /** Update a team/department's metadata, hierarchy parent, welcome message, or sort order. */
  async updateTeam(
    teamId: string,
    dto: UpdateTeamDTO,
    organizationId: string,
    actorUserId: string | undefined,
  ): Promise<TeamListRow> {
    const actorMemberId = await resolveAdminActor(this.prisma, organizationId, actorUserId, TEAM_UPDATE_ADMIN_MESSAGE);
    await this.assertTeamInOrg(teamId, organizationId);

    const trimmedName = dto.name !== undefined ? dto.name.trim() : undefined;
    if (dto.name !== undefined && !trimmedName) {
      throw new BadRequestException('Team name cannot be empty.');
    }

    if (dto.parentTeamId) {
      await this.assertValidParentTeam(teamId, dto.parentTeamId, organizationId);
    }

    const data: Prisma.TeamUncheckedUpdateInput = {
      ...(trimmedName !== undefined ? { name: trimmedName } : {}),
      ...(dto.parentTeamId !== undefined ? { parentTeamId: dto.parentTeamId } : {}),
      ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
      ...(dto.welcomeMessage !== undefined ? { welcomeMessage: dto.welcomeMessage?.trim() || null } : {}),
      ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
    };

    try {
      const updated = await this.prisma.team.update({
        where: { id: teamId },
        data,
        select: TEAM_LIST_SELECT,
      });
      await this.auditLogger.log({
        organizationId, module: AuditModule.SETTINGS, action: AuditAction.DEPARTMENT_CHANGED,
        description: `Department updated: ${updated.name}`, actorMemberId, entityType: 'team', entityId: teamId,
      });
      return toTeamListRow(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A department with that name already exists in this organization.');
      }
      throw error;
    }
  }

  /**
   * Moves several teams at once. The check runs on the chart as it will be after
   * every move, so swaps that would look like a loop one at a time still save.
   */
  async updateHierarchy(
    changes: TeamParentChangeDTO[],
    organizationId: string,
    actorUserId: string | undefined,
  ): Promise<{ updated: number }> {
    await resolveAdminActor(this.prisma, organizationId, actorUserId, TEAM_UPDATE_ADMIN_MESSAGE);

    return this.prisma.$transaction(async (tx) => {
      // Two saves at once could each be valid and still form a loop together.
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId} FOR UPDATE`;

      const teams = await tx.team.findMany({
        where: { organizationId },
        select: { id: true, name: true, parentTeamId: true },
      });
      const nameById = new Map(teams.map((team) => [team.id, team.name]));
      const parentById = new Map(teams.map((team) => [team.id, team.parentTeamId]));

      for (const { teamId, parentTeamId } of changes) {
        if (!parentById.has(teamId)) throw new NotFoundException('Team not found in this organization.');
        if (parentTeamId && !parentById.has(parentTeamId)) {
          throw new BadRequestException('Parent department not found in this organization.');
        }
      }

      const moved = changes.filter(({ teamId, parentTeamId }) => parentById.get(teamId) !== parentTeamId);
      for (const { teamId, parentTeamId } of moved) parentById.set(teamId, parentTeamId);
      for (const { teamId } of moved) {
        if (reportsToItself(teamId, parentById)) {
          throw new BadRequestException(`"${nameById.get(teamId)}" cannot report to itself or to a team under it.`);
        }
      }

      for (const { teamId, parentTeamId } of moved) {
        await tx.team.update({ where: { id: teamId }, data: { parentTeamId }, select: { id: true } });
      }
      return { updated: moved.length };
    });
  }

  /**
   * Members assigned to a team, scoped to the organization.
   *
   * Unlike Better Auth's `list-team-members`, this does NOT require the caller
   * to be a member of the team. The ticket assignee picker needs a team's roster
   * regardless of who is looking. An empty team correctly returns `[]` (no members),
   * which callers must treat as "no one", never as "everyone".
   */
  async listTeamMembers(teamId: string, organizationId: string) {
    await this.assertTeamInOrg(teamId, organizationId);
    const members = await this.prisma.teamMember.findMany({
      where: { teamId },
      orderBy: { createdAt: 'asc' },
      select: TEAM_MEMBER_SELECT,
    });
    if (members.length === 0) {
      return [];
    }

    const userIds = members.map((member) => member.userId);
    const orgMembers = await this.prisma.member.findMany({
      where: { organizationId, userId: { in: userIds } },
      select: { userId: true, jobTitle: true },
    });
    const jobTitleByUserId = new Map(orgMembers.map((member) => [member.userId, member.jobTitle]));

    return members.map((member) => ({
      ...member,
      jobTitle: jobTitleByUserId.get(member.userId) ?? null,
    }));
  }

  /**
   * Assign an organization member to a team. Idempotent: re-adding an existing
   * member is a no-op that returns the existing link (never a duplicate or error),
   * so this endpoint never removes or overwrites data.
   */
  async addTeamMember(teamId: string, userId: string, organizationId: string, actorUserId: string | undefined) {
    const actorMemberId = await resolveAdminActor(this.prisma, organizationId, actorUserId, TEAM_ADMIN_MESSAGE);
    await this.assertTeamInOrg(teamId, organizationId);
    await this.assertOrgMember(userId, organizationId);
    const result = await this.prisma.teamMember.upsert({
      where: { teamId_userId: { teamId, userId } },
      update: {},
      create: { teamId, userId },
      select: TEAM_MEMBER_SELECT,
    });
    const team = await this.prisma.team.findUnique({ where: { id: teamId }, select: { name: true } });
    await this.auditLogger.log({
      organizationId, module: AuditModule.SETTINGS, action: AuditAction.DEPARTMENT_CHANGED,
      description: `Member added to department: ${team?.name ?? teamId}`, actorMemberId, entityType: 'team', entityId: teamId,
    });
    return result;
  }

  /** Update a team member's department lead flag. */
  async updateTeamMember(
    teamId: string,
    userId: string,
    dto: UpdateTeamMemberDTO,
    organizationId: string,
    actorUserId: string | undefined,
  ) {
    await resolveAdminActor(this.prisma, organizationId, actorUserId, TEAM_ADMIN_MESSAGE);
    await this.assertTeamInOrg(teamId, organizationId);

    const existing = await this.prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId } },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Team member not found.');
    }

    const [updated, orgMember] = await Promise.all([
      this.prisma.teamMember.update({
        where: { teamId_userId: { teamId, userId } },
        data: { isLead: dto.isLead },
        select: TEAM_MEMBER_SELECT,
      }),
      this.prisma.member.findFirst({
        where: { organizationId, userId },
        select: { jobTitle: true },
      }),
    ]);

    return {
      ...updated,
      jobTitle: orgMember?.jobTitle ?? null,
    };
  }

  /**
   * Remove a member's assignment from a team. This deletes only the team↔user
   * link row. The user, their org membership, and their ticket history are all
   * untouched. Idempotent: removing a member who isn't on the team is a no-op.
   */
  async removeTeamMember(teamId: string, userId: string, organizationId: string, actorUserId: string | undefined) {
    const actorMemberId = await resolveAdminActor(this.prisma, organizationId, actorUserId, TEAM_ADMIN_MESSAGE);
    await this.assertTeamInOrg(teamId, organizationId);
    await this.prisma.teamMember.deleteMany({ where: { teamId, userId } });
    const team = await this.prisma.team.findUnique({ where: { id: teamId }, select: { name: true } });
    await this.auditLogger.log({
      organizationId, module: AuditModule.SETTINGS, action: AuditAction.DEPARTMENT_CHANGED,
      description: `Member removed from department: ${team?.name ?? teamId}`, actorMemberId, entityType: 'team', entityId: teamId,
    });
    return { teamId, userId };
  }

  /** Guards every operation to a team the caller's organization actually owns. */
  private async assertTeamInOrg(teamId: string, organizationId: string): Promise<void> {
    const team = await this.prisma.team.findFirst({
      where: { id: teamId, organizationId },
      select: { id: true },
    });
    if (!team) {
      throw new NotFoundException('Team not found in this organization.');
    }
  }

  /** Confirms the proposed parent belongs to the same org, is not self, and does not form a cycle. */
  private async assertValidParentTeam(teamId: string, parentTeamId: string, organizationId: string): Promise<void> {
    if (parentTeamId === teamId) {
      throw new BadRequestException('A department cannot be its own parent.');
    }

    const visited = new Set<string>([teamId]);
    let currentId: string | null = parentTeamId;
    let isDirectParent = true;

    while (currentId) {
      if (visited.has(currentId)) {
        throw new BadRequestException('Cannot set a descendant department as the parent.');
      }
      visited.add(currentId);

      const ancestor = await this.prisma.team.findFirst({
        where: { id: currentId, organizationId },
        select: { id: true, parentTeamId: true },
      });

      if (!ancestor) {
        if (isDirectParent) {
          throw new BadRequestException('Parent department not found in this organization.');
        }
        break;
      }

      isDirectParent = false;
      currentId = ancestor.parentTeamId;
    }
  }

  /** A team member must first be a member of the organization the team belongs to. */
  private async assertOrgMember(
    userId: string,
    organizationId: string,
    Failure: typeof BadRequestException | typeof ForbiddenException = BadRequestException,
  ): Promise<void> {
    const member = await this.prisma.member.findFirst({
      where: { userId, organizationId },
      select: { id: true },
    });
    if (!member) {
      throw new Failure(
        Failure === ForbiddenException
          ? 'You are not a member of this organization.'
          : 'That person is not a member of this organization.',
      );
    }
  }
}
