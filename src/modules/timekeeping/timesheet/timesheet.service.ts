import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, AuditModule, Prisma, TimesheetEntryStatus, TimesheetWorkType } from '@prisma/client';
import ExcelJS from 'exceljs';
import { NotificationsService } from '../../notifications/notifications.service';
import { NOTIFICATION_TYPES, NotificationType } from '../../notifications/notification.types';
import { assertNotFutureWorkDate } from './timesheet-date';
import { payrollBucketOf } from './payroll-bucket';
import { TIMESHEET_DESCRIPTION_MAX_LENGTH } from './timesheet-entry.constants';
import { GetTimesheetTicketsQueryDTO } from './dto/get-timesheet-tickets-query.dto';

import { PrismaService } from '../../../core/database/prisma.service';
import { isOrgAdminRole } from '../../../common/constants/org-roles.constants';
import { PaginatedResponse, buildPaginationMeta } from '../../../common/responses/paginated-api.response';
import { BulkApproveTimesheetEntriesDTO } from './dto/bulk-approve-timesheet-entries.dto';
import { BulkRejectTimesheetEntriesDTO } from './dto/bulk-reject-timesheet-entries.dto';
import { CreateTimesheetEntryDTO } from './dto/create-timesheet-entry.dto';
import { GetTimesheetAuditLogsQueryDTO } from './dto/get-timesheet-audit-logs-query.dto';
import { GetTimesheetEntriesQueryDTO } from './dto/get-timesheet-entries-query.dto';
import { GetTimesheetPeriodLockQueryDTO } from './dto/get-timesheet-period-lock-query.dto';
import { GetTimesheetProjectsQueryDTO } from './dto/get-timesheet-projects-query.dto';
import { GetTimesheetSummaryQueryDTO } from './dto/get-timesheet-summary-query.dto';
import { GetTimesheetSummaryPageQueryDTO, type TimesheetSummaryTab } from './dto/get-timesheet-summary-page-query.dto';
import { escapeLikePattern, searchTerms, sqlDirection, toPage } from '../../../common/utils/pagination.util';
import { LockTimesheetPeriodDTO } from './dto/lock-timesheet-period.dto';
import { SubmitTimesheetWeekDTO } from './dto/submit-timesheet-week.dto';
import { UnlockTimesheetPeriodDTO } from './dto/unlock-timesheet-period.dto';
import { UpdateTimesheetEntryDTO } from './dto/update-timesheet-entry.dto';
import { assertProjectAssignable } from '../../maintenance/projects/utils/assert-project-assignable';
import { CLIENT_DISPLAY_NAME_SQL, PROJECT_DISPLAY_NAME_SQL } from '../../maintenance/projects/utils/display-name';
import { attendanceDayKeyFromCalendarDate, toAttendanceDateString } from '../../attendance/utils/attendance-day.util';
import { WORKING_FOR_SELECT, toWorkingFor, workingForLabel } from '../../attendance/utils/working-for.util';

const MAX_REGULAR_HOURS_PER_DAY = 9;
const MAX_TOTAL_HOURS_PER_DAY = 24;

const TIMESHEET_ENTRY_INCLUDE = {
  ticket: { select: { id: true, ticketNumber: true, title: true } },
  project: {
    select: {
      id:              true,
      workOrderNumber: true,
      status:          true,
      customerName:    true,
      displayName:     true,
      quoteSubject:    true,
      isArchived:      true,
      client:          { select: { customerName: true, displayName: true } },
    },
  },
  approvedBy: {
    select: {
      id:   true,
      user: { select: { id: true, name: true, email: true } },
    },
  },
  rejectedBy: {
    select: {
      id:   true,
      user: { select: { id: true, name: true, email: true } },
    },
  },
} satisfies Prisma.TimesheetEntryInclude;

const TIMESHEET_SUMMARY_ENTRY_INCLUDE = {
  ticket: { select: { id: true, ticketNumber: true, title: true } },
  project: {
    select: {
      id:              true,
      workOrderNumber: true,
      status:          true,
      customerName:    true,
      displayName:     true,
      quoteSubject:    true,
      isArchived:      true,
      client:          { select: { customerName: true, displayName: true } },
    },
  },
  user: {
    select: {
      id:           true,
      name:         true,
      email:        true,
      employeeCode: true,
      teamMembers: {
        select: { team: { select: { id: true, name: true, organizationId: true } } },
      },
    },
  },
  approvedBy: {
    select: {
      id:   true,
      user: { select: { id: true, name: true, email: true } },
    },
  },
  rejectedBy: {
    select: {
      id:   true,
      user: { select: { id: true, name: true, email: true } },
    },
  },
} satisfies Prisma.TimesheetEntryInclude;

const TIMESHEET_PERIOD_LOCK_INCLUDE = {
  lockedBy: { select: { id: true, user: { select: { id: true, name: true, email: true } } } },
  unlockedBy: { select: { id: true, user: { select: { id: true, name: true, email: true } } } },
} satisfies Prisma.TimesheetPeriodLockInclude;

const TIMESHEET_AUDIT_LOG_INCLUDE = {
  actor: { select: { id: true, role: true, user: { select: { id: true, name: true, email: true } } } },
  employee: { select: { id: true, name: true, email: true } },
} satisfies Prisma.AuditLogInclude;

type TimesheetEntryWithRelations = Prisma.TimesheetEntryGetPayload<{ include: typeof TIMESHEET_ENTRY_INCLUDE }>;
type TimesheetSummaryEntry = Prisma.TimesheetEntryGetPayload<{ include: typeof TIMESHEET_SUMMARY_ENTRY_INCLUDE }>;
type TimesheetAuditLogWithRelations = Prisma.AuditLogGetPayload<{ include: typeof TIMESHEET_AUDIT_LOG_INCLUDE }>;

interface TimesheetExportResult {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

interface RawProjectRow {
  id: string;
  name: string;
  work_order_number: string;
  quote_subject: string | null;
  status: string;
  reported_date: Date | null;
  is_archived: boolean;
  customer_name: string | null;
}

interface RawProjectCountRow {
  count: bigint;
}

@Injectable()
export class TimesheetService {
  private readonly logger = new Logger(TimesheetService.name);
  constructor(private prisma: PrismaService, private notifications: NotificationsService) {}

