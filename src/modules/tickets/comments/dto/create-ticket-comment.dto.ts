import { ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

import { TICKET_COMMENT_MAX_LENGTH } from '../../constants/ticket.constants';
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
}
