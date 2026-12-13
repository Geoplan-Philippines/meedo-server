import { AttendanceUpdatesGuard } from './attendance-updates.guard';
import { Module } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { AttendanceController } from './attendance.controller';
import { HikvisionClient } from './biometrics/hikvision.client';
import { BiometricSyncService } from './biometrics/biometric-sync.service';
import { AttendanceUpdatesService } from './attendance-updates.service';
import { ScheduleAssignmentsModule } from '../settings/attendance/assignments/schedule-assignments.module';
import { AttendanceBoardController } from './board/attendance-board.controller';
import { AttendanceBoardService } from './board/attendance-board.service';
import { AttendanceDaysService } from './days/attendance-days.service';
import { AttendanceCorrectionsController } from './corrections/attendance-corrections.controller';
import { AttendanceCorrectionsService } from './corrections/attendance-corrections.service';

@Module({
  imports: [ScheduleAssignmentsModule],
  controllers: [AttendanceController, AttendanceBoardController, AttendanceCorrectionsController],
  providers: [
    AttendanceService,
    AttendanceUpdatesService,
    AttendanceUpdatesGuard,
    HikvisionClient,
    BiometricSyncService,
    AttendanceBoardService,
    AttendanceDaysService,
    AttendanceCorrectionsService,
  ],
  exports: [AttendanceService, AttendanceDaysService],
})
export class AttendanceModule {}
