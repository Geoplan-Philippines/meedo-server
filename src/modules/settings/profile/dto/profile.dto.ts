import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export const PROFILE_NAME_MAX_LENGTH = 100;
export const PROFILE_BIO_MAX_LENGTH = 300;
export const PROFILE_IMAGE_MAX_LENGTH = 500;

function trimValue({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class UpdateMyProfileDTO {
  @IsOptional()
  @Transform(trimValue)
  @IsString()
  @IsNotEmpty({ message: 'Name cannot be empty.' })
  @MaxLength(PROFILE_NAME_MAX_LENGTH)
  name?: string;

  @IsOptional()
  @ValidateIf((_obj, value) => value !== null)
  @Transform(trimValue)
  @IsString()
  @MaxLength(PROFILE_BIO_MAX_LENGTH)
  bio?: string | null;

  @IsOptional()
  @ValidateIf((_obj, value) => value !== null)
  @Transform(trimValue)
  @IsString()
  @MaxLength(PROFILE_IMAGE_MAX_LENGTH)
  image?: string | null;
}

export class UpdateMyPasswordDTO {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword?: string;

  @IsString()
  @IsNotEmpty({ message: 'Enter a new password.' })
  @MinLength(8, { message: 'Password must be at least 8 characters.' })
  @MaxLength(128, { message: 'Password must be 128 characters or fewer.' })
  newPassword!: string;
}
