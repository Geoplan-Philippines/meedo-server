import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsUUID,
  IsEnum,
  IsDateString,
  IsArray,
  IsBoolean,
  IsEmail,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { TicketPriority, TicketSource } from '@prisma/client';

import { toNormalizedEmail, toSingleLine } from '../../../common/transforms/trim.transform';
import {
  REQUESTER_EMAIL_MAX_LENGTH,
  REQUESTER_NAME_MAX_LENGTH,
  TICKET_DESCRIPTION_MAX_LENGTH,
  TICKET_TITLE_MAX_LENGTH,
} from '../constants/ticket.constants';

export class CreateTicketDTO {
  @IsString()
  @IsNotEmpty()
  @MaxLength(TICKET_TITLE_MAX_LENGTH)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(TICKET_DESCRIPTION_MAX_LENGTH)
  description?: string;

  @IsOptional()
  @IsEnum(TicketPriority)
  priority?: TicketPriority;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsUUID()
  ticketStatusId?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsUUID()
  projectId?: string;

  @IsOptional()
  @IsUUID()
  teamId?: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  assigneeIds?: string[];

  /**
   * EXTERNAL files the ticket on behalf of a client: `requesterName` and `requesterEmail` are then
   * required, plus `clientId` or a project that has a client. They are ignored on an INTERNAL ticket.
   */
  @IsOptional()
  @IsEnum(TicketSource)
  source?: TicketSource;

  /** Must match the project's client when the project has one. */
  @IsOptional()
  @IsUUID()
  clientId?: string;

  @IsOptional()
  @Transform(toSingleLine)
  @IsString()
  @MaxLength(REQUESTER_NAME_MAX_LENGTH)
  requesterName?: string;

  @IsOptional()
  @Transform(toNormalizedEmail)
  @IsEmail()
  @MaxLength(REQUESTER_EMAIL_MAX_LENGTH)
  requesterEmail?: string;

  /** EXTERNAL only. Emails the requester their tracking link; on unless set to false. */
  @IsOptional()
  @IsBoolean()
  sendTrackingEmail?: boolean;
}