  async getEntries(
    organizationId: string,
    userId: string | undefined,
    query: GetTimesheetEntriesQueryDTO,
  ): Promise<PaginatedResponse<TimesheetEntryWithRelations>> {
    await this.resolveMember(organizationId, userId);

    const { page, limit } = query;
    const where: Prisma.TimesheetEntryWhereInput = {
      organizationId,
      userId,
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...this.buildWorkDateFilter(query.periodStart, query.periodEnd),
    };

    const [entries, total] = await Promise.all([
      this.prisma.timesheetEntry.findMany({
        where,
        include: TIMESHEET_ENTRY_INCLUDE,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.timesheetEntry.count({ where }),
    ]);

    return { data: entries, meta: buildPaginationMeta(total, page, limit) };
  }

  async createEntry(
    organizationId: string, userId: string | undefined, dto: CreateTimesheetEntryDTO,
  ): Promise<TimesheetEntryWithRelations> {
    const member = await this.resolveMember(organizationId, userId);
    const workDate = parseEntryWorkDate(dto.workDate);
    assertNotFutureWorkDate(workDate);
    const work = await this.resolveEntryWork(dto, organizationId, userId!, member.role, member.id);
    const hours = this.resolveEntryHours(dto.workType ?? TimesheetWorkType.REGULAR, dto.hours);
    await this.ensureDateNotLocked(organizationId, workDate);
    await this.ensureDailyHoursLimit(organizationId, userId!, workDate, hours, dto.isOvertime ?? false);
    return this.prisma.$transaction(async tx => {
      const entry = await tx.timesheetEntry.create({ data: {
        organizationId, userId: userId!, ...work, workDate, hours,
        location: dto.location?.trim() || undefined, workType: dto.workType,
        projectDescription: normalizeOptionalString(dto.projectDescription),
        isOvertime: dto.isOvertime ?? false, isNightDifferential: dto.isNightDifferential ?? false,
        status: TimesheetEntryStatus.DRAFT,
      }, include: TIMESHEET_ENTRY_INCLUDE });
      await tx.auditLog.create({ data: { organizationId, module: AuditModule.TIMESHEET, action: AuditAction.ENTRY_CREATED, description: 'Timesheet entry created', actorMemberId: member.id, employeeId: userId!, entityType: 'timesheet_entry', entityId: entry.id, changes: entrySnapshot(entry) as Prisma.InputJsonValue } });
      return entry;
    });
  }

  async updateEntry(
    entryId: string, organizationId: string, userId: string | undefined, dto: UpdateTimesheetEntryDTO,
  ): Promise<TimesheetEntryWithRelations> {
    const member = await this.resolveMember(organizationId, userId);
    const admin = isOrgAdminRole(member.role);
    const existing = await this.prisma.timesheetEntry.findFirst({ where: { id: entryId, organizationId, ...(admin ? {} : { userId }) }, include: TIMESHEET_ENTRY_INCLUDE });
    if (!existing) throw new NotFoundException('Timesheet entry not found.');
    this.assertCanEdit(existing.status, admin);
    if (existing.userId !== userId && existing.status !== TimesheetEntryStatus.SUBMITTED) throw new ForbiddenException('You can correct another person\'s entry only after they submit it.');
    const workDate = dto.workDate !== undefined ? parseDateOnly(dto.workDate) : existing.workDate;
    assertNotFutureWorkDate(workDate);
    const work = await this.resolveEntryWork(dto, organizationId, userId!, member.role, member.id, existing);
    const workType = dto.workType ?? existing.workType;
    const hours = this.resolveEntryHours(workType, dto.hours ?? existing.hours);
    const isOvertime = dto.isOvertime ?? existing.isOvertime;
    await this.ensureDateNotLocked(organizationId, existing.workDate);
    await this.ensureDateNotLocked(organizationId, workDate);
    await this.ensureDailyHoursLimit(organizationId, existing.userId, workDate, hours, isOvertime, entryId);
    const updated = await this.prisma.$transaction(async tx => {
      const entry = await tx.timesheetEntry.update({ where: { id: entryId, organizationId, status: existing.status }, data: {
        ...work, workDate, workType, hours, isOvertime,
        ...(dto.location !== undefined ? { location: dto.location.trim() || 'OFC - DW' } : {}),
        ...(dto.projectDescription !== undefined ? { projectDescription: normalizeOptionalString(dto.projectDescription) } : {}),
        ...(dto.isNightDifferential !== undefined ? { isNightDifferential: dto.isNightDifferential } : {}),
        ...(existing.status === TimesheetEntryStatus.REJECTED ? { status: TimesheetEntryStatus.DRAFT, rejectedAt: null, rejectedByMemberId: null, rejectionReason: null } : {}),
      }, include: TIMESHEET_ENTRY_INCLUDE });
      await tx.auditLog.create({ data: { organizationId, module: AuditModule.TIMESHEET, action: AuditAction.ENTRY_UPDATED, description: 'Timesheet entry updated', actorMemberId: member.id, employeeId: existing.userId, entityType: 'timesheet_entry', entityId: entry.id, changes: entryDiff(existing, entry) as Prisma.InputJsonValue } });
      return entry;
    });
    if (admin && existing.userId !== userId && existing.status === TimesheetEntryStatus.SUBMITTED) await this.notifyTimesheet(NOTIFICATION_TYPES.timesheetEditedByAdmin, [updated], organizationId, userId!);
    return updated;
  }

  async deleteEntry(
    entryId: string,
    organizationId: string,
    userId: string | undefined,
  ): Promise<void> {
    const member = await this.resolveMember(organizationId, userId);
    const existing = await this.findOwnEntryOrThrow(entryId, organizationId, userId!);

    this.assertCanDelete(existing.status);

    await this.ensureDateNotLocked(organizationId, existing.workDate);

    await this.prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          organizationId,
          module: AuditModule.TIMESHEET,
          action: AuditAction.ENTRY_DELETED,
          description: 'Timesheet entry deleted',
          actorMemberId: member.id,
          employeeId: userId!,
          entityType: 'timesheet_entry',
          entityId: existing.id,
          changes: entrySnapshot(existing) as Prisma.InputJsonValue,
        },
      });

