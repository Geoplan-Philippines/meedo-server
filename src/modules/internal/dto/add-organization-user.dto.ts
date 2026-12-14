import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';

import { ORGANIZATION_ROLES, type OrganizationRole } from '../platform.constants';
import { OrganizationPersonDTO } from './organization-person.dto';

export class AddOrganizationUserDTO extends OrganizationPersonDTO {
  @ApiPropertyOptional({ enum: ORGANIZATION_ROLES, default: 'member' })
  @IsOptional()
  @IsIn(ORGANIZATION_ROLES, { message: `Role must be one of: ${ORGANIZATION_ROLES.join(', ')}.` })
  role?: OrganizationRole;

  @ApiPropertyOptional({ description: 'A team of this organization to add the user to' })
  @IsOptional()
  @IsUUID('all', { message: 'teamId must be a team id.' })
  teamId?: string;
}
