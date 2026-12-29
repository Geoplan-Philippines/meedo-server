import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsOptional, IsString, IsUUID } from 'class-validator';
import { TicketPriority, TicketSource } from '@prisma/client';

import { PaginationQueryDTO } from 'src/common/dto/pagination-query.dto';
import { toStringArray } from 'src/common/transforms/to-string-array.transform';
import { TICKET_SORTABLE_FIELDS, TICKET_VIEWS, type TicketSortField, type TicketView } from '../constants/ticket.constants';

export class GetAllTicketsQueryDTO extends PaginationQueryDTO {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  noStatus?: boolean;

  @IsOptional()
  @IsIn(TICKET_VIEWS)
  view?: TicketView;

  @IsOptional()
  @Transform(toStringArray)
  @IsUUID('4', { each: true })
  ticketStatusId?: string[];

  @IsOptional()
  @Transform(toStringArray)
  @IsEnum(TicketPriority, { each: true })
  priority?: TicketPriority[];

  @IsOptional()
  @Transform(toStringArray)
  @IsUUID('4', { each: true })
  teamId?: string[];

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  /** Only tickets on this project (the sidebar's client > project > tickets path). */
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @IsOptional()
  @Transform(toStringArray)
  @IsUUID('4', { each: true })
  assigneeId?: string[];

  /** INTERNAL (staff only) or EXTERNAL (requested by a client). Both when absent. */
  @IsOptional()
  @IsEnum(TicketSource)
  source?: TicketSource;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeArchived?: boolean;

  @IsOptional()
  @IsIn(TICKET_SORTABLE_FIELDS)
  sortField?: TicketSortField;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}