      await tx.timesheetEntry.delete({ where: { id: entryId } });
    });
  }

  async submitWeek(
    organizationId: string,
    userId: string | undefined,
    dto: SubmitTimesheetWeekDTO,
  ) {
    const member = await this.resolveMember(organizationId, userId);
    const { start, end } = parsePeriodRange(dto.periodStart, dto.periodEnd);
    await this.ensurePeriodNotLocked(organizationId, start, end);

    const entries = await this.prisma.timesheetEntry.findMany({
      where: {
        organizationId,
        userId,
        status: TimesheetEntryStatus.DRAFT,
        workDate: { gte: start, lte: end },
      },
      include: TIMESHEET_ENTRY_INCLUDE,
      orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }],
    });

    if (entries.length === 0) {
      throw new BadRequestException('No draft timesheet entries found for this period.');
    }

    const submittedAt = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.timesheetEntry.updateMany({
        where: { id: { in: entries.map((entry) => entry.id) } },
        data: { status: TimesheetEntryStatus.SUBMITTED, submittedAt },
      });

      await tx.auditLog.createMany({
        data: entries.map((entry) => ({
          organizationId,
          module: AuditModule.TIMESHEET,
          action: AuditAction.SUBMITTED,
          description: 'Timesheet entry submitted',
          actorMemberId: member.id,
          employeeId: userId!,
          entityType: 'timesheet_entry',
          entityId: entry.id,
          changes: entrySnapshot(entry) as Prisma.InputJsonValue,
        })),
      });

      const submittedEntries = await tx.timesheetEntry.findMany({
        where: { id: { in: entries.map((entry) => entry.id) } },
        include: TIMESHEET_ENTRY_INCLUDE,
        orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }],
      });

      return { submittedCount: submittedEntries.length, entries: submittedEntries };
    });
    await this.notifyTimesheet(NOTIFICATION_TYPES.timesheetSubmitted, result.entries, organizationId, userId!);
    return result;
  }

  /**
   * Approval screen: one page of employees (with all their entries for the
   * period) plus week-level totals in `meta`. Employees are picked, counted
   * and ordered in the database; only the page's entries are loaded.
   */
  async getSummary(
    organizationId: string,
    userId: string | undefined,
    query: GetTimesheetSummaryPageQueryDTO,
  ) {
    const member = await this.resolveMember(organizationId, userId);
    this.ensureAdminMember(member.role);

    const { start, end } = parsePeriodRange(query.periodStart, query.periodEnd);
    const where = this.buildSummaryWhere(organizationId, start, end, query);
    const page = { page: query.page ?? 1, limit: query.limit ?? 10 };
    const employeeSql = summaryEmployeesSql(organizationId, start, end, query);

    const [pageRows, counts, statusGroups, overtime, lock] = await Promise.all([
      this.prisma.$queryRaw<{ user_id: string }[]>(Prisma.sql`
        WITH per_user AS (${employeeSql})
        SELECT pu.user_id
        FROM per_user pu
        JOIN users u ON u.id = pu.user_id
        WHERE ${summaryTabSql(query.tab)}
        ORDER BY LOWER(COALESCE(NULLIF(BTRIM(u.name), ''), u.email)) ${sqlDirection(query.sortOrder)}, pu.user_id
        LIMIT ${page.limit} OFFSET ${(page.page - 1) * page.limit}
      `),
      this.prisma.$queryRaw<SummaryTabCountRow[]>(Prisma.sql`
        WITH per_user AS (${employeeSql})
        SELECT
          COUNT(*) FILTER (WHERE ${summaryTabSql(query.tab)}) AS matching,
          COUNT(*) AS all_count,
          COUNT(*) FILTER (WHERE has_submitted) AS submitted,
          COUNT(*) FILTER (WHERE all_approved) AS approved,
          COUNT(*) FILTER (WHERE has_rejected) AS rejected
        FROM per_user
      `),
      this.prisma.timesheetEntry.groupBy({ by: ['status'], where, _count: { _all: true }, _sum: { hours: true } }),
      this.prisma.timesheetEntry.aggregate({ where: { ...where, isOvertime: true }, _sum: { hours: true } }),
      this.prisma.timesheetPeriodLock.findUnique({
        where: {
          organizationId_periodStart_periodEnd: {
            organizationId,
            periodStart: start,
            periodEnd: end,
          },
        },
      }),
    ]);

    const userIds = pageRows.map((row) => row.user_id);
    const entries = userIds.length
      ? await this.prisma.timesheetEntry.findMany({
          where: { ...where, userId: { in: userIds } },
          include: TIMESHEET_SUMMARY_ENTRY_INCLUDE,
          orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }],
        })
      : [];

    const isLocked = lock?.isLocked ?? false;
    const employees = buildTimesheetSummary(entries, start, end, isLocked, organizationId).employees;
    const byUser = new Map(employees.map((employee) => [employee.userId, employee]));
    const count = counts[0];
    const result = toPage(userIds.flatMap((id) => byUser.get(id) ?? []), Number(count?.matching ?? 0), page);

    return {
      ...result,
      meta: {
        ...result.meta,
        periodStart: start,
        periodEnd: end,
        isLocked,
        totalEmployees: Number(count?.all_count ?? 0),
        totalEntries: statusGroups.reduce((total, group) => total + group._count._all, 0),
        totalHours: roundHours(statusGroups.reduce((total, group) => total + (group._sum.hours ?? 0), 0)),
        overtimeHours: roundHours(overtime._sum.hours ?? 0),
        totalsByStatus: Object.fromEntries(statusGroups.map((group) => [group.status, group._count._all])),
        tabCounts: {
          all: Number(count?.all_count ?? 0),
          submitted: Number(count?.submitted ?? 0),
          approved: Number(count?.approved ?? 0),
          rejected: Number(count?.rejected ?? 0),
        },
      },
    };
  }

  async bulkApproveEntries(
    organizationId: string,
    userId: string | undefined,
    dto: BulkApproveTimesheetEntriesDTO,
  ) {
    const member = await this.resolveMember(organizationId, userId);
    this.ensureAdminMember(member.role);

    const result = await this.prisma.$transaction(async (tx) => {
      const entries = await this.findApprovalTargetEntries(organizationId, dto.entryIds, tx);
      await this.ensureEntriesNotLocked(tx, organizationId, entries);

      const approvableEntries = entries.filter(
        (entry) => entry.status === TimesheetEntryStatus.SUBMITTED || entry.status === TimesheetEntryStatus.DRAFT,
      );
      if (approvableEntries.length === 0) {
        throw new BadRequestException('No timesheet entries available to approve.');
      }

      const approvedAt = new Date();
      const ids = approvableEntries.map((entry) => entry.id);

      await tx.timesheetEntry.updateMany({
        where: { id: { in: ids }, organizationId, status: { in: [TimesheetEntryStatus.SUBMITTED, TimesheetEntryStatus.DRAFT] } },
        data: {
          status: TimesheetEntryStatus.APPROVED,
          approvedAt,
          approvedByMemberId: member.id,
          rejectedAt: null,
          rejectedByMemberId: null,
          rejectionReason: null,
        },
      });

      await tx.auditLog.createMany({
        data: approvableEntries.map((entry) => ({
          organizationId,
          module: AuditModule.TIMESHEET,
          action: AuditAction.APPROVED,
          description: 'Timesheet entry approved',
          actorMemberId: member.id,
          employeeId: entry.userId,
          entityType: 'timesheet_entry',
          entityId: entry.id,
          changes: entrySnapshot(entry) as Prisma.InputJsonValue,
        })),
      });

      const updatedEntries = await tx.timesheetEntry.findMany({
        where: { id: { in: ids } },
        include: TIMESHEET_SUMMARY_ENTRY_INCLUDE,
        orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }],
      });

      return { approvedCount: updatedEntries.length, entries: updatedEntries };
    });
    await this.notifyTimesheet(NOTIFICATION_TYPES.timesheetApproved, result.entries, organizationId, userId!);
    return result;
  }

  async bulkRejectEntries(
    organizationId: string,
    userId: string | undefined,
    dto: BulkRejectTimesheetEntriesDTO,
  ) {
    const member = await this.resolveMember(organizationId, userId);
    this.ensureAdminMember(member.role);

    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException('Rejection reason is required.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const entries = await this.findApprovalTargetEntries(organizationId, dto.entryIds, tx);
      await this.ensureEntriesNotLocked(tx, organizationId, entries);

      const rejectableEntries = entries.filter(
        (entry) => entry.status === TimesheetEntryStatus.SUBMITTED || entry.status === TimesheetEntryStatus.DRAFT,
      );
      if (rejectableEntries.length === 0) {
        throw new BadRequestException('No timesheet entries available to reject.');
      }

      const rejectedAt = new Date();
      const ids = rejectableEntries.map((entry) => entry.id);

      await tx.timesheetEntry.updateMany({
        where: { id: { in: ids }, organizationId, status: { in: [TimesheetEntryStatus.SUBMITTED, TimesheetEntryStatus.DRAFT] } },
        data: {
          status: TimesheetEntryStatus.REJECTED,
          rejectedAt,
          rejectedByMemberId: member.id,
          rejectionReason: reason,
          approvedAt: null,
          approvedByMemberId: null,
        },
      });

      await tx.auditLog.createMany({
        data: rejectableEntries.map((entry) => ({
          organizationId,
          module: AuditModule.TIMESHEET,
          action: AuditAction.REJECTED,
          description: 'Timesheet entry rejected',
          actorMemberId: member.id,
          employeeId: entry.userId,
          entityType: 'timesheet_entry',
          entityId: entry.id,
          changes: { ...entrySnapshot(entry), reason: { from: null, to: reason } } as Prisma.InputJsonValue,
        })),
      });

      const updatedEntries = await tx.timesheetEntry.findMany({
        where: { id: { in: ids } },
        include: TIMESHEET_SUMMARY_ENTRY_INCLUDE,
        orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }],
      });

      return { rejectedCount: updatedEntries.length, entries: updatedEntries };
    });
    await this.notifyTimesheet(NOTIFICATION_TYPES.timesheetRejected, result.entries, organizationId, userId!, reason);
    return result;
  }

  async exportTimesheet(
    organizationId: string,
    userId: string | undefined,
    query: GetTimesheetSummaryQueryDTO,
  ): Promise<TimesheetExportResult> {
    const member = await this.resolveMember(organizationId, userId);
    this.ensureAdminMember(member.role);

    const { start, end } = parsePeriodRange(query.periodStart, query.periodEnd);
    const where = this.buildSummaryWhere(organizationId, start, end, query);

    const [entries, organization, lock, exporter] = await Promise.all([
      this.prisma.timesheetEntry.findMany({
        where,
        include: TIMESHEET_SUMMARY_ENTRY_INCLUDE,
        orderBy: [{ user: { name: 'asc' } }, { workDate: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true, slug: true },
      }),
      this.prisma.timesheetPeriodLock.findUnique({
        where: {
          organizationId_periodStart_periodEnd: {
            organizationId,
            periodStart: start,
            periodEnd: end,
          },
        },
      }),
      this.prisma.user.findUnique({
        where: { id: userId! },
        select: { name: true, email: true },
      }),
    ]);

    const workingForByDay = await this.loadWorkingForByDay(entries, start, end);

    const entryIds = entries.map((e) => e.id);
    const activityLogs = entryIds.length > 0
      ? await this.prisma.auditLog.findMany({
          where: {
            organizationId,
            module: AuditModule.TIMESHEET,
            entityType: 'timesheet_entry',
            entityId: { in: entryIds },
          },
          include: TIMESHEET_AUDIT_LOG_INCLUDE,
          orderBy: [{ employee: { name: 'asc' } }, { createdAt: 'asc' }],
        })
      : [];

    const workbook = buildTimesheetWorkbook({
      entries,
      workingForByDay,
      periodStart: start,
      periodEnd: end,
      organizationId,
      organizationName: organization?.name ?? 'Organization',
      organizationSlug: organization?.slug ?? organizationId,
      exportedBy: exporter?.name || exporter?.email || member.id,
      exportedAt: new Date(),
      isLocked: lock?.isLocked ?? false,
      activityLogs,
    });

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        module: AuditModule.TIMESHEET,
        action: AuditAction.EXPORTED,
        description: 'Timesheet exported',
        actorMemberId: member.id,
      },
    });

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const filename = `timesheet-${sanitizeFilename(organization?.slug ?? organizationId)}-${toDateInputValue(start)}-to-${toDateInputValue(end)}.xlsx`;

    return {
      buffer,
      filename,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  /**
   * "Working for" of each person's attendance day in the period, keyed by
   * `workingForKey`: the client's name, or "Internal".
   */
  private async loadWorkingForByDay(
    entries: TimesheetSummaryEntry[],
    periodStart: Date,
    periodEnd: Date,
  ): Promise<Map<string, string>> {
    const employeeIds = [...new Set(entries.map((entry) => entry.userId))];
    if (employeeIds.length === 0) return new Map();
    const days = await this.prisma.attendance.findMany({
      where: {
        employeeId: { in: employeeIds },
        date: { gte: attendanceDayKeyFromCalendarDate(periodStart), lte: attendanceDayKeyFromCalendarDate(periodEnd) },
      },
      select: { employeeId: true, date: true, deployment: { select: WORKING_FOR_SELECT } },
    });
    return new Map(days.map((day) => [
      workingForKey(day.employeeId, toAttendanceDateString(day.date)),
      workingForLabel(toWorkingFor(day.deployment)),
    ]));
  }

  async getPeriodLock(
    organizationId: string,
    userId: string | undefined,
    query: GetTimesheetPeriodLockQueryDTO,
  ) {
    await this.resolveMember(organizationId, userId);
    const { start, end } = parsePeriodRange(query.periodStart, query.periodEnd);

    const lock = await this.prisma.timesheetPeriodLock.findUnique({
      where: {
        organizationId_periodStart_periodEnd: {
          organizationId,
          periodStart: start,
          periodEnd: end,
        },
      },
      include: {
        lockedBy: { select: { id: true, user: { select: { id: true, name: true, email: true } } } },
        unlockedBy: { select: { id: true, user: { select: { id: true, name: true, email: true } } } },
      },
    });

    return lock ?? {
      id: null,
      organizationId,
      periodStart: start,
      periodEnd: end,
      isLocked: false,
      lockedAt: null,
      lockedByMemberId: null,
      lockedBy: null,
      unlockedAt: null,
      unlockedByMemberId: null,
      unlockedBy: null,
      unlockReason: null,
      createdAt: null,
      updatedAt: null,
    };
  }

  async lockPeriod(
    organizationId: string,
    userId: string | undefined,
    dto: LockTimesheetPeriodDTO,
  ) {
    const member = await this.resolveMember(organizationId, userId);
    this.ensureOwnerMember(member.role);

    const { start, end } = parsePeriodRange(dto.periodStart, dto.periodEnd);
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      await this.lockPeriodChanges(tx, organizationId);
      const existing = await tx.timesheetPeriodLock.findUnique({
        where: {
          organizationId_periodStart_periodEnd: {
            organizationId,
            periodStart: start,
            periodEnd: end,
          },
        },
        include: TIMESHEET_PERIOD_LOCK_INCLUDE,
      });

      if (existing?.isLocked) {
        return existing;
      }

      const lock = await tx.timesheetPeriodLock.upsert({
        where: {
          organizationId_periodStart_periodEnd: {
            organizationId,
            periodStart: start,
            periodEnd: end,
          },
        },
        create: {
          organizationId,
          periodStart: start,
          periodEnd: end,
          isLocked: true,
          lockedAt: now,
          lockedByMemberId: member.id,
        },
        update: {
          isLocked: true,
          lockedAt: now,
          lockedByMemberId: member.id,
          unlockedAt: null,
          unlockedByMemberId: null,
          unlockReason: null,
        },
        include: TIMESHEET_PERIOD_LOCK_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          organizationId,
          module: AuditModule.TIMESHEET,
          action: AuditAction.WEEK_LOCKED,
          description: 'Timesheet period locked',
          actorMemberId: member.id,
        },
      });

      return lock;
    });
  }

  async unlockPeriod(
    organizationId: string,
    userId: string | undefined,
    dto: UnlockTimesheetPeriodDTO,
  ) {
    const member = await this.resolveMember(organizationId, userId);
    this.ensureOwnerMember(member.role);

    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException('Unlock reason is required.');
    }

    const { start, end } = parsePeriodRange(dto.periodStart, dto.periodEnd);
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      await this.lockPeriodChanges(tx, organizationId);
      const existing = await tx.timesheetPeriodLock.findUnique({
        where: {
          organizationId_periodStart_periodEnd: {
            organizationId,
            periodStart: start,
            periodEnd: end,
          },
        },
        include: TIMESHEET_PERIOD_LOCK_INCLUDE,
      });

      const lock = await tx.timesheetPeriodLock.upsert({
        where: {
          organizationId_periodStart_periodEnd: {
            organizationId,
            periodStart: start,
            periodEnd: end,
          },
        },
        create: {
          organizationId,
          periodStart: start,
          periodEnd: end,
          isLocked: false,
          unlockedAt: now,
          unlockedByMemberId: member.id,
          unlockReason: reason,
        },
        update: {
          isLocked: false,
          unlockedAt: now,
          unlockedByMemberId: member.id,
          unlockReason: reason,
        },
        include: TIMESHEET_PERIOD_LOCK_INCLUDE,
      });

      await tx.auditLog.create({
        data: {
          organizationId,
          module: AuditModule.TIMESHEET,
          action: AuditAction.WEEK_UNLOCKED,
          description: 'Timesheet period unlocked',
          actorMemberId: member.id,
          changes: { reason: { from: null, to: reason } } as Prisma.InputJsonValue,
        },
      });

      return lock;
    });
  }

  async getAuditLogs(
    organizationId: string,
    userId: string | undefined,
    query: GetTimesheetAuditLogsQueryDTO,
  ): Promise<PaginatedResponse<TimesheetAuditLogWithRelations>> {
    const member = await this.resolveMember(organizationId, userId);
    const isAdmin = isOrgAdminRole(member.role);

    if (!isAdmin && !query.entryId) {
      throw new ForbiddenException('Only organization admins and owners can view the full timesheet audit log.');
    }

    const { page, limit } = query;
    const where: Prisma.AuditLogWhereInput = {
      organizationId,
      module: AuditModule.TIMESHEET,
      ...(isAdmin && query.employeeId ? { employeeId: query.employeeId } : {}),
      ...(!isAdmin ? { employeeId: userId } : {}),
      ...(query.entryId ? { entityId: query.entryId, entityType: 'timesheet_entry' } : {}),
    };

    if (isAdmin && (query.periodStart || query.periodEnd)) {
      if (!query.periodStart || !query.periodEnd) {
        throw new BadRequestException('Enter both a start date and an end date to filter the audit log.');
      }
      const { start, end } = parsePeriodRange(query.periodStart, query.periodEnd);
      where.createdAt = { gte: start, lte: endOfDate(end) };
    }

    const [logs, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        include: TIMESHEET_AUDIT_LOG_INCLUDE,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return { data: logs, meta: buildPaginationMeta(total, page, limit) };
  }

  async getProjects(
    organizationId: string,
    userId: string | undefined,
    query: GetTimesheetProjectsQueryDTO,
  ) {
    const pickerMember = await this.resolveMember(organizationId, userId);
    const { page, limit, search, includeArchived } = query;
    const searchTerm = search || null;
    const whereClause = Prisma.sql`${this.buildProjectSearchWhere(organizationId, searchTerm, includeArchived ?? false)}
      AND (${isOrgAdminRole(pickerMember.role)} OR EXISTS (
        SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.organization_id = ${organizationId} AND pm.user_id = ${userId}
      ))`;

    const [rows, countRows] = await Promise.all([
      this.prisma.$queryRaw<RawProjectRow[]>(Prisma.sql`
        SELECT
          p.id, p.work_order_number, p.status, p.reported_date, p.quote_subject, p.is_archived,
          ${PROJECT_DISPLAY_NAME_SQL} AS name,
          COALESCE(${CLIENT_DISPLAY_NAME_SQL}, NULLIF(p.customer_name, '')) AS customer_name
        FROM projects p
        LEFT JOIN clients c ON c.id = p.client_id
        ${whereClause}
        ORDER BY COALESCE(${CLIENT_DISPLAY_NAME_SQL}, NULLIF(p.customer_name, '')) ASC NULLS LAST, name ASC, p.work_order_number ASC
        LIMIT ${limit} OFFSET ${(page - 1) * limit}
      `),
      this.prisma.$queryRaw<RawProjectCountRow[]>(Prisma.sql`
        SELECT COUNT(*) AS count
        FROM projects p
        LEFT JOIN clients c ON c.id = p.client_id
        ${whereClause}
      `),
    ]);

    const total = Number(countRows[0]?.count ?? 0);

    const projects = rows.map((r) => {
      const customerName = r.customer_name?.trim() || '';
      return {
        id: r.id,
        name: r.name,
        workOrderNumber: r.work_order_number,
        quoteSubject: r.quote_subject,
        customerName,
        status: r.status,
        reportedDate: r.reported_date,
        isArchived: r.is_archived,
        client: r.customer_name !== null ? { customerName: r.customer_name } : null,
      };
    });

    return { data: projects, meta: buildPaginationMeta(total, page, limit) };
  }

  private ticketPickerWhere(organizationId: string, userId: string, role: string, memberId: string): Prisma.TicketsWhereInput {
    return { organizationId, isArchived: false, ...(isOrgAdminRole(role) ? {} : { AND: [
      { OR: [{ createdById: userId }, { assignees: { some: { memberId } } }] },
      { OR: [{ projectId: null }, { project: { members: { some: { userId, organizationId } } } }] },
    ] }) };
  }

  async getTickets(organizationId: string, userId: string | undefined, query: GetTimesheetTicketsQueryDTO) {
    const member = await this.resolveMember(organizationId, userId);
    const where: Prisma.TicketsWhereInput = { ...this.ticketPickerWhere(organizationId, userId!, member.role, member.id),
      ...(query.search?.trim() ? { title: { contains: query.search.trim(), mode: 'insensitive' } } : {}) };
    const [data, total] = await Promise.all([
      this.prisma.tickets.findMany({ where, select: { id: true, ticketNumber: true, title: true, projectId: true, project: { select: { id: true, displayName: true, quoteSubject: true, workOrderNumber: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.limit, take: query.limit }),
      this.prisma.tickets.count({ where }),
    ]);
    return { data, meta: buildPaginationMeta(total, query.page, query.limit) };
  }

  private async resolveEntryWork(dto: UpdateTimesheetEntryDTO, organizationId: string, userId: string, role: string, memberId: string, current?: TimesheetEntryWithRelations) {
    const ticketId = dto.ticketId !== undefined ? dto.ticketId : current?.ticketId ?? null;
    if (ticketId) {
      const ticket = await this.prisma.tickets.findFirst({ where: { ...this.ticketPickerWhere(organizationId, userId, role, memberId), id: ticketId }, select: { id: true, title: true, projectId: true } });
      if (!ticket) throw new ForbiddenException('Choose a ticket you created or are assigned to in a visible project.');
      return { ticketId: ticket.id, projectId: ticket.projectId, description: ticket.title, task: ticket.title };
    }
    const projectId = dto.projectId !== undefined ? dto.projectId : current?.projectId ?? null;
    if (projectId && (!current || projectId !== current.projectId)) {
      await this.ensureProjectInOrganization(projectId, organizationId, current?.projectId ?? null);
      if (!isOrgAdminRole(role) && !await this.prisma.project.findFirst({ where: { id: projectId, organizationId, members: { some: { organizationId, userId } } }, select: { id: true } })) throw new ForbiddenException('Choose a project you are a member of.');
    }
    const description = (dto.description ?? dto.task ?? current?.description ?? current?.task ?? '').trim();
    if (!description.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim() || description.length > TIMESHEET_DESCRIPTION_MAX_LENGTH) throw new BadRequestException('Description is required and must be at most ' + TIMESHEET_DESCRIPTION_MAX_LENGTH + ' characters.');
    return { ticketId: null, projectId, description, task: dto.description !== undefined ? description : dto.task?.trim() ?? current?.task ?? description };
  }

  private async notifyTimesheet(type: NotificationType, entries: readonly { id: string; userId: string; workDate: Date; description?: string | null; task?: string }[], organizationId: string, actorUserId: string, reason?: string) {
    try {
      if (!entries.length) return;
      const submitted = type === NOTIFICATION_TYPES.timesheetSubmitted;
      const recipients = submitted ? (await this.prisma.member.findMany({ where: { organizationId }, select: { role: true, userId: true } })).filter(member => isOrgAdminRole(member.role)).map(member => ({ recipientUserId: member.userId, entry: entries[0] })) : entries.map(entry => ({ recipientUserId: entry.userId, entry }));
      await this.notifications.createMany(recipients.map(({ recipientUserId, entry }) => ({ organizationId, recipientUserId, actorUserId, type,
        title: submitted ? 'Timesheet submitted for approval' : type === NOTIFICATION_TYPES.timesheetApproved ? 'Timesheet approved' : type === NOTIFICATION_TYPES.timesheetRejected ? 'Timesheet rejected' : 'Timesheet corrected by an admin',
        body: submitted ? entries.length + (entries.length === 1 ? ' entry submitted.' : ' entries submitted.') : (entry.description ?? entry.task ?? toDateInputValue(entry.workDate)) + (reason ? ' - ' + reason : ''),
        link: submitted ? '/timekeeping/timesheet/approval' : '/timekeeping/timesheet?date=' + toDateInputValue(entry.workDate) + '&entry=' + entry.id,
        entityType: 'timesheet', entityId: entry.id,
      })));
    } catch { this.logger.warn('Timesheet notification failed after commit.'); }
  }

  private async resolveMember(organizationId: string, userId: string | undefined) {
    if (!userId) {
      throw new ForbiddenException('Sign in to continue.');
    }

    const member = await this.prisma.member.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { id: true, role: true },
    });

    if (!member) {
      throw new ForbiddenException('You are not a member of this organization.');
    }

    return member;
  }

  /** 404 outside the org; 400 for an archived project unless the entry already uses it. */
  private async ensureProjectInOrganization(
    projectId: string,
    organizationId: string,
    currentProjectId: string | null,
  ): Promise<void> {
    await assertProjectAssignable(this.prisma, projectId, organizationId, currentProjectId);
  }

  private async ensureDateNotLocked(organizationId: string, workDate: Date): Promise<void> {
    const lock = await this.prisma.timesheetPeriodLock.findFirst({
      where: {
        organizationId,
        isLocked: true,
        periodStart: { lte: workDate },
        periodEnd: { gte: workDate },
      },
      select: { id: true },
    });

    if (lock) {
      throw new ForbiddenException('This timesheet period is locked.');
    }
  }

  private async ensurePeriodNotLocked(organizationId: string, periodStart: Date, periodEnd: Date): Promise<void> {
    const lock = await this.prisma.timesheetPeriodLock.findFirst({
      where: {
        organizationId,
        isLocked: true,
        periodStart: { lte: periodEnd },
        periodEnd: { gte: periodStart },
      },
      select: { id: true },
    });

    if (lock) {
      throw new ForbiddenException('This timesheet period is locked.');
    }
  }

  private resolveEntryHours(workType: TimesheetWorkType, hours: number | undefined): number {
    if (workType === TimesheetWorkType.LEAVE) {
      return hours ?? 0;
    }

    if (hours === undefined || hours < 1 || hours > 9) {
      throw new BadRequestException('Hours must be between 1 and 9.');
    }

    return hours;
  }

  private async ensureDailyHoursLimit(
    organizationId: string,
    userId: string,
    workDate: Date,
    hours: number,
    isOvertime: boolean,
    excludeEntryId?: string,
  ): Promise<void> {
    const where = {
      organizationId,
      userId,
      workDate,
      ...(excludeEntryId ? { id: { not: excludeEntryId } } : {}),
    };

    const [totalResult, regularResult] = await Promise.all([
      this.prisma.timesheetEntry.aggregate({ where, _sum: { hours: true } }),
      this.prisma.timesheetEntry.aggregate({
        where: { ...where, isOvertime: false },
        _sum: { hours: true },
      }),
    ]);

    const existingTotalHours = totalResult._sum.hours ?? 0;
    if (existingTotalHours + hours > MAX_TOTAL_HOURS_PER_DAY) {
      throw new BadRequestException(`Total timesheet hours cannot exceed ${MAX_TOTAL_HOURS_PER_DAY} hours in one day.`);
    }

    if (!isOvertime) {
      const existingRegularHours = regularResult._sum.hours ?? 0;
      if (existingRegularHours + hours > MAX_REGULAR_HOURS_PER_DAY) {
        throw new BadRequestException(
          `Regular hours across all projects cannot exceed ${MAX_REGULAR_HOURS_PER_DAY} hours in one day. Mark the extra hours as overtime.`,
        );
      }
    }
  }

  private async findOwnEntryOrThrow(
    entryId: string,
    organizationId: string,
    userId: string,
  ): Promise<TimesheetEntryWithRelations> {
    const entry = await this.prisma.timesheetEntry.findFirst({
      where: { id: entryId, organizationId, userId },
      include: TIMESHEET_ENTRY_INCLUDE,
    });

    if (!entry) {
      throw new NotFoundException('Timesheet entry not found.');
    }

    return entry;
  }

  private assertCanEdit(status: TimesheetEntryStatus, admin = false): void {
    if (status === TimesheetEntryStatus.SUBMITTED && !admin) throw new ForbiddenException('Submitted entries can only be corrected by an admin.');
    // Draft, rejected, and submitted (pending) entries can be edited; approved entries are locked.
    if (status === TimesheetEntryStatus.APPROVED) {
      throw new BadRequestException('Approved timesheet entries can no longer be modified.');
    }
  }

  private assertCanDelete(status: TimesheetEntryStatus): void {
    if (status !== TimesheetEntryStatus.DRAFT && status !== TimesheetEntryStatus.REJECTED) {
      throw new BadRequestException('Only draft or rejected timesheet entries can be deleted.');
    }
  }

  private ensureAdminMember(role: string): void {
    if (!isOrgAdminRole(role)) {
      throw new ForbiddenException('Only organization admins and owners can manage timesheet approvals.');
    }
  }

  private ensureOwnerMember(role: string): void {
    if (role !== 'owner') {
      throw new ForbiddenException('Only organization owners can lock or unlock timesheet periods.');
    }
  }

  private buildSummaryWhere(
    organizationId: string,
    periodStart: Date,
    periodEnd: Date,
    query: GetTimesheetSummaryQueryDTO,
  ): Prisma.TimesheetEntryWhereInput {
    return {
      organizationId,
      workDate: { gte: periodStart, lte: periodEnd },
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.tag ? { project: { workOrderNumber: { contains: query.tag, mode: 'insensitive' } } } : {}),
      ...(query.employee
        ? {
            user: {
              OR: [
                { name: { contains: query.employee, mode: 'insensitive' } },
                { email: { contains: query.employee, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    };
  }

  /** Serialize bulk decisions with lock/unlock, including periods that have no row yet. */
  private async lockPeriodChanges(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM organizations WHERE id = ${organizationId} FOR UPDATE
    `);
  }

  private async ensureEntriesNotLocked(
    tx: Prisma.TransactionClient,
    organizationId: string,
    entries: TimesheetSummaryEntry[],
  ): Promise<void> {
    if (entries.length === 0) return;

    const lock = await tx.timesheetPeriodLock.findFirst({
      where: {
        organizationId,
        isLocked: true,
        OR: entries.map((entry) => ({
          periodStart: { lte: entry.workDate },
          periodEnd: { gte: entry.workDate },
        })),
      },
      select: { periodStart: true, periodEnd: true },
      orderBy: [{ periodStart: 'asc' }, { periodEnd: 'asc' }],
    });

    if (lock) {
      throw new ForbiddenException(
        `This timesheet period is locked (${toDateInputValue(lock.periodStart)} to ${toDateInputValue(lock.periodEnd)}).`,
      );
    }
  }

  private async findApprovalTargetEntries(
    organizationId: string,
    entryIds: string[],
    tx: Prisma.TransactionClient,
  ): Promise<TimesheetSummaryEntry[]> {
    await this.lockPeriodChanges(tx, organizationId);
    const uniqueIds = [...new Set(entryIds)];
    if (uniqueIds.length === 0) return [];

    // Prevent a concurrent edit from moving a selected entry after its date is checked.
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM timesheet_entries
      WHERE organization_id = ${organizationId} AND id IN (${Prisma.join(uniqueIds)})
      ORDER BY id FOR UPDATE
    `);
    const entries = await tx.timesheetEntry.findMany({
      where: { organizationId, id: { in: uniqueIds } },
      include: TIMESHEET_SUMMARY_ENTRY_INCLUDE,
      orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }],
    });

    if (entries.length !== uniqueIds.length) {
      throw new NotFoundException('One or more timesheet entries were not found in this organization.');
    }

    return entries;
  }

  private buildWorkDateFilter(periodStart?: string, periodEnd?: string): Prisma.TimesheetEntryWhereInput {
    if (!periodStart && !periodEnd) return {};

    const start = periodStart ? parseDateOnly(periodStart) : undefined;
    const end = periodEnd ? endOfDate(parseDateOnly(periodEnd)) : undefined;

    if (start && end && start > end) {
      throw new BadRequestException('The start date must be on or before the end date.');
    }

    return {
      workDate: {
        ...(start ? { gte: start } : {}),
        ...(end ? { lte: end } : {}),
      },
    };
  }

  // Used only by getProjects. Archived projects are left out unless includeArchived
  // (the approval filter needs them to find entries already logged against them).
  private buildProjectSearchWhere(organizationId: string, searchTerm: string | null, includeArchived: boolean): Prisma.Sql {
    return Prisma.sql`
      WHERE p.organization_id = ${organizationId}
        AND (${includeArchived} OR p.is_archived = false)
        AND (
          ${searchTerm}::text IS NULL
          OR COALESCE(${CLIENT_DISPLAY_NAME_SQL}, p.customer_name) ILIKE '%' || ${searchTerm} || '%'
          OR ${PROJECT_DISPLAY_NAME_SQL} ILIKE '%' || ${searchTerm} || '%'
          OR p.quote_subject ILIKE '%' || ${searchTerm} || '%'
          OR p.work_order_number ILIKE '%' || ${searchTerm} || '%'
        )
    `;
  }
}

interface EntryForSnapshot {
  workDate: Date;
  hours: number;
  workType: string;
  description: string | null;
  task: string | null;
  project: { workOrderNumber: string | null; displayName: string | null; quoteSubject: string | null; customerName: string | null; client: { displayName: string | null } | null } | null;
  location: string | null;
  isOvertime: boolean;
  isNightDifferential: boolean;
}

function entryProjectLabel(entry: EntryForSnapshot): string | null {
  const p = entry.project;
  if (!p) return null;
  const name = p.displayName || p.quoteSubject || p.customerName || p.client?.displayName || null;
  return p.workOrderNumber ? `${p.workOrderNumber}${name ? ` — ${name}` : ''}` : name;
}

function entrySnapshot(entry: EntryForSnapshot): Record<string, unknown> {
  return {
    work_date: entry.workDate.toISOString().slice(0, 10),
    hours: entry.hours,
    work_type: entry.workType,
    description: entry.description ?? entry.task ?? null,
    project: entryProjectLabel(entry),
    location: entry.location ?? null,
    overtime: entry.isOvertime,
    night_diff: entry.isNightDifferential,
  };
}

function entryDiff(before: EntryForSnapshot, after: EntryForSnapshot): Record<string, { from: unknown; to: unknown }> {
  const a = entrySnapshot(before);
  const b = entrySnapshot(after);
  const diff: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(a)) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) diff[key] = { from: a[key], to: b[key] };
  }
  return diff;
}

function parseEntryWorkDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('Enter the work date as YYYY-MM-DD.');
  const date = parseDateOnly(value);
  if (date.toISOString().slice(0, 10) !== value) throw new BadRequestException('Invalid work date.');
  return date;
}

function parseDateOnly(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('Enter the date as YYYY-MM-DD.');
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('Invalid date value.');
  }

  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
}

function parsePeriodRange(periodStart: string, periodEnd: string): { start: Date; end: Date } {
  const start = parseDateOnly(periodStart);
  const end = endOfDate(parseDateOnly(periodEnd));

  if (start > end) {
    throw new BadRequestException('The start date must be on or before the end date.');
  }

  return { start, end };
}

type SummaryTabCountRow = { matching: bigint; all_count: bigint; submitted: bigint; approved: bigint; rejected: bigint };

/**
 * One row per employee with entries in the period, plus the flags the approval
 * tabs filter on. Filters mirror `buildSummaryWhere`; `search` also matches the
 * employee's team names in this organization (the Department column).
 */
function summaryEmployeesSql(
  organizationId: string,
  start: Date,
  end: Date,
  query: GetTimesheetSummaryPageQueryDTO,
): Prisma.Sql {
  const like = (value: string | undefined) => (value ? `%${escapeLikePattern(value)}%` : null);
  const employee = like(query.employee);
  const tag = like(query.tag);
  const termFilters = searchTerms(query.search).map((term) => {
    const pattern = like(term);
    return Prisma.sql`AND (u.name ILIKE ${pattern} OR u.email ILIKE ${pattern} OR EXISTS (
      SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id
      WHERE tm.user_id = u.id AND t.organization_id = ${organizationId} AND t.name ILIKE ${pattern}
    ))`;
  });
  return Prisma.sql`
    SELECT te.user_id,
      BOOL_OR(te.status = 'SUBMITTED') AS has_submitted,
      BOOL_OR(te.status = 'REJECTED') AS has_rejected,
      BOOL_AND(te.status = 'APPROVED') AS all_approved
    FROM timesheet_entries te
    JOIN users u ON u.id = te.user_id
    LEFT JOIN projects p ON p.id = te.project_id
    WHERE te.organization_id = ${organizationId}
      AND te.work_date >= ${start} AND te.work_date <= ${end}
      AND (${query.userId ?? null}::text IS NULL OR te.user_id = ${query.userId ?? null})
      AND (${query.projectId ?? null}::text IS NULL OR te.project_id = ${query.projectId ?? null})
      AND (${query.status ?? null}::text IS NULL OR te.status::text = ${query.status ?? null})
      AND (${tag}::text IS NULL OR p.work_order_number ILIKE ${tag})
      AND (${employee}::text IS NULL OR u.name ILIKE ${employee} OR u.email ILIKE ${employee})
      ${termFilters.length ? Prisma.join(termFilters, ' ') : Prisma.empty}
    GROUP BY te.user_id
  `;
}

