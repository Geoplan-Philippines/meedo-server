import {
  AttendanceEventType,
  AttendanceOrigin,
  TimesheetEntryStatus,
  TimesheetWorkType,
} from '@prisma/client';

import { OUT_EVENT_TYPES } from '../attendance/constants/attendance.constants';
import { isMissingTimeOut } from '../attendance/days/attendance-days.service';
import { toAttendanceDateString } from '../attendance/utils/attendance-day.util';
import { projectDisplayName } from '../maintenance/projects/utils/display-name';
import { payrollBucketOf } from '../timekeeping/timesheet/payroll-bucket';
import {
  DeploymentDayMark,
  DeploymentReport,
  DeploymentReportDay,
  DeploymentReportEntry,
  DeploymentReportPerson,
  DeploymentReportPunch,
  DeploymentReportSummary,
  ReportHours,
  ReportPunchTime,
} from './deployment-report.types';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Leave and offset entries are listed on a client day but never counted. */
const UNCOUNTED_WORK_TYPES = new Set<TimesheetWorkType>([TimesheetWorkType.LEAVE, TimesheetWorkType.OFFSET]);

const PUNCH_MODES: Record<AttendanceEventType, string> = {
  OFFICE_ACCESS: 'Door tap',
  OFFICE_IN: 'Office',
  OFFICE_OUT: 'Office',
  FIELD_IN: 'Field',
  FIELD_OUT: 'Field',
  WFH_IN: 'WFH',
  WFH_OUT: 'WFH',
};

const PUNCH_TYPE_LABELS: Record<AttendanceEventType, string> = {
  OFFICE_ACCESS: 'Door tap',
  OFFICE_IN: 'Office in',
  OFFICE_OUT: 'Office out',
  FIELD_IN: 'Field in',
  FIELD_OUT: 'Field out',
  WFH_IN: 'WFH in',
  WFH_OUT: 'WFH out',
};

const RECORDED_BY_LABELS: Record<AttendanceOrigin, string> = {
  BIOMETRICS: 'Door device',
  MANUAL: 'App',
  CORRECTION: 'Correction',
  AUTO: 'Automatic time-out (legacy)',
};

/* ─── Inputs ─────────────────────────────────────────────── */

export interface ReportPerson {
  id: string;
  name: string | null;
  email: string;
  employeeCode: string | null;
}

export interface ReportSources {
  client: { id: string; name: string };
  /** `YYYY-MM-DD`, inclusive. */
  from: string;
  to: string;
  now: Date;
  deployments: { id: string; name: string; startDate: Date; endDate: Date; isArchived: boolean }[];
  /** Deployed-employee windows in scope (calendar dates at UTC midnight). */
  members: { deploymentId: string; startDate: Date; endDate: Date; user: ReportPerson }[];
  attendances: {
    employeeId: string;
    date: Date;
    firstIn: Date | null;
    lastOut: Date | null;
    billableHours: number | null;
    sessionOpenedAt: Date | null;
    deploymentId: string | null;
  }[];
  entries: {
    id: string;
    userId: string;
    workDate: Date;
    hours: number;
    description: string | null;
    task: string;
    isOvertime: boolean;
    isNightDifferential: boolean;
    workType: TimesheetWorkType;
    status: TimesheetEntryStatus;
    approvedAt: Date | null;
    createdAt: Date;
    approvedBy: { user: { name: string | null; email: string } } | null;
    project: { displayName: string | null; quoteSubject: string | null; workOrderNumber: string | null } | null;
  }[];
  /** Non-voided punches of the people in scope, by attendance day. */
  punches: {
    id: string;
    employeeId: string;
    attendanceDate: Date;
    timestamp: Date;
    eventType: AttendanceEventType;
    origin: AttendanceOrigin;
    latitude: number | null;
    longitude: number | null;
    correction: {
      reason: string;
      decidedAt: Date | null;
      requestedBy: { user: { name: string | null; email: string } } | null;
      decidedBy: { user: { name: string | null; email: string } } | null;
    } | null;
  }[];
}

