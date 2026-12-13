import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';

export class GetActiveDeploymentsQueryDTO {
  @ApiPropertyOptional({ example: '2026-12-10', description: 'Calendar day (Asia/Manila); today when omitted' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the day as YYYY-MM-DD.' })
  date?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Owners and admins only: another employee' })
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}