/** The approval tab as a condition on `per_user` (see summaryEmployeesSql). */
function summaryTabSql(tab: TimesheetSummaryTab | undefined): Prisma.Sql {
  switch (tab) {
    case 'SUBMITTED':
      return Prisma.sql`has_submitted`;
    case 'APPROVED':
      return Prisma.sql`all_approved`;
    case 'REJECTED':
      return Prisma.sql`has_rejected`;
    default:
      return Prisma.sql`TRUE`;
  }
}

function endOfDate(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999));
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}


function buildTimesheetSummary(
  entries: TimesheetSummaryEntry[],
  periodStart: Date,
  periodEnd: Date,
  isLocked: boolean,
  organizationId: string,
) {
  const employeeMap = new Map<string, {
    userId: string;
    employeeName: string;
    employeeEmail: string;
    employeeCode: string | null;
    department: string;
    totalHours: number;
    regularHours: number;
    overtimeHours: number;
    leaveHours: number;
    offsetHours: number;
    status: string;
    dailyTotals: Record<string, number>;
    projectTotals: Record<string, number>;
    entries: TimesheetSummaryEntry[];
  }>();

  const dayKeys = daysBetween(periodStart, periodEnd).map(toDateInputValue);

  for (const entry of entries) {
    const key = entry.userId;
    const existing = employeeMap.get(key) ?? {
      userId: entry.userId,
      employeeName: entry.user.name || entry.user.email,
      employeeEmail: entry.user.email,
      employeeCode: entry.user.employeeCode ?? null,
      department: employeeTeamNames(entry, organizationId),
      totalHours: 0,
      regularHours: 0,
      overtimeHours: 0,
      leaveHours: 0,
      offsetHours: 0,
      status: 'DRAFT',
      dailyTotals: Object.fromEntries(dayKeys.map((day) => [day, 0])),
      projectTotals: {},
      entries: [],
    };

    existing.totalHours += entry.hours;
    if (entry.isOvertime) existing.overtimeHours += entry.hours;
    if (entry.workType === 'LEAVE') existing.leaveHours += entry.hours;
    if (entry.workType === 'OFFSET') existing.offsetHours += entry.hours;
    if (!entry.isOvertime && entry.workType !== 'LEAVE' && entry.workType !== 'OFFSET') existing.regularHours += entry.hours;

    const dayKey = toDateInputValue(entry.workDate);
    existing.dailyTotals[dayKey] = (existing.dailyTotals[dayKey] ?? 0) + entry.hours;

    const projectCustomer = entry.project?.customerName || entry.project?.client?.customerName || '';
    const projectKey = `${projectCustomer} — ${(entry.project?.workOrderNumber ?? 'No project')}`;
    existing.projectTotals[projectKey] = (existing.projectTotals[projectKey] ?? 0) + entry.hours;
    existing.entries.push(entry);
    employeeMap.set(key, existing);
  }

  const employees = [...employeeMap.values()].map((employee) => ({
    ...employee,
    totalHours: roundHours(employee.totalHours),
    regularHours: roundHours(employee.regularHours),
    overtimeHours: roundHours(employee.overtimeHours),
    leaveHours: roundHours(employee.leaveHours),
    offsetHours: roundHours(employee.offsetHours),
    dailyTotals: roundRecord(employee.dailyTotals),
    projectTotals: roundRecord(employee.projectTotals),
    status: rollupStatus(employee.entries.map((entry) => entry.status)),
  }));

  const totalsByStatus = entries.reduce<Record<string, number>>((acc, entry) => {
    acc[entry.status] = (acc[entry.status] ?? 0) + 1;
    return acc;
  }, {});

  return {
    periodStart,
    periodEnd,
    isLocked,
    totalEmployees: employees.length,
    totalEntries: entries.length,
    totalHours: roundHours(entries.reduce((total, entry) => total + entry.hours, 0)),
    totalsByStatus,
    employees,
  };
}

