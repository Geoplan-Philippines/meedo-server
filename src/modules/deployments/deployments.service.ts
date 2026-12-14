import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, AuditModule, Prisma } from '@prisma/client';

import { isOrgAdminRole } from '../../common/constants/org-roles.constants';
import { PrismaService } from '../../core/database/prisma.service';
import { attendanceDayKeyFromCalendarDate, toCalendarDate } from '../attendance/utils/attendance-day.util';
import { clientDisplayName } from '../maintenance/projects/utils/display-name';
import { FieldChanges, diffFields } from '../maintenance/audit/maintenance-audit';
import { AddDeployedEmployeeDTO } from './dto/add-deployed-employee.dto';
import { CreateDeploymentDTO } from './dto/create-deployment.dto';
import { GetDeploymentsQueryDTO } from './dto/get-deployments-query.dto';
import { UpdateDeployedEmployeeDTO } from './dto/update-deployed-employee.dto';
import { UpdateDeploymentDTO } from './dto/update-deployment.dto';
import { formatCalendarDate, isWithinWindow, parseCalendarDate } from './utils/calendar-date.util';

const DEPLOYMENT_SELECT = {
  id: true,
  name: true,
  startDate: true,
  endDate: true,
  headcount: true,
  notes: true,
  isArchived: true,
  archivedAt: true,
  createdAt: true,
  client: { select: { id: true, displayName: true, customerName: true } },
  members: { select: { userId: true, startDate: true, endDate: true } },
} satisfies Prisma.DeploymentSelect;

type DeploymentRow = Prisma.DeploymentGetPayload<{ select: typeof DEPLOYMENT_SELECT }>;

const DEPLOYED_EMPLOYEE_SELECT = {
  id: true,
  startDate: true,
  endDate: true,
  user: { select: { id: true, name: true, email: true, image: true, employeeCode: true } },
} satisfies Prisma.DeploymentMemberSelect;

type DeployedEmployeeRow = Prisma.DeploymentMemberGetPayload<{ select: typeof DEPLOYED_EMPLOYEE_SELECT }>;

interface DateWindow {
  startDate: Date;
  endDate: Date;
}

/** A deployment as the list and detail return it. Dates are `YYYY-MM-DD`, end inclusive. */
export interface DeploymentView {
  id: string;
  name: string;
  client: { id: string; name: string };
  startDate: string;
  endDate: string;
  headcount: number | null;
  notes: string | null;
  isArchived: boolean;
  archivedAt: Date | null;
  createdAt: Date;
  /** Distinct people with any window on this deployment. */
  employeeCount: number;
  /** People whose window covers today (Asia/Manila). */
  deployedTodayCount: number;
}

export interface DeployedEmployeeView {
  id: string;
  user: { id: string; name: string | null; email: string; image: string | null; employeeCode: string | null };
  startDate: string;
  endDate: string;
  isDeployedToday: boolean;
  /** Attendance days inside this window charged to this deployment. */
  clientDayCount: number;
}

export interface DeploymentDetail extends DeploymentView {
  members: DeployedEmployeeView[];
}

/** A client that has at least one deployment, for "Working for" filters. */
export interface DeploymentClientOption {
  id: string;
  name: string;
}

/**
 * Deployments: a client contract to supply people for a period, and the people
 * deployed under it, each with their own dates inside the deployment's dates.
 * Owners and admins manage them; every change is audited under DEPLOYMENTS.
 */
