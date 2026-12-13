import { IsOptional, IsString, IsNotEmpty, IsDateString, IsInt, Min, Max, IsEnum } from 'class-validator';
import { Type } from 'class-transformer';
import { AuditModule } from '@prisma/client';

const AUDIT_LOG_MODULES = ['ATTENDANCE', 'TIMESHEET', 'DEPLOYMENTS'] as const;

export class GetAuditLogsQueryDTO {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page: number = 1;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  limit: number = 50;

  @IsOptional()
  @IsEnum(AUDIT_LOG_MODULES)
  module?: (typeof AUDIT_LOG_MODULES)[number];

  /** Required. A team UUID or the special value 'NO_DEPARTMENT'. */
  @IsNotEmpty()
  @IsString()
  teamId!: string;

  @IsOptional()
  @IsString()
  employeeId?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