function buildTimesheetWorkbook(options: {
  entries: TimesheetSummaryEntry[];
  /** "Working for" per person and work date (see `workingForKey`). */
  workingForByDay: Map<string, string>;
  periodStart: Date;
  periodEnd: Date;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  exportedBy: string;
  exportedAt: Date;
  isLocked: boolean;
  activityLogs?: TimesheetAuditLogWithRelations[];
}): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Meedo';
  workbook.created = options.exportedAt;
  workbook.modified = options.exportedAt;

  const summary = buildTimesheetSummary(
    options.entries,
    options.periodStart,
    options.periodEnd,
    options.isLocked,
    options.organizationId,
  );

  addSummarySheet(workbook, options, summary);
  addDetailsSheet(workbook, options.entries, options.organizationId, options.workingForByDay);
  addProjectTotalsSheet(workbook, options.entries);
  if (options.activityLogs && options.activityLogs.length > 0) {
    addActivitySheet(workbook, options.activityLogs, options.entries);
  }

  return workbook;
}

const PAYROLL_HEADERS = ['Team', 'Employee', 'Code', 'RG', 'OT', 'RD', 'RH', 'SH', 'RHRD', 'SHRD', 'LVE', 'ND', 'Hours', 'Status'];
const PAYROLL_STATUS_COLUMN = 14;
const PAYROLL_NUMERIC_COLUMNS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const PAYROLL_HEADER_ROW = 6;
const COMPANY_TIMEZONE = 'Asia/Manila';

