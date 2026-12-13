import { IsDateString, IsIn, IsLatitude, IsLongitude, IsOptional, IsUUID, ValidateIf } from 'class-validator';

import { MANUAL_EVENT_TYPES, type ManualEventType } from '../constants/attendance.constants';

export class CreateAttendanceEventDTO {
  @IsIn(MANUAL_EVENT_TYPES, {
    message: 'Choose a clock-in or clock-out type.',
  })
  eventType!: ManualEventType;

  /**
   * When the event occurred. Optional, and defaults to now. Lets clients record a
   * tap they forgot to log earlier, but never a future timestamp.
   */
  @IsOptional()
  @IsDateString()
  timestamp?: string;

  /** Where the punch happened, captured from the browser's geolocation. */
  @IsOptional()
  @IsLatitude()
  latitude?: number;

  @IsOptional()
  @IsLongitude()
  longitude?: number;

  /**
   * "Working for" on a clock-in: a deployment id, or null for Internal. Omit it to
   * keep the day's current account (later clock-ins of an already-set day).
   */
  @ValidateIf((dto: CreateAttendanceEventDTO) => dto.deploymentId !== undefined && dto.deploymentId !== null)
  @IsUUID('all', { message: 'Choose Internal or one of your active deployments.' })
  deploymentId?: string | null;
}
