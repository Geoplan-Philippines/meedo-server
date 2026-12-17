import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../../core/database/prisma.service';
import { PaginatedResponse } from '../../../common/responses/paginated-api.response';
import { containsInsensitive, pageArgs, termSearchWhere, toPage } from '../../../common/utils/pagination.util';
import { toCalendarDate } from '../../attendance/utils/attendance-day.util';
import { clientDisplayName } from '../../maintenance/projects/utils/display-name';
import { GetMembersQueryDTO, MEMBER_DEPLOYMENT_FILTERS } from './dto/get-members-query.dto';

/** Deployment windows that cover `today` on a deployment that isn't archived. */
function activeDeploymentWhere(organizationId: string, today: Date): Prisma.DeploymentMemberWhereInput {
  return {
    organizationId,
    startDate: { lte: today },
    endDate: { gte: today },
    deployment: { isArchived: false },
  };
}

export function memberListSelect(organizationId: string, today: Date = toCalendarDate(new Date())) {
  return {
    id: true,
    organizationId: true,
    userId: true,
    role: true,
    jobTitle: true,
    onboardingRequired: true,
    onboardingCompletedAt: true,
    onboardingDismissedAt: true,
    createdAt: true,
    user: {
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        teamMembers: {
          where: { team: { organizationId } },
          select: { isLead: true, team: { select: { id: true, name: true } } },
          orderBy: { team: { name: 'asc' as const } },
        },
        deploymentMemberships: {
          where: activeDeploymentWhere(organizationId, today),
          select: {
            endDate: true,
            deployment: {
              select: { id: true, name: true, client: { select: { id: true, displayName: true, customerName: true } } },
            },
          },
          orderBy: { endDate: 'asc' as const },
        },
      },
    },
  } satisfies Prisma.MemberSelect;
}

type MemberListRecord = Prisma.MemberGetPayload<{ select: ReturnType<typeof memberListSelect> }>;

/** A client deployment the person is on today. `endDate` is `YYYY-MM-DD`, inclusive. */
export interface MemberDeployment {
  deploymentId: string;
  deploymentName: string;
  clientId: string;
  clientName: string;
  endDate: string;
}

export type MemberListRow = Omit<MemberListRecord, 'user'> & {
  user: Omit<MemberListRecord['user'], 'deploymentMemberships'>;
  /** Deployments active today; empty means the person is internal today. */
  deployments: MemberDeployment[];
};

@Injectable()
export class MembersService {
  constructor(private readonly prisma: PrismaService) {}

  async listMembers(query: GetMembersQueryDTO, organizationId: string, userId?: string): Promise<PaginatedResponse<MemberListRow>> {
    await this.assertMember(organizationId, userId);
    const today = toCalendarDate(new Date());
    const where: Prisma.MemberWhereInput = {
      organizationId,
      ...(query.role ? { role: query.role } : {}),
      ...(query.teamId ? { user: { teamMembers: { some: { teamId: query.teamId, team: { organizationId } } } } } : {}),
      ...termSearchWhere<Prisma.MemberWhereInput>(query.search, (term) => [
        { user: { name: containsInsensitive(term) } },
        { user: { email: containsInsensitive(term) } },
      ]),
    };
    if (query.deployment) {
      const existing = where.AND ? [where.AND].flat() : [];
      where.AND = [...existing, { user: deploymentFilterWhere(query.deployment, organizationId, today) }];
    }

    const [records, total] = await Promise.all([
      this.prisma.member.findMany({
        where,
        select: memberListSelect(organizationId, today),
        orderBy: [memberOrderBy(query), { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.member.count({ where }),
    ]);
    return toPage(records.map(toMemberListRow), total, query);
  }

  private async assertMember(organizationId: string, userId?: string): Promise<void> {
    if (!userId) throw new ForbiddenException('Sign in as a member of this organization.');
    const member = await this.prisma.member.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { id: true },
    });
    if (!member) throw new ForbiddenException('You are not a member of this organization.');
  }
}

/** `internal`: on no deployment today; `deployed`: on any; a client id: on one of that client's. */
function deploymentFilterWhere(filter: string, organizationId: string, today: Date): Prisma.UserWhereInput {
  const active = activeDeploymentWhere(organizationId, today);
  if (filter === MEMBER_DEPLOYMENT_FILTERS.internal) return { deploymentMemberships: { none: active } };
  if (filter === MEMBER_DEPLOYMENT_FILTERS.deployed) return { deploymentMemberships: { some: active } };
  return { deploymentMemberships: { some: { ...active, deployment: { isArchived: false, clientId: filter } } } };
}

function toMemberListRow(record: MemberListRecord): MemberListRow {
  const { deploymentMemberships, ...user } = record.user;
  return {
    ...record,
    user,
    deployments: deploymentMemberships.map(({ endDate, deployment }) => ({
      deploymentId: deployment.id,
      deploymentName: deployment.name,
      clientId: deployment.client.id,
      clientName: clientDisplayName(deployment.client),
      endDate: endDate.toISOString().slice(0, 10),
    })),
  };
}

function memberOrderBy(query: GetMembersQueryDTO): Prisma.MemberOrderByWithRelationInput {
  const field = query.sortField ?? 'name';
  const order = query.sortOrder ?? (field === 'createdAt' ? 'desc' : 'asc');
  switch (field) {
    case 'name':
      return { user: { name: { sort: order, nulls: 'last' } } };
    case 'email':
      return { user: { email: order } };
    default:
      return { [field]: order };
  }
}
