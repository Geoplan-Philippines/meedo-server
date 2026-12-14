import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

import { trimString } from './member-field.transforms';

export type OnboardMemberRole = 'member' | 'admin' | 'owner';

/** Max length of an employee code or a Hikvision biometrics ID. */
export const MEMBER_CODE_MAX_LENGTH = 50;

export class OnboardMemberDTO {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Name is required' })
  @MaxLength(100)
  name!: string;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  /** HR employee code; every member needs one. Unique across users. */
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Employee code is required' })
  @MaxLength(MEMBER_CODE_MAX_LENGTH)
  employeeCode!: string;

  /** Hikvision device employee number, used to match biometric taps to this user. */
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(MEMBER_CODE_MAX_LENGTH)
  biometricsId?: string;

  @IsOptional()
  @IsString()
  teamId?: string;

  /** Weekly schedule to assign this employee (org attendance settings). */
  @IsOptional()
  @IsUUID()
  weeklyScheduleId?: string;

  @IsOptional()
  @IsIn(['member', 'admin', 'owner'])
  role?: OnboardMemberRole;
}
