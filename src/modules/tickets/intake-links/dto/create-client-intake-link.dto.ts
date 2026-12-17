import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

import { toSingleLine } from '../../../../common/transforms/trim.transform';
import { MAX_ALLOWED_EMAIL_DOMAINS } from '../email-domains';

const LABEL_MAX_LENGTH = 150;

export class CreateClientIntakeLinkDTO {
  @ApiProperty({ maxLength: LABEL_MAX_LENGTH, description: 'Shown to the client on the support page.' })
  @Transform(toSingleLine)
  @IsString()
  @IsNotEmpty()
  @MaxLength(LABEL_MAX_LENGTH)
  label!: string;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Locks the link to one of this client\'s projects. null: any active project.' })
  @IsOptional()
  @IsUUID()
  projectId?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Department new tickets go to.' })
  @IsOptional()
  @IsUUID()
  defaultTeamId?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Open status new tickets start in. null: the organization\'s Todo.' })
  @IsOptional()
  @IsUUID()
  defaultStatusId?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @ApiPropertyOptional({ type: [String], example: ['meralco.com.ph'], description: 'Empty: any valid email may submit. A leading "@" and capitals are removed.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ALLOWED_EMAIL_DOMAINS)
  @IsString({ each: true })
  allowedEmailDomains?: string[];
}
