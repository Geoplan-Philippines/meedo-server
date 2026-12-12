import { Module } from '@nestjs/common';
import { AuditLogController } from './audit-log.controller';
import { AuditLogService } from './audit-log.service';
import { AuditLogLogger } from './audit-log.logger';

@Module({
  controllers: [AuditLogController],
  providers: [AuditLogService, AuditLogLogger],
  exports: [AuditLogLogger],
})
export class AuditLogModule {}
