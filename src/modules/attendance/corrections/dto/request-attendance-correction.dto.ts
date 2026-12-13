import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { AttendanceCorrectionKind } from '@prisma/client';
import { IsDateString, IsIn, IsNotEmpty, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';

import { MANUAL_EVENT_TYPES, type ManualEventType } from '../../constants/attendance.constants';

export const CORRECTION_REASON_MAX_LENGTH = 500;

/** Corrections an employee may ask for; voiding a punch is admin-only. */
export const REQUESTABLE_CORRECTION_KINDS = [
  AttendanceCorrectionKind.ADD_PUNCH,
  AttendanceCorrectionKind.CHANGE_ACCOUNT,
] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

type WithKind = { kind?: AttendanceCorrectionKind };

/** Shared fields of a correction request and a direct admin correction (each adds its own `kind`). */
export class CorrectionFieldsDTO {
  /** ADD_PUNCH: the punch type to add. */
  @ApiPropertyOptional({ enum: MANUAL_EVENT_TYPES })
  @ValidateIf((dto: WithKind) => dto.kind === AttendanceCorrectionKind.ADD_PUNCH)
  @IsIn(MANUAL_EVENT_TYPES, { message: 'Choose the clock-in or clock-out to add.' })
  eventType?: ManualEventType;

  /** ADD_PUNCH: when the missed punch happened. */
  @ApiPropertyOptional({ format: 'date-time' })
  @ValidateIf((dto: WithKind) => dto.kind === AttendanceCorrectionKind.ADD_PUNCH)
  @IsDateString({}, { message: 'Enter when the missed punch happened.' })
  timestamp?: string;

  /** CHANGE_ACCOUNT: the attendance day to change, `YYYY-MM-DD`. */
  @ApiPropertyOptional({ example: '2026-12-10' })
  @ValidateIf((dto: WithKind) => dto.kind === AttendanceCorrectionKind.CHANGE_ACCOUNT)
  @Matches(ISO_DATE, { message: 'Enter the day as YYYY-MM-DD.' })
  attendanceDate?: string;

  /**
   * "Working for": a deployment id, or null for Internal. Required for
   * CHANGE_ACCOUNT; optional on an added clock-in (omit it to leave the day's account).
   */
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @ValidateIf((dto: CorrectionFieldsDTO) => dto.deploymentId !== undefined && dto.deploymentId !== null)
  @IsUUID('all', { message: 'Choose Internal or one of the active deployments.' })
  deploymentId?: string | null;

  @ApiProperty({ maxLength: CORRECTION_REASON_MAX_LENGTH })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give a reason for the correction.' })
  @MaxLength(CORRECTION_REASON_MAX_LENGTH)
  reason!: string;
}

/** An employee's request to fix their own attendance; an admin approves or rejects it. */
export class RequestAttendanceCorrectionDTO extends CorrectionFieldsDTO {
  @ApiProperty({ enum: REQUESTABLE_CORRECTION_KINDS })
  @IsIn(REQUESTABLE_CORRECTION_KINDS, { message: 'Choose to add a missed punch or change "Working for".' })
  kind!: (typeof REQUESTABLE_CORRECTION_KINDS)[number];
}
