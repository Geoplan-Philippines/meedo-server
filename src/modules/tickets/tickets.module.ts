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
import { MailService } from '../../core/mail/mail.service';
import { TicketClientMailService } from './external/ticket-client-mail.service';
import { ClientIntakeLinksController } from './intake-links/client-intake-links.controller';
import { ClientIntakeLinksService } from './intake-links/client-intake-links.service';
import { PublicSupportController } from './public/public-support.controller';
import { PublicSupportService } from './public/public-support.service';
import { PublicTrackingController } from './public/public-tracking.controller';
import { PublicTrackingService } from './public/public-tracking.service';
import { TicketTrackingLinksController } from './tracking-links/ticket-tracking-links.controller';
import { TicketTrackingLinksService } from './tracking-links/ticket-tracking-links.service';
import { AuditLogModule } from '../audit-log/audit-log.module';

@Module({
  imports: [CloudinaryModule, AuditLogModule],
  controllers: [
    TicketsController,
    TicketCommentsController,
    TicketAttachmentsController,
    TicketTrackingLinksController,
    ClientIntakeLinksController,
    PublicSupportController,
    PublicTrackingController,
  ],
  providers: [
    TicketsService,
    TicketCommentsService,
    TicketActivityService,
    TicketDepartmentAccessService,
    TicketMentionsService,
    MailService,
    TicketClientMailService,
    TicketTrackingLinksService,
    ClientIntakeLinksService,
    PublicSupportService,
    PublicTrackingService,
  ],
})
export class TicketsModule {}
