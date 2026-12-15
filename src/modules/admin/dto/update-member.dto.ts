import { Transform } from 'class-transformer';
import {
  IsBoolean,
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

  /** Job title on the organization member; pass null or empty string to clear. */
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  jobTitle?: string | null;

  /** Whether this member is a lead of their assigned team/department. */
  @IsOptional()
  @IsBoolean()
  isLead?: boolean;

  /** Re-triggers member onboarding when true. */
  @IsOptional()
  @IsBoolean()
  resetOnboarding?: boolean;

  /** Profile photo URL (https:// or local /avatars/...); pass null or empty string to clear. */
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  image?: string | null;
}
