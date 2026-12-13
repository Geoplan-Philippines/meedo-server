import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  AttendanceCorrectionKind,
  AttendanceCorrectionStatus,
  AttendanceEventType,
  AuditAction,
  AuditModule,
} from '@prisma/client';

import { PrismaService } from '../../../core/database/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { AttendanceUpdatesService } from '../attendance-updates.service';
import { AttendanceDaysService } from '../days/attendance-days.service';
import { parseAttendanceDate } from '../utils/attendance-day.util';
import { AttendanceCorrectionsService } from './attendance-corrections.service';

const ORGANIZATION_ID = 'org-1';
const EMPLOYEE_ID = 'employee-1';
const ADMIN_ID = 'admin-user';
const DAY_KEY = parseAttendanceDate('2026-12-10');
const DEPLOYMENT = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Meralco manpower 2026',
  client: { id: 'client-1', displayName: 'Meralco', customerName: 'Manila Electric Company' },
};

const EMPLOYEE_MEMBER = { id: 'member-employee', userId: EMPLOYEE_ID, role: 'member' };
const ADMIN_MEMBER = { id: 'member-admin', userId: ADMIN_ID, role: 'admin' };

function correctionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'correction-1',
    organizationId: ORGANIZATION_ID,
    employeeId: EMPLOYEE_ID,
    kind: AttendanceCorrectionKind.ADD_PUNCH,
    status: AttendanceCorrectionStatus.PENDING,
    eventType: AttendanceEventType.FIELD_OUT,
    timestamp: new Date('2026-12-10T17:00:00+08:00'),
    targetEventId: null,
    targetEvent: null,
    attendanceDate: null,
    setsWorkingFor: false,
    deploymentId: null,
    deployment: null,
    reason: 'Phone died before I could clock out.',
    requestedByMemberId: EMPLOYEE_MEMBER.id,
    requestedBy: { id: EMPLOYEE_MEMBER.id, user: { id: EMPLOYEE_ID, name: 'Chester', email: 'chester@example.com' } },
    decidedByMemberId: null,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    employee: { id: EMPLOYEE_ID, name: 'Chester', email: 'chester@example.com', employeeCode: 'GP-001' },
    createdAt: new Date('2026-12-11T01:00:00Z'),
    updatedAt: new Date('2026-12-11T01:00:00Z'),
    ...overrides,
  };
}

