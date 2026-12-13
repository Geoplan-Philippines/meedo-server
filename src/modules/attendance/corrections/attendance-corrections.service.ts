import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AttendanceCorrectionKind,
  AttendanceCorrectionStatus,
  AttendanceEventType,
  AttendanceOrigin,
  AuditAction,
  AuditModule,
  Prisma,
} from '@prisma/client';

import { PrismaService } from '../../../core/database/prisma.service';
import { isOrgAdminRole } from '../../../common/constants/org-roles.constants';
import { PaginatedResponse, buildPaginationMeta } from '../../../common/responses/paginated-api.response';
import { NotificationsService } from '../../notifications/notifications.service';
import { NOTIFICATION_TYPES, NotificationType } from '../../notifications/notification.types';
import { AttendanceUpdatesService } from '../attendance-updates.service';
import { APP_IN_EVENT_TYPES, EVENT_TYPE_SOURCE, WorkingFor } from '../constants/attendance.constants';
import { AttendanceDaysService } from '../days/attendance-days.service';
import {
  getAttendanceDayKey,
  parseAttendanceDate,
  toAttendanceDateString,
  toCalendarDate,
  toCompanyOffsetIso,
} from '../utils/attendance-day.util';
import {
  WORKING_FOR_SELECT,
  assertDeploymentActiveForEmployee,
  toWorkingFor,
  workingForLabel,
} from '../utils/working-for.util';
import { CreateAdminCorrectionDTO } from './dto/create-admin-correction.dto';
import { GetAttendanceCorrectionsQueryDTO } from './dto/get-attendance-corrections-query.dto';
import { CorrectionFieldsDTO, RequestAttendanceCorrectionDTO } from './dto/request-attendance-correction.dto';

/** In-app page where employees follow their requests and admins work the queue. */
const CORRECTIONS_LINK = '/timekeeping/attendance/corrections';

const PERSON_SELECT = { id: true, name: true, email: true, employeeCode: true } satisfies Prisma.UserSelect;
const MEMBER_PERSON_SELECT = { id: true, user: { select: { id: true, name: true, email: true } } } satisfies Prisma.MemberSelect;

const CORRECTION_INCLUDE = {
  employee: { select: PERSON_SELECT },
  requestedBy: { select: MEMBER_PERSON_SELECT },
  decidedBy: { select: MEMBER_PERSON_SELECT },
  deployment: { select: WORKING_FOR_SELECT },
  targetEvent: { select: { id: true, eventType: true, timestamp: true, origin: true } },
} satisfies Prisma.AttendanceCorrectionInclude;

type CorrectionRow = Prisma.AttendanceCorrectionGetPayload<{ include: typeof CORRECTION_INCLUDE }>;

interface ActingMember {
  id: string;
  userId: string;
  role: string;
}

/** A correction as the API returns it. */
export interface AttendanceCorrectionView {
  id: string;
  kind: AttendanceCorrectionKind;
  status: AttendanceCorrectionStatus;
  eventType: AttendanceEventType | null;
  timestamp: Date | null;
  targetEvent: { id: string; eventType: AttendanceEventType; timestamp: Date; origin: AttendanceOrigin } | null;
  attendanceDate: string | null;
  setsWorkingFor: boolean;
  workingFor: WorkingFor | null;
  reason: string;
  employee: { id: string; name: string | null; email: string; employeeCode: string | null };
  requestedBy: { id: string; name: string | null; email: string } | null;
  decidedBy: { id: string; name: string | null; email: string } | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
  /** One plain sentence, e.g. "Add Field in at Dec 10, 2026, 8:00 AM". */
  summary: string;
}

/**
 * Punch corrections. Employees request a missed punch or a different "Working
 * for"; owners and admins approve or reject requests, or correct a punch directly.
 * Punches are never edited: a fix adds a CORRECTION punch or voids one, then the
 * employee's days are re-paired. Every step is audited.
 */
