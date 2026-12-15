import { Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard } from '@nestjs/throttler';

import { AuthModule } from '@thallesp/nestjs-better-auth';

import { HealthModule } from './core/health/health.module';
import { auth } from "./core/auth/auth";
import { PrismaModule } from './core/database/prisma.module';
import { RateLimitModule } from './core/security/rate-limit.module';
import { OrganizationStatusModule } from './core/organization-status/organization-status.module';
import { ResponseInteceptor } from './common/interceptors/response.interceptors';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

import { AppController } from './app.controller';
import { AppService } from './app.service';
import { MaintenanceModule } from './modules/maintenance/maintenance.module';
import { TimekeepingModule } from './modules/timekeeping/timekeeping.module';
import { CrmModule } from './modules/crm/crm.module';
import { AdminModule } from './modules/admin/admin.module';
import { StatusesModule } from './modules/settings/statuses/statuses.module';
import { TeamsModule } from './modules/settings/teams/teams.module';
import { MembersModule } from './modules/settings/members/members.module';
import { AttendanceSettingsModule } from './modules/settings/attendance/attendance-settings.module';
import { OrganizationSettingsModule } from './modules/settings/organization/organization.module';
import { ProfileSettingsModule } from './modules/settings/profile/profile.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { SlaPoliciesModule } from './modules/sla/sla-policies.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AuditLogModule } from './modules/audit-log/audit-log.module';
import { DeploymentsModule } from './modules/deployments/deployments.module';
import { DeploymentReportModule } from './modules/deployment-report/deployment-report.module';
import { InternalModule } from './modules/internal/internal.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    ScheduleModule.forRoot(),
    AuthModule.forRoot({ auth }),
    // Must stay right after AuthModule: its global guard reads the session AuthGuard attaches.
    OrganizationStatusModule,
    PrismaModule,
    HealthModule,
    RateLimitModule,
    MaintenanceModule,
    TimekeepingModule,
    CrmModule,
    AdminModule,
    StatusesModule,
    TeamsModule,
    MembersModule,
    AttendanceSettingsModule,
    OrganizationSettingsModule,
    ProfileSettingsModule,
    TicketsModule,
    SlaPoliciesModule,
    AttendanceModule,
    NotificationsModule,
    AuditLogModule,
    DeploymentsModule,
    DeploymentReportModule,
    InternalModule,
    OnboardingModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    },
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseInteceptor,
    },
  ],
})

export class AppModule {}
