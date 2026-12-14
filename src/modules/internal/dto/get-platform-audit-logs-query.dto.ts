import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';

import { PaginationQueryDTO } from '../../../common/dto/pagination-query.dto';
import { PLATFORM_AUDIT_ACTIONS, type PlatformAuditAction } from '../platform.constants';

export class GetPlatformAuditLogsQueryDTO extends PaginationQueryDTO {
  @ApiPropertyOptional({ enum: PLATFORM_AUDIT_ACTIONS })
  @IsOptional()
  @IsIn(PLATFORM_AUDIT_ACTIONS)
  action?: PlatformAuditAction;

  @ApiPropertyOptional({ description: 'Only actions on this organization' })
  @IsOptional()
  @IsUUID('all')
  organizationId?: string;
}