function addSummarySheet(
  workbook: ExcelJS.Workbook,
  options: {
    periodStart: Date;
    periodEnd: Date;
    organizationName: string;
    exportedBy: string;
    exportedAt: Date;
    isLocked: boolean;
  },
  summary: ReturnType<typeof buildTimesheetSummary>,
): void {
  const sheet = workbook.addWorksheet('Timesheet', { views: [{ state: 'frozen', ySplit: PAYROLL_HEADER_ROW }] });

  sheet.mergeCells('A1:N1');
  sheet.getCell('A1').value = `Timesheet, ${formatLongDate(options.periodStart)} to ${formatLongDate(options.periodEnd)}`;
  sheet.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  sheet.getCell('A1').fill = solidFill('1F4E78');
  sheet.getCell('A1').alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 24;

  const metadata: [string, string][] = [
    ['Organization', options.organizationName],
    ['Exported by', options.exportedBy],
    ['Export date', formatLongDate(options.exportedAt, COMPANY_TIMEZONE)],
  ];
  metadata.forEach(([label, value], index) => {
    const row = sheet.getRow(index + 2);
    row.getCell(1).value = label;
    row.getCell(1).font = { bold: true };
    row.getCell(2).value = value;
  });

  sheet.getRow(PAYROLL_HEADER_ROW).values = PAYROLL_HEADERS;
  styleHeaderRow(sheet.getRow(PAYROLL_HEADER_ROW));

  summary.employees.forEach((employee, index) => {
    const buckets = payrollBuckets(employee.entries);

    const status = options.isLocked ? 'LOCKED' : employee.status;
    const row = sheet.getRow(PAYROLL_HEADER_ROW + 1 + index);
    row.values = [
      employee.department || '—',
      employee.employeeName,
      employee.employeeCode ?? '',
      buckets.rg, buckets.ot, buckets.rd, buckets.rh, buckets.sh,
      buckets.rhrd, buckets.shrd, buckets.lve, buckets.nd, buckets.hours,
      status,
    ];
    applyStatusFill(row.getCell(PAYROLL_STATUS_COLUMN), status);
    PAYROLL_NUMERIC_COLUMNS.forEach((cell) => { row.getCell(cell).numFmt = 'General'; });
  });

  sheet.columns = [
    { width: 12 },
    { width: 28 },
    { width: 22 },
    { width: 8 }, { width: 8 }, { width: 8 }, { width: 8 }, { width: 8 },
    { width: 9 }, { width: 9 }, { width: 8 }, { width: 8 }, { width: 10 },
    { width: 12 },
  ];
}

/** "July 6, 2026". Period dates are UTC date-only values, so format them in UTC;
 *  pass the company timezone for real timestamps like the export date. */
function formatLongDate(date: Date, timeZone = 'UTC'): string {
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone }).format(date);
}

interface PayrollBuckets {
  rg: number; ot: number; rd: number; rh: number; sh: number;
  rhrd: number; shrd: number; lve: number; nd: number; hours: number;
}

function emptyPayrollBuckets(): PayrollBuckets {
  return { rg: 0, ot: 0, rd: 0, rh: 0, sh: 0, rhrd: 0, shrd: 0, lve: 0, nd: 0, hours: 0 };
}

/** Assigns each entry's hours to exactly one payroll bucket. RH/SH/RHRD/SHRD are not
 *  yet distinguishable in the data model, so they stay 0. */
function payrollBuckets(entries: TimesheetSummaryEntry[]): PayrollBuckets {
  const buckets = emptyPayrollBuckets();
  for (const entry of entries) {
    buckets.hours += entry.hours;
    buckets[payrollBucketOf(entry)] += entry.hours;
  }
  return {
    rg: roundHours(buckets.rg), ot: roundHours(buckets.ot), rd: roundHours(buckets.rd),
    rh: buckets.rh, sh: buckets.sh, rhrd: buckets.rhrd, shrd: buckets.shrd,
    lve: roundHours(buckets.lve), nd: roundHours(buckets.nd), hours: roundHours(buckets.hours),
  };
}

