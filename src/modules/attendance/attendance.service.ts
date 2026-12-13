import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttendanceEventType, AttendanceOrigin, AttendanceSource, Prisma } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { PaginatedResponse, buildPaginationMeta } from 'src/common/responses/paginated-api.response';
import {
  AttendanceUpdateTarget,
  BiometricIngestResult,
  BiometricTap,
  OFFICE_LOCATION,
} from './biometrics/biometrics.constants';
import { CreateAttendanceEventDTO } from './dto/create-attendance-event.dto';
import { GetActiveDeploymentsQueryDTO } from './dto/get-active-deployments-query.dto';
import { GetAttendanceHistoryQueryDTO } from './dto/get-attendance-history-query.dto';
import { GetRosterQueryDTO, WORKING_FOR_INTERNAL } from './dto/get-roster-query.dto';
import {
  APP_IN_EVENT_TYPES,
  APP_PUNCH_ORIGINS,
  AttendanceEventRecord,
  DailyAttendanceSummary,
  EnrichedAttendanceRecord,
  EVENT_TYPE_SOURCE,
  MAX_SESSION_MS,
  ORG_MANAGER_ROLES,
  RosterEntry,
  RosterResult,
  WorkingFor,
} from './constants/attendance.constants';
import {
  getAttendanceDayKey,
  getAttendanceDayRange,
  parseAttendanceDate,
  toAttendanceDateString,
  toCalendarDate,
} from './utils/attendance-day.util';
import { AttendanceUpdatesService } from './attendance-updates.service';
import { AttendanceDaysService, isMissingTimeOut } from './days/attendance-days.service';
import { deriveDayStatus } from './utils/attendance-status.util';
import {
  WORKING_FOR_SELECT,
  WorkingForDeployment,
  assertDeploymentActiveForEmployee,
  findActiveDeployments,
  toWorkingFor,
  workingForLabel,
} from './utils/working-for.util';
import { ScheduleResolverService } from '../settings/attendance/assignments/resolver/schedule-resolver.service';

/** Biometric batches can touch many employees; give their re-pairing room to finish. */
const INGEST_TRANSACTION_TIMEOUT_MS = 20_000;

const ATTENDANCE_WITH_DEPLOYMENT = {
  deployment: { select: WORKING_FOR_SELECT },
} satisfies Prisma.AttendanceInclude;

type AttendanceWithDeployment = Prisma.AttendanceGetPayload<{ include: typeof ATTENDANCE_WITH_DEPLOYMENT }>;

@Injectable()
export class AttendanceService {
  constructor(
    private prisma: PrismaService,
    private scheduleResolver: ScheduleResolverService,
    private readonly updates: AttendanceUpdatesService,
    private readonly days: AttendanceDaysService,
  ) {}

