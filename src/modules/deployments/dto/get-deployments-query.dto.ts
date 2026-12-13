import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

import { toBoolean } from '../../../common/dto/list-query.dto';

export class GetDeploymentsQueryDTO {
  @ApiPropertyOptional({ format: 'uuid', description: "Only this client's deployments" })
  @IsOptional()
  @IsUUID()
  clientId?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  includeArchived?: boolean;
}
