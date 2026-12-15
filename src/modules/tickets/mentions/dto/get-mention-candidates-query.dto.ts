import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min, MaxLength } from 'class-validator';

import { LIST_SEARCH_MAX_LENGTH, trimToUndefined } from '../../../../common/dto/list-query.dto';

export const MENTION_CANDIDATES_DEFAULT_LIMIT = 8;
export const MENTION_CANDIDATES_MAX_LIMIT = 20;

/** The @ list: people who can open the ticket, matched by name or email (every word must match). */
export class GetMentionCandidatesQueryDTO {
  @ApiPropertyOptional({ maxLength: LIST_SEARCH_MAX_LENGTH, description: 'Name or email, case-insensitive' })
  @IsOptional()
  @Transform(trimToUndefined)
  @IsString()
  @MaxLength(LIST_SEARCH_MAX_LENGTH)
  search?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: MENTION_CANDIDATES_MAX_LIMIT, default: MENTION_CANDIDATES_DEFAULT_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MENTION_CANDIDATES_MAX_LIMIT)
  limit: number = MENTION_CANDIDATES_DEFAULT_LIMIT;
}