@Injectable()
export class AttendanceCorrectionsService {
  private readonly logger = new Logger(AttendanceCorrectionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly days: AttendanceDaysService,
    private readonly updates: AttendanceUpdatesService,
    private readonly notifications: NotificationsService,
  ) {}

  async getAttendanceCorrections(
    organizationId: string,
    userId: string,
    query: GetAttendanceCorrectionsQueryDTO,
  ): Promise<PaginatedResponse<AttendanceCorrectionView>> {
    const member = await this.resolveMember(organizationId, userId);
    const isAdmin = isOrgAdminRole(member.role);
    const where: Prisma.AttendanceCorrectionWhereInput = {
      organizationId,
      ...(query.status ? { status: query.status } : {}),
      employeeId: isAdmin ? query.employeeId : userId,
    };

    const [rows, total] = await Promise.all([
      this.prisma.attendanceCorrection.findMany({
        where,
        include: CORRECTION_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.attendanceCorrection.count({ where }),
    ]);
    return { data: rows.map(toCorrectionView), meta: buildPaginationMeta(total, query.page, query.limit) };
  }

  /** An employee asks to fix their own attendance. Owners and admins are notified. */
  async requestAttendanceCorrection(
    organizationId: string,
    userId: string,
    body: RequestAttendanceCorrectionDTO,
  ): Promise<AttendanceCorrectionView> {
    const member = await this.resolveMember(organizationId, userId);
    const fields = await this.validateCorrection(this.prisma, organizationId, userId, body);

    const correction = await this.prisma.$transaction(async (tx) => {
      const created = await tx.attendanceCorrection.create({
        data: { ...fields, organizationId, employeeId: userId, requestedByMemberId: member.id },
        include: CORRECTION_INCLUDE,
      });
      const view = toCorrectionView(created);
      await this.audit(tx, {
        organizationId,
        action: AuditAction.CORRECTION_REQUESTED,
        description: `Correction requested: ${view.summary}`,
        actorMemberId: member.id,
        view,
      });
      return view;
    });

    await this.notifyAdmins(organizationId, userId, correction);
    return correction;
  }

  /** An owner or admin corrects a punch directly; it is stored approved and applied now. */
  async createAdminCorrection(
    organizationId: string,
    userId: string,
    body: CreateAdminCorrectionDTO,
  ): Promise<AttendanceCorrectionView> {
    const admin = await this.resolveAdmin(organizationId, userId);
    await this.assertOrganizationMember(organizationId, body.employeeId);
    const fields = await this.validateCorrection(this.prisma, organizationId, body.employeeId, body);
    const now = new Date();

    const { view, affectedDates } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.attendanceCorrection.create({
        data: {
          ...fields,
          targetEventId: body.kind === AttendanceCorrectionKind.VOID_PUNCH ? body.targetEventId : null,
          organizationId,
          employeeId: body.employeeId,
          status: AttendanceCorrectionStatus.APPROVED,
          requestedByMemberId: admin.id,
          decidedByMemberId: admin.id,
          decidedAt: now,
        },
        include: CORRECTION_INCLUDE,
      });
      return this.applyAndAudit(tx, created, admin.id, 'Attendance corrected');
    });

    await this.afterApplied(organizationId, userId, view, affectedDates);
    return view;
  }

  async approveAttendanceCorrection(organizationId: string, userId: string, id: string): Promise<AttendanceCorrectionView> {
    const admin = await this.resolveAdmin(organizationId, userId);
    const { view, affectedDates } = await this.prisma.$transaction(async (tx) => {
      const pending = await this.findPending(tx, organizationId, id);
      const approved = await tx.attendanceCorrection.update({
        where: { id: pending.id },
        data: { status: AttendanceCorrectionStatus.APPROVED, decidedByMemberId: admin.id, decidedAt: new Date() },
        include: CORRECTION_INCLUDE,
      });
      return this.applyAndAudit(tx, approved, admin.id, 'Correction approved');
    });

    await this.afterApplied(organizationId, userId, view, affectedDates);
    return view;
  }

