import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

import { trimString } from './member-field.transforms';
import { MEMBER_CODE_MAX_LENGTH } from './onboard-member.dto';

export class UpdateMemberDTO {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(MEMBER_CODE_MAX_LENGTH)
  employeeCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MEMBER_CODE_MAX_LENGTH)
  biometricsId?: string | null;

  @IsOptional()
  @IsString()
  teamId?: string | null;

  /** Weekly schedule assignment; pass null to clear it. */
  @IsOptional()
  @IsUUID()
  weeklyScheduleId?: string | null;
}
