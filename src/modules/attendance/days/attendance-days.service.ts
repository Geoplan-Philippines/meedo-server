import { Injectable } from '@nestjs/common';
import { AttendanceEventType, AttendanceOrigin, Prisma } from '@prisma/client';

import { APP_IN_EVENT_TYPES, APP_PUNCH_ORIGINS, MAX_SESSION_MS } from '../constants/attendance.constants';
import { computeBillableHours, toAttendanceDateString } from '../utils/attendance-day.util';
import {
  PairablePunch,
  PairingDay,
  PunchAssignment,
  pairAttendancePunches,
  replayDay,
} from '../utils/attendance-pairing.util';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How far before the first re-paired punch to look for days still in progress. */
const SEED_LOOKBACK_MS = DAY_MS;

const PUNCH_SELECT = {
  id: true,
  eventType: true,
  timestamp: true,
  attendanceDate: true,
  origin: true,
  deploymentId: true,
} satisfies Prisma.AttendanceEventSelect;

type StoredPunch = Prisma.AttendanceEventGetPayload<{ select: typeof PUNCH_SELECT }>;

export interface DayRepairOutcome {
  assignments: Map<string, PunchAssignment>;
  /** `YYYY-MM-DD` of every attendance day whose row was written or removed. */
  affectedDates: string[];
}

/**
 * Keeps an employee's attendance days in step with their punches. Any write that
 * adds or voids a punch calls `repairEmployeeDays` from the earliest punch it
 * touched: every later punch is re-paired (so a late door tap or a correction can
 * move an overnight clock-out to the right day) and every affected day row is
 * rewritten from the result.
 */
