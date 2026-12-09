import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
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

  @ValidateIf((o) => o.employeeCode !== undefined)
  @Transform(trimString)
  @IsString()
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

  /** Role change; only 'admin' and 'member' are assignable here. */
  @IsOptional()
  @IsIn(['admin', 'member'])
  role?: 'admin' | 'member';
}
