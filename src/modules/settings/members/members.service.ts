import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../../core/database/prisma.service';
import { PaginatedResponse } from '../../../common/responses/paginated-api.response';
import { containsInsensitive, pageArgs, termSearchWhere, toPage } from '../../../common/utils/pagination.util';
import { GetMembersQueryDTO } from './dto/get-members-query.dto';

export function memberListSelect(organizationId: string) {
  return {
    id: true,
    organizationId: true,
    userId: true,
    role: true,
    createdAt: true,
    user: {
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        teamMembers: {
          where: { team: { organizationId } },
          select: { team: { select: { id: true, name: true } } },
          orderBy: { team: { name: 'asc' as const } },
        },
      },
    },
  } satisfies Prisma.MemberSelect;
}

export type MemberListRow = Prisma.MemberGetPayload<{ select: ReturnType<typeof memberListSelect> }>;

@Injectable()
export class MembersService {
  constructor(private readonly prisma: PrismaService) {}

  async listMembers(query: GetMembersQueryDTO, organizationId: string, userId?: string): Promise<PaginatedResponse<MemberListRow>> {
    await this.assertMember(organizationId, userId);
    const where: Prisma.MemberWhereInput = {
      organizationId,
      ...(query.role ? { role: query.role } : {}),
      ...(query.teamId ? { user: { teamMembers: { some: { teamId: query.teamId, team: { organizationId } } } } } : {}),
      ...termSearchWhere<Prisma.MemberWhereInput>(query.search, (term) => [
        { user: { name: containsInsensitive(term) } },
        { user: { email: containsInsensitive(term) } },
      ]),
    };

    const [data, total] = await Promise.all([
      this.prisma.member.findMany({
        where,
        select: memberListSelect(organizationId),
        orderBy: [memberOrderBy(query), { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.member.count({ where }),
    ]);
    return toPage(data, total, query);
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
