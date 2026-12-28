import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsUUID } from 'class-validator';

import { PaginationQueryDTO } from '../../../../common/dto/pagination-query.dto';

export class GetTimesheetAuditLogsQueryDTO extends PaginationQueryDTO {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional({ example: '2026-06-22', format: 'date' })
  @IsOptional()
  @IsDateString()
  periodStart?: string;

  @ApiPropertyOptional({ example: '2026-06-28', format: 'date' })
  @IsOptional()
  @IsDateString()
  periodEnd?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Filter to a single timesheet entry; allows non-admin access.' })
  @IsOptional()
  @IsUUID()
  entryId?: string;
}
