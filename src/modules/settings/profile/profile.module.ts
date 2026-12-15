import { Module } from '@nestjs/common';

import { CloudinaryModule } from '../../../shared/cloudinary/cloudinary.module';
import { ProfileSettingsController } from './profile.controller';
import { ProfileSettingsService } from './profile.service';

@Module({
  imports: [CloudinaryModule],
  controllers: [ProfileSettingsController],
  providers: [ProfileSettingsService],
})
export class ProfileSettingsModule {}