@Injectable()
export class DeploymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async getAllDeployments(organizationId: string, query: GetDeploymentsQueryDTO): Promise<DeploymentView[]> {
    const rows = await this.prisma.deployment.findMany({
      where: {
        organizationId,
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.includeArchived ? {} : { isArchived: false }),
      },
      select: DEPLOYMENT_SELECT,
      orderBy: [{ isArchived: 'asc' }, { startDate: 'desc' }, { name: 'asc' }],
    });
    const today = toCalendarDate(new Date());
    return rows.map((row) => toDeploymentView(row, today));
  }

  async getDeploymentClientOptions(organizationId: string): Promise<DeploymentClientOption[]> {
    const clients = await this.prisma.client.findMany({
      where: { organizationId, deployments: { some: {} } },
      select: { id: true, displayName: true, customerName: true },
    });
    return clients
      .map((client) => ({ id: client.id, name: clientDisplayName(client) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async getDeployment(organizationId: string, id: string): Promise<DeploymentDetail> {
    const deployment = await this.findDeployment(this.prisma, organizationId, id);
    const [members, clientDays] = await Promise.all([
      this.prisma.deploymentMember.findMany({
        where: { deploymentId: id },
        select: DEPLOYED_EMPLOYEE_SELECT,
        orderBy: [{ user: { name: 'asc' } }, { startDate: 'asc' }],
      }),
      this.prisma.attendance.findMany({
        where: { deploymentId: id },
        select: { employeeId: true, date: true },
      }),
    ]);

    const today = toCalendarDate(new Date());
    return {
      ...toDeploymentView(deployment, today),
      members: members.map((member) => toDeployedEmployeeView(member, today, clientDays)),
    };
  }

  async createDeployment(organizationId: string, userId: string, body: CreateDeploymentDTO): Promise<DeploymentDetail> {
    const actorMemberId = await this.resolveAdmin(organizationId, userId);
    const window = parseWindow(body.startDate, body.endDate);
    const client = await this.prisma.client.findFirst({
      where: { id: body.clientId, organizationId },
      select: { id: true, isArchived: true, displayName: true, customerName: true },
    });
    if (!client) throw new NotFoundException('Client not found.');
    if (client.isArchived) throw new BadRequestException('That client is archived. Choose an active client.');

    const created = await this.withUniqueName(body.name, () =>
      this.prisma.$transaction(async (tx) => {
        const deployment = await tx.deployment.create({
          data: {
            organizationId,
            clientId: client.id,
            name: body.name,
            ...window,
            headcount: body.headcount ?? null,
            notes: body.notes ?? null,
          },
          select: { id: true },
        });
        await this.audit(tx, {
          organizationId,
          actorMemberId,
          deploymentId: deployment.id,
          action: AuditAction.DEPLOYMENT_CREATED,
          description: `Deployment "${body.name}" created for ${clientDisplayName(client)}`,
          changes: {
            client: clientDisplayName(client),
            startDate: body.startDate,
            endDate: body.endDate,
            headcount: body.headcount ?? null,
          },
        });
        return deployment;
      }),
    );
    return this.getDeployment(organizationId, created.id);
  }

  async updateDeployment(
    organizationId: string,
    userId: string,
    id: string,
    body: UpdateDeploymentDTO,
  ): Promise<DeploymentDetail> {
    const actorMemberId = await this.resolveAdmin(organizationId, userId);
    await this.withUniqueName(body.name ?? '', () =>
      this.prisma.$transaction(async (tx) => {
        await this.lockDeployment(tx, id);
        const current = await this.findEditableDeployment(tx, organizationId, id);
        const window = parseWindow(
          body.startDate ?? formatCalendarDate(current.startDate),
          body.endDate ?? formatCalendarDate(current.endDate),
        );
        await this.assertMembersFitWindow(tx, id, window);

        const changes = diffFields(
          {
            name: current.name,
            startDate: formatCalendarDate(current.startDate),
            endDate: formatCalendarDate(current.endDate),
            headcount: current.headcount,
            notes: current.notes,
          },
          {
            name: body.name,
            startDate: body.startDate,
            endDate: body.endDate,
            headcount: body.headcount,
            notes: body.notes,
          },
        );
        if (Object.keys(changes).length === 0) return;

        await tx.deployment.update({
          where: { id },
          data: {
            name: body.name,
            ...window,
            ...(body.headcount !== undefined ? { headcount: body.headcount } : {}),
            ...(body.notes !== undefined ? { notes: body.notes } : {}),
          },
        });
        await this.audit(tx, {
          organizationId,
          actorMemberId,
          deploymentId: id,
          action: AuditAction.DEPLOYMENT_UPDATED,
          description: `Deployment "${body.name ?? current.name}" updated`,
          changes,
        });
      }),
    );
    return this.getDeployment(organizationId, id);
  }

  async archiveDeployment(organizationId: string, userId: string, id: string): Promise<DeploymentDetail> {
    return this.setDeploymentArchived(organizationId, userId, id, true);
  }

  async restoreDeployment(organizationId: string, userId: string, id: string): Promise<DeploymentDetail> {
    return this.setDeploymentArchived(organizationId, userId, id, false);
  }

  async addDeployedEmployee(
    organizationId: string,
    userId: string,
    id: string,
    body: AddDeployedEmployeeDTO,
  ): Promise<DeploymentDetail> {
    const actorMemberId = await this.resolveAdmin(organizationId, userId);
    const person = await this.findOrganizationPerson(organizationId, body.userId);

    await this.prisma.$transaction(async (tx) => {
      await this.lockDeployment(tx, id);
      const deployment = await this.findEditableDeployment(tx, organizationId, id);
      const window = parseWindow(
        body.startDate ?? formatCalendarDate(deployment.startDate),
        body.endDate ?? formatCalendarDate(deployment.endDate),
      );
      assertInsideDeployment(window, deployment);
      await this.assertNoOverlap(tx, id, body.userId, window);

      const member = await tx.deploymentMember.create({
        data: { organizationId, deploymentId: id, userId: body.userId, ...window },
        select: { id: true },
      });
      await this.audit(tx, {
        organizationId,
        actorMemberId,
        deploymentId: id,
        employeeId: body.userId,
        action: AuditAction.DEPLOYED_EMPLOYEE_ADDED,
        description: `${personLabel(person)} added to deployment "${deployment.name}"`,
        changes: { deployedEmployeeId: member.id, startDate: formatCalendarDate(window.startDate), endDate: formatCalendarDate(window.endDate) },
      });
    });
    return this.getDeployment(organizationId, id);
  }

  async updateDeployedEmployee(
    organizationId: string,
    userId: string,
    id: string,
    memberId: string,
    body: UpdateDeployedEmployeeDTO,
  ): Promise<DeploymentDetail> {
    const actorMemberId = await this.resolveAdmin(organizationId, userId);

    await this.prisma.$transaction(async (tx) => {
      await this.lockDeployment(tx, id);
      const deployment = await this.findEditableDeployment(tx, organizationId, id);
      const current = await this.findDeployedEmployee(tx, id, memberId);
      const window = parseWindow(
        body.startDate ?? formatCalendarDate(current.startDate),
        body.endDate ?? formatCalendarDate(current.endDate),
      );
      assertInsideDeployment(window, deployment);
      await this.assertNoOverlap(tx, id, current.user.id, window, memberId);

      const stranded = await this.countClientDaysLeavingWindow(tx, id, current.user.id, current, window);
      if (stranded > 0) {
        throw new BadRequestException(
          `${personLabel(current.user)} has ${pluralDays(stranded)} charged to this deployment outside the new dates. Change those days' "Working for" first.`,
        );
      }

      const changes = diffFields(
        { startDate: formatCalendarDate(current.startDate), endDate: formatCalendarDate(current.endDate) },
        { startDate: formatCalendarDate(window.startDate), endDate: formatCalendarDate(window.endDate) },
      );
      if (Object.keys(changes).length === 0) return;

      await tx.deploymentMember.update({ where: { id: memberId }, data: window });
      await this.audit(tx, {
        organizationId,
        actorMemberId,
        deploymentId: id,
        employeeId: current.user.id,
        action: AuditAction.DEPLOYED_EMPLOYEE_CHANGED,
        description: `${personLabel(current.user)}'s dates changed on deployment "${deployment.name}"`,
        changes: { deployedEmployeeId: memberId, ...changes },
      });
    });
    return this.getDeployment(organizationId, id);
  }

  async removeDeployedEmployee(
    organizationId: string,
    userId: string,
    id: string,
    memberId: string,
  ): Promise<DeploymentDetail> {
    const actorMemberId = await this.resolveAdmin(organizationId, userId);

    await this.prisma.$transaction(async (tx) => {
      await this.lockDeployment(tx, id);
      const deployment = await this.findEditableDeployment(tx, organizationId, id);
      const current = await this.findDeployedEmployee(tx, id, memberId);

      const stranded = await this.countClientDaysLeavingWindow(tx, id, current.user.id, current, null);
      if (stranded > 0) {
        throw new BadRequestException(
          `${personLabel(current.user)} has ${pluralDays(stranded)} charged to this deployment. Change those days' "Working for" first, then remove them.`,
        );
      }

      await tx.deploymentMember.delete({ where: { id: memberId } });
      await this.audit(tx, {
        organizationId,
        actorMemberId,
        deploymentId: id,
        employeeId: current.user.id,
        action: AuditAction.DEPLOYED_EMPLOYEE_REMOVED,
        description: `${personLabel(current.user)} removed from deployment "${deployment.name}"`,
        changes: {
          deployedEmployeeId: memberId,
          startDate: formatCalendarDate(current.startDate),
          endDate: formatCalendarDate(current.endDate),
        },
      });
    });
    return this.getDeployment(organizationId, id);
  }

  /* ─── Helpers ────────────────────────────────────────── */

  private async setDeploymentArchived(
    organizationId: string,
    userId: string,
    id: string,
    isArchived: boolean,
  ): Promise<DeploymentDetail> {
    const actorMemberId = await this.resolveAdmin(organizationId, userId);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.findDeployment(tx, organizationId, id);
      if (current.isArchived === isArchived) return;
      await tx.deployment.update({
        where: { id },
        data: { isArchived, archivedAt: isArchived ? new Date() : null },
      });
      await this.audit(tx, {
        organizationId,
        actorMemberId,
        deploymentId: id,
        action: isArchived ? AuditAction.DEPLOYMENT_ARCHIVED : AuditAction.DEPLOYMENT_RESTORED,
        description: `Deployment "${current.name}" ${isArchived ? 'archived' : 'restored'}`,
        changes: { isArchived: { from: !isArchived, to: isArchived } },
      });
    });
    return this.getDeployment(organizationId, id);
  }

  private async findDeployment(
    db: Pick<Prisma.TransactionClient, 'deployment'>,
    organizationId: string,
    id: string,
  ): Promise<DeploymentRow> {
    const deployment = await db.deployment.findFirst({ where: { id, organizationId }, select: DEPLOYMENT_SELECT });
    if (!deployment) throw new NotFoundException('Deployment not found.');
    return deployment;
  }

  /** The deployment, if it may be changed: archived ones are read-only until restored. */
  private async findEditableDeployment(
    tx: Prisma.TransactionClient,
    organizationId: string,
    id: string,
  ): Promise<DeploymentRow> {
    const deployment = await this.findDeployment(tx, organizationId, id);
    if (deployment.isArchived) throw new BadRequestException('Restore this deployment before changing it.');
    return deployment;
  }

  private async findDeployedEmployee(
    tx: Prisma.TransactionClient,
    deploymentId: string,
    memberId: string,
  ): Promise<DeployedEmployeeRow> {
    const member = await tx.deploymentMember.findFirst({
      where: { id: memberId, deploymentId },
      select: DEPLOYED_EMPLOYEE_SELECT,
    });
    if (!member) throw new NotFoundException('That person is not on this deployment.');
    return member;
  }

  private async findOrganizationPerson(
    organizationId: string,
    userId: string,
  ): Promise<{ name: string | null; email: string }> {
    const member = await this.prisma.member.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { user: { select: { name: true, email: true } } },
    });
    if (!member) throw new NotFoundException("That person isn't a member of this organization.");
    return member.user;
  }

  /** Serializes changes to one deployment's people until the transaction ends. */
  private async lockDeployment(tx: Prisma.TransactionClient, deploymentId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`deployment:${deploymentId}`}))`;
  }

  /** Shrinking a deployment can't leave a deployed employee's dates outside it. */
  private async assertMembersFitWindow(tx: Prisma.TransactionClient, deploymentId: string, window: DateWindow): Promise<void> {
    const outside = await tx.deploymentMember.count({
      where: {
        deploymentId,
        OR: [{ startDate: { lt: window.startDate } }, { endDate: { gt: window.endDate } }],
      },
    });
    if (outside > 0) {
      throw new BadRequestException(
        `${outside === 1 ? '1 deployed employee has' : `${outside} deployed employees have`} dates outside the new dates. Change their dates first.`,
      );
    }
  }

  /** One person's windows in the same deployment never overlap. */
  private async assertNoOverlap(
    tx: Prisma.TransactionClient,
    deploymentId: string,
    userId: string,
    window: DateWindow,
    excludeMemberId?: string,
  ): Promise<void> {
    const overlapping = await tx.deploymentMember.findFirst({
      where: {
        deploymentId,
        userId,
        startDate: { lte: window.endDate },
        endDate: { gte: window.startDate },
        ...(excludeMemberId ? { id: { not: excludeMemberId } } : {}),
      },
      select: { startDate: true, endDate: true },
    });
    if (overlapping) {
      throw new ConflictException(
        `This person is already on this deployment from ${formatCalendarDate(overlapping.startDate)} to ${formatCalendarDate(overlapping.endDate)}. Change those dates instead.`,
      );
    }
  }

  /**
   * Client days inside `previous` that `next` no longer covers (all of them when
   * `next` is null, i.e. the window is being removed).
   */
  private async countClientDaysLeavingWindow(
    tx: Prisma.TransactionClient,
    deploymentId: string,
    employeeId: string,
    previous: DateWindow,
    next: DateWindow | null,
  ): Promise<number> {
    const inPrevious: Prisma.DateTimeFilter = {
      gte: attendanceDayKeyFromCalendarDate(previous.startDate),
      lte: attendanceDayKeyFromCalendarDate(previous.endDate),
    };
    const outsideNext: Prisma.AttendanceWhereInput[] = next
      ? [
          { date: { lt: attendanceDayKeyFromCalendarDate(next.startDate) } },
          { date: { gt: attendanceDayKeyFromCalendarDate(next.endDate) } },
        ]
      : [];
    return tx.attendance.count({
      where: {
        deploymentId,
        employeeId,
        date: inPrevious,
        ...(next ? { OR: outsideNext } : {}),
      },
    });
  }

  private async resolveAdmin(organizationId: string, userId: string | undefined): Promise<string> {
    const member = userId
      ? await this.prisma.member.findUnique({
          where: { organizationId_userId: { organizationId, userId } },
          select: { id: true, role: true },
        })
      : null;
    if (!member || !isOrgAdminRole(member.role)) {
      throw new ForbiddenException('Only organization owners and admins can manage deployments.');
    }
    return member.id;
  }

  /** Turns the (organization, name) unique violation into a plain 409. */
  private async withUniqueName<T>(name: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(`A deployment named "${name}" already exists. Choose another name.`);
      }
      throw error;
    }
  }

  private async audit(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      actorMemberId: string;
      deploymentId: string;
      employeeId?: string;
      action: AuditAction;
      description: string;
      changes: FieldChanges | Record<string, unknown>;
    },
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        organizationId: params.organizationId,
        module: AuditModule.DEPLOYMENTS,
        action: params.action,
        description: params.description,
        actorMemberId: params.actorMemberId,
        employeeId: params.employeeId ?? null,
        entityType: 'deployment',
        entityId: params.deploymentId,
        changes: params.changes as Prisma.InputJsonValue,
      },
    });
  }
}

function parseWindow(startDate: string, endDate: string): DateWindow {
  const window = { startDate: parseCalendarDate(startDate), endDate: parseCalendarDate(endDate) };
  if (window.startDate.getTime() > window.endDate.getTime()) {
    throw new BadRequestException('The start date must be on or before the end date.');
  }
  return window;
}

function assertInsideDeployment(window: DateWindow, deployment: DateWindow): void {
  if (window.startDate.getTime() < deployment.startDate.getTime() || window.endDate.getTime() > deployment.endDate.getTime()) {
    throw new BadRequestException(
      `Dates must fall within the deployment's dates, ${formatCalendarDate(deployment.startDate)} to ${formatCalendarDate(deployment.endDate)}.`,
    );
  }
}

