import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

import { trimString } from './member-field.transforms';

export type InviteMemberRole = 'member' | 'admin';

export class InviteMemberDTO {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  email!: string;

  @IsIn(['member', 'admin'])
  role!: InviteMemberRole;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  jobTitle?: string;

  @IsOptional()
  @IsUUID()
  teamId?: string;
}
