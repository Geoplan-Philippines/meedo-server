import { AttendanceEventType, AttendanceOrigin, AttendanceSource, Prisma } from '@prisma/client';

import { PaginationMeta } from 'src/common/responses/paginated-api.response';
import { AttendanceDayStatus } from '../utils/attendance-status.util';

/**
 * Company timezone (IANA). Single source of truth for the cron schedule and the
 * offset below. Both describe the same zone, so keep them in sync here.
 */
export const COMPANY_TIMEZONE = 'Asia/Manila';

/**
 * Company timezone offset in minutes (`COMPANY_TIMEZONE`, UTC+8, no DST).
 * Attendance days are anchored to this offset so the "first in / last out"
 * policy is evaluated against the employee's local calendar day.
 */
export const ATTENDANCE_TIMEZONE_OFFSET_MINUTES = 8 * 60;

/**
 * Event types an employee may record manually from the web app. Manual office
 * uses its own OFFICE_IN / OFFICE_OUT types so it is never conflated with the
 * biometric OFFICE_ACCESS event ingested from the door device.
 */
export const MANUAL_EVENT_TYPES = [
  AttendanceEventType.OFFICE_IN,
  AttendanceEventType.OFFICE_OUT,
  AttendanceEventType.FIELD_IN,
  AttendanceEventType.FIELD_OUT,
  AttendanceEventType.WFH_IN,
  AttendanceEventType.WFH_OUT,
] as const;

export type ManualEventType = (typeof MANUAL_EVENT_TYPES)[number];

/** Each event type belongs to exactly one attendance source. */
export const EVENT_TYPE_SOURCE: Record<AttendanceEventType, AttendanceSource> = {
  [AttendanceEventType.OFFICE_ACCESS]: AttendanceSource.OFFICE,
  [AttendanceEventType.OFFICE_IN]: AttendanceSource.OFFICE,
  [AttendanceEventType.OFFICE_OUT]: AttendanceSource.OFFICE,
  [AttendanceEventType.FIELD_IN]: AttendanceSource.FIELD,
  [AttendanceEventType.FIELD_OUT]: AttendanceSource.FIELD,
  [AttendanceEventType.WFH_IN]: AttendanceSource.WFH,
  [AttendanceEventType.WFH_OUT]: AttendanceSource.WFH,
};

/** Event types that close a session. */
export const OUT_EVENT_TYPES: ReadonlySet<AttendanceEventType> = new Set([
  AttendanceEventType.OFFICE_OUT,
  AttendanceEventType.FIELD_OUT,
  AttendanceEventType.WFH_OUT,
]);

/** Event types that open or continue a session from the app (everything except OUT and door taps). */
export const APP_IN_EVENT_TYPES: ReadonlySet<AttendanceEventType> = new Set([
  AttendanceEventType.OFFICE_IN,
  AttendanceEventType.FIELD_IN,
  AttendanceEventType.WFH_IN,
]);

/** Origins of punches a person chose to make (app clock-ins and approved corrections). */
export const APP_PUNCH_ORIGINS: readonly AttendanceOrigin[] = [AttendanceOrigin.MANUAL, AttendanceOrigin.CORRECTION];

/**
 * Longest a single session may stay open. A clock-out only closes a clock-in from
 * the last 16 hours, and a day still open past that reads as "Missing time-out".
 */
export const MAX_SESSION_HOURS = 16;
export const MAX_SESSION_MS = MAX_SESSION_HOURS * 60 * 60 * 1000;

/** The account a day is charged to: Internal (null) or a client deployment. */
export interface WorkingFor {
  deploymentId: string;
  deploymentName: string;
  clientId: string;
  clientName: string;
}

export type AttendanceRecord = Prisma.AttendanceGetPayload<object>;
export type AttendanceEventRecord = Prisma.AttendanceEventGetPayload<object>;

/** A materialized day plus its schedule-derived grade (status, expected vs worked, lateness). */
export type EnrichedAttendanceRecord = AttendanceRecord & {
  status: AttendanceDayStatus;
  workingFor: WorkingFor | null;
  missingTimeOut: boolean;
};

/** Computed view of a single attendance day plus its underlying timeline and grade. */
export interface DailyAttendanceSummary {
  date: Date;
  firstIn: Date | null;
  lastOut: Date | null;
  billableHours: number | null;
  status: AttendanceDayStatus;
  workingFor: WorkingFor | null;
  /** True once an app clock-in set the day's account; later clock-ins reuse it. */
  isWorkingForLocked: boolean;
  missingTimeOut: boolean;
  /** Every punch of the day, voided ones included (marked by `voidedAt`). */
  events: AttendanceEventRecord[];
}

/** Organization roles that may view every employee's attendance. Other roles see only their own. */
export const ORG_MANAGER_ROLES = ['owner', 'admin'] as const;

/** One employee's computed attendance for a day, as shown on the org roster. */
export interface RosterEntry {
  employeeId: string;
  name: string | null;
  email: string;
  employeeCode: string | null;
  department: string | null;
  firstIn: Date | null;
  lastOut: Date | null;
  clockedHours: number | null;
  status: AttendanceDayStatus;
  workingFor: WorkingFor | null;
  missingTimeOut: boolean;
}

/**
 * Roster pagination meta plus `viewerIsManager`, so the client can tell whether
 * the caller sees the whole org (and therefore needs the employee search) or
 * only their own row.
 */
export interface RosterMeta extends PaginationMeta {
  viewerIsManager: boolean;
}

export interface RosterResult {
  data: RosterEntry[];
  meta: RosterMeta;
}