type SourceAttendance = ReportSources['attendances'][number];
type SourceEntry = ReportSources['entries'][number];
type SourcePunch = ReportSources['punches'][number];

/* ─── Builder ────────────────────────────────────────────── */

/**
 * Lay each deployed person's days in the range against their timesheet:
 *  - a day charged to a deployment in scope is listed and marked Verified,
 *    Timesheet not approved, No timesheet, Missing time-out or In progress;
 *  - a day with no attendance but approved timesheet hours is marked No attendance;
 *  - days charged to Internal or another deployment are left out.
 * Only Verified days count hours, and only their approved non-leave entries.
 */
export function buildDeploymentReport(sources: ReportSources): DeploymentReport {
  const scope = new Set(sources.deployments.map((deployment) => deployment.id));
  const deploymentNames = new Map(sources.deployments.map((deployment) => [deployment.id, deployment.name]));
  const attendanceByDay = indexBy(sources.attendances, (day) => dayKey(day.employeeId, toAttendanceDateString(day.date)));
  const entriesByDay = groupBy(sources.entries, (entry) => dayKey(entry.userId, calendarString(entry.workDate)));
  const punchesByDay = groupBy(sources.punches, (punch) => dayKey(punch.employeeId, toAttendanceDateString(punch.attendanceDate)));

  const people = uniquePeople(sources.members).map((person) => {
    const days: DeploymentReportDay[] = [];
    for (const date of datesInScope(person.id, sources, scope)) {
      const key = dayKey(person.id, date);
      const day = buildDay({
        date,
        attendance: attendanceByDay.get(key),
        entries: entriesByDay.get(key) ?? [],
        punches: punchesByDay.get(key) ?? [],
        scope,
        deploymentNames,
        now: sources.now,
      });
      if (day) days.push(day);
    }

    const listedMarks = new Map(days.map((day) => [day.date, day.mark]));
    const entries = [...listedMarks.keys()]
      .flatMap((date) => (entriesByDay.get(dayKey(person.id, date)) ?? []).map((entry) => toReportEntry(entry, listedMarks.get(date)!)))
      .sort((a, b) => a.date.localeCompare(b.date));
    const punches = days
      .filter((day) => day.mark !== 'NO_ATTENDANCE')
      .flatMap((day) => (punchesByDay.get(dayKey(person.id, day.date)) ?? []).map((punch) => toReportPunch(punch, day.date)))
      .sort((a, b) => a.at.getTime() - b.at.getTime());

    return {
      employee: { id: person.id, name: person.name?.trim() || person.email, email: person.email, employeeCode: person.employeeCode },
      summary: summarize(days),
      days,
      entries,
      punches,
    } satisfies DeploymentReportPerson;
  });

  return {
    client: sources.client,
    deployments: sources.deployments.map((deployment) => ({
      id: deployment.id,
      name: deployment.name,
      startDate: calendarString(deployment.startDate),
      endDate: calendarString(deployment.endDate),
      isArchived: deployment.isArchived,
    })),
    from: sources.from,
    to: sources.to,
    people,
    totals: combineSummaries(people.map((person) => person.summary)),
  };
}