  async rejectAttendanceCorrection(
    organizationId: string,
    userId: string,
    id: string,
    note: string,
  ): Promise<AttendanceCorrectionView> {
    const admin = await this.resolveAdmin(organizationId, userId);
    const view = await this.prisma.$transaction(async (tx) => {
      const pending = await this.findPending(tx, organizationId, id);
      const rejected = await tx.attendanceCorrection.update({
        where: { id: pending.id },
        data: {
          status: AttendanceCorrectionStatus.REJECTED,
          decidedByMemberId: admin.id,
          decidedAt: new Date(),
          decisionNote: note,
        },
        include: CORRECTION_INCLUDE,
      });
      const rejectedView = toCorrectionView(rejected);
      await this.audit(tx, {
        organizationId,
        action: AuditAction.CORRECTION_REJECTED,
        description: `Correction rejected: ${rejectedView.summary}`,
        actorMemberId: admin.id,
        view: rejectedView,
        extra: { note },
      });
      return rejectedView;
    });

    await this.notifyEmployee(organizationId, userId, view, NOTIFICATION_TYPES.attendanceCorrectionRejected, 'Attendance correction rejected');
    return view;
  }

  /** The requester withdraws a request that is still pending. */
  async cancelAttendanceCorrection(organizationId: string, userId: string, id: string): Promise<AttendanceCorrectionView> {
    const member = await this.resolveMember(organizationId, userId);
    const pending = await this.findPending(this.prisma, organizationId, id);
    if (pending.requestedByMemberId !== member.id) {
      throw new ForbiddenException('Only the person who asked for this correction can cancel it.');
    }
    const cancelled = await this.prisma.attendanceCorrection.update({
      where: { id: pending.id },
      data: { status: AttendanceCorrectionStatus.CANCELLED, decidedAt: new Date() },
      include: CORRECTION_INCLUDE,
    });
    return toCorrectionView(cancelled);
  }

  /* ─── Applying ───────────────────────────────────────── */

  private async applyAndAudit(
    tx: Prisma.TransactionClient,
    correction: CorrectionRow,
    actorMemberId: string,
    verb: string,
  ): Promise<{ view: AttendanceCorrectionView; affectedDates: string[] }> {
    const affectedDates = await this.applyCorrection(tx, correction, actorMemberId);
    const view = toCorrectionView(correction);
    await this.audit(tx, {
      organizationId: correction.organizationId,
      action: AuditAction.ATTENDANCE_CORRECTION,
      description: `${verb}: ${view.summary}`,
      actorMemberId,
      view,
    });
    return { view, affectedDates };
  }

  /** Make the correction real and re-pair the employee's days. Returns the affected dates. */
  private async applyCorrection(
    tx: Prisma.TransactionClient,
    correction: CorrectionRow,
    actorMemberId: string,
  ): Promise<string[]> {
    switch (correction.kind) {
      case AttendanceCorrectionKind.ADD_PUNCH:
        return this.applyAddedPunch(tx, correction);
      case AttendanceCorrectionKind.VOID_PUNCH:
        return this.applyVoidedPunch(tx, correction, actorMemberId);
      case AttendanceCorrectionKind.CHANGE_ACCOUNT:
        return this.applyWorkingForChange(tx, correction);
    }
  }

