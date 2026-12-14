import { Module } from '@nestjs/common';

import { InternalController } from './internal.controller';
import { InternalService } from './internal.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { PlatformAuditService } from './platform-audit.service';

/** Platform-owner API at /api/v1/internal, for users with platform_role 'platform_admin'. */
@Module({
  controllers: [InternalController],
  providers: [InternalService, PlatformAuditService, PlatformAdminGuard],
})
export class InternalModule {}
