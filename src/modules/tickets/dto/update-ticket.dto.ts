import { OmitType, PartialType } from '@nestjs/mapped-types';
import { IsArray, IsOptional, IsUUID } from 'class-validator';

import { CreateTicketDTO } from './create-ticket.dto';

/** Set once when the ticket is created; an edit can't turn an internal ticket into a client's, or the reverse. */
const CREATE_ONLY_FIELDS = ['source', 'clientId', 'requesterName', 'requesterEmail', 'sendTrackingEmail'] as const;

export class UpdateTicketDTO extends PartialType(OmitType(CreateTicketDTO, CREATE_ONLY_FIELDS)) {
  // Full replacement set of linked ticket IDs (like `assigneeIds`). Relations are
  // symmetric, so the server mirrors each link on the other ticket.
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  relatedTicketIds?: string[];
}
