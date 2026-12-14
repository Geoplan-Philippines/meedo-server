import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { OrganizationStatusGuard } from './organization-status.guard';
import { OrganizationStatusService } from './organization-status.service';

/**
 * Blocks org-scoped requests for suspended organizations. Import it in
 * AppModule directly after AuthModule.forRoot(): Nest registers global guards
 * in module order, so OrganizationStatusGuard then runs after the AuthGuard.
 */
@Global()
@Module({
  providers: [OrganizationStatusService, { provide: APP_GUARD, useClass: OrganizationStatusGuard }],
  exports: [OrganizationStatusService],
})
export class OrganizationStatusModule {}