  private async applyAddedPunch(tx: Prisma.TransactionClient, correction: CorrectionRow): Promise<string[]> {
    const eventType = correction.eventType!;
    const timestamp = correction.timestamp!;
    const event = await tx.attendanceEvent.create({
      data: {
        employeeId: correction.employeeId,
        eventType,
        source: EVENT_TYPE_SOURCE[eventType],
        origin: AttendanceOrigin.CORRECTION,
        timestamp,
        attendanceDate: getAttendanceDayKey(timestamp),
        deploymentId: correction.setsWorkingFor ? correction.deploymentId : null,
        correctionId: correction.id,
      },
    });

    const outcome = await this.days.repairEmployeeDays(tx, correction.employeeId, timestamp);
    const assignment = outcome.assignments.get(event.id)!;
    if (assignment.isOrphanOut) {
      throw new BadRequestException('This clock-out has no clock-in in the 16 hours before it. Add the clock-in first.');
    }
    if (correction.setsWorkingFor) {
      await this.setWorkingFor(tx, correction, assignment.dayKey);
    }
    return outcome.affectedDates;
  }

  private async applyVoidedPunch(
    tx: Prisma.TransactionClient,
    correction: CorrectionRow,
    actorMemberId: string,
  ): Promise<string[]> {
    const target = await tx.attendanceEvent.findFirst({
      where: { id: correction.targetEventId ?? undefined, employeeId: correction.employeeId },
      select: { id: true, timestamp: true, attendanceDate: true, voidedAt: true },
    });
    if (!target) throw new NotFoundException('That punch was not found for this employee.');
    if (target.voidedAt) throw new BadRequestException('That punch is already voided.');

    await tx.attendanceEvent.update({
      where: { id: target.id },
      data: { voidedAt: new Date(), voidedByMemberId: actorMemberId, voidReason: correction.reason },
    });
    const outcome = await this.days.repairEmployeeDays(tx, correction.employeeId, target.timestamp, [target.attendanceDate]);
    return outcome.affectedDates;
  }

  private async applyWorkingForChange(tx: Prisma.TransactionClient, correction: CorrectionRow): Promise<string[]> {
    const dayKey = correction.attendanceDate!;
    await this.days.lockEmployee(tx, correction.employeeId);
    await this.setWorkingFor(tx, correction, dayKey);
    return [toAttendanceDateString(dayKey)];
  }

  /** Charge the day to the correction's account, checking the person was deployed that day. */
  private async setWorkingFor(tx: Prisma.TransactionClient, correction: CorrectionRow, dayKey: Date): Promise<void> {
    const day = await tx.attendance.findUnique({
      where: { employeeId_date: { employeeId: correction.employeeId, date: dayKey } },
      select: { id: true },
    });
    if (!day) throw new BadRequestException('There is no attendance on that day to change.');
    if (correction.deploymentId) {
      await assertDeploymentActiveForEmployee(
        tx,
        correction.organizationId,
        correction.employeeId,
        correction.deploymentId,
        toCalendarDate(dayKey),
      );
    }
    await tx.attendance.update({ where: { id: day.id }, data: { deploymentId: correction.deploymentId } });
  }

  /* ─── Validation ─────────────────────────────────────── */

