import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsDefined, IsNotEmpty, IsObject, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';

import { ORGANIZATION_NAME_MAX_LENGTH, ORGANIZATION_SLUG_MAX_LENGTH, ORGANIZATION_SLUG_PATTERN } from '../platform.constants';
import { OrganizationPersonDTO } from './organization-person.dto';
import { trimLowercase, trimString } from './platform-dto.transforms';

export class CreateOrganizationDTO {
  @ApiProperty({ example: 'Geoplan Philippines Inc.' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(ORGANIZATION_NAME_MAX_LENGTH)
  name!: string;

  @ApiPropertyOptional({
    example: 'geoplan-philippines-inc',
    description: 'Lowercase letters, digits and single hyphens. Generated from the name when missing.',
  })
  @IsOptional()
  @Transform(trimLowercase)
  @IsString()
  @MaxLength(ORGANIZATION_SLUG_MAX_LENGTH)
  @Matches(ORGANIZATION_SLUG_PATTERN, {
    message: 'Slug may only use lowercase letters, digits and single hyphens, like geoplan-philippines-inc.',
  })
  slug?: string;

  @ApiProperty({ type: OrganizationPersonDTO, description: 'Becomes the organization owner' })
  @IsDefined({ message: 'Send the owner: name, email and password.' })
  @IsObject()
  @ValidateNested()
  @Type(() => OrganizationPersonDTO)
  owner!: OrganizationPersonDTO;
}
