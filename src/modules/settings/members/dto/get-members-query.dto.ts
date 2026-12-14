import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';

import { ListQueryDTO } from '../../../../common/dto/list-query.dto';

export const MEMBER_SORT_FIELDS = ['name', 'email', 'role', 'createdAt'] as const;
export type MemberSortField = (typeof MEMBER_SORT_FIELDS)[number];

export const MEMBER_ROLES = ['member', 'admin', 'owner'] as const;

/** Values of the `deployment` filter besides a client id. */
export const MEMBER_DEPLOYMENT_FILTERS = { internal: 'internal', deployed: 'deployed' } as const;

const DEPLOYMENT_FILTER_PATTERN = /^(internal|deployed|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** Search matches member name and email; every word must match. */
export class GetMembersQueryDTO extends ListQueryDTO {
  @ApiPropertyOptional({ enum: MEMBER_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(MEMBER_SORT_FIELDS)
  sortField?: MemberSortField;

  @ApiPropertyOptional({ description: 'Only members assigned to this team' })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiPropertyOptional({ enum: MEMBER_ROLES })
  @IsOptional()
  @IsIn(MEMBER_ROLES)
  role?: (typeof MEMBER_ROLES)[number];

  @ApiPropertyOptional({
    description: "'internal' (on no deployment today), 'deployed' (on any), or a client id (on one of that client's deployments today)",
  })
  @IsOptional()
  @Matches(DEPLOYMENT_FILTER_PATTERN, { message: "deployment must be 'internal', 'deployed' or a client id." })
  deployment?: string;
}
