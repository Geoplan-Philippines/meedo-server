import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';

import { CALENDAR_DATE_MESSAGE, CALENDAR_DATE_PATTERN } from './deployment-fields';

export class AddDeployedEmployeeDTO {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a person.' })
  userId!: string;

  @ApiPropertyOptional({ example: '2026-01-01', description: "Defaults to the deployment's start date" })
  @IsOptional()
  @Matches(CALENDAR_DATE_PATTERN, { message: CALENDAR_DATE_MESSAGE })
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-06-30', description: "Inclusive; defaults to the deployment's end date" })
  @IsOptional()
  @Matches(CALENDAR_DATE_PATTERN, { message: CALENDAR_DATE_MESSAGE })
  endDate?: string;
}
