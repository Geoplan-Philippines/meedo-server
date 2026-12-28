import { Module } from '@nestjs/common';
import { StatusesService } from './statuses.service';
import { StatusesController } from './statuses.controller';
import { AuditLogModule } from '../../audit-log/audit-log.module';

@Module({
  imports: [AuditLogModule],
  controllers: [StatusesController],
  providers: [StatusesService],
})
export class StatusesModule {}