function workingForKey(userId: string, workDate: string): string {
  return `${userId}|${workDate}`;
}

/** Shown when the person has no attendance on the work date, so the day isn't charged anywhere. */
const NO_ATTENDANCE_LABEL = 'No attendance';

function addDetailsSheet(
  workbook: ExcelJS.Workbook,
  entries: TimesheetSummaryEntry[],
  organizationId: string,
  workingForByDay: Map<string, string>,
): void {
  const sheet = workbook.addWorksheet('Timesheet Details', { views: [{ state: 'frozen', ySplit: 3 }] });
  sheet.mergeCells('A1:R1');
  sheet.getCell('A1').value = 'Timesheet Details';
  sheet.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } };
  sheet.getCell('A1').fill = solidFill('1F4E78');
  sheet.getCell('A1').alignment = { vertical: 'middle', horizontal: 'center' };

  const headers = [
    'Approved flag',
    'Approved by',
    'OT',
    'ND',
    'Work date',
    'Location',
    'Project',
    'Tag/work order',
    'Task',
    'Actual hours',
    'Project description',
    'Week number',
    'Status',
    'Employee name',
    'Employee email',
    'Department/team',
    'Approved at',
    'Working for',
  ];
  sheet.getRow(3).values = headers;
  styleHeaderRow(sheet.getRow(3));

  entries.forEach((entry, index) => {
    const row = sheet.getRow(index + 4);
    row.values = [
      entry.status === TimesheetEntryStatus.APPROVED ? '✓' : '',
      entry.approvedBy?.user.name || entry.approvedBy?.user.email || '',
      entry.isOvertime ? 'Y' : '',
      entry.isNightDifferential ? 'Y' : '',
      toDateInputValue(entry.workDate),
      entry.location,
      entry.project?.customerName || entry.project?.client?.customerName || '',
      (entry.project?.workOrderNumber ?? 'No project'),
      entry.description ?? entry.task,
      entry.hours,
      entry.projectDescription ?? '',
      weekNumber(entry.workDate),
      entry.status,
      entry.user.name || entry.user.email,
      entry.user.email,
      employeeTeamNames(entry, organizationId),
      entry.approvedAt ? toDateInputValue(entry.approvedAt) : '',
      workingForByDay.get(workingForKey(entry.userId, toDateInputValue(entry.workDate))) ?? NO_ATTENDANCE_LABEL,
    ];
    row.getCell(10).numFmt = '0.00';
    row.getCell(9).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(11).alignment = { wrapText: true, vertical: 'top' };
    applyStatusFill(row.getCell(13), entry.status);
  });

  const totalRow = sheet.getRow(entries.length + 5);
  totalRow.values = ['', '', '', '', '', '', '', '', 'Total', entries.reduce((total, entry) => total + entry.hours, 0)];
  totalRow.font = { bold: true };
  totalRow.getCell(10).numFmt = '0.00';

  sheet.autoFilter = {
    from: { row: 3, column: 1 },
    to: { row: Math.max(4, entries.length + 3), column: headers.length },
  };

  sheet.columns = [
    { width: 14 },
    { width: 24 },
    { width: 8 },
    { width: 8 },
    { width: 14 },
    { width: 14 },
    { width: 28 },
    { width: 18 },
    { width: 42 },
    { width: 14 },
    { width: 34 },
    { width: 12 },
    { width: 14 },
    { width: 26 },
    { width: 34 },
    { width: 22 },
    { width: 14 },
    { width: 26 },
  ];
}

function addProjectTotalsSheet(workbook: ExcelJS.Workbook, entries: TimesheetSummaryEntry[]): void {
  const sheet = workbook.addWorksheet('Project Totals', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.getRow(1).values = ['Project', 'Tag/work order', 'Total hours'];
  styleHeaderRow(sheet.getRow(1));

  const totals = new Map<string, { project: string; tag: string; hours: number }>();
  for (const entry of entries) {
    const key = `${(entry.project?.id ?? 'unassigned')}:${(entry.project?.workOrderNumber ?? 'No project')}`;
    const projectCustomer = entry.project?.customerName || entry.project?.client?.customerName || '';
    const existing = totals.get(key) ?? { project: projectCustomer, tag: (entry.project?.workOrderNumber ?? 'No project'), hours: 0 };
    existing.hours += entry.hours;
    totals.set(key, existing);
  }

  [...totals.values()].forEach((total, index) => {
    const row = sheet.getRow(index + 2);
    row.values = [total.project, total.tag, total.hours];
    row.getCell(3).numFmt = '0.00';
  });

  const totalRow = sheet.getRow(totals.size + 3);
  totalRow.values = ['Grand total', '', entries.reduce((sum, entry) => sum + entry.hours, 0)];
  totalRow.font = { bold: true };
  totalRow.getCell(3).numFmt = '0.00';

  sheet.columns = [{ width: 34 }, { width: 20 }, { width: 14 }];
}

function formatTimestampPHT(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit',
  }).format(date);
}

function addActivitySheet(
  workbook: ExcelJS.Workbook,
  auditLogs: TimesheetAuditLogWithRelations[],
  entries: TimesheetSummaryEntry[],
): void {
  const entryById = new Map(entries.map((e) => [e.id, e]));
  const sheet = workbook.addWorksheet('Activity Log', { views: [{ state: 'frozen', ySplit: 2 }] });

  sheet.mergeCells('A1:G1');
  sheet.getCell('A1').value = 'Activity Log';
  sheet.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } };
  sheet.getCell('A1').fill = solidFill('1F4E78');
  sheet.getCell('A1').alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 24;

  const headers = ['When (PHT)', 'Employee', 'Work Date', 'Project', 'Action', 'Performed By', 'Description'];
  sheet.getRow(2).values = headers;
  styleHeaderRow(sheet.getRow(2));

  auditLogs.forEach((log, index) => {
    const entry = log.entityId ? entryById.get(log.entityId) : undefined;
    const row = sheet.getRow(index + 3);
    row.values = [
      formatTimestampPHT(log.createdAt),
      log.employee?.name || log.employee?.email || '—',
      entry ? toDateInputValue(entry.workDate) : '—',
      entry?.project?.customerName || entry?.project?.client?.customerName || '—',
      log.action,
      log.actor?.user.name || log.actor?.user.email || 'System',
      log.description,
    ];
  });

  if (auditLogs.length > 0) {
    sheet.autoFilter = {
      from: { row: 2, column: 1 },
      to: { row: auditLogs.length + 2, column: headers.length },
    };
  }

  sheet.columns = [
    { width: 24 },
    { width: 24 },
    { width: 14 },
    { width: 28 },
    { width: 20 },
    { width: 24 },
    { width: 42 },
  ];
}

function styleHeaderRow(row: ExcelJS.Row): void {
  // Style only the populated header cells; a row-level fill would bleed to the sheet edge.
  row.eachCell({ includeEmpty: false }, (cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = solidFill('4472C4');
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });
}

function solidFill(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function applyStatusFill(cell: ExcelJS.Cell, status: string): void {
  const color = status === 'APPROVED'
    ? 'C6EFCE'
    : status === 'SUBMITTED' || status === 'PENDING'
      ? 'FFEB9C'
      : status === 'REJECTED'
        ? 'FFC7CE'
        : 'E7E6E6';
  cell.fill = solidFill(color);
  cell.font = { bold: true, color: { argb: 'FF000000' } };
}

function rollupStatus(statuses: TimesheetEntryStatus[]): string {
  if (statuses.length === 0) return 'DRAFT';
  if (statuses.some((status) => status === TimesheetEntryStatus.REJECTED)) return 'REJECTED';
  if (statuses.some((status) => status === TimesheetEntryStatus.SUBMITTED)) return 'PENDING';
  if (statuses.every((status) => status === TimesheetEntryStatus.APPROVED)) return 'APPROVED';
  return 'DRAFT';
}

function employeeTeamNames(entry: TimesheetSummaryEntry, organizationId: string): string {
  const names = entry.user.teamMembers
    .map((teamMember) => teamMember.team)
    .filter((team) => !organizationId || team.organizationId === organizationId)
    .map((team) => team.name);

  return names.length > 0 ? [...new Set(names)].join(', ') : '—';
}

function daysBetween(start: Date, end: Date): Date[] {
  const days: Date[] = [];
  const current = parseDateOnly(toDateInputValue(start));
  const last = parseDateOnly(toDateInputValue(end));
  while (current <= last) {
    days.push(new Date(current));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return days;
}

function roundHours(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundRecord(record: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, roundHours(value)]));
}

function weekNumber(date: Date): number {
  const target = parseDateOnly(toDateInputValue(date));
  const dayNumber = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil((((target.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

function toDateInputValue(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function sanitizeFilename(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'organization';
}