function buildDay(params: {
  date: string;
  attendance: SourceAttendance | undefined;
  entries: SourceEntry[];
  punches: SourcePunch[];
  scope: Set<string>;
  deploymentNames: Map<string, string>;
  now: Date;
}): DeploymentReportDay | null {
  const { date, attendance, entries, punches } = params;
  const approved = entries.filter((entry) => entry.status === TimesheetEntryStatus.APPROVED);

  let mark: DeploymentDayMark;
  if (attendance) {
    if (!attendance.deploymentId || !params.scope.has(attendance.deploymentId)) return null;
    mark = markClientDay(attendance, entries, approved, params.now);
  } else {
    if (approved.length === 0) return null;
    mark = 'NO_ATTENDANCE';
  }

  const sorted = [...punches].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  const firstIn = sorted.find((punch) => !OUT_EVENT_TYPES.has(punch.eventType));
  const lastOut = attendance?.lastOut ? [...sorted].reverse().find((punch) => OUT_EVENT_TYPES.has(punch.eventType)) : undefined;

  return {
    date,
    weekday: WEEKDAYS[new Date(`${date}T00:00:00.000Z`).getUTCDay()],
    deploymentName: attendance?.deploymentId ? params.deploymentNames.get(attendance.deploymentId) ?? null : null,
    mark,
    timeIn: toPunchTime(firstIn),
    timeOut: toPunchTime(lastOut),
    clockedHours: attendance?.lastOut ? attendance.billableHours : null,
    timesheetHours: roundHours(
      entries.filter((entry) => !UNCOUNTED_WORK_TYPES.has(entry.workType)).reduce((sum, entry) => sum + entry.hours, 0),
    ),
    counted: mark === 'VERIFIED' ? countHours(approved) : emptyHours(),
    projects: [...new Set(entries.map(projectLabel))],
  };
}

function markClientDay(
  attendance: SourceAttendance,
  entries: SourceEntry[],
  approved: SourceEntry[],
  now: Date,
): DeploymentDayMark {
  const isOpen = attendance.lastOut === null || attendance.sessionOpenedAt !== null;
  if (isOpen) {
    const openedAt = attendance.sessionOpenedAt ?? attendance.firstIn;
    return isMissingTimeOut(openedAt, now) ? 'MISSING_TIME_OUT' : 'IN_PROGRESS';
  }
  if (approved.length > 0) return 'VERIFIED';
  return entries.length > 0 ? 'TIMESHEET_NOT_APPROVED' : 'NO_TIMESHEET';
}

/** Dates in range covered by the person's windows, plus any client day charged to the scope. */
function datesInScope(userId: string, sources: ReportSources, scope: Set<string>): string[] {
  const dates = new Set<string>();
  const rangeStart = new Date(`${sources.from}T00:00:00.000Z`).getTime();
  const rangeEnd = new Date(`${sources.to}T00:00:00.000Z`).getTime();
  for (const member of sources.members) {
    if (member.user.id !== userId) continue;
    const start = Math.max(rangeStart, member.startDate.getTime());
    const end = Math.min(rangeEnd, member.endDate.getTime());
    for (let time = start; time <= end; time += DAY_MS) dates.add(new Date(time).toISOString().slice(0, 10));
  }
  for (const day of sources.attendances) {
    if (day.employeeId !== userId || !day.deploymentId || !scope.has(day.deploymentId)) continue;
    const date = toAttendanceDateString(day.date);
    if (date >= sources.from && date <= sources.to) dates.add(date);
  }
  return [...dates].sort();
}

function countHours(approved: SourceEntry[]): ReportHours {
  const hours = emptyHours();
  for (const entry of approved) {
    if (UNCOUNTED_WORK_TYPES.has(entry.workType)) continue;
    const bucket = payrollBucketOf(entry);
    if (bucket === 'ot') hours.overtime += entry.hours;
    else if (bucket === 'nd') hours.nightDifferential += entry.hours;
    else if (bucket === 'rd') hours.restDay += entry.hours;
    else hours.regular += entry.hours;
    hours.total += entry.hours;
  }
  return roundAllHours(hours);
}

function summarize(days: DeploymentReportDay[]): DeploymentReportSummary {
  return {
    verifiedDays: days.filter((day) => day.mark === 'VERIFIED').length,
    reviewDays: days.filter((day) => day.mark !== 'VERIFIED').length,
    hours: roundAllHours(days.reduce((sum, day) => addHours(sum, day.counted), emptyHours())),
  };
}

function combineSummaries(summaries: DeploymentReportSummary[]): DeploymentReportSummary {
  return {
    verifiedDays: summaries.reduce((sum, summary) => sum + summary.verifiedDays, 0),
    reviewDays: summaries.reduce((sum, summary) => sum + summary.reviewDays, 0),
    hours: roundAllHours(summaries.reduce((sum, summary) => addHours(sum, summary.hours), emptyHours())),
  };
}

