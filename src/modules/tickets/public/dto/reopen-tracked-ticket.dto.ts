import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

import { toTrimmed } from '../../../../common/transforms/trim.transform';
import { TICKET_COMMENT_MAX_LENGTH } from '../../constants/ticket.constants';

export class ReopenTrackedTicketDTO {
  @ApiPropertyOptional({ maxLength: TICKET_COMMENT_MAX_LENGTH, description: 'Why the problem is still there. Posted as a public reply.' })
  @IsOptional()
  @Transform(toTrimmed)
  @IsString()
  @MaxLength(TICKET_COMMENT_MAX_LENGTH)
  reason?: string;
}
