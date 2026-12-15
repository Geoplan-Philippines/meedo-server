import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, IsOptional, IsNotEmpty, Matches, MaxLength } from 'class-validator';

import { TITLE_PREFIX_PATTERN, normalizeTitlePrefix } from '../../../tickets/utils/ticket-title-prefix';

export class CreateTicketCategoryDTO {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  /**
   * Added to the start of new ticket titles, e.g. BUG becomes "[BUG] ".
   * Stored uppercase without brackets: 2 to 10 letters or digits. Blank or null clears it.
   */
  @ApiPropertyOptional({ type: String, nullable: true, example: 'BUG', pattern: TITLE_PREFIX_PATTERN.source })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => normalizeTitlePrefix(value))
  @IsString()
  @Matches(TITLE_PREFIX_PATTERN, { message: 'Title prefix must be 2 to 10 letters or digits, like BUG.' })
  titlePrefix?: string | null;
}
