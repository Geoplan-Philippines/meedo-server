import { ApiPropertyOptional } from '@nestjs/swagger';
import { TicketCommentVisibility } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';

import { TICKET_COMMENT_MAX_LENGTH } from '../../constants/ticket.constants';
import { TicketAttachmentDTO } from '../../attachments/dto/ticket-attachment.dto';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '../../attachments/ticket-attachment';
import { MAX_MENTIONS_PER_COMMENT, MENTION_USER_ID_PATTERN } from '../../mentions/comment-mentions';

export class CreateTicketCommentDTO {
  /** Mentions are written inline as `@[Name](userId)`. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(TICKET_COMMENT_MAX_LENGTH)
  body!: string;

  /** When set, the new comment is a reply to this (top-level) comment. */
  @IsOptional()
  @IsUUID()
  parentId?: string;

  /** The user ids mentioned in `body`. When sent, it must match the body's mentions exactly. */
  @ApiPropertyOptional({ type: [String], maxItems: MAX_MENTIONS_PER_COMMENT, example: ['user_123'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MENTIONS_PER_COMMENT)
  @IsString({ each: true })
  @Matches(MENTION_USER_ID_PATTERN, { each: true, message: 'Each mentioned user id must be a valid id.' })
  mentionUserIds?: string[];

  /**
   * PUBLIC sends the comment to the client on an EXTERNAL ticket: it shows on their tracking page
   * and is emailed to them. Mentions become plain names. Always INTERNAL on an INTERNAL ticket.
   */
  @ApiPropertyOptional({ enum: TicketCommentVisibility, default: TicketCommentVisibility.INTERNAL })
  @IsOptional()
  @IsEnum(TicketCommentVisibility)
  visibility?: TicketCommentVisibility;

  /** Files from the ticket attachment upload endpoint. */
  @ApiPropertyOptional({ type: [TicketAttachmentDTO], maxItems: MAX_ATTACHMENTS_PER_MESSAGE })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ATTACHMENTS_PER_MESSAGE)
  @ValidateNested({ each: true })
  @Type(() => TicketAttachmentDTO)
  attachments?: TicketAttachmentDTO[];
}
