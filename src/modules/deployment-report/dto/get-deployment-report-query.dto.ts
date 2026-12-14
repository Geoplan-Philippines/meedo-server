import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class GetDeploymentReportQueryDTO {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a client.' })
  clientId!: string;

  @ApiPropertyOptional({ format: 'uuid', description: "One of the client's deployments; all of them when omitted" })
  @IsOptional()
  @IsUUID()
  deploymentId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiProperty({ example: '2026-06-01' })
  @Matches(CALENDAR_DATE, { message: 'Enter the start date as YYYY-MM-DD.' })
  from!: string;

  @ApiProperty({ example: '2026-06-30', description: 'Inclusive; at most 92 days after `from`' })
  @Matches(CALENDAR_DATE, { message: 'Enter the end date as YYYY-MM-DD.' })
  to!: string;
}
