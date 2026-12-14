import { IsOptional, IsString, Matches } from 'class-validator';

import { PaginationQueryDTO } from 'src/common/dto/pagination-query.dto';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `workingFor` value that keeps only Internal days. */
export const WORKING_FOR_INTERNAL = 'internal';

const WORKING_FOR_PATTERN = /^(internal|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export class GetRosterQueryDTO extends PaginationQueryDTO {
  /** The attendance day to view, `YYYY-MM-DD` (local). Defaults to today. */
  @IsOptional()
  @Matches(ISO_DATE, { message: 'Enter the date as YYYY-MM-DD.' })
  date?: string;

  /** Free-text match on employee name, email, or employee code. */
  @IsOptional()
  @IsString()
  search?: string;

  /** `internal` for Internal days, or a client id for days charged to that client. */
  @IsOptional()
  @Matches(WORKING_FOR_PATTERN, { message: 'Choose Internal or a client.' })
  workingFor?: string;
}
