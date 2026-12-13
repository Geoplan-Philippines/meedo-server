import { AttendanceEventType, TimesheetEntryStatus, TimesheetWorkType } from '@prisma/client';

/** How a listed day reads against the timesheet. Only VERIFIED days count hours. */
export const DEPLOYMENT_DAY_MARKS = [
  'VERIFIED',
  'TIMESHEET_NOT_APPROVED',
  'NO_TIMESHEET',
  'MISSING_TIME_OUT',
  'IN_PROGRESS',
  'NO_ATTENDANCE',
] as const;
export type DeploymentDayMark = (typeof DEPLOYMENT_DAY_MARKS)[number];

export const DEPLOYMENT_DAY_MARK_LABELS: Record<DeploymentDayMark, string> = {
  VERIFIED: 'Verified',
  TIMESHEET_NOT_APPROVED: 'Timesheet not approved',
  NO_TIMESHEET: 'No timesheet',
  MISSING_TIME_OUT: 'Missing time-out',
  IN_PROGRESS: 'In progress',
  NO_ATTENDANCE: 'No attendance',
};

/** Counted hours, split as in the payroll export. */
export interface ReportHours {
  regular: number;
  overtime: number;
  nightDifferential: number;
  restDay: number;
  total: number;
}

export interface ReportPunchTime {
  at: Date;
  /** Office, Field, WFH or Door tap. */
  mode: string;
}

export interface DeploymentReportDay {
  /** `YYYY-MM-DD`, Asia/Manila. */
  date: string;
  /** Mon, Tue, … */
  weekday: string;
  /** The deployment the day is charged to; null on a No attendance day. */
  deploymentName: string | null;
  mark: DeploymentDayMark;
  timeIn: ReportPunchTime | null;
  timeOut: ReportPunchTime | null;
  /** Last out minus first in. Shown for comparison, never counted. */
  clockedHours: number | null;
  /** Hours on the day's timesheet entries, any status, leave and offset excluded. */
  timesheetHours: number;
  counted: ReportHours;
  /** "Project · work order" of the day's entries. */
  projects: string[];
}

export interface DeploymentReportEntry {
  id: string;
  date: string;
  project: string;
  workOrder: string | null;
  description: string;
  hours: number;
  isOvertime: boolean;
  isNightDifferential: boolean;
  workType: TimesheetWorkType;
  status: TimesheetEntryStatus;
  /** Approved, on a Verified day, and not leave or offset. */
  isCounted: boolean;
  approvedBy: string | null;
  approvedAt: Date | null;
}

export interface DeploymentReportPunch {
  id: string;
  /** The attendance day the punch belongs to. */
  date: string;
  at: Date;
  eventType: AttendanceEventType;
  /** "Office in", "Door tap", … */
  typeLabel: string;
  /** Door device, App, Correction, or Automatic time-out (legacy). */
  recordedBy: string;
  latitude: number | null;
  longitude: number | null;
  mapUrl: string | null;
  correction: {
    reason: string;
    requestedBy: string | null;
    approvedBy: string | null;
    decidedAt: Date | null;
  } | null;
}

export interface DeploymentReportSummary {
  verifiedDays: number;
  /** Listed days marked anything but Verified. */
  reviewDays: number;
  hours: ReportHours;
}

export interface DeploymentReportPerson {
  employee: { id: string; name: string; email: string; employeeCode: string | null };
  summary: DeploymentReportSummary;
  days: DeploymentReportDay[];
  entries: DeploymentReportEntry[];
  punches: DeploymentReportPunch[];
}

export interface DeploymentReport {
  client: { id: string; name: string };
  deployments: { id: string; name: string; startDate: string; endDate: string; isArchived: boolean }[];
  from: string;
  to: string;
  people: DeploymentReportPerson[];
  totals: DeploymentReportSummary;
}

/** A finished export, ready to stream. */
export interface DeploymentReportFile {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}
