import { AttendanceEventType } from '@prisma/client';

import { MAX_SESSION_MS, OUT_EVENT_TYPES } from '../constants/attendance.constants';
import { getAttendanceDayKey } from './attendance-day.util';

/** The slice of a punch the pairing engine needs. */
export interface PairablePunch {
  id: string;
  eventType: AttendanceEventType;
  timestamp: Date;
}

/** Running state of one attendance day while punches are paired into it. */
export interface PairingDay {
  /** Instant of company-local midnight of the day's first clock-in (`Attendance.date`). */
  dayKey: Date;
  firstInAt: Date;
  /** Start of the session still open, or null once a clock-out closed it. */
  openSessionStartAt: Date | null;
  /** Latest clock-out that closed a session of this day. */
  lastOutAt: Date | null;
}

export interface PunchAssignment {
  dayKey: Date;
  /** A clock-out that found no clock-in from the last 16 hours to close. */
  isOrphanOut: boolean;
}

export interface PairingResult {
  assignments: Map<string, PunchAssignment>;
  /** Every day that holds a clock-in, seed days included, ordered by first clock-in. */
  days: PairingDay[];
}

const isOut = (eventType: AttendanceEventType): boolean => OUT_EVENT_TYPES.has(eventType);
const isDoorTap = (eventType: AttendanceEventType): boolean => eventType === AttendanceEventType.OFFICE_ACCESS;

/**
 * Apply one punch that already belongs to `day`:
 *  - a clock-out closes the open session (an orphan clock-out changes nothing);
 *  - an app clock-in opens a session, reopening a closed day. A session left open
 *    for more than 16 h is abandoned, so the new clock-in starts a fresh one that
 *    the next clock-out can close;
 *  - a door tap only marks presence: it never reopens a closed day.
 */
export function applyPunchToDay(day: PairingDay, punch: PairablePunch): void {
  if (isOut(punch.eventType)) {
    if (day.openSessionStartAt) {
      day.openSessionStartAt = null;
      day.lastOutAt = punch.timestamp;
    }
    return;
  }
  if (isDoorTap(punch.eventType)) return;
  const isSessionStale =
    day.openSessionStartAt !== null &&
    punch.timestamp.getTime() - day.openSessionStartAt.getTime() > MAX_SESSION_MS;
  if (!day.openSessionStartAt || isSessionStale) day.openSessionStartAt = punch.timestamp;
}

/**
 * Rebuild a day's state from its own punches (already assigned to it), in time
 * order. Returns null for a day with no clock-in (only orphan clock-outs).
 */
export function replayDay(dayKey: Date, punches: PairablePunch[]): PairingDay | null {
  let day: PairingDay | null = null;
  for (const punch of sortPunches(punches)) {
    if (!day) {
      if (isOut(punch.eventType)) continue;
      day = { dayKey, firstInAt: punch.timestamp, openSessionStartAt: punch.timestamp, lastOutAt: null };
      continue;
    }
    applyPunchToDay(day, punch);
  }
  return day;
}

/**
 * Assign each punch to an attendance day so overnight shifts stay on one day.
 * Walking punches in time order, for a punch at `t`:
 *  - a clock-out closes the most recent session opened in the last 16 h; with
 *    none it is an orphan, kept on its own calendar day;
 *  - an app clock-in joins the most recent day with a session open in the last
 *    16 h, else the existing day for `t`'s calendar date (reopening it), else it
 *    starts a new day;
 *  - a door tap joins the most recent day with a session open in the last 16 h,
 *    else the latest day whose first clock-in is within 16 h (open or closed),
 *    else the existing day for `t`'s calendar date, else it starts a new day.
 * `seedDays` are days already in progress before the first punch (built with `replayDay`).
 */
export function pairAttendancePunches(punches: PairablePunch[], seedDays: PairingDay[] = []): PairingResult {
  const days = [...seedDays].sort((a, b) => a.firstInAt.getTime() - b.firstInAt.getTime());
  const assignments = new Map<string, PunchAssignment>();

  for (const punch of sortPunches(punches)) {
    const windowStart = punch.timestamp.getTime() - MAX_SESSION_MS;
    const openDay = findLast(days, (day) =>
      day.openSessionStartAt !== null && day.openSessionStartAt.getTime() >= windowStart,
    );

    if (isOut(punch.eventType)) {
      if (openDay) {
        applyPunchToDay(openDay, punch);
        assignments.set(punch.id, { dayKey: openDay.dayKey, isOrphanOut: false });
      } else {
        assignments.set(punch.id, { dayKey: getAttendanceDayKey(punch.timestamp), isOrphanOut: true });
      }
      continue;
    }

    const recentDay = isDoorTap(punch.eventType) ? findRecentDay(days, windowStart) : undefined;
    const day = openDay ?? recentDay ?? findSameDateDay(days, punch.timestamp) ?? startDay(days, punch.timestamp);
    applyPunchToDay(day, punch);
    assignments.set(punch.id, { dayKey: day.dayKey, isOrphanOut: false });
  }

  return { assignments, days };
}

/** The latest day, if its first clock-in is within the window. */
function findRecentDay(days: PairingDay[], windowStart: number): PairingDay | undefined {
  const latest = days[days.length - 1];
  return latest && latest.firstInAt.getTime() >= windowStart ? latest : undefined;
}

/** The existing day dated `timestamp`'s calendar date (one row per person per date). */
function findSameDateDay(days: PairingDay[], timestamp: Date): PairingDay | undefined {
  const dayKey = getAttendanceDayKey(timestamp).getTime();
  return days.find((day) => day.dayKey.getTime() === dayKey);
}

function startDay(days: PairingDay[], timestamp: Date): PairingDay {
  const day: PairingDay = {
    dayKey: getAttendanceDayKey(timestamp),
    firstInAt: timestamp,
    openSessionStartAt: timestamp,
    lastOutAt: null,
  };
  days.push(day);
  return day;
}

function sortPunches(punches: PairablePunch[]): PairablePunch[] {
  return [...punches].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime() || a.id.localeCompare(b.id));
}

function findLast<T>(items: T[], predicate: (item: T) => boolean): T | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (predicate(items[index])) return items[index];
  }
  return undefined;
}
