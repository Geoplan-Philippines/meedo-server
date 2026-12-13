import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';

import { CALENDAR_DATE_MESSAGE, CALENDAR_DATE_PATTERN } from './deployment-fields';

export class UpdateDeployedEmployeeDTO {
  @ApiPropertyOptional({ example: '2026-01-01' })
  @IsOptional()
  @Matches(CALENDAR_DATE_PATTERN, { message: CALENDAR_DATE_MESSAGE })
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-06-30', description: 'Inclusive' })
  @IsOptional()
  @Matches(CALENDAR_DATE_PATTERN, { message: CALENDAR_DATE_MESSAGE })
  endDate?: string;
}
