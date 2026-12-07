import { IsString, MaxLength, MinLength } from 'class-validator';

export class SetPasswordDTO {
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters' })
  @MaxLength(128, { message: 'Password must be at most 128 characters' })
  newPassword!: string;
}