describe('AttendanceCorrectionsService', () => {
  const tx = {
    attendanceCorrection: { create: jest.fn(), update: jest.fn(), findFirst: jest.fn() },
    attendanceEvent: { create: jest.fn(), update: jest.fn(), findFirst: jest.fn() },
    attendance: { findUnique: jest.fn(), update: jest.fn() },
    deployment: { findMany: jest.fn() },
    auditLog: { create: jest.fn() },
  };
  const prisma = {
    member: { findUnique: jest.fn(), findMany: jest.fn() },
    attendanceCorrection: { update: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    attendanceEvent: { findFirst: jest.fn() },
    attendance: { findUnique: jest.fn() },
    deployment: { findMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const days = { repairEmployeeDays: jest.fn(), lockEmployee: jest.fn() };
  const updates = { notifyEmployees: jest.fn() };
  const notifications = { create: jest.fn(), createMany: jest.fn() };
  let service: AttendanceCorrectionsService;

  /** Resolve `member.findUnique` by user id, so the actor and the employee each get their membership. */
  function membersAre(...members: { id: string; userId: string; role: string }[]) {
    prisma.member.findUnique.mockImplementation(({ where }: { where: { organizationId_userId: { userId: string } } }) =>
      Promise.resolve(members.find((member) => member.userId === where.organizationId_userId.userId) ?? null),
    );
  }

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((callback: (client: typeof tx) => unknown) => callback(tx));
    prisma.member.findMany.mockResolvedValue([{ userId: ADMIN_ID }]);
    service = new AttendanceCorrectionsService(
      prisma as unknown as PrismaService,
      days as unknown as AttendanceDaysService,
      updates as unknown as AttendanceUpdatesService,
      notifications as unknown as NotificationsService,
    );
  });

  describe('requestAttendanceCorrection', () => {
    it('stores a pending request, audits it and tells the admins', async () => {
      membersAre(EMPLOYEE_MEMBER);
      tx.attendanceCorrection.create.mockResolvedValue(correctionRow());

      const view = await service.requestAttendanceCorrection(ORGANIZATION_ID, EMPLOYEE_ID, {
        kind: AttendanceCorrectionKind.ADD_PUNCH,
        eventType: AttendanceEventType.FIELD_OUT,
        timestamp: '2026-12-10T17:00:00+08:00',
        reason: 'Phone died before I could clock out.',
      });

      expect(tx.attendanceCorrection.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          kind: AttendanceCorrectionKind.ADD_PUNCH,
          eventType: AttendanceEventType.FIELD_OUT,
          setsWorkingFor: false,
          deploymentId: null,
          employeeId: EMPLOYEE_ID,
          requestedByMemberId: EMPLOYEE_MEMBER.id,
        }),
      }));
      expect(view.summary).toBe('Add Field out at Dec 10, 2026, 5:00 PM');
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          module: AuditModule.ATTENDANCE,
          action: AuditAction.CORRECTION_REQUESTED,
          employeeId: EMPLOYEE_ID,
        }),
      });
      expect(notifications.createMany).toHaveBeenCalledWith([
        expect.objectContaining({ recipientUserId: ADMIN_ID, link: '/timekeeping/attendance/corrections' }),
      ]);
      // A request changes nothing until it is approved.
      expect(days.repairEmployeeDays).not.toHaveBeenCalled();
    });

    it('rejects a missed punch in the future', async () => {
      membersAre(EMPLOYEE_MEMBER);

      await expect(service.requestAttendanceCorrection(ORGANIZATION_ID, EMPLOYEE_ID, {
        kind: AttendanceCorrectionKind.ADD_PUNCH,
        eventType: AttendanceEventType.FIELD_IN,
        timestamp: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        reason: 'Forgot.',
      })).rejects.toThrow('A missed punch cannot be in the future.');
    });

    it('rejects "Working for" on a clock-out', async () => {
      membersAre(EMPLOYEE_MEMBER);

      await expect(service.requestAttendanceCorrection(ORGANIZATION_ID, EMPLOYEE_ID, {
        kind: AttendanceCorrectionKind.ADD_PUNCH,
        eventType: AttendanceEventType.FIELD_OUT,
        timestamp: '2026-12-10T17:00:00+08:00',
        deploymentId: DEPLOYMENT.id,
        reason: 'Forgot.',
      })).rejects.toThrow('"Working for" can only be set on a clock-in.');
    });

    it('rejects an account change to the account the day already has', async () => {
      membersAre(EMPLOYEE_MEMBER);
      prisma.attendance.findUnique.mockResolvedValue({ deploymentId: DEPLOYMENT.id });

      await expect(service.requestAttendanceCorrection(ORGANIZATION_ID, EMPLOYEE_ID, {
        kind: AttendanceCorrectionKind.CHANGE_ACCOUNT,
        attendanceDate: '2026-12-10',
        deploymentId: DEPLOYMENT.id,
        reason: 'Wrong client.',
      })).rejects.toThrow('That day is already recorded with this "Working for".');
    });

    it('rejects an account change to a deployment the person was not on', async () => {
      membersAre(EMPLOYEE_MEMBER);
      prisma.attendance.findUnique.mockResolvedValue({ deploymentId: null });
      prisma.deployment.findMany.mockResolvedValue([]);

      await expect(service.requestAttendanceCorrection(ORGANIZATION_ID, EMPLOYEE_ID, {
        kind: AttendanceCorrectionKind.CHANGE_ACCOUNT,
        attendanceDate: '2026-12-10',
        deploymentId: DEPLOYMENT.id,
        reason: 'Wrong client.',
      })).rejects.toThrow("This person isn't on that deployment on 2026-12-10.");
    });
  });

  describe('approveAttendanceCorrection', () => {
    it('refuses a member who is not an owner or admin', async () => {
      membersAre(EMPLOYEE_MEMBER);

      await expect(service.approveAttendanceCorrection(ORGANIZATION_ID, EMPLOYEE_ID, 'correction-1'))
        .rejects.toThrow(ForbiddenException);
    });

    it('refuses a correction that was already decided', async () => {
      membersAre(ADMIN_MEMBER);
      tx.attendanceCorrection.findFirst.mockResolvedValue({
        id: 'correction-1', status: AttendanceCorrectionStatus.REJECTED, requestedByMemberId: EMPLOYEE_MEMBER.id,
      });

      await expect(service.approveAttendanceCorrection(ORGANIZATION_ID, ADMIN_ID, 'correction-1'))
        .rejects.toThrow('This correction has already been decided.');
    });

    it('adds the missed punch, re-pairs the days, audits and tells the employee', async () => {
      membersAre(ADMIN_MEMBER);
      tx.attendanceCorrection.findFirst.mockResolvedValue({
        id: 'correction-1', status: AttendanceCorrectionStatus.PENDING, requestedByMemberId: EMPLOYEE_MEMBER.id,
      });
      tx.attendanceCorrection.update.mockResolvedValue(correctionRow({ status: AttendanceCorrectionStatus.APPROVED }));
      tx.attendanceEvent.create.mockResolvedValue({ id: 'event-added' });
      days.repairEmployeeDays.mockResolvedValue({
        assignments: new Map([['event-added', { dayKey: DAY_KEY, isOrphanOut: false }]]),
        affectedDates: ['2026-12-10'],
      });

      const view = await service.approveAttendanceCorrection(ORGANIZATION_ID, ADMIN_ID, 'correction-1');

      expect(view.status).toBe(AttendanceCorrectionStatus.APPROVED);
      expect(tx.attendanceEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          employeeId: EMPLOYEE_ID,
          eventType: AttendanceEventType.FIELD_OUT,
          origin: 'CORRECTION',
          attendanceDate: DAY_KEY,
          correctionId: 'correction-1',
        }),
      });
      expect(days.repairEmployeeDays).toHaveBeenCalledWith(tx, EMPLOYEE_ID, new Date('2026-12-10T17:00:00+08:00'));
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: AuditAction.ATTENDANCE_CORRECTION, actorMemberId: ADMIN_MEMBER.id }),
      });
      expect(updates.notifyEmployees).toHaveBeenCalledWith('correction', [{ employeeId: EMPLOYEE_ID, date: '2026-12-10' }]);
      expect(notifications.create).toHaveBeenCalledWith(expect.objectContaining({ recipientUserId: EMPLOYEE_ID }));
    });

    it('refuses a missed clock-out with no clock-in before it', async () => {
      membersAre(ADMIN_MEMBER);
      tx.attendanceCorrection.findFirst.mockResolvedValue({
        id: 'correction-1', status: AttendanceCorrectionStatus.PENDING, requestedByMemberId: EMPLOYEE_MEMBER.id,
      });
      tx.attendanceCorrection.update.mockResolvedValue(correctionRow());
      tx.attendanceEvent.create.mockResolvedValue({ id: 'event-added' });
      days.repairEmployeeDays.mockResolvedValue({
        assignments: new Map([['event-added', { dayKey: DAY_KEY, isOrphanOut: true }]]),
        affectedDates: ['2026-12-10'],
      });

      await expect(service.approveAttendanceCorrection(ORGANIZATION_ID, ADMIN_ID, 'correction-1'))
        .rejects.toThrow(BadRequestException);
      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('charges the day to the new account on an approved account change', async () => {
      membersAre(ADMIN_MEMBER);
      tx.attendanceCorrection.findFirst.mockResolvedValue({
        id: 'correction-1', status: AttendanceCorrectionStatus.PENDING, requestedByMemberId: EMPLOYEE_MEMBER.id,
      });
      tx.attendanceCorrection.update.mockResolvedValue(correctionRow({
        kind: AttendanceCorrectionKind.CHANGE_ACCOUNT,
        eventType: null,
        timestamp: null,
        attendanceDate: DAY_KEY,
        setsWorkingFor: true,
        deploymentId: DEPLOYMENT.id,
        deployment: DEPLOYMENT,
      }));
      tx.attendance.findUnique.mockResolvedValue({ id: 'attendance-1' });
      tx.deployment.findMany.mockResolvedValue([DEPLOYMENT]);

      const view = await service.approveAttendanceCorrection(ORGANIZATION_ID, ADMIN_ID, 'correction-1');

      expect(days.lockEmployee).toHaveBeenCalledWith(tx, EMPLOYEE_ID);
      expect(tx.attendance.update).toHaveBeenCalledWith({
        where: { id: 'attendance-1' },
        data: { deploymentId: DEPLOYMENT.id },
      });
      expect(view.summary).toBe('Change 2026-12-10 to working for Meralco');
    });
  });

  describe('createAdminCorrection', () => {
    it('voids a punch and re-pairs from it, keeping its old day in the repair', async () => {
      membersAre(ADMIN_MEMBER, EMPLOYEE_MEMBER);
      const target = {
        id: 'event-wrong',
        timestamp: new Date('2026-12-10T08:00:00+08:00'),
        attendanceDate: DAY_KEY,
        voidedAt: null,
      };
      prisma.attendanceEvent.findFirst.mockResolvedValue({ voidedAt: null });
      tx.attendanceCorrection.create.mockResolvedValue(correctionRow({
        kind: AttendanceCorrectionKind.VOID_PUNCH,
        status: AttendanceCorrectionStatus.APPROVED,
        eventType: null,
        timestamp: null,
        targetEventId: target.id,
        targetEvent: { id: target.id, eventType: AttendanceEventType.OFFICE_IN, timestamp: target.timestamp, origin: 'MANUAL' },
        reason: 'Clocked in by mistake.',
      }));
      tx.attendanceEvent.findFirst.mockResolvedValue(target);
      days.repairEmployeeDays.mockResolvedValue({ assignments: new Map(), affectedDates: ['2026-12-10'] });

      const view = await service.createAdminCorrection(ORGANIZATION_ID, ADMIN_ID, {
        employeeId: EMPLOYEE_ID,
        kind: AttendanceCorrectionKind.VOID_PUNCH,
        targetEventId: target.id,
        reason: 'Clocked in by mistake.',
      });

      expect(tx.attendanceCorrection.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          status: AttendanceCorrectionStatus.APPROVED,
          targetEventId: target.id,
          decidedByMemberId: ADMIN_MEMBER.id,
        }),
      }));
      expect(tx.attendanceEvent.update).toHaveBeenCalledWith({
        where: { id: target.id },
        data: expect.objectContaining({ voidedByMemberId: ADMIN_MEMBER.id, voidReason: 'Clocked in by mistake.' }),
      });
      expect(days.repairEmployeeDays).toHaveBeenCalledWith(tx, EMPLOYEE_ID, target.timestamp, [DAY_KEY]);
      expect(view.summary).toBe('Void Office in at Dec 10, 2026, 8:00 AM');
    });

    it('refuses to void a punch that is already voided', async () => {
      membersAre(ADMIN_MEMBER, EMPLOYEE_MEMBER);
      prisma.attendanceEvent.findFirst.mockResolvedValue({ voidedAt: new Date() });

      await expect(service.createAdminCorrection(ORGANIZATION_ID, ADMIN_ID, {
        employeeId: EMPLOYEE_ID,
        kind: AttendanceCorrectionKind.VOID_PUNCH,
        targetEventId: 'event-wrong',
        reason: 'Duplicate.',
      })).rejects.toThrow('That punch is already voided.');
    });
  });

  describe('rejectAttendanceCorrection', () => {
    it('stores the note, audits it and tells the employee', async () => {
      membersAre(ADMIN_MEMBER);
      tx.attendanceCorrection.findFirst.mockResolvedValue({
        id: 'correction-1', status: AttendanceCorrectionStatus.PENDING, requestedByMemberId: EMPLOYEE_MEMBER.id,
      });
      tx.attendanceCorrection.update.mockResolvedValue(correctionRow({
        status: AttendanceCorrectionStatus.REJECTED,
        decisionNote: 'The door log shows you left at 3 PM.',
      }));

      const view = await service.rejectAttendanceCorrection(
        ORGANIZATION_ID, ADMIN_ID, 'correction-1', 'The door log shows you left at 3 PM.',
      );

      expect(view.decisionNote).toBe('The door log shows you left at 3 PM.');
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: AuditAction.CORRECTION_REJECTED,
          changes: expect.objectContaining({ note: 'The door log shows you left at 3 PM.' }),
        }),
      });
      expect(notifications.create).toHaveBeenCalledWith(expect.objectContaining({
        recipientUserId: EMPLOYEE_ID,
        type: 'attendance_correction_rejected',
      }));
      expect(days.repairEmployeeDays).not.toHaveBeenCalled();
    });
  });

  describe('cancelAttendanceCorrection', () => {
    it('lets only the requester cancel', async () => {
      membersAre(ADMIN_MEMBER);
      prisma.attendanceCorrection.findFirst.mockResolvedValue({
        id: 'correction-1', status: AttendanceCorrectionStatus.PENDING, requestedByMemberId: EMPLOYEE_MEMBER.id,
      });

      await expect(service.cancelAttendanceCorrection(ORGANIZATION_ID, ADMIN_ID, 'correction-1'))
        .rejects.toThrow('Only the person who asked for this correction can cancel it.');
    });
  });

  describe('getAttendanceCorrections', () => {
    it("limits a member to their own corrections even when they name someone else", async () => {
      membersAre(EMPLOYEE_MEMBER);
      prisma.attendanceCorrection.findMany.mockResolvedValue([]);
      prisma.attendanceCorrection.count.mockResolvedValue(0);

      await service.getAttendanceCorrections(ORGANIZATION_ID, EMPLOYEE_ID, {
        page: 1, limit: 20, employeeId: 'someone-else',
      });

      expect(prisma.attendanceCorrection.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { organizationId: ORGANIZATION_ID, employeeId: EMPLOYEE_ID },
      }));
    });
  });
});