  async getRegisteredBiometricIds(): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: { biometricsId: { not: null } },
      select: { biometricsId: true },
    });
    return users
      .map((user) => user.biometricsId)
      .filter((biometricsId): biometricsId is string => Boolean(biometricsId));
  }

  /**
   * Deployments a person is on for a calendar day (today by default), for the
   * "Working for" choice at clock-in and in corrections. Only owners and admins
   * may look up someone else.
   */
  async getActiveDeployments(
    organizationId: string,
    callerId: string,
    query: GetActiveDeploymentsQueryDTO = {},
  ): Promise<WorkingFor[]> {
    const employeeId = query.employeeId ?? callerId;
    await this.assertCanViewEmployee(organizationId, callerId, employeeId);
    const calendarDate = query.date ? toCalendarDate(parseAttendanceDate(query.date)) : toCalendarDate(new Date());
    const deployments = await findActiveDeployments(this.prisma, organizationId, employeeId, calendarDate);
    return deployments.map((deployment) => toWorkingFor(deployment)!);
  }

  /**
   * Record an app punch and re-pair the employee's days, atomically. A clock-out
   * with no clock-in from the last 16 hours is refused. The first app clock-in of
   * a day sets its "Working for"; a later clock-in that names a different account
   * is refused, since a day belongs to one account.
   */
  async recordAttendanceEvent(
    organizationId: string,
    employeeId: string,
    body: CreateAttendanceEventDTO,
  ): Promise<AttendanceEventRecord> {
    const timestamp = this.resolveEventTimestamp(body.timestamp);
    const isClockIn = APP_IN_EVENT_TYPES.has(body.eventType);
    if (!isClockIn && body.deploymentId !== undefined) {
      throw new BadRequestException('Choose "Working for" on a clock-in, not a clock-out.');
    }
    const chosen = body.deploymentId
      ? await assertDeploymentActiveForEmployee(this.prisma, organizationId, employeeId, body.deploymentId, toCalendarDate(timestamp))
      : null;

    const { event, affectedDates } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.attendanceEvent.create({
        data: {
          employeeId,
          eventType: body.eventType,
          source: EVENT_TYPE_SOURCE[body.eventType],
          origin: AttendanceOrigin.MANUAL,
          timestamp,
          attendanceDate: getAttendanceDayKey(timestamp),
          deploymentId: chosen?.id ?? null,
          latitude: body.latitude,
          longitude: body.longitude,
        },
      });

      const outcome = await this.days.repairEmployeeDays(tx, employeeId, timestamp);
      const assignment = outcome.assignments.get(created.id)!;
      if (assignment.isOrphanOut) {
        throw new BadRequestException('No clock-in in the last 16 hours. Request a correction instead.');
      }
      if (isClockIn && body.deploymentId !== undefined) {
        await this.applyChosenWorkingFor(tx, employeeId, created.id, assignment.dayKey, chosen);
      }

      return {
        event: { ...created, attendanceDate: assignment.dayKey },
        affectedDates: outcome.affectedDates,
      };
    });

    await this.updates.notifyEmployees('manual', affectedDates.map((date) => ({ employeeId, date })));
    return event;
  }

  /**
   * Set the day's account from this clock-in, unless an earlier app clock-in already
   * set it. Naming a different account than the one already set is a conflict.
   */
  private async applyChosenWorkingFor(
    tx: Prisma.TransactionClient,
    employeeId: string,
    eventId: string,
    dayKey: Date,
    chosen: WorkingForDeployment | null,
  ): Promise<void> {
    const [earlierAppClockIn, day] = await Promise.all([
      tx.attendanceEvent.findFirst({
        where: {
          employeeId,
          attendanceDate: dayKey,
          voidedAt: null,
          id: { not: eventId },
          eventType: { in: [...APP_IN_EVENT_TYPES] },
          origin: { in: [...APP_PUNCH_ORIGINS] },
        },
        select: { id: true },
      }),
      tx.attendance.findUnique({
        where: { employeeId_date: { employeeId, date: dayKey } },
        include: ATTENDANCE_WITH_DEPLOYMENT,
      }),
    ]);

    if (earlierAppClockIn) {
      if ((day?.deploymentId ?? null) !== (chosen?.id ?? null)) {
        throw new ConflictException(
          `This day is already recorded as working for ${workingForLabel(toWorkingFor(day?.deployment))}. Request a correction to change it.`,
        );
      }
      return;
    }
    await tx.attendance.update({
      where: { employeeId_date: { employeeId, date: dayKey } },
      data: { deploymentId: chosen?.id ?? null },
    });
  }

  /**
   * Idempotently ingest raw biometric door taps as `OFFICE_ACCESS` events and
   * re-pair every affected employee. Taps whose `externalId` already exists are
   * skipped, so overlapping poll windows never double-count; taps for unknown
   * biometric IDs are ignored. Returns the number of new events stored.
   *
   * A tap is just a presence mark: it can start a day, but it never closes one and
   * never reopens a day already clocked out.
   */
  async ingestBiometricAccess(taps: BiometricTap[]): Promise<number> {
    return (await this.ingestBiometricAccessDetailed(taps)).ingested;
  }

  /** Ingest a batch and report an explicit outcome for every unique device event. */
  async ingestBiometricAccessDetailed(taps: BiometricTap[]): Promise<BiometricIngestResult> {
    if (taps.length === 0) {
      return { ingested: 0, duplicates: 0, unknown: 0, results: [], affected: [] };
    }

    const unique = [...new Map(taps.map((tap) => [tap.externalId, tap])).values()];
    const existing = await this.prisma.attendanceEvent.findMany({
      where: { externalId: { in: unique.map((tap) => tap.externalId) } },
      select: { externalId: true },
    });
    const existingIds = new Set(existing.map((event) => event.externalId));
    const fresh = unique.filter((tap) => !existingIds.has(tap.externalId));
    if (fresh.length === 0) {
      return {
        ingested: 0,
        duplicates: unique.length,
        unknown: 0,
        results: unique.map((tap) => ({ externalId: tap.externalId, status: 'duplicate' })),
        affected: [],
      };
    }

    const biometricIds = [...new Set(fresh.map((tap) => tap.biometricsId))];
    const users = await this.prisma.user.findMany({
      where: { biometricsId: { in: biometricIds } },
      select: { id: true, biometricsId: true },
    });
    const employeeIdByBiometricId = new Map(users.map((user) => [user.biometricsId, user.id]));

    const known = fresh.flatMap((tap) => {
      const employeeId = employeeIdByBiometricId.get(tap.biometricsId);
      return employeeId ? [{ tap, employeeId }] : [];
    });
    const knownByExternalId = new Map(known.map((item) => [item.tap.externalId, item]));

    const { created, affected } = known.length === 0
      ? { created: [], affected: [] }
      : await this.prisma.$transaction(
          (tx) => this.storeBiometricTaps(tx, known),
          { timeout: INGEST_TRANSACTION_TIMEOUT_MS },
        );

    const createdIds = new Set(created.map((row) => row.externalId));
    const results = unique.map((tap) => {
      if (existingIds.has(tap.externalId)) {
        return { externalId: tap.externalId, status: 'duplicate' as const };
      }
      if (!knownByExternalId.has(tap.externalId)) {
        return { externalId: tap.externalId, status: 'unknown_biometrics_id' as const };
      }
      return {
        externalId: tap.externalId,
        status: createdIds.has(tap.externalId) ? 'ingested' as const : 'duplicate' as const,
      };
    });

    await this.updates.notifyEmployees('biometric', affected);
    return {
      ingested: results.filter((result) => result.status === 'ingested').length,
      duplicates: results.filter((result) => result.status === 'duplicate').length,
      unknown: results.filter((result) => result.status === 'unknown_biometrics_id').length,
      results,
      affected,
    };
  }

  /** Insert the taps, then re-pair each employee from their earliest new tap. */
  private async storeBiometricTaps(
    tx: Prisma.TransactionClient,
    known: { tap: BiometricTap; employeeId: string }[],
  ): Promise<{ created: { externalId: string | null }[]; affected: AttendanceUpdateTarget[] }> {
    const rows = await tx.attendanceEvent.createManyAndReturn({
      data: known.map(({ tap, employeeId }) => ({
        employeeId,
        eventType: AttendanceEventType.OFFICE_ACCESS,
        source: AttendanceSource.OFFICE,
        origin: AttendanceOrigin.BIOMETRICS,
        timestamp: tap.timestamp,
        attendanceDate: getAttendanceDayKey(tap.timestamp),
        externalId: tap.externalId,
        latitude: OFFICE_LOCATION.latitude,
        longitude: OFFICE_LOCATION.longitude,
      })),
      skipDuplicates: true,
      select: { externalId: true, employeeId: true, timestamp: true },
    });

    const earliestByEmployee = new Map<string, Date>();
    for (const row of rows) {
      const earliest = earliestByEmployee.get(row.employeeId);
      if (!earliest || row.timestamp < earliest) earliestByEmployee.set(row.employeeId, row.timestamp);
    }

    const affected: AttendanceUpdateTarget[] = [];
    for (const [employeeId, from] of earliestByEmployee) {
      const outcome = await this.days.repairEmployeeDays(tx, employeeId, from);
      affected.push(...outcome.affectedDates.map((date) => ({ employeeId, date })));
    }
    return { created: rows, affected };
  }

  /** Paginated list of the employee's computed daily attendance, newest first, each graded against its schedule. */
  async getMyAttendanceHistory(
    organizationId: string,
    employeeId: string,
    query: GetAttendanceHistoryQueryDTO,
  ): Promise<PaginatedResponse<EnrichedAttendanceRecord>> {
    const { page, limit, fromDate, toDate } = query;
    const dateFilter = this.buildDayKeyFilter(fromDate, toDate);

    const where: Prisma.AttendanceWhereInput = {
      employeeId,
      ...(dateFilter ? { date: dateFilter } : {}),
    };

    const [records, total] = await Promise.all([
      this.prisma.attendance.findMany({
        where,
        include: ATTENDANCE_WITH_DEPLOYMENT,
        orderBy: { date: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.attendance.count({ where }),
    ]);

    const data = await this.gradeRecords(organizationId, employeeId, records);
    return { data, meta: buildPaginationMeta(total, page, limit) };
  }

  /**
   * Layer the schedule-derived grade onto a page of raw daily records. The
   * employee's schedule and the org policy are resolved once for the whole page;
   * only the weekday entry and holiday match vary per date.
   */
  private async gradeRecords(
    organizationId: string,
    employeeId: string,
    records: AttendanceWithDeployment[],
  ): Promise<EnrichedAttendanceRecord[]> {
    if (records.length === 0) return [];

    const dateOf = (record: AttendanceWithDeployment): string => toAttendanceDateString(record.date);

    const effectiveByDate = await this.scheduleResolver.resolveEffectiveForDates(
      organizationId,
      employeeId,
      records.map(dateOf),
    );

    const now = new Date();
    return records.map((attendance) => {
      const { deployment, ...record } = attendance;
      const effective = effectiveByDate.get(dateOf(attendance))!;
      return {
        ...record,
        workingFor: toWorkingFor(deployment),
        missingTimeOut: isMissingTimeOut(record.sessionOpenedAt, now),
        status: deriveDayStatus(effective, {
          firstIn: record.firstIn,
          lastOut: record.lastOut,
          billableHours: record.billableHours,
        }),
      };
    });
  }

  /** Paginated raw event timeline for the employee, newest first. */
  async getMyAttendanceEvents(
    employeeId: string,
    query: GetAttendanceHistoryQueryDTO,
  ): Promise<PaginatedResponse<AttendanceEventRecord>> {
    const { page, limit, fromDate, toDate } = query;
    const timestampFilter = this.buildTimestampFilter(fromDate, toDate);

    const where: Prisma.AttendanceEventWhereInput = {
      employeeId,
      ...(timestampFilter ? { timestamp: timestampFilter } : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.attendanceEvent.findMany({
        where,
        orderBy: { timestamp: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.attendanceEvent.count({ where }),
    ]);

    return { data, meta: buildPaginationMeta(total, page, limit) };
  }

  /**
   * Computed attendance for a single day, including its ordered punches (voided
   * ones marked) so the client can show how first-in/last-out were derived.
   * Without a date it shows the current day: a day whose session opened in the
   * last 16 hours (an overnight shift) wins over today's calendar date.
   */
  async getDailyAttendance(
    organizationId: string,
    employeeId: string,
    date?: string,
  ): Promise<DailyAttendanceSummary> {
    const dayKey = date ? parseAttendanceDate(date) : await this.resolveCurrentDayKey(employeeId);

    const [attendance, events, effective] = await Promise.all([
      this.prisma.attendance.findUnique({
        where: { employeeId_date: { employeeId, date: dayKey } },
        include: ATTENDANCE_WITH_DEPLOYMENT,
      }),
      this.prisma.attendanceEvent.findMany({
        where: { employeeId, attendanceDate: dayKey },
        orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
      }),
      this.scheduleResolver.resolveEffective(organizationId, employeeId, toAttendanceDateString(dayKey)),
    ]);

    const firstIn = attendance?.firstIn ?? null;
    const lastOut = attendance?.lastOut ?? null;
    const billableHours = attendance?.billableHours ?? null;

    return {
      date: dayKey,
      firstIn,
      lastOut,
      billableHours,
      status: deriveDayStatus(effective, { firstIn, lastOut, billableHours }),
      workingFor: toWorkingFor(attendance?.deployment),
      isWorkingForLocked: events.some((event) =>
        !event.voidedAt && APP_IN_EVENT_TYPES.has(event.eventType) && APP_PUNCH_ORIGINS.includes(event.origin),
      ),
      missingTimeOut: isMissingTimeOut(attendance?.sessionOpenedAt ?? null),
      events,
    };
  }

  /** The day still in progress (session opened in the last 16 h), else today. */
  private async resolveCurrentDayKey(employeeId: string): Promise<Date> {
    const now = new Date();
    const open = await this.prisma.attendance.findFirst({
      where: { employeeId, sessionOpenedAt: { gte: new Date(now.getTime() - MAX_SESSION_MS) } },
      orderBy: { date: 'desc' },
      select: { date: true },
    });
    return open?.date ?? getAttendanceDayKey(now);
  }

  /**
   * Roster of first-in / last-out / clocked hours for a day. Only employees who
   * actually have attendance for the day appear — days with none come back empty
   * so the client can show its "no data yet" state instead of dashed rows. Org
   * managers see everyone; everyone else sees only their own row.
   */
  async getOrganizationRoster(
    organizationId: string,
    callerId: string,
    query: GetRosterQueryDTO,
  ): Promise<RosterResult> {
    const { page, limit, date, search, workingFor } = query;
    const dayKey = date ? parseAttendanceDate(date) : getAttendanceDayKey(new Date());
    const dateStr = toAttendanceDateString(dayKey);
    const manager = await this.isOrgManager(callerId, organizationId);

    const employee: Prisma.UserWhereInput = manager
      ? {
          members: { some: { organizationId } },
          ...(search
            ? {
                OR: [
                  { name: { contains: search, mode: 'insensitive' } },
                  { email: { contains: search, mode: 'insensitive' } },
                  { employeeCode: { contains: search, mode: 'insensitive' } },
                ],
              }
            : {}),
        }
      : { id: callerId, members: { some: { organizationId } } };

    const where: Prisma.AttendanceWhereInput = {
      date: dayKey,
      employee,
      ...this.buildWorkingForFilter(workingFor),
    };

    const [records, total] = await Promise.all([
      this.prisma.attendance.findMany({
        where,
        select: {
          firstIn: true,
          lastOut: true,
          billableHours: true,
          sessionOpenedAt: true,
          deployment: { select: WORKING_FOR_SELECT },
          employee: {
            select: {
              id: true,
              name: true,
              email: true,
              employeeCode: true,
              teamMembers: {
                where: { team: { organizationId } },
                select: { team: { select: { name: true } } },
                take: 1,
              },
            },
          },
        },
        orderBy: { employee: { name: 'asc' } },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.attendance.count({ where }),
    ]);

    const effectiveByUser = await this.scheduleResolver.resolveEffectiveForUsers(
      organizationId,
      records.map((record) => record.employee.id),
      dateStr,
    );

    const now = new Date();
    const data: RosterEntry[] = records.map((record) => {
      const effective = effectiveByUser.get(record.employee.id)!;
      return {
        employeeId: record.employee.id,
        name: record.employee.name,
        email: record.employee.email,
        employeeCode: record.employee.employeeCode,
        department: record.employee.teamMembers[0]?.team.name ?? null,
        firstIn: record.firstIn,
        lastOut: record.lastOut,
        clockedHours: record.billableHours,
        workingFor: toWorkingFor(record.deployment),
        missingTimeOut: isMissingTimeOut(record.sessionOpenedAt, now),
        status: deriveDayStatus(effective, {
          firstIn: record.firstIn,
          lastOut: record.lastOut,
          billableHours: record.billableHours,
        }),
      };
    });

    return {
      data,
      meta: { ...buildPaginationMeta(total, page, limit), viewerIsManager: manager },
    };
  }

  /** `internal` keeps Internal days; a client id keeps days charged to that client's deployments. */
  private buildWorkingForFilter(workingFor: string | undefined): Prisma.AttendanceWhereInput {
    if (!workingFor) return {};
    if (workingFor === WORKING_FOR_INTERNAL) return { deploymentId: null };
    return { deployment: { clientId: workingFor } };
  }

  /** A single employee's day timeline for the roster drill-down. */
  async getEmployeeDayAttendance(
    organizationId: string,
    callerId: string,
    employeeId: string,
    date?: string,
  ): Promise<DailyAttendanceSummary> {
    await this.assertCanViewEmployee(organizationId, callerId, employeeId);
    return this.getDailyAttendance(organizationId, employeeId, date);
  }

  /** A single employee's paginated daily history for the roster drill-down. */
  async getEmployeeHistory(
    organizationId: string,
    callerId: string,
    employeeId: string,
    query: GetAttendanceHistoryQueryDTO,
  ): Promise<PaginatedResponse<EnrichedAttendanceRecord>> {
    await this.assertCanViewEmployee(organizationId, callerId, employeeId);
    return this.getMyAttendanceHistory(organizationId, employeeId, query);
  }

  /** Managers may view anyone in the org; everyone else only themselves. */
  private async assertCanViewEmployee(
    organizationId: string,
    callerId: string,
    employeeId: string,
  ): Promise<void> {
    if (employeeId !== callerId && !(await this.isOrgManager(callerId, organizationId))) {
      throw new ForbiddenException('You may only view your own attendance.');
    }

    const member = await this.prisma.member.findFirst({
      where: { userId: employeeId, organizationId },
      select: { id: true },
    });
    if (!member) {
      throw new NotFoundException('Employee not found in this organization.');
    }
  }

  /** Guard for manager-only actions (e.g. triggering a biometric sync by hand). */
  async assertOrgManager(callerId: string, organizationId: string): Promise<void> {
    if (!(await this.isOrgManager(callerId, organizationId))) {
      throw new ForbiddenException('Only organization managers may perform this action.');
    }
  }

  /** Scope is fixed for this connection; role changes take effect on reconnect. */
  async resolveUpdateScope(userId: string | undefined, organizationId: string | undefined) {
    if (!userId || !organizationId) throw new ForbiddenException('Sign in as a member of this organization.');
    const member = await this.prisma.member.findFirst({
      where: { userId, organizationId }, select: { role: true },
    });
    if (!member?.role) throw new ForbiddenException('A current organization membership is required.');
    return { userId, organizationId, isManager: await this.isOrgManager(userId, organizationId, member) };
  }

  private async isOrgManager(
    userId: string, organizationId: string, membership?: { role: string },
  ): Promise<boolean> {
    const member = membership ?? await this.prisma.member.findFirst({
      where: { userId, organizationId },
      select: { role: true },
    });
    return !!member && (ORG_MANAGER_ROLES as readonly string[]).includes(member.role);
  }

  private resolveEventTimestamp(raw: string | undefined): Date {
    if (!raw) {
      return new Date();
    }
    const timestamp = new Date(raw);
    if (timestamp.getTime() > Date.now()) {
      throw new BadRequestException('Attendance timestamp cannot be in the future.');
    }
    return timestamp;
  }

  /** Filter on the stored day-key (local midnight), inclusive on both ends. */
  private buildDayKeyFilter(
    fromDate: string | undefined,
    toDate: string | undefined,
  ): Prisma.DateTimeFilter | undefined {
    if (!fromDate && !toDate) {
      return undefined;
    }
    return {
      ...(fromDate ? { gte: parseAttendanceDate(fromDate) } : {}),
      ...(toDate ? { lte: parseAttendanceDate(toDate) } : {}),
    };
  }

  /** Filter on event timestamps, inclusive of the whole `toDate` local day. */
  private buildTimestampFilter(
    fromDate: string | undefined,
    toDate: string | undefined,
  ): Prisma.DateTimeFilter | undefined {
    if (!fromDate && !toDate) {
      return undefined;
    }
    return {
      ...(fromDate ? { gte: getAttendanceDayRange(parseAttendanceDate(fromDate)).start } : {}),
      ...(toDate ? { lt: getAttendanceDayRange(parseAttendanceDate(toDate)).end } : {}),
    };
  }
}
