import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';

import { toTrimmed } from '../../../../common/transforms/trim.transform';
import { TicketAttachmentDTO } from '../../attachments/dto/ticket-attachment.dto';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '../../attachments/ticket-attachment';
import { TICKET_COMMENT_MAX_LENGTH } from '../../constants/ticket.constants';

export class ReplyToTrackedTicketDTO {
  @ApiProperty({ maxLength: TICKET_COMMENT_MAX_LENGTH })
  @Transform(toTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TICKET_COMMENT_MAX_LENGTH)
  body!: string;

  @ApiPropertyOptional({ type: [TicketAttachmentDTO], maxItems: MAX_ATTACHMENTS_PER_MESSAGE })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ATTACHMENTS_PER_MESSAGE)
  @ValidateNested({ each: true })
  @Type(() => TicketAttachmentDTO)
  attachments?: TicketAttachmentDTO[];
}
