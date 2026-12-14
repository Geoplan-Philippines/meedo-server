import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateOrganizationDTO {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  /** Pass a Cloudinary URL to replace the logo, or null to clear it. */
  @IsOptional()
  @IsString()
  logo?: string | null;
}
