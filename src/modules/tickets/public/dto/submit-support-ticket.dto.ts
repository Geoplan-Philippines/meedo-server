import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';

import { toNormalizedEmail, toSingleLine, toTrimmed } from '../../../../common/transforms/trim.transform';
import { TicketAttachmentDTO } from '../../attachments/dto/ticket-attachment.dto';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '../../attachments/ticket-attachment';
import {
  REQUESTER_EMAIL_MAX_LENGTH,
  REQUESTER_NAME_MAX_LENGTH,
  TICKET_DESCRIPTION_MAX_LENGTH,
  TICKET_TITLE_MAX_LENGTH,
} from '../../constants/ticket.constants';

export class SubmitSupportTicketDTO {
  @ApiProperty({ maxLength: REQUESTER_NAME_MAX_LENGTH })
  @Transform(toSingleLine)
  @IsString()
  @IsNotEmpty()
  @MaxLength(REQUESTER_NAME_MAX_LENGTH)
  requesterName!: string;

  @ApiProperty({ maxLength: REQUESTER_EMAIL_MAX_LENGTH })
  @Transform(toNormalizedEmail)
  @IsEmail()
  @MaxLength(REQUESTER_EMAIL_MAX_LENGTH)
  requesterEmail!: string;

  @ApiProperty({ maxLength: TICKET_TITLE_MAX_LENGTH })
  @Transform(toSingleLine)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TICKET_TITLE_MAX_LENGTH)
  title!: string;

  @ApiProperty({ maxLength: TICKET_DESCRIPTION_MAX_LENGTH })
  @Transform(toTrimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TICKET_DESCRIPTION_MAX_LENGTH)
  description!: string;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'One of the listed projects. Ignored when the link is locked to a project.' })
  @IsOptional()
  @IsUUID()
  projectId?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @ApiPropertyOptional({ type: [TicketAttachmentDTO], maxItems: MAX_ATTACHMENTS_PER_MESSAGE })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ATTACHMENTS_PER_MESSAGE)
  @ValidateNested({ each: true })
  @Type(() => TicketAttachmentDTO)
  attachments?: TicketAttachmentDTO[];

  @ApiPropertyOptional({ description: 'Honeypot. Keep it hidden and empty; a filled value is accepted and discarded.' })
  @IsOptional()
  @IsString()
  website?: string;
}
