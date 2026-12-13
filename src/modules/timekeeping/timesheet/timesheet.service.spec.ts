import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, TimesheetEntryStatus, TimesheetWorkType } from '@prisma/client';
import ExcelJS from 'exceljs';

import { PrismaService } from '../../../core/database/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { TimesheetService } from './timesheet.service';

const mockEntry = {
  id:                    'entry-1',
  organizationId:        'org-1',
  userId:                'user-1',
  projectId:             'project-1',
  workDate:              new Date('2026-06-22T00:00:00.000Z'),
  hours:                 8,
  location:              'OFC - DW',
  workType:              TimesheetWorkType.REGULAR,
  task:                  'Inspection work',
  projectDescription:    null,
  isOvertime:            false,
  isNightDifferential:   false,
  status:                TimesheetEntryStatus.DRAFT,
  submittedAt:           null,
  approvedAt:            null,
  approvedByMemberId:    null,
  approvedBy:            null,
  rejectedAt:            null,
  rejectedByMemberId:    null,
  rejectedBy:            null,
  rejectionReason:       null,
  createdAt:             new Date(),
  updatedAt:             new Date(),
  project: {
    id:              'project-1',
    client:          { customerName: 'Geoplan' },
    workOrderNumber: 'WO-001',
    status:          'Open',
  },
};

const mockSummaryEntry = {
  ...mockEntry,
  userId: 'user-2',
  status: TimesheetEntryStatus.SUBMITTED,
  user: {
    id: 'user-2',
    name: 'Employee One',
    email: 'employee@example.com',
    teamMembers: [{ team: { id: 'team-1', name: 'Ops', organizationId: 'org-1' } }],
  },
};

const mockTx = {
  $queryRaw: jest.fn(),
  timesheetEntry: {
    create:     jest.fn<Promise<unknown>, [Record<string, unknown>]>(),
    update:     jest.fn<Promise<unknown>, [Record<string, unknown>]>(),
    delete:     jest.fn(),
    updateMany: jest.fn<Promise<unknown>, [Record<string, unknown>]>(),
    findMany:   jest.fn(),
  },
  timesheetPeriodLock: {
    findFirst:  jest.fn(),
    findUnique: jest.fn(),
    upsert:     jest.fn<Promise<unknown>, [Record<string, unknown>]>(),
  },
  auditLog: {
    create:     jest.fn<Promise<unknown>, [Record<string, unknown>]>(),
    createMany: jest.fn<Promise<unknown>, [Record<string, unknown>]>(),
  },
};

const mockPrismaService = {
  member: {
    findMany: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn(),
  },
  project: {
    findFirst: jest.fn(),
    findMany:  jest.fn(),
    count:     jest.fn(),
  },
  timesheetEntry: {
    findMany:   jest.fn<Promise<unknown>, [Record<string, unknown>]>(),
    findFirst:  jest.fn(),
    count:      jest.fn(),
    aggregate:  jest.fn(),
    groupBy:    jest.fn(),
  },
  timesheetPeriodLock: {
    findFirst:  jest.fn(),
    findUnique: jest.fn(),
  },
  auditLog: {
    create:   jest.fn<Promise<unknown>, [Record<string, unknown>]>(),
    createMany: jest.fn<Promise<unknown>, [Record<string, unknown>]>(),
    findMany: jest.fn(),
    count:    jest.fn(),
  },
  organization: {
    findUnique: jest.fn(),
  },
  user: {
    findUnique: jest.fn(),
  },
  attendance: {
    findMany: jest.fn(),
  },
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
};

