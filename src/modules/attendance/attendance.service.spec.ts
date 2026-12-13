import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AttendanceEventType, AttendanceOrigin, AttendanceSource } from '@prisma/client';

import { AttendanceUpdatesService } from './attendance-updates.service';
import { AttendanceService } from './attendance.service';
import { PrismaService } from '../../core/database/prisma.service';
import { ScheduleResolverService } from '../settings/attendance/assignments/resolver/schedule-resolver.service';
import { AttendanceDaysService } from './days/attendance-days.service';

const EMPLOYEE_ID = 'employee-uuid-1';

// 2026-06-25 in Asia/Manila (UTC+8): local midnight == 2026-06-24T16:00:00Z.
const FIRST_IN = new Date('2026-06-25T00:00:00.000Z'); // 08:00 local
const LAST_OUT = new Date('2026-06-25T09:00:00.000Z'); // 17:00 local
const DAY_KEY_ISO = '2026-06-24T16:00:00.000Z';
const ORGANIZATION_ID = 'org-1';

const effectiveSchedule = {
  userId: EMPLOYEE_ID,
  date: '2026-06-25',
  dayOfWeek: 'THURSDAY',
  source: 'none',
  schedule: null,
  isWorkingDay: null,
  isRestDay: null,
  expectedSource: null,
  expectedHours: 0,
  isFlexible: false,
  trackLateness: true,
  shift: null,
  isHoliday: false,
  policy: { graceMinutes: 15 },
};

const mockScheduleResolver = {
  resolveEffective: jest.fn(),
  resolveEffectiveForDates: jest.fn(),
};

const mockTx = {
  attendanceEvent: {
    create: jest.fn(),
    findFirst: jest.fn(),
  },
  attendance: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
};

const mockPrismaService = {
  attendanceEvent: {
    findMany: jest.fn(),
    count: jest.fn(),
  },
  attendance: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    count: jest.fn(),
  },
  deployment: {
    findMany: jest.fn(),
  },
  member: {
    findFirst: jest.fn(),
  },
  $transaction: jest.fn(),
};

const mockDays = { repairEmployeeDays: jest.fn() };

const DEPLOYMENT = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Meralco manpower 2026',
  client: { id: 'client-1', displayName: null, customerName: 'Manila Electric Company' },
};

/** The repair outcome for one punch landing on the 2026-06-25 day. */
function pairedTo(eventId: string, isOrphanOut = false) {
  return {
    assignments: new Map([[eventId, { dayKey: new Date(DAY_KEY_ISO), isOrphanOut }]]),
    affectedDates: ['2026-06-25'],
  };
}

