import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { SUSPENSION_REASON_MAX_LENGTH } from '../platform.constants';
import { trimString } from './platform-dto.transforms';

export class SuspendOrganizationDTO {
  @ApiProperty({ example: 'Pilot paused while the contract is renewed.' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Give a reason for the suspension.' })
  @MaxLength(SUSPENSION_REASON_MAX_LENGTH)
  reason!: string;
}
