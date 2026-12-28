import { IsOptional, IsString, IsDateString, IsInt, Min, Max, IsEnum } from 'class-validator';
import { Type } from 'class-transformer';
import { AuditAction, AuditModule } from '@prisma/client';

const AUDIT_LOG_MODULES = [
  'ATTENDANCE', 'TIMESHEET', 'DEPLOYMENTS',
  'TICKETS', 'USERS_AND_ROLES', 'SETTINGS', 'CLIENTS_AND_PROJECTS',
] as const;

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

  @IsOptional()
  @IsEnum(AuditAction)
  action?: AuditAction;

  /** Optional. A team UUID or 'NO_DEPARTMENT'. When omitted, all org entries are returned. */
  @IsOptional()
  @IsString()
  teamId?: string;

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