function toReportEntry(entry: SourceEntry, mark: DeploymentDayMark): DeploymentReportEntry {
  return {
    id: entry.id,
    date: calendarString(entry.workDate),
    project: entry.project ? projectDisplayName(entry.project) : 'No project',
    workOrder: entry.project?.workOrderNumber ?? null,
    description: entry.description?.trim() || entry.task,
    hours: entry.hours,
    isOvertime: entry.isOvertime,
    isNightDifferential: entry.isNightDifferential,
    workType: entry.workType,
    status: entry.status,
    isCounted: mark === 'VERIFIED' && entry.status === TimesheetEntryStatus.APPROVED && !UNCOUNTED_WORK_TYPES.has(entry.workType),
    approvedBy: entry.approvedBy ? personName(entry.approvedBy.user) : null,
    approvedAt: entry.approvedAt,
  };
}

function toReportPunch(punch: SourcePunch, date: string): DeploymentReportPunch {
  const hasGps = punch.latitude !== null && punch.longitude !== null;
  return {
    id: punch.id,
    date,
    at: punch.timestamp,
    eventType: punch.eventType,
    typeLabel: PUNCH_TYPE_LABELS[punch.eventType],
    recordedBy: RECORDED_BY_LABELS[punch.origin],
    latitude: punch.latitude,
    longitude: punch.longitude,
    mapUrl: hasGps ? `https://www.google.com/maps?q=${punch.latitude},${punch.longitude}` : null,
    correction: punch.correction
      ? {
          reason: punch.correction.reason,
          requestedBy: punch.correction.requestedBy ? personName(punch.correction.requestedBy.user) : null,
          approvedBy: punch.correction.decidedBy ? personName(punch.correction.decidedBy.user) : null,
          decidedAt: punch.correction.decidedAt,
        }
      : null,
  };
}

/* ─── Small helpers ──────────────────────────────────────── */

function toPunchTime(punch: SourcePunch | undefined): ReportPunchTime | null {
  return punch ? { at: punch.timestamp, mode: PUNCH_MODES[punch.eventType] } : null;
}

function projectLabel(entry: SourceEntry): string {
  if (!entry.project) return 'No project';
  const name = projectDisplayName(entry.project);
  const workOrder = entry.project.workOrderNumber;
  return workOrder && workOrder !== name ? `${name} · ${workOrder}` : name;
}

function uniquePeople(members: ReportSources['members']): ReportPerson[] {
  const people = new Map(members.map((member) => [member.user.id, member.user]));
  return [...people.values()].sort((a, b) =>
    (a.name?.trim() || a.email).localeCompare(b.name?.trim() || b.email),
  );
}

function personName(user: { name: string | null; email: string }): string {
  return user.name?.trim() || user.email;
}

function emptyHours(): ReportHours {
  return { regular: 0, overtime: 0, nightDifferential: 0, restDay: 0, total: 0 };
}

function addHours(a: ReportHours, b: ReportHours): ReportHours {
  return {
    regular: a.regular + b.regular,
    overtime: a.overtime + b.overtime,
    nightDifferential: a.nightDifferential + b.nightDifferential,
    restDay: a.restDay + b.restDay,
    total: a.total + b.total,
  };
}

function roundHours(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundAllHours(hours: ReportHours): ReportHours {
  return {
    regular: roundHours(hours.regular),
    overtime: roundHours(hours.overtime),
    nightDifferential: roundHours(hours.nightDifferential),
    restDay: roundHours(hours.restDay),
    total: roundHours(hours.total),
  };
}

/** `YYYY-MM-DD` of a calendar-date column (UTC midnight). */
function calendarString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dayKey(userId: string, date: string): string {
  return `${userId}|${date}`;
}

function indexBy<T>(items: T[], key: (item: T) => string): Map<string, T> {
  return new Map(items.map((item) => [key(item), item]));
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = key(item);
    groups.set(group, [...(groups.get(group) ?? []), item]);
  }
  return groups;
}
