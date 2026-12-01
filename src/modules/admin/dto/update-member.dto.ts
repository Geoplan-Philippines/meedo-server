import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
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

  /** Leave it out to keep the current code. It can be changed but never cleared. */
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trimString)
  @IsString({ message: 'Employee code is required' })
  @IsNotEmpty({ message: 'Employee code is required' })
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
