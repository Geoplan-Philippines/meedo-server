import { OmitType, PartialType } from '@nestjs/mapped-types';

import { CreateTicketCommentDTO } from './create-ticket-comment.dto';

/** An edit changes the text only: who can see a comment and its files are fixed once it is sent. */
export class UpdateTicketCommentDTO extends PartialType(OmitType(CreateTicketCommentDTO, ['visibility', 'attachments'] as const)) {}