  /** Check the fields for the correction kind and return what gets stored. */
  private async validateCorrection(
    db: PrismaService,
    organizationId: string,
    employeeId: string,
    body: CorrectionFieldsDTO & { kind: AttendanceCorrectionKind; targetEventId?: string },
  ): Promise<Omit<Prisma.AttendanceCorrectionUncheckedCreateInput, 'organizationId' | 'employeeId'>> {
    const base = { kind: body.kind, reason: body.reason };

    switch (body.kind) {
      case AttendanceCorrectionKind.ADD_PUNCH: {
        const timestamp = new Date(body.timestamp!);
        if (timestamp.getTime() > Date.now()) {
          throw new BadRequestException('A missed punch cannot be in the future.');
        }
        const setsWorkingFor = body.deploymentId !== undefined;
        if (setsWorkingFor && !APP_IN_EVENT_TYPES.has(body.eventType!)) {
          throw new BadRequestException('"Working for" can only be set on a clock-in.');
        }
        if (body.deploymentId) {
          await assertDeploymentActiveForEmployee(db, organizationId, employeeId, body.deploymentId, toCalendarDate(timestamp));
        }
        return { ...base, eventType: body.eventType, timestamp, setsWorkingFor, deploymentId: body.deploymentId ?? null };
      }
      case AttendanceCorrectionKind.CHANGE_ACCOUNT: {
        if (body.deploymentId === undefined) {
          throw new BadRequestException('Choose Internal or a deployment for "Working for".');
        }
        const dayKey = parseAttendanceDate(body.attendanceDate!);
        const day = await db.attendance.findUnique({
          where: { employeeId_date: { employeeId, date: dayKey } },
          select: { deploymentId: true },
        });
        if (!day) throw new BadRequestException('There is no attendance on that day to change.');
        if ((day.deploymentId ?? null) === (body.deploymentId ?? null)) {
          throw new BadRequestException('That day is already recorded with this "Working for".');
        }
        if (body.deploymentId) {
          await assertDeploymentActiveForEmployee(db, organizationId, employeeId, body.deploymentId, toCalendarDate(dayKey));
        }
        return { ...base, attendanceDate: dayKey, setsWorkingFor: true, deploymentId: body.deploymentId };
      }
      case AttendanceCorrectionKind.VOID_PUNCH: {
        const target = await db.attendanceEvent.findFirst({
          where: { id: body.targetEventId, employeeId },
          select: { voidedAt: true },
        });
        if (!target) throw new NotFoundException('That punch was not found for this employee.');
        if (target.voidedAt) throw new BadRequestException('That punch is already voided.');
        return base;
      }
    }
  }

  /* ─── Lookups ────────────────────────────────────────── */

  private async findPending(
    db: Pick<Prisma.TransactionClient, 'attendanceCorrection'>,
    organizationId: string,
    id: string,
  ): Promise<{ id: string; requestedByMemberId: string | null }> {
    const correction = await db.attendanceCorrection.findFirst({
      where: { id, organizationId },
      select: { id: true, status: true, requestedByMemberId: true },
    });
    if (!correction) throw new NotFoundException('Correction not found.');
    if (correction.status !== AttendanceCorrectionStatus.PENDING) {
      throw new BadRequestException('This correction has already been decided.');
    }
    return correction;
  }

  private async resolveMember(organizationId: string, userId: string | undefined): Promise<ActingMember> {
    if (!userId) throw new ForbiddenException('Sign in as a member of this organization.');
    const member = await this.prisma.member.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { id: true, userId: true, role: true },
    });
    if (!member) throw new ForbiddenException('You are not a member of this organization.');
    return member;
  }

  private async resolveAdmin(organizationId: string, userId: string | undefined): Promise<ActingMember> {
    const member = await this.resolveMember(organizationId, userId);
    if (!isOrgAdminRole(member.role)) {
      throw new ForbiddenException('Only an organization owner or admin can decide attendance corrections.');
    }
    return member;
  }

  private async assertOrganizationMember(organizationId: string, employeeId: string): Promise<void> {
    const member = await this.prisma.member.findUnique({
      where: { organizationId_userId: { organizationId, userId: employeeId } },
      select: { id: true },
    });
    if (!member) throw new NotFoundException('Employee not found in this organization.');
  }

  /* ─── Side effects ───────────────────────────────────── */

  private async audit(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      action: AuditAction;
      description: string;
      actorMemberId: string;
      view: AttendanceCorrectionView;
      extra?: Record<string, unknown>;
    },
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        organizationId: params.organizationId,
        module: AuditModule.ATTENDANCE,
        action: params.action,
        description: params.description,
        actorMemberId: params.actorMemberId,
        employeeId: params.view.employee.id,
        entityType: 'attendance_correction',
        entityId: params.view.id,
        changes: {
          kind: params.view.kind,
          reason: params.view.reason,
          ...(params.view.setsWorkingFor ? { workingFor: workingForLabel(params.view.workingFor) } : {}),
          ...(params.extra ?? {}),
        },
      },
    });
  }

  private async afterApplied(
    organizationId: string,
    actorUserId: string,
    view: AttendanceCorrectionView,
    affectedDates: string[],
  ): Promise<void> {
    await this.updates.notifyEmployees('correction', affectedDates.map((date) => ({ employeeId: view.employee.id, date })));
    await this.notifyEmployee(organizationId, actorUserId, view, NOTIFICATION_TYPES.attendanceCorrectionApproved, 'Attendance corrected');
  }

  private async notifyEmployee(
    organizationId: string,
    actorUserId: string,
    view: AttendanceCorrectionView,
    type: NotificationType,
    title: string,
  ): Promise<void> {
    await this.notifications.create({
      organizationId,
      recipientUserId: view.employee.id,
      actorUserId,
      type,
      title,
      body: view.summary,
      link: CORRECTIONS_LINK,
      entityType: 'attendance_correction',
      entityId: view.id,
    });
  }

  private async notifyAdmins(organizationId: string, actorUserId: string, view: AttendanceCorrectionView): Promise<void> {
    try {
      const admins = await this.prisma.member.findMany({
        where: { organizationId, role: { in: ['owner', 'admin'] } },
        select: { userId: true },
      });
      await this.notifications.createMany(admins.map((admin) => ({
        organizationId,
        recipientUserId: admin.userId,
        actorUserId,
        type: NOTIFICATION_TYPES.attendanceCorrectionRequested,
        title: 'Attendance correction requested',
        body: `${view.employee.name ?? view.employee.email}: ${view.summary}`,
        link: CORRECTIONS_LINK,
        entityType: 'attendance_correction',
        entityId: view.id,
      })));
    } catch {
      this.logger.warn('Correction request notification failed after commit.');
    }
  }
}

