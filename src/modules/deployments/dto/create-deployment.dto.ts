import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

import {
  CALENDAR_DATE_MESSAGE,
  CALENDAR_DATE_PATTERN,
  DEPLOYMENT_HEADCOUNT_MAX,
  DEPLOYMENT_NAME_MAX_LENGTH,
  DEPLOYMENT_NOTES_MAX_LENGTH,
  TrimString,
  TrimToNull,
} from './deployment-fields';

export class CreateDeploymentDTO {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a client.' })
  clientId!: string;

  @ApiProperty({ example: 'Meralco manpower 2026', maxLength: DEPLOYMENT_NAME_MAX_LENGTH })
  @TrimString()
  @IsString()
  @IsNotEmpty({ message: 'Enter a name for the deployment.' })
  @MaxLength(DEPLOYMENT_NAME_MAX_LENGTH)
  name!: string;

  @ApiProperty({ example: '2026-01-01' })
  @Matches(CALENDAR_DATE_PATTERN, { message: CALENDAR_DATE_MESSAGE })
  startDate!: string;

  @ApiProperty({ example: '2026-06-30', description: 'Inclusive' })
  @Matches(CALENDAR_DATE_PATTERN, { message: CALENDAR_DATE_MESSAGE })
  endDate!: string;

  @ApiPropertyOptional({ nullable: true, minimum: 1, maximum: DEPLOYMENT_HEADCOUNT_MAX, description: 'People the client asked for' })
  @IsOptional()
  @IsInt({ message: 'Headcount must be a whole number.' })
  @Min(1)
  @Max(DEPLOYMENT_HEADCOUNT_MAX)
  headcount?: number | null;

  @ApiPropertyOptional({ nullable: true, maxLength: DEPLOYMENT_NOTES_MAX_LENGTH })
  @IsOptional()
  @TrimToNull()
  @IsString()
  @MaxLength(DEPLOYMENT_NOTES_MAX_LENGTH)
  notes?: string | null;
}