describe('TimesheetService', () => {
  let service: TimesheetService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TimesheetService,
        { provide: NotificationsService, useValue: { createMany: jest.fn().mockResolvedValue([]) } },
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<TimesheetService>(TimesheetService);
    jest.resetAllMocks();

    mockPrismaService.member.findUnique.mockResolvedValue({ id: 'member-1', role: 'member' });
    mockPrismaService.project.findFirst.mockResolvedValue({ id: 'project-1' });
    mockPrismaService.timesheetEntry.aggregate.mockResolvedValue({ _sum: { hours: 0 } });
    mockPrismaService.timesheetPeriodLock.findFirst.mockResolvedValue(null);
    mockPrismaService.timesheetPeriodLock.findUnique.mockResolvedValue(null);
    mockTx.$queryRaw.mockResolvedValue([]);
    mockTx.timesheetPeriodLock.findFirst.mockResolvedValue(null);
    mockPrismaService.$transaction.mockImplementation((callback: (tx: typeof mockTx) => unknown) => callback(mockTx));
  });

  describe('getEntries', () => {
    it('returns only the current member user entries in the active organization', async () => {
      mockPrismaService.timesheetEntry.findMany.mockResolvedValue([mockEntry]);
      mockPrismaService.timesheetEntry.count.mockResolvedValue(1);

      const result = await service.getEntries('org-1', 'user-1', { page: 1, limit: 10 });

      expect(mockPrismaService.timesheetEntry.findMany.mock.calls[0][0]).toMatchObject({
        where: { organizationId: 'org-1', userId: 'user-1' },
      });
      expect(result.data).toEqual([mockEntry]);
      expect(result.meta.total).toBe(1);
    });

    it('rejects access when the user is not a member of the organization', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue(null);

      await expect(service.getEntries('org-1', 'user-1', { page: 1, limit: 10 })).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('createEntry', () => {
    const dto = {
      projectId: 'project-1',
      workDate:  '2026-06-22',
      hours:     8,
      task:      'Inspection work',
    };

    it('creates a draft entry and writes an audit log', async () => {
      mockTx.timesheetEntry.create.mockResolvedValue(mockEntry);
      mockTx.auditLog.create.mockResolvedValue({ id: 'audit-1' });

      const result = await service.createEntry('org-1', 'user-1', dto);

      expect(mockTx.timesheetEntry.create.mock.calls[0][0]).toMatchObject({
          data: {
            organizationId: 'org-1',
            userId:         'user-1',
            projectId:      'project-1',
            status:         TimesheetEntryStatus.DRAFT,
          },
      });
      expect(mockTx.auditLog.create.mock.calls[0][0]).toMatchObject({
        data: { action: 'ENTRY_CREATED', actorMemberId: 'member-1' },
      });
      expect(result).toEqual(mockEntry);
    });

    it('rejects entries when there is no authenticated user', async () => {
      await expect(service.createEntry('org-1', undefined, dto)).rejects.toThrow(ForbiddenException);
    });

    it('rejects a project outside the active organization', async () => {
      mockPrismaService.project.findFirst.mockResolvedValue(null);

      await expect(service.createEntry('org-1', 'user-1', dto)).rejects.toThrow(NotFoundException);
    });

    it('rejects an archived project with 400', async () => {
      mockPrismaService.project.findFirst.mockResolvedValue({ id: 'project-1', isArchived: true });

      await expect(service.createEntry('org-1', 'user-1', dto)).rejects.toThrow(BadRequestException);
      expect(mockTx.timesheetEntry.create).not.toHaveBeenCalled();
    });

    it('rejects entries that push the daily total above 24 hours', async () => {
      mockPrismaService.timesheetEntry.aggregate.mockResolvedValue({ _sum: { hours: 20 } });

      await expect(service.createEntry('org-1', 'user-1', { ...dto, hours: 5 })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects creation in a locked period server-side', async () => {
      mockPrismaService.timesheetPeriodLock.findFirst.mockResolvedValue({ id: 'lock-1' });

      await expect(service.createEntry('org-1', 'user-1', dto)).rejects.toThrow(ForbiddenException);
    });
  });

  describe('updateEntry', () => {
    it('updates only the current user draft entry', async () => {
      const updated = { ...mockEntry, hours: 6 };
      mockPrismaService.timesheetEntry.findFirst.mockResolvedValue(mockEntry);
      mockTx.timesheetEntry.update.mockResolvedValue(updated);
      mockTx.auditLog.create.mockResolvedValue({ id: 'audit-1' });

      const result = await service.updateEntry('entry-1', 'org-1', 'user-1', { hours: 6 });

      expect(mockPrismaService.timesheetEntry.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'entry-1', organizationId: 'org-1', userId: 'user-1' },
        }),
      );
      expect(result.hours).toBe(6);
    });

    it('rejects moving an entry onto an archived project with 400', async () => {
      mockPrismaService.timesheetEntry.findFirst.mockResolvedValue(mockEntry);
      mockPrismaService.project.findFirst.mockResolvedValue({ id: 'project-archived', isArchived: true });

      await expect(
        service.updateEntry('entry-1', 'org-1', 'user-1', { projectId: 'project-archived' }),
      ).rejects.toThrow(BadRequestException);
      expect(mockTx.timesheetEntry.update).not.toHaveBeenCalled();
    });

    it('still saves an entry already on an archived project when the project is unchanged', async () => {
      mockPrismaService.timesheetEntry.findFirst.mockResolvedValue(mockEntry);
      mockPrismaService.project.findFirst.mockResolvedValue({ id: 'project-1', isArchived: true });
      mockTx.timesheetEntry.update.mockResolvedValue({ ...mockEntry, hours: 6 });
      mockTx.auditLog.create.mockResolvedValue({ id: 'audit-1' });

      await service.updateEntry('entry-1', 'org-1', 'user-1', { projectId: 'project-1', hours: 6 });

      expect(mockTx.timesheetEntry.update).toHaveBeenCalled();
    });

    it('does not allow access to another user entry', async () => {
      mockPrismaService.timesheetEntry.findFirst.mockResolvedValue(null);

      await expect(service.updateEntry('entry-2', 'org-1', 'user-1', { hours: 6 })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('does not allow updates to non-draft entries', async () => {
      mockPrismaService.timesheetEntry.findFirst.mockResolvedValue({
        ...mockEntry,
        status: TimesheetEntryStatus.APPROVED,
      });

      await expect(service.updateEntry('entry-1', 'org-1', 'user-1', { hours: 6 })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('resets a rejected entry back to draft and clears its rejection metadata', async () => {
      const rejectedEntry = {
        ...mockEntry,
        status:             TimesheetEntryStatus.REJECTED,
        rejectedAt:         new Date('2026-06-23T00:00:00.000Z'),
        rejectedByMemberId: 'member-2',
        rejectionReason:    'Missing details',
      };
      const updated = {
        ...rejectedEntry,
        hours:              6,
        status:             TimesheetEntryStatus.DRAFT,
        rejectedAt:          null,
        rejectedByMemberId:  null,
        rejectionReason:     null,
      };
      mockPrismaService.timesheetEntry.findFirst.mockResolvedValue(rejectedEntry);
      mockTx.timesheetEntry.update.mockResolvedValue(updated);
      mockTx.auditLog.create.mockResolvedValue({ id: 'audit-1' });

      const result = await service.updateEntry('entry-1', 'org-1', 'user-1', { hours: 6 });

      expect(mockTx.timesheetEntry.update.mock.calls[0][0]).toMatchObject({
          data: {
            status:             TimesheetEntryStatus.DRAFT,
            rejectedAt:         null,
            rejectedByMemberId: null,
            rejectionReason:    null,
          },
      });
      expect(result.status).toBe(TimesheetEntryStatus.DRAFT);
      expect(result.rejectedAt).toBeNull();
      expect(result.rejectedByMemberId).toBeNull();
      expect(result.rejectionReason).toBeNull();
    });
  });

  describe('deleteEntry', () => {
    it('deletes draft entries and records the delete audit log', async () => {
      mockPrismaService.timesheetEntry.findFirst.mockResolvedValue(mockEntry);
      mockTx.auditLog.create.mockResolvedValue({ id: 'audit-1' });
      mockTx.timesheetEntry.delete.mockResolvedValue(mockEntry);

      await service.deleteEntry('entry-1', 'org-1', 'user-1');

      expect(mockTx.auditLog.create.mock.calls[0][0]).toMatchObject({ data: { action: 'ENTRY_DELETED' } });
      expect(mockTx.timesheetEntry.delete).toHaveBeenCalledWith({ where: { id: 'entry-1' } });
    });

    it('deletes rejected entries', async () => {
      mockPrismaService.timesheetEntry.findFirst.mockResolvedValue({
        ...mockEntry,
        status:             TimesheetEntryStatus.REJECTED,
        rejectedAt:         new Date('2026-06-23T00:00:00.000Z'),
        rejectedByMemberId: 'member-2',
        rejectionReason:    'Missing details',
      });
      mockTx.auditLog.create.mockResolvedValue({ id: 'audit-1' });
      mockTx.timesheetEntry.delete.mockResolvedValue(mockEntry);

      await service.deleteEntry('entry-1', 'org-1', 'user-1');

      expect(mockTx.timesheetEntry.delete).toHaveBeenCalledWith({ where: { id: 'entry-1' } });
    });

    it('does not allow deleting submitted or approved entries', async () => {
      mockPrismaService.timesheetEntry.findFirst.mockResolvedValue({
        ...mockEntry,
        status: TimesheetEntryStatus.SUBMITTED,
      });

      await expect(service.deleteEntry('entry-1', 'org-1', 'user-1')).rejects.toThrow(BadRequestException);
    });
  });

  describe('submitWeek', () => {
    it.each([
      '2026-10-27T15:59:59Z', '2026-10-27T16:00:00Z',
    ])('requires Manila calendar keys rather than a midnight instant in submission at %s', async instant => {
      await expect(service.submitWeek('org-1', 'user-1', {
        periodStart: instant, periodEnd: '2026-10-28',
      })).rejects.toThrow('YYYY-MM-DD');
    });
    it('submits all draft entries in the selected week and audits each row', async () => {
      mockPrismaService.timesheetEntry.findMany.mockResolvedValue([mockEntry]);
      mockTx.timesheetEntry.updateMany.mockResolvedValue({ count: 1 });
      mockTx.auditLog.createMany.mockResolvedValue({ count: 1 });
      mockTx.timesheetEntry.findMany.mockResolvedValue([{ ...mockEntry, status: TimesheetEntryStatus.SUBMITTED }]);

      const result = await service.submitWeek('org-1', 'user-1', {
        periodStart: '2026-06-22',
        periodEnd:   '2026-06-28',
      });

      expect(mockTx.timesheetEntry.updateMany.mock.calls[0][0]).toMatchObject({
        where: { id: { in: ['entry-1'] } }, data: { status: TimesheetEntryStatus.SUBMITTED },
      });
      expect(mockTx.auditLog.createMany.mock.calls[0][0]).toMatchObject({ data: [{ action: 'SUBMITTED' }] });
      expect(result.submittedCount).toBe(1);
    });

    it('rejects submission when the selected week is locked', async () => {
      mockPrismaService.timesheetPeriodLock.findFirst.mockResolvedValue({ id: 'lock-1' });

      await expect(service.submitWeek('org-1', 'user-1', {
        periodStart: '2026-06-22',
        periodEnd:   '2026-06-28',
      })).rejects.toThrow(ForbiddenException);
    });
  });

  it('keeps summary, lock, export and entry filters on date keys across Manila midnight', async () => {
    mockPrismaService.member.findUnique.mockResolvedValue({ id: 'owner-member', role: 'owner' });
    const period = { periodStart: '2026-10-27T16:00:00Z', periodEnd: '2026-10-28' };
    await expect(service.getSummary('org-1', 'user-1', { ...period, page: 1, limit: 10 })).rejects.toThrow('YYYY-MM-DD');
    await expect(service.getPeriodLock('org-1', 'user-1', period)).rejects.toThrow('YYYY-MM-DD');
    await expect(service.lockPeriod('org-1', 'user-1', period)).rejects.toThrow('YYYY-MM-DD');
    await expect(service.exportTimesheet('org-1', 'user-1', period)).rejects.toThrow('YYYY-MM-DD');
    await expect(service.getEntries('org-1', 'user-1', { page: 1, limit: 10, ...period })).rejects.toThrow('YYYY-MM-DD');
  });

  describe('getSummary', () => {
    const week = { periodStart: '2026-06-22', periodEnd: '2026-06-28', page: 1, limit: 10 };
    const tabCounts = (counts: Partial<Record<'matching' | 'all_count' | 'submitted' | 'approved' | 'rejected', number>>) => [{
      matching: BigInt(counts.matching ?? 0), all_count: BigInt(counts.all_count ?? 0), submitted: BigInt(counts.submitted ?? 0),
      approved: BigInt(counts.approved ?? 0), rejected: BigInt(counts.rejected ?? 0),
    }];

    beforeEach(() => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'member-1', role: 'admin' });
      mockPrismaService.timesheetEntry.groupBy.mockResolvedValue([{ status: TimesheetEntryStatus.SUBMITTED, _count: { _all: 1 }, _sum: { hours: 8 } }]);
      mockPrismaService.timesheetEntry.aggregate.mockResolvedValue({ _sum: { hours: 0 } });
      mockPrismaService.timesheetPeriodLock.findUnique.mockResolvedValue(null);
    });

    it('returns one page of employees with week totals and tab counts', async () => {
      mockPrismaService.$queryRaw
        .mockResolvedValueOnce([{ user_id: 'user-2' }])
        .mockResolvedValueOnce(tabCounts({ matching: 1, all_count: 1, submitted: 1 }));
      mockPrismaService.timesheetEntry.findMany.mockResolvedValue([mockSummaryEntry]);

      const result = await service.getSummary('org-1', 'admin-user', week);

      expect(mockPrismaService.timesheetEntry.findMany.mock.calls[0][0]).toMatchObject({
        where: { organizationId: 'org-1', userId: { in: ['user-2'] } },
      });
      expect(result.data).toHaveLength(1);
      expect(result.data[0]).toMatchObject({ userId: 'user-2', status: 'PENDING', department: 'Ops' });
      expect(result.meta).toMatchObject({
        total: 1, page: 1, limit: 10, lastPage: 1,
        totalEmployees: 1, totalEntries: 1, totalHours: 8, overtimeHours: 0,
        totalsByStatus: { SUBMITTED: 1 },
        tabCounts: { all: 1, submitted: 1, approved: 0, rejected: 0 },
      });
    });

    it('picks the page in SQL by tab and search, ordered by name with limit and offset', async () => {
      mockPrismaService.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce(tabCounts({ all_count: 4 }));

      const result = await service.getSummary('org-1', 'admin-user', { ...week, page: 3, limit: 5, tab: 'REJECTED', search: 'ops 50%' });

      const pageSql = mockPrismaService.$queryRaw.mock.calls[0][0];
      expect(pageSql.sql).toContain('has_rejected');
      expect(pageSql.sql).toContain('t.name ILIKE');
      expect(pageSql.sql).toMatch(/ORDER BY LOWER\(COALESCE/);
      // Every search word must match; LIKE wildcards in the search are escaped.
      expect(pageSql.values).toEqual(expect.arrayContaining(['%ops%', '%50\\%%', 5, 10]));
      expect(mockPrismaService.timesheetEntry.findMany).not.toHaveBeenCalled();
      expect(result.data).toEqual([]);
      expect(result.meta.totalEmployees).toBe(4);
    });

    it('rejects members from viewing approval summary', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'member-2', role: 'member' });
      await expect(service.getSummary('org-1', 'user-1', week)).rejects.toThrow(ForbiddenException);
      expect(mockPrismaService.$queryRaw).not.toHaveBeenCalled();
    });
  });

  describe('bulkApproveEntries', () => {
    it('approves submitted entries and writes audit logs', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'approver-1', role: 'admin' });
      mockPrismaService.timesheetEntry.findMany.mockResolvedValue([mockSummaryEntry]);
      mockTx.timesheetEntry.updateMany.mockResolvedValue({ count: 1 });
      mockTx.auditLog.createMany.mockResolvedValue({ count: 1 });
      mockTx.timesheetEntry.findMany
        .mockResolvedValueOnce([mockSummaryEntry])
        .mockResolvedValue([{ ...mockSummaryEntry, status: TimesheetEntryStatus.APPROVED }]);

      const result = await service.bulkApproveEntries('org-1', 'admin-user', { entryIds: ['entry-1'] });

      expect(mockTx.timesheetEntry.updateMany.mock.calls[0][0]).toMatchObject({
        data: { status: TimesheetEntryStatus.APPROVED, approvedByMemberId: 'approver-1' },
      });
      expect(mockTx.auditLog.createMany.mock.calls[0][0]).toMatchObject({ data: [{ action: 'APPROVED' }] });
      expect(result.approvedCount).toBe(1);
    });

    it('rejects member approval attempts', async () => {
      await expect(service.bulkApproveEntries('org-1', 'user-1', { entryIds: ['entry-1'] })).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('allows admin self-approval and marks the audit snapshot', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'approver-1', role: 'admin' });
      mockTx.timesheetEntry.findMany.mockResolvedValue([{ ...mockSummaryEntry, userId: 'admin-user' }]);
      await expect(service.bulkApproveEntries('org-1', 'admin-user', { entryIds: ['entry-1'] })).resolves.toHaveProperty('approvedCount', 1);
      expect(mockTx.auditLog.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ action: 'APPROVED' })] }));
    });
  });

  describe('bulkRejectEntries', () => {
    it('requires a rejection reason', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'approver-1', role: 'admin' });

      await expect(service.bulkRejectEntries('org-1', 'admin-user', {
        entryIds: ['entry-1'],
        reason:   '   ',
      })).rejects.toThrow(BadRequestException);
    });
  });

  describe.each(['approve', 'reject'] as const)('bulk %s period protection', (action) => {
    const period = {
      organizationId: 'org-1',
      isLocked: true,
      periodStart: new Date('2026-06-22T00:00:00.000Z'),
      periodEnd: new Date('2026-06-28T23:59:59.999Z'),
    };
    let activePeriod: typeof period | null;

    const decide = (entryIds = ['entry-1']) => action === 'approve'
      ? service.bulkApproveEntries('org-1', 'admin-user', { entryIds })
      : service.bulkRejectEntries('org-1', 'admin-user', { entryIds, reason: '  Missing details  ' });

    const selectEntries = (entries: typeof mockSummaryEntry[]) => {
      const status = action === 'approve' ? TimesheetEntryStatus.APPROVED : TimesheetEntryStatus.REJECTED;
      mockTx.timesheetEntry.findMany
        .mockResolvedValueOnce(entries)
        .mockResolvedValue(entries.map((entry) => ({ ...entry, status })));
    };

    beforeEach(() => {
      activePeriod = { ...period };
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'approver-1', role: 'admin' });
      mockTx.timesheetEntry.updateMany.mockResolvedValue({ count: 1 });
      mockTx.auditLog.createMany.mockResolvedValue({ count: 1 });
      // Apply the overlap predicate as the database would, including org/active scoping.
      mockTx.timesheetPeriodLock.findFirst.mockImplementation((args: Prisma.TimesheetPeriodLockFindFirstArgs) => {
        const where = args.where as {
          organizationId: string;
          isLocked: boolean;
          OR: { periodStart: { lte: Date }; periodEnd: { gte: Date } }[];
        };
        const matches = activePeriod && activePeriod.organizationId === where.organizationId
          && activePeriod.isLocked === where.isLocked
          && where.OR.some((clause) => activePeriod!.periodStart <= clause.periodStart.lte
            && activePeriod!.periodEnd >= clause.periodEnd.gte);
        return Promise.resolve(matches ? activePeriod : null);
      });
    });

    it('blocks the whole mixed request before any entry or audit write and names the locked range', async () => {
      selectEntries([
        { ...mockSummaryEntry, id: 'outside', workDate: new Date('2026-06-29') },
        mockSummaryEntry,
      ]);

      await expect(decide(['outside', 'entry-1'])).rejects.toThrow(
        new ForbiddenException('This timesheet period is locked (2026-06-22 to 2026-06-28).'),
      );

      expect(mockTx.timesheetEntry.updateMany).not.toHaveBeenCalled();
      expect(mockTx.auditLog.createMany).not.toHaveBeenCalled();
      expect(mockTx.auditLog.create).not.toHaveBeenCalled();
      expect(mockPrismaService.timesheetPeriodLock.findFirst).not.toHaveBeenCalled();
      expect(mockPrismaService.timesheetEntry.findMany).not.toHaveBeenCalled();
    });

    it('writes the decision and matching audit rows outside a locked period', async () => {
      selectEntries([{ ...mockSummaryEntry, workDate: new Date('2026-06-29') }]);

      const result = await decide();

      const status = action === 'approve' ? TimesheetEntryStatus.APPROVED : TimesheetEntryStatus.REJECTED;
      expect(result.entries).toEqual([expect.objectContaining({ status })]);
      expect(mockTx.timesheetEntry.updateMany.mock.calls).toMatchObject([[{
        data: action === 'approve'
          ? { status, approvedByMemberId: 'approver-1' }
          : { status, rejectedByMemberId: 'approver-1', rejectionReason: 'Missing details' },
      }]]);
      expect(mockTx.auditLog.createMany.mock.calls).toMatchObject([[{
        data: [{
          action: action === 'approve' ? 'APPROVED' : 'REJECTED',
        }],
      }]]);
    });

    it('does not treat an unselected locked date between selected dates as an overlap', async () => {
      selectEntries([
        { ...mockSummaryEntry, id: 'before', workDate: new Date('2026-06-21') },
        { ...mockSummaryEntry, id: 'after', workDate: new Date('2026-06-29') },
      ]);

      await decide(['before', 'after']);

      expect(mockTx.timesheetEntry.updateMany).toHaveBeenCalled();
      expect(mockTx.auditLog.createMany).toHaveBeenCalledWith({ data: [expect.any(Object), expect.any(Object)] });
    });

    it.each([period.periodStart, period.periodEnd])('includes the lock boundary %s', async (workDate) => {
      selectEntries([{ ...mockSummaryEntry, workDate }]);

      await expect(decide()).rejects.toThrow(ForbiddenException);

      expect(mockTx.timesheetEntry.updateMany).not.toHaveBeenCalled();
      expect(mockTx.auditLog.createMany).not.toHaveBeenCalled();
    });

    it.each(['unlocked', 'other organization'])('ignores a period from %s', async (kind) => {
      activePeriod = { ...period, ...(kind === 'unlocked' ? { isLocked: false } : { organizationId: 'org-2' }) };
      selectEntries([mockSummaryEntry]);

      await decide();

      expect(mockTx.timesheetEntry.updateMany).toHaveBeenCalled();
    });

    it('still permits draft decisions when no period is locked', async () => {
      activePeriod = null;
      selectEntries([{ ...mockSummaryEntry, status: TimesheetEntryStatus.DRAFT } as unknown as typeof mockSummaryEntry]);

      await decide();

      expect(mockTx.timesheetEntry.updateMany).toHaveBeenCalled();
      expect(mockTx.auditLog.createMany).toHaveBeenCalled();
    });

    it.each([0, 1])('waits for database row lock %s before checking dates or writing', async (lockIndex) => {
      activePeriod = null;
      selectEntries([mockSummaryEntry]);
      let release!: (rows: unknown[]) => void;
      let requested!: () => void;
      const lockRequested = new Promise<void>((resolve) => { requested = resolve; });
      for (let index = 0; index < lockIndex; index++) mockTx.$queryRaw.mockResolvedValueOnce([]);
      mockTx.$queryRaw.mockImplementationOnce(() => {
        requested();
        return new Promise<unknown[]>((resolve) => { release = resolve; });
      });

      const decision = decide();
      await lockRequested;
      expect(mockTx.timesheetEntry.findMany).not.toHaveBeenCalled();
      expect(mockTx.timesheetPeriodLock.findFirst).not.toHaveBeenCalled();
      expect(mockTx.timesheetEntry.updateMany).not.toHaveBeenCalled();
      expect(mockTx.auditLog.createMany).not.toHaveBeenCalled();

      release([]);
      await decision;
      const [organizationSql, entrySql] = mockTx.$queryRaw.mock.calls.map(([query]: [Prisma.Sql]) => query);
      expect(organizationSql.text).toContain('FROM organizations');
      expect(organizationSql.text).toContain('FOR UPDATE');
      expect(organizationSql.values).toEqual(['org-1']);
      expect(entrySql.text).toContain('FROM timesheet_entries');
      expect(entrySql.text).toContain('ORDER BY id FOR UPDATE');
      expect(entrySql.values).toEqual(['org-1', 'entry-1']);
      expect(mockTx.timesheetEntry.updateMany).toHaveBeenCalled();
    });

    it('allows admin self-decisions while retaining period protection', async () => {
      activePeriod = null;
      selectEntries([{ ...mockSummaryEntry, userId: 'admin-user' }]);

      await expect(decide()).resolves.toBeDefined();
      expect(mockTx.timesheetEntry.updateMany).toHaveBeenCalled();
      expect(mockTx.auditLog.createMany).toHaveBeenCalled();
    });
  });

  it.each(['lock', 'unlock'] as const)('coordinates %s with bulk decisions before reading or changing periods', async (action) => {
    mockPrismaService.member.findUnique.mockResolvedValue({ id: 'owner-member', role: 'owner' });
    mockTx.timesheetPeriodLock.upsert.mockResolvedValue({ id: 'period-1' });
    let release!: (rows: unknown[]) => void;
    let requested!: () => void;
    const lockRequested = new Promise<void>((resolve) => { requested = resolve; });
    mockTx.$queryRaw.mockImplementationOnce(() => {
      requested();
      return new Promise<unknown[]>((resolve) => { release = resolve; });
    });
    const range = { periodStart: '2026-06-22', periodEnd: '2026-06-28' };

    const mutation = action === 'lock'
      ? service.lockPeriod('org-1', 'owner-user', range)
      : service.unlockPeriod('org-1', 'owner-user', { ...range, reason: 'Correction' });
    await lockRequested;
    expect(mockTx.timesheetPeriodLock.findUnique).not.toHaveBeenCalled();
    expect(mockTx.timesheetPeriodLock.upsert).not.toHaveBeenCalled();
    expect(mockTx.auditLog.create).not.toHaveBeenCalled();

    release([]);
    await mutation;
    const [query] = mockTx.$queryRaw.mock.calls[0] as [Prisma.Sql];
    expect(query.text).toContain('FROM organizations');
    expect(query.text).toContain('FOR UPDATE');
    expect(query.values).toEqual(['org-1']);
    expect(mockTx.timesheetPeriodLock.upsert).toHaveBeenCalled();
  });

  describe('lockPeriod', () => {
    it('allows owners to lock a week and writes an audit log', async () => {
      const lockedPeriod = {
        id:                 'lock-1',
        organizationId:     'org-1',
        periodStart:        new Date('2026-06-22T00:00:00.000Z'),
        periodEnd:          new Date('2026-06-28T23:59:59.999Z'),
        isLocked:           true,
        lockedAt:           new Date(),
        lockedByMemberId:   'owner-member',
        lockedBy:           null,
        unlockedAt:         null,
        unlockedByMemberId: null,
        unlockedBy:         null,
        unlockReason:       null,
        createdAt:          new Date(),
        updatedAt:          new Date(),
      };
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'owner-member', role: 'owner' });
      mockTx.timesheetPeriodLock.findUnique.mockResolvedValue(null);
      mockTx.timesheetPeriodLock.upsert.mockResolvedValue(lockedPeriod);
      mockTx.auditLog.create.mockResolvedValue({ id: 'audit-1' });

      const result = await service.lockPeriod('org-1', 'owner-user', {
        periodStart: '2026-06-22',
        periodEnd:   '2026-06-28',
      });

      expect(mockTx.timesheetPeriodLock.upsert.mock.calls[0][0]).toMatchObject({
        create: { isLocked: true, lockedByMemberId: 'owner-member' },
        update: { isLocked: true, lockedByMemberId: 'owner-member' },
      });
      expect(mockTx.auditLog.create.mock.calls[0][0]).toMatchObject({ data: { action: 'WEEK_LOCKED' } });
      expect(result).toEqual(lockedPeriod);
    });

    it('rejects non-owner lock attempts', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'admin-member', role: 'admin' });

      await expect(service.lockPeriod('org-1', 'admin-user', {
        periodStart: '2026-06-22',
        periodEnd:   '2026-06-28',
      })).rejects.toThrow(ForbiddenException);
    });
  });

  describe('unlockPeriod', () => {
    it('allows owners to unlock with a reason even when no existing lock row exists', async () => {
      const unlockedPeriod = {
        id:                 'lock-1',
        organizationId:     'org-1',
        periodStart:        new Date('2026-06-22T00:00:00.000Z'),
        periodEnd:          new Date('2026-06-28T23:59:59.999Z'),
        isLocked:           false,
        lockedAt:           null,
        lockedByMemberId:   null,
        lockedBy:           null,
        unlockedAt:         new Date(),
        unlockedByMemberId: 'owner-member',
        unlockedBy:         null,
        unlockReason:       'Correction window',
        createdAt:          new Date(),
        updatedAt:          new Date(),
      };
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'owner-member', role: 'owner' });
      mockTx.timesheetPeriodLock.findUnique.mockResolvedValue(null);
      mockTx.timesheetPeriodLock.upsert.mockResolvedValue(unlockedPeriod);
      mockTx.auditLog.create.mockResolvedValue({ id: 'audit-1' });

      const result = await service.unlockPeriod('org-1', 'owner-user', {
        periodStart: '2026-06-22',
        periodEnd:   '2026-06-28',
        reason:      'Correction window',
      });

      expect(mockTx.timesheetPeriodLock.upsert.mock.calls[0][0]).toMatchObject({
        create: { isLocked: false, unlockReason: 'Correction window' },
        update: { isLocked: false, unlockReason: 'Correction window' },
      });
      expect(mockTx.auditLog.create.mock.calls[0][0]).toMatchObject({ data: { action: 'WEEK_UNLOCKED' } });
      expect(result).toEqual(unlockedPeriod);
    });

    it('requires an unlock reason', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'owner-member', role: 'owner' });

      await expect(service.unlockPeriod('org-1', 'owner-user', {
        periodStart: '2026-06-22',
        periodEnd:   '2026-06-28',
        reason:      '   ',
      })).rejects.toThrow(BadRequestException);
    });
  });

  describe('getAuditLogs', () => {
    const range = { periodStart: '2026-06-22', periodEnd: '2026-06-28' };

    it('queries auditLog table filtered to TIMESHEET module', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'admin-member', role: 'admin' });
      mockPrismaService.auditLog.findMany.mockResolvedValue([{ id: 'audit-1', action: 'WEEK_LOCKED' }]);
      mockPrismaService.auditLog.count.mockResolvedValue(1);

      const result = await service.getAuditLogs('org-1', 'admin-user', { page: 1, limit: 10 });

      expect(mockPrismaService.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1', module: 'TIMESHEET' }) }),
      );
      expect(result.data).toEqual([{ id: 'audit-1', action: 'WEEK_LOCKED' }]);
      expect(result.meta.total).toBe(1);
    });

    it('applies createdAt range when periodStart and periodEnd are provided', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'admin-member', role: 'admin' });
      mockPrismaService.auditLog.findMany.mockResolvedValue([]);
      mockPrismaService.auditLog.count.mockResolvedValue(0);

      await service.getAuditLogs('org-1', 'admin-user', { ...range, page: 1, limit: 10 });

      expect(mockPrismaService.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ createdAt: expect.objectContaining({ gte: expect.any(Date), lte: expect.any(Date) }) }) }),
      );
    });

    it('rejects members', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'member-1', role: 'member' });

      await expect(service.getAuditLogs('org-1', 'user-1', { page: 1, limit: 10 })).rejects.toThrow(ForbiddenException);
    });
  });

  describe('exportTimesheet', () => {
    it('creates an xlsx workbook and audit log for admins', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'approver-1', role: 'owner' });
      mockPrismaService.timesheetEntry.findMany.mockResolvedValue([mockSummaryEntry]);
      mockPrismaService.organization.findUnique.mockResolvedValue({ id: 'org-1', name: 'Geoplan', slug: 'geoplan' });
      mockPrismaService.user.findUnique.mockResolvedValue({ name: 'Owner', email: 'owner@example.com' });
      mockPrismaService.auditLog.create.mockResolvedValue({ id: 'audit-1' });
      mockPrismaService.attendance.findMany.mockResolvedValue([]);

      const result = await service.exportTimesheet('org-1', 'owner-user', {
        periodStart: '2026-06-22',
        periodEnd:   '2026-06-28',
      });

      expect(result.filename).toBe('timesheet-geoplan-2026-06-22-to-2026-06-28.xlsx');
      expect(result.mimeType).toContain('spreadsheetml');
      expect(result.buffer.length).toBeGreaterThan(0);
      expect(mockPrismaService.auditLog.create.mock.calls[0][0]).toMatchObject({ data: { action: 'EXPORTED', module: 'TIMESHEET' } });
    });

    it('adds the "Working for" of each entry\'s attendance day to the details sheet', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'approver-1', role: 'owner' });
      mockPrismaService.timesheetEntry.findMany.mockResolvedValue([
        mockSummaryEntry,
        { ...mockSummaryEntry, id: 'entry-internal', workDate: new Date('2026-06-23T00:00:00.000Z') },
        { ...mockSummaryEntry, id: 'entry-leave', workDate: new Date('2026-06-24T00:00:00.000Z') },
      ]);
      mockPrismaService.organization.findUnique.mockResolvedValue({ id: 'org-1', name: 'Geoplan', slug: 'geoplan' });
      mockPrismaService.user.findUnique.mockResolvedValue({ name: 'Owner', email: 'owner@example.com' });
      mockPrismaService.attendance.findMany.mockResolvedValue([
        {
          employeeId: 'user-2',
          date: new Date('2026-06-21T16:00:00.000Z'),
          deployment: { id: 'deployment-1', name: 'Meralco 2026', client: { id: 'client-1', displayName: 'Meralco', customerName: null } },
        },
        { employeeId: 'user-2', date: new Date('2026-06-22T16:00:00.000Z'), deployment: null },
      ]);

      const result = await service.exportTimesheet('org-1', 'owner-user', { periodStart: '2026-06-22', periodEnd: '2026-06-28' });

      expect(mockPrismaService.attendance.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: {
          employeeId: { in: ['user-2'] },
          date: { gte: new Date('2026-06-21T16:00:00.000Z'), lte: new Date('2026-06-27T16:00:00.000Z') },
        },
      }));
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(result.buffer as unknown as ExcelJS.Buffer);
      const details = workbook.getWorksheet('Timesheet Details')!;
      expect(details.getRow(3).getCell(18).value).toBe('Working for');
      expect([4, 5, 6].map((row) => details.getRow(row).getCell(18).value)).toEqual(['Meralco', 'Internal', 'No attendance']);
    });
  });
});