function personLabel(person: { name: string | null; email: string }): string {
  return person.name?.trim() || person.email;
}

function pluralDays(count: number): string {
  return count === 1 ? '1 day' : `${count} days`;
}

function toDeploymentView(row: DeploymentRow, today: Date): DeploymentView {
  return {
    id: row.id,
    name: row.name,
    client: { id: row.client.id, name: clientDisplayName(row.client) },
    startDate: formatCalendarDate(row.startDate),
    endDate: formatCalendarDate(row.endDate),
    headcount: row.headcount,
    notes: row.notes,
    isArchived: row.isArchived,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    employeeCount: new Set(row.members.map((member) => member.userId)).size,
    deployedTodayCount: new Set(
      row.members.filter((member) => isWithinWindow(today, member)).map((member) => member.userId),
    ).size,
  };
}

function toDeployedEmployeeView(
  member: DeployedEmployeeRow,
  today: Date,
  clientDays: { employeeId: string; date: Date }[],
): DeployedEmployeeView {
  const windowStart = attendanceDayKeyFromCalendarDate(member.startDate).getTime();
  const windowEnd = attendanceDayKeyFromCalendarDate(member.endDate).getTime();
  return {
    id: member.id,
    user: member.user,
    startDate: formatCalendarDate(member.startDate),
    endDate: formatCalendarDate(member.endDate),
    isDeployedToday: isWithinWindow(today, member),
    clientDayCount: clientDays.filter(
      (day) => day.employeeId === member.user.id && day.date.getTime() >= windowStart && day.date.getTime() <= windowEnd,
    ).length,
  };
}