describe('AttendanceService', () => {
  let service: AttendanceService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AttendanceService,
        { provide: AttendanceUpdatesService, useValue: { notifyEmployees: jest.fn() } },
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: ScheduleResolverService, useValue: mockScheduleResolver },
        { provide: AttendanceDaysService, useValue: mockDays },
      ],
    }).compile();

    service = module.get<AttendanceService>(AttendanceService);
    jest.resetAllMocks();
    mockPrismaService.$transaction.mockImplementation((fn: (tx: typeof mockTx) => unknown) => fn(mockTx));
    mockScheduleResolver.resolveEffective.mockResolvedValue(effectiveSchedule);
    mockScheduleResolver.resolveEffectiveForDates.mockImplementation(
      (_organizationId: string, _employeeId: string, dates: string[]) => Promise.resolve(
        new Map(dates.map((date) => [date, { ...effectiveSchedule, date }])),
      ),
    );
  });

  describe('getActiveDeployments', () => {
    const ADMIN_ID = 'admin-uuid-1';

    it("lets an admin list another employee's deployments for a given day", async () => {
      mockPrismaService.member.findFirst
        .mockResolvedValueOnce({ role: 'admin' })
        .mockResolvedValueOnce({ id: 'member-employee' });
      mockPrismaService.deployment.findMany.mockResolvedValue([DEPLOYMENT]);

      const result = await service.getActiveDeployments(ORGANIZATION_ID, ADMIN_ID, {
        date: '2026-06-25',
        employeeId: EMPLOYEE_ID,
      });

      const calendarDate = new Date('2026-06-25T00:00:00.000Z');
      expect(mockPrismaService.deployment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: ORGANIZATION_ID,
            isArchived: false,
            startDate: { lte: calendarDate },
            endDate: { gte: calendarDate },
            members: { some: { userId: EMPLOYEE_ID, startDate: { lte: calendarDate }, endDate: { gte: calendarDate } } },
          }),
        }),
      );
      expect(result).toEqual([
        expect.objectContaining({ deploymentId: DEPLOYMENT.id, clientName: 'Manila Electric Company' }),
      ]);
    });

    it("refuses a member asking about someone else's deployments", async () => {
      mockPrismaService.member.findFirst.mockResolvedValueOnce({ role: 'member' });

      await expect(
        service.getActiveDeployments(ORGANIZATION_ID, 'someone-else', { employeeId: EMPLOYEE_ID }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockPrismaService.deployment.findMany).not.toHaveBeenCalled();
    });
  });

  describe('recordAttendanceEvent', () => {
    it('persists a FIELD_IN with the derived source, MANUAL origin and its day, then re-pairs', async () => {
      const createdEvent = { id: 'event-1' };
      mockTx.attendanceEvent.create.mockResolvedValue(createdEvent);
      mockDays.repairEmployeeDays.mockResolvedValue(pairedTo('event-1'));

      const result = await service.recordAttendanceEvent(ORGANIZATION_ID, EMPLOYEE_ID, {
        eventType: AttendanceEventType.FIELD_IN,
        timestamp: FIRST_IN.toISOString(),
      });

      expect(mockTx.attendanceEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          employeeId: EMPLOYEE_ID,
          eventType: AttendanceEventType.FIELD_IN,
          source: AttendanceSource.FIELD,
          origin: AttendanceOrigin.MANUAL,
          timestamp: FIRST_IN,
          attendanceDate: new Date(DAY_KEY_ISO),
          deploymentId: null,
        }),
      });
      expect(mockDays.repairEmployeeDays).toHaveBeenCalledWith(mockTx, EMPLOYEE_ID, FIRST_IN);
      expect(result).toEqual({ id: 'event-1', attendanceDate: new Date(DAY_KEY_ISO) });
      // Without a "Working for" choice the day's account is left alone.
      expect(mockTx.attendance.update).not.toHaveBeenCalled();
    });

    it('refuses a clock-out with no clock-in from the last 16 hours', async () => {
      mockTx.attendanceEvent.create.mockResolvedValue({ id: 'event-out' });
      mockDays.repairEmployeeDays.mockResolvedValue(pairedTo('event-out', true));

      await expect(
        service.recordAttendanceEvent(ORGANIZATION_ID, EMPLOYEE_ID, {
          eventType: AttendanceEventType.OFFICE_OUT,
          timestamp: LAST_OUT.toISOString(),
        }),
      ).rejects.toThrow('No clock-in in the last 16 hours. Request a correction instead.');
    });

    it('charges the day to the chosen deployment on the first app clock-in', async () => {
      mockPrismaService.deployment.findMany.mockResolvedValue([DEPLOYMENT]);
      mockTx.attendanceEvent.create.mockResolvedValue({ id: 'event-1' });
      mockDays.repairEmployeeDays.mockResolvedValue(pairedTo('event-1'));
      mockTx.attendanceEvent.findFirst.mockResolvedValue(null);
      mockTx.attendance.findUnique.mockResolvedValue({ deploymentId: null, deployment: null });

      await service.recordAttendanceEvent(ORGANIZATION_ID, EMPLOYEE_ID, {
        eventType: AttendanceEventType.FIELD_IN,
        timestamp: FIRST_IN.toISOString(),
        deploymentId: DEPLOYMENT.id,
      });

      expect(mockTx.attendanceEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ deploymentId: DEPLOYMENT.id }),
      });
      expect(mockTx.attendance.update).toHaveBeenCalledWith({
        where: { employeeId_date: { employeeId: EMPLOYEE_ID, date: new Date(DAY_KEY_ISO) } },
        data: { deploymentId: DEPLOYMENT.id },
      });
    });

    it('refuses a different "Working for" once an earlier app clock-in set the day', async () => {
      mockTx.attendanceEvent.create.mockResolvedValue({ id: 'event-2' });
      mockDays.repairEmployeeDays.mockResolvedValue(pairedTo('event-2'));
      mockTx.attendanceEvent.findFirst.mockResolvedValue({ id: 'event-1' });
      mockTx.attendance.findUnique.mockResolvedValue({ deploymentId: DEPLOYMENT.id, deployment: DEPLOYMENT });

      await expect(
        service.recordAttendanceEvent(ORGANIZATION_ID, EMPLOYEE_ID, {
          eventType: AttendanceEventType.OFFICE_IN,
          timestamp: LAST_OUT.toISOString(),
          deploymentId: null,
        }),
      ).rejects.toThrow(ConflictException);
      expect(mockTx.attendance.update).not.toHaveBeenCalled();
    });

    it('rejects a deployment the person is not on that day', async () => {
      mockPrismaService.deployment.findMany.mockResolvedValue([]);

      await expect(
        service.recordAttendanceEvent(ORGANIZATION_ID, EMPLOYEE_ID, {
          eventType: AttendanceEventType.FIELD_IN,
          timestamp: FIRST_IN.toISOString(),
          deploymentId: DEPLOYMENT.id,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
    });

    it('rejects "Working for" on a clock-out', async () => {
      await expect(
        service.recordAttendanceEvent(ORGANIZATION_ID, EMPLOYEE_ID, {
          eventType: AttendanceEventType.FIELD_OUT,
          deploymentId: DEPLOYMENT.id,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a future timestamp', async () => {
      const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();

      await expect(
        service.recordAttendanceEvent(ORGANIZATION_ID, EMPLOYEE_ID, {
          eventType: AttendanceEventType.WFH_IN,
          timestamp: future,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('getMyAttendanceHistory', () => {
    it('returns paginated computed attendance for the employee', async () => {
      const record = {
        id: 'att-1', employeeId: EMPLOYEE_ID, billableHours: 9,
        date: new Date(DAY_KEY_ISO), firstIn: FIRST_IN, lastOut: LAST_OUT,
        sessionOpenedAt: null, deploymentId: DEPLOYMENT.id,
      };
      mockPrismaService.attendance.findMany.mockResolvedValue([{ ...record, deployment: DEPLOYMENT }]);
      mockPrismaService.attendance.count.mockResolvedValue(1);

      const result = await service.getMyAttendanceHistory(ORGANIZATION_ID, EMPLOYEE_ID, { page: 1, limit: 10 });

      expect(mockPrismaService.attendance.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { employeeId: EMPLOYEE_ID }, skip: 0, take: 10 }),
      );
      expect(result.data).toMatchObject([
        {
          ...record,
          workingFor: {
            deploymentId: DEPLOYMENT.id,
            deploymentName: DEPLOYMENT.name,
            clientId: 'client-1',
            clientName: 'Manila Electric Company',
          },
          missingTimeOut: false,
          status: { status: 'present_unscheduled', workedHours: 9, lateMinutes: 0 },
        },
      ]);
      expect(result.meta.total).toBe(1);
    });

    it('applies an inclusive day-key range filter', async () => {
      mockPrismaService.attendance.findMany.mockResolvedValue([]);
      mockPrismaService.attendance.count.mockResolvedValue(0);

      await service.getMyAttendanceHistory(ORGANIZATION_ID, EMPLOYEE_ID, {
        page: 1,
        limit: 10,
        fromDate: '2026-06-01',
        toDate: '2026-06-25',
      });

      const where = mockPrismaService.attendance.findMany.mock.calls[0][0].where;
      expect(where.date.gte.toISOString()).toBe('2026-05-31T16:00:00.000Z');
      expect(where.date.lte.toISOString()).toBe('2026-06-24T16:00:00.000Z');
    });
  });

  describe('getDailyAttendance', () => {
    it('merges the computed record with its ordered timeline', async () => {
      const events = [
        { id: 'e1', eventType: AttendanceEventType.FIELD_IN, origin: AttendanceOrigin.MANUAL, voidedAt: null },
        { id: 'e2', eventType: AttendanceEventType.FIELD_OUT, origin: AttendanceOrigin.MANUAL, voidedAt: null },
      ];
      mockPrismaService.attendance.findUnique.mockResolvedValue({
        firstIn: FIRST_IN,
        lastOut: LAST_OUT,
        billableHours: 9,
        sessionOpenedAt: null,
        deployment: null,
      });
      mockPrismaService.attendanceEvent.findMany.mockResolvedValue(events);

      const result = await service.getDailyAttendance(ORGANIZATION_ID, EMPLOYEE_ID, '2026-06-25');

      expect(mockPrismaService.attendanceEvent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { employeeId: EMPLOYEE_ID, attendanceDate: new Date(DAY_KEY_ISO) } }),
      );
      expect(result).toMatchObject({
        date: new Date(DAY_KEY_ISO),
        firstIn: FIRST_IN,
        lastOut: LAST_OUT,
        billableHours: 9,
        status: { status: 'present_unscheduled', workedHours: 9, lateMinutes: 0 },
        workingFor: null,
        isWorkingForLocked: true,
        missingTimeOut: false,
        events,
      });
    });

    it('shows an overnight day still in progress instead of today', async () => {
      mockPrismaService.attendance.findFirst.mockResolvedValue({ date: new Date(DAY_KEY_ISO) });
      mockPrismaService.attendance.findUnique.mockResolvedValue(null);
      mockPrismaService.attendanceEvent.findMany.mockResolvedValue([]);

      const result = await service.getDailyAttendance(ORGANIZATION_ID, EMPLOYEE_ID);

      expect(result.date).toEqual(new Date(DAY_KEY_ISO));
      expect(mockPrismaService.attendance.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ employeeId: EMPLOYEE_ID }) }),
      );
    });

    it('flags a session open for more than 16 hours as missing its time-out', async () => {
      mockPrismaService.attendance.findUnique.mockResolvedValue({
        firstIn: FIRST_IN,
        lastOut: null,
        billableHours: null,
        sessionOpenedAt: new Date(Date.now() - 17 * 60 * 60 * 1000),
        deployment: null,
      });
      mockPrismaService.attendanceEvent.findMany.mockResolvedValue([]);

      const result = await service.getDailyAttendance(ORGANIZATION_ID, EMPLOYEE_ID, '2026-06-25');

      expect(result.missingTimeOut).toBe(true);
    });

    it('returns null computed fields when no record exists', async () => {
      mockPrismaService.attendance.findUnique.mockResolvedValue(null);
      mockPrismaService.attendanceEvent.findMany.mockResolvedValue([]);

      const result = await service.getDailyAttendance(ORGANIZATION_ID, EMPLOYEE_ID, '2026-06-25');

      expect(result.firstIn).toBeNull();
      expect(result.lastOut).toBeNull();
      expect(result.billableHours).toBeNull();
      expect(result.events).toEqual([]);
    });
  });
});
