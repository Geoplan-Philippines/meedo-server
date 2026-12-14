import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

import {
  PERSON_NAME_MAX_LENGTH,
  PLATFORM_PASSWORD_MAX_LENGTH,
  PLATFORM_PASSWORD_MIN_LENGTH,
} from '../platform.constants';
import { trimLowercase, trimString } from './platform-dto.transforms';

/**
 * A person to add to an organization. When the email already belongs to a user,
 * that user is reused and `name` and `password` are ignored; otherwise both are
 * required to create the user with an email-and-password account.
 */
export class OrganizationPersonDTO {
  @ApiPropertyOptional({ example: 'Juan Dela Cruz', description: 'Required when the email has no user yet' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(PERSON_NAME_MAX_LENGTH)
  name?: string;

  @ApiProperty({ example: 'juan@geoplanph.com', description: 'Stored lowercased' })
  @Transform(trimLowercase)
  @IsEmail({}, { message: 'Enter a valid email address.' })
  email!: string;

  @ApiPropertyOptional({
    minLength: PLATFORM_PASSWORD_MIN_LENGTH,
    description: 'Required when the email has no user yet. Never stored in plain text or logged.',
  })
  @IsOptional()
  @IsString()
  @MinLength(PLATFORM_PASSWORD_MIN_LENGTH, {
    message: `Password must be at least ${PLATFORM_PASSWORD_MIN_LENGTH} characters.`,
  })
  @MaxLength(PLATFORM_PASSWORD_MAX_LENGTH, {
    message: `Password must be at most ${PLATFORM_PASSWORD_MAX_LENGTH} characters.`,
  })
  password?: string;
}
