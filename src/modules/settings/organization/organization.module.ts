import { Module } from '@nestjs/common';

import { CloudinaryModule } from '../../../shared/cloudinary/cloudinary.module';
import { AuditLogModule } from '../../audit-log/audit-log.module';
import { OrganizationSettingsController } from './organization.controller';
import { OrganizationSettingsService } from './organization.service';

@Module({
  imports: [CloudinaryModule, AuditLogModule],
  controllers: [OrganizationSettingsController],
  providers: [OrganizationSettingsService],
})
export class OrganizationSettingsModule {}