const EVENT_TYPE_LABELS: Record<AttendanceEventType, string> = {
  OFFICE_ACCESS: 'door tap',
  OFFICE_IN: 'Office in',
  OFFICE_OUT: 'Office out',
  FIELD_IN: 'Field in',
  FIELD_OUT: 'Field out',
  WFH_IN: 'WFH in',
  WFH_OUT: 'WFH out',
};

/** "Dec 10, 2026, 8:00 AM" in company time. */
function formatPunchTime(instant: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(instant);
}

function describeCorrection(row: CorrectionRow, workingFor: WorkingFor | null): string {
  switch (row.kind) {
    case AttendanceCorrectionKind.ADD_PUNCH: {
      const base = `Add ${EVENT_TYPE_LABELS[row.eventType!]} at ${formatPunchTime(row.timestamp!)}`;
      return row.setsWorkingFor ? `${base}, working for ${workingForLabel(workingFor)}` : base;
    }
    case AttendanceCorrectionKind.VOID_PUNCH:
      return row.targetEvent
        ? `Void ${EVENT_TYPE_LABELS[row.targetEvent.eventType]} at ${formatPunchTime(row.targetEvent.timestamp)}`
        : 'Void a punch';
    case AttendanceCorrectionKind.CHANGE_ACCOUNT:
      return `Change ${toCompanyOffsetIso(row.attendanceDate!).slice(0, 10)} to working for ${workingForLabel(workingFor)}`;
  }
}

function toPerson(member: { user: { id: string; name: string | null; email: string } } | null) {
  return member ? { id: member.user.id, name: member.user.name, email: member.user.email } : null;
}

function toCorrectionView(row: CorrectionRow): AttendanceCorrectionView {
  const workingFor = toWorkingFor(row.deployment);
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    eventType: row.eventType,
    timestamp: row.timestamp,
    targetEvent: row.targetEvent,
    attendanceDate: row.attendanceDate ? toAttendanceDateString(row.attendanceDate) : null,
    setsWorkingFor: row.setsWorkingFor,
    workingFor,
    reason: row.reason,
    employee: row.employee,
    requestedBy: toPerson(row.requestedBy),
    decidedBy: toPerson(row.decidedBy),
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
    createdAt: row.createdAt,
    summary: describeCorrection(row, workingFor),
  };
}
