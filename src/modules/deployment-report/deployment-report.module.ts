import { Module } from '@nestjs/common';

import { DeploymentReportController } from './deployment-report.controller';
import { DeploymentReportService } from './deployment-report.service';

@Module({
  controllers: [DeploymentReportController],
  providers: [DeploymentReportService],
})
export class DeploymentReportModule {}
