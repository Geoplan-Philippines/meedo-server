import { Module } from '@nestjs/common';
import { AuditLogModule } from '../../audit-log/audit-log.module';
import { TicketCategoriesService } from './services/ticket-categories.service';
import { TicketCategoriesController } from './ticket-categories.controller';

@Module({
  imports: [AuditLogModule],
  controllers: [TicketCategoriesController],
  providers: [TicketCategoriesService],
})
export class TicketCategoriesModule {}
