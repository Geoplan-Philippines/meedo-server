import { Module } from '@nestjs/common';
import { TicketsService } from './tickets.service';
import { TicketsController } from './tickets.controller';
import { TicketCommentsController } from './comments/ticket-comments.controller';
import { TicketCommentsService } from './comments/ticket-comments.service';
import { TicketActivityService } from './activity/ticket-activity.service';
import { TicketAttachmentsController } from './attachments/ticket-attachments.controller';
import { CloudinaryModule } from '../../shared/cloudinary/cloudinary.module';
import { TicketDepartmentAccessService } from './access/ticket-department-access.service';
import { TicketMentionsService } from './mentions/ticket-mentions.service';

@Module({
  imports: [CloudinaryModule],
  controllers: [TicketsController, TicketCommentsController, TicketAttachmentsController],
  providers: [TicketsService, TicketCommentsService, TicketActivityService, TicketDepartmentAccessService, TicketMentionsService],
})
export class TicketsModule {}