@Injectable()
export class AttendanceDaysService {
  /** Serializes attendance writes for one employee until the transaction ends. */
  async lockEmployee(tx: Prisma.TransactionClient, employeeId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${employeeId}))`;
  }

  /**
   * Re-pair the employee's non-voided punches at or after `from` and rewrite the
   * affected days. `extraDayKeys` names days that may have lost their last punch
   * (for example the day of a punch that was just voided) so empty ones are removed.
   */
  async repairEmployeeDays(
    tx: Prisma.TransactionClient,
    employeeId: string,
    from: Date,
    extraDayKeys: Date[] = [],
  ): Promise<DayRepairOutcome> {
    await this.lockEmployee(tx, employeeId);

    const { seedDays, seedPunches } = await this.loadSeedDays(tx, employeeId, from);
    const tail = await tx.attendanceEvent.findMany({
      where: { employeeId, voidedAt: null, timestamp: { gte: from } },
      select: PUNCH_SELECT,
      orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
    });

    const { assignments, days } = pairAttendancePunches(tail, seedDays);
    await this.persistAssignments(tx, tail, assignments);

    const candidateKeys = new Set<number>([
      ...seedDays.map((day) => day.dayKey.getTime()),
      ...tail.map((punch) => punch.attendanceDate.getTime()),
      ...[...assignments.values()].map((assignment) => assignment.dayKey.getTime()),
      ...extraDayKeys.map((dayKey) => dayKey.getTime()),
    ]);
    const punchesByDay = groupPunchesByDay([
      ...seedPunches,
      ...tail.map((punch) => ({ ...punch, attendanceDate: assignments.get(punch.id)!.dayKey })),
    ]);

    await this.persistDays(tx, employeeId, days, candidateKeys, punchesByDay);

    return {
      assignments,
      affectedDates: [...candidateKeys].map((time) => toAttendanceDateString(new Date(time))),
    };
  }

  /**
   * Days that can still take a punch at `from`: any day with a punch in the 24 h
   * before it. Their full punch list is loaded so their state can be replayed.
   */
  private async loadSeedDays(
    tx: Prisma.TransactionClient,
    employeeId: string,
    from: Date,
  ): Promise<{ seedDays: PairingDay[]; seedPunches: StoredPunch[] }> {
    const recent = await tx.attendanceEvent.findMany({
      where: {
        employeeId,
        voidedAt: null,
        timestamp: { gte: new Date(from.getTime() - SEED_LOOKBACK_MS), lt: from },
      },
      select: { attendanceDate: true },
      distinct: ['attendanceDate'],
    });
    if (recent.length === 0) return { seedDays: [], seedPunches: [] };

    const seedPunches = await tx.attendanceEvent.findMany({
      where: {
        employeeId,
        voidedAt: null,
        attendanceDate: { in: recent.map((row) => row.attendanceDate) },
        timestamp: { lt: from },
      },
      select: PUNCH_SELECT,
      orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
    });

    const seedDays = [...groupPunchesByDay(seedPunches).entries()]
      .map(([time, punches]) => replayDay(new Date(time), punches))
      .filter((day): day is PairingDay => day !== null);
    return { seedDays, seedPunches };
  }

  /** Store each re-paired punch's day, one update per destination day. */
  private async persistAssignments(
    tx: Prisma.TransactionClient,
    punches: StoredPunch[],
    assignments: Map<string, PunchAssignment>,
  ): Promise<void> {
    const movedByDay = new Map<number, string[]>();
    for (const punch of punches) {
      const dayKey = assignments.get(punch.id)!.dayKey;
      if (dayKey.getTime() === punch.attendanceDate.getTime()) continue;
      movedByDay.set(dayKey.getTime(), [...(movedByDay.get(dayKey.getTime()) ?? []), punch.id]);
    }
    for (const [time, ids] of movedByDay) {
      await tx.attendanceEvent.updateMany({
        where: { id: { in: ids } },
        data: { attendanceDate: new Date(time) },
      });
    }
  }

  /**
   * Upsert every candidate day that still has a clock-in, and remove candidate
   * days left with none. A new day row takes its "Working for" from its first app
   * clock-in; an existing row keeps its account (set at clock-in or by a correction).
   */
  private async persistDays(
    tx: Prisma.TransactionClient,
    employeeId: string,
    days: PairingDay[],
    candidateKeys: Set<number>,
    punchesByDay: Map<number, PunchLike[]>,
  ): Promise<void> {
    const keptKeys = new Set<number>();
    for (const day of days) {
      const time = day.dayKey.getTime();
      if (!candidateKeys.has(time)) continue;
      keptKeys.add(time);

      const lastOut = day.openSessionStartAt ? null : day.lastOutAt;
      const values = {
        firstIn: day.firstInAt,
        lastOut,
        billableHours: lastOut ? computeBillableHours(day.firstInAt, lastOut) : null,
        sessionOpenedAt: day.openSessionStartAt,
      };
      await tx.attendance.upsert({
        where: { employeeId_date: { employeeId, date: day.dayKey } },
        create: {
          employeeId,
          date: day.dayKey,
          ...values,
          deploymentId: firstAppClockIn(punchesByDay.get(time) ?? [])?.deploymentId ?? null,
        },
        update: values,
      });
    }

    const emptied = [...candidateKeys].filter((time) => !keptKeys.has(time)).map((time) => new Date(time));
    if (emptied.length > 0) {
      await tx.attendance.deleteMany({ where: { employeeId, date: { in: emptied } } });
    }
  }
}

interface PunchLike extends PairablePunch {
  attendanceDate: Date;
  origin: AttendanceOrigin;
  deploymentId: string | null;
}

function groupPunchesByDay<T extends PunchLike>(punches: T[]): Map<number, T[]> {
  const byDay = new Map<number, T[]>();
  for (const punch of punches) {
    const time = punch.attendanceDate.getTime();
    byDay.set(time, [...(byDay.get(time) ?? []), punch]);
  }
  return byDay;
}

/** The earliest clock-in a person made from the app or through a correction. */
export function firstAppClockIn<T extends { eventType: AttendanceEventType; origin: AttendanceOrigin; timestamp: Date }>(
  punches: T[],
): T | undefined {
  return [...punches]
    .filter((punch) => APP_IN_EVENT_TYPES.has(punch.eventType) && APP_PUNCH_ORIGINS.includes(punch.origin))
    .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime())[0];
}

/** A day whose session opened more than 16 hours ago and was never closed. */
export function isMissingTimeOut(sessionOpenedAt: Date | null, now: Date = new Date()): boolean {
  return sessionOpenedAt !== null && now.getTime() - sessionOpenedAt.getTime() > MAX_SESSION_MS;
}
