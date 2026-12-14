import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AuditAction, AuditModule, Prisma } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { DeploymentsService } from './deployments.service';

const ORGANIZATION_ID = 'org-1';
const ADMIN_ID = 'admin-user';
const DEPLOYMENT_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const EMPLOYEE_ID = '33333333-3333-4333-8333-333333333333';
const CLIENT_ID = '44444444-4444-4444-8444-444444444444';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

const DEPLOYMENT = {
  id: DEPLOYMENT_ID,
  name: 'Meralco manpower 2026',
  startDate: day('2026-01-01'),
  endDate: day('2026-06-30'),
  headcount: 4,
  notes: null,
  isArchived: false,
  archivedAt: null,
  createdAt: new Date('2025-12-01T00:00:00Z'),
  client: { id: CLIENT_ID, displayName: null, customerName: 'Manila Electric Company' },
  members: [],
};

const DEPLOYED_EMPLOYEE = {
  id: MEMBER_ID,
  startDate: day('2026-01-01'),
  endDate: day('2026-06-30'),
  user: { id: EMPLOYEE_ID, name: 'Chester', email: 'chester@example.com', image: null, employeeCode: 'GP-001' },
};

describe('DeploymentsService', () => {
  const tx = {
    deployment: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    deploymentMember: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    attendance: { count: jest.fn() },
    auditLog: { create: jest.fn() },
    $executeRaw: jest.fn(),
  };
  const prisma = {
    member: { findUnique: jest.fn() },
    client: { findFirst: jest.fn(), findMany: jest.fn() },
    deployment: { findFirst: jest.fn(), findMany: jest.fn() },
    deploymentMember: { findMany: jest.fn() },
    attendance: { findMany: jest.fn() },
    $transaction: jest.fn(),
  };
  let service: DeploymentsService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((callback: (client: typeof tx) => unknown) => callback(tx));
    prisma.member.findUnique.mockImplementation(({ where }: { where: { organizationId_userId: { userId: string } } }) =>
      Promise.resolve(
        where.organizationId_userId.userId === ADMIN_ID
          ? { id: 'member-admin', role: 'admin', user: { name: 'Admin', email: 'admin@example.com' } }
          : { id: 'member-employee', role: 'member', user: { name: 'Chester', email: 'chester@example.com' } },
      ),
    );
    // getDeployment, which every write returns
    prisma.deployment.findFirst.mockResolvedValue(DEPLOYMENT);
    prisma.deploymentMember.findMany.mockResolvedValue([]);
    prisma.attendance.findMany.mockResolvedValue([]);
    tx.deployment.findFirst.mockResolvedValue(DEPLOYMENT);
    service = new DeploymentsService(prisma as unknown as PrismaService);
  });

  it('refuses a member who is not an owner or admin', async () => {
    await expect(service.createDeployment(ORGANIZATION_ID, EMPLOYEE_ID, {
      clientId: CLIENT_ID, name: 'X', startDate: '2026-01-01', endDate: '2026-06-30',
    })).rejects.toThrow(ForbiddenException);
  });

  describe('createDeployment', () => {
    beforeEach(() => {
      prisma.client.findFirst.mockResolvedValue({ id: CLIENT_ID, isArchived: false, displayName: null, customerName: 'Manila Electric Company' });
      tx.deployment.create.mockResolvedValue({ id: DEPLOYMENT_ID });
    });

    it('creates the deployment and audits it under DEPLOYMENTS', async () => {
      const result = await service.createDeployment(ORGANIZATION_ID, ADMIN_ID, {
        clientId: CLIENT_ID, name: 'Meralco manpower 2026', startDate: '2026-01-01', endDate: '2026-06-30', headcount: 4,
      });

      expect(tx.deployment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organizationId: ORGANIZATION_ID,
          clientId: CLIENT_ID,
          startDate: day('2026-01-01'),
          endDate: day('2026-06-30'),
          headcount: 4,
        }),
        select: { id: true },
      });
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          module: AuditModule.DEPLOYMENTS,
          action: AuditAction.DEPLOYMENT_CREATED,
          entityId: DEPLOYMENT_ID,
        }),
      });
      expect(result).toMatchObject({
        client: { id: CLIENT_ID, name: 'Manila Electric Company' },
        startDate: '2026-01-01',
        endDate: '2026-06-30',
      });
    });

    it('rejects an end date before the start date', async () => {
      await expect(service.createDeployment(ORGANIZATION_ID, ADMIN_ID, {
        clientId: CLIENT_ID, name: 'X', startDate: '2026-06-30', endDate: '2026-01-01',
      })).rejects.toThrow('The start date must be on or before the end date.');
    });

    it('rejects a date that does not exist', async () => {
      await expect(service.createDeployment(ORGANIZATION_ID, ADMIN_ID, {
        clientId: CLIENT_ID, name: 'X', startDate: '2026-02-30', endDate: '2026-06-30',
      })).rejects.toThrow('2026-02-30 is not a real date.');
    });

    it('turns a duplicate name into a 409', async () => {
      tx.deployment.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' }),
      );

      await expect(service.createDeployment(ORGANIZATION_ID, ADMIN_ID, {
        clientId: CLIENT_ID, name: 'Meralco manpower 2026', startDate: '2026-01-01', endDate: '2026-06-30',
      })).rejects.toThrow(ConflictException);
    });
  });

  describe('updateDeployment', () => {
    it('refuses to shrink the dates past a deployed employee', async () => {
      tx.deploymentMember.count.mockResolvedValue(2);

      await expect(service.updateDeployment(ORGANIZATION_ID, ADMIN_ID, DEPLOYMENT_ID, { endDate: '2026-03-31' }))
        .rejects.toThrow('2 deployed employees have dates outside the new dates. Change their dates first.');
      expect(tx.deployment.update).not.toHaveBeenCalled();
    });

    it('records only the fields that changed', async () => {
      tx.deploymentMember.count.mockResolvedValue(0);

      await service.updateDeployment(ORGANIZATION_ID, ADMIN_ID, DEPLOYMENT_ID, { endDate: '2026-12-31', headcount: 4 });

      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: AuditAction.DEPLOYMENT_UPDATED,
          changes: { endDate: { from: '2026-06-30', to: '2026-12-31' } },
        }),
      });
    });

    it('refuses to change an archived deployment', async () => {
      tx.deployment.findFirst.mockResolvedValue({ ...DEPLOYMENT, isArchived: true });

      await expect(service.updateDeployment(ORGANIZATION_ID, ADMIN_ID, DEPLOYMENT_ID, { name: 'Renamed' }))
        .rejects.toThrow('Restore this deployment before changing it.');
    });
  });

  describe('addDeployedEmployee', () => {
    it("defaults the person's dates to the deployment's dates", async () => {
      tx.deploymentMember.findFirst.mockResolvedValue(null);
      tx.deploymentMember.create.mockResolvedValue({ id: MEMBER_ID });

      await service.addDeployedEmployee(ORGANIZATION_ID, ADMIN_ID, DEPLOYMENT_ID, { userId: EMPLOYEE_ID });

      expect(tx.deploymentMember.create).toHaveBeenCalledWith({
        data: {
          organizationId: ORGANIZATION_ID,
          deploymentId: DEPLOYMENT_ID,
          userId: EMPLOYEE_ID,
          startDate: day('2026-01-01'),
          endDate: day('2026-06-30'),
        },
        select: { id: true },
      });
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: AuditAction.DEPLOYED_EMPLOYEE_ADDED, employeeId: EMPLOYEE_ID }),
      });
    });

    it('rejects dates outside the deployment', async () => {
      await expect(service.addDeployedEmployee(ORGANIZATION_ID, ADMIN_ID, DEPLOYMENT_ID, {
        userId: EMPLOYEE_ID, startDate: '2025-12-15', endDate: '2026-03-31',
      })).rejects.toThrow("Dates must fall within the deployment's dates, 2026-01-01 to 2026-06-30.");
    });

    it('rejects a window that overlaps the same person on this deployment', async () => {
      tx.deploymentMember.findFirst.mockResolvedValue({ startDate: day('2026-01-01'), endDate: day('2026-03-31') });

      await expect(service.addDeployedEmployee(ORGANIZATION_ID, ADMIN_ID, DEPLOYMENT_ID, {
        userId: EMPLOYEE_ID, startDate: '2026-03-01', endDate: '2026-06-30',
      })).rejects.toThrow('This person is already on this deployment from 2026-01-01 to 2026-03-31.');
    });
  });

  describe('updateDeployedEmployee', () => {
    beforeEach(() => {
      tx.deploymentMember.findFirst
        .mockResolvedValueOnce(DEPLOYED_EMPLOYEE) // the window being changed
        .mockResolvedValueOnce(null); // no overlap
    });

    it('refuses to shrink a window that would strand client days', async () => {
      tx.attendance.count.mockResolvedValue(3);

      await expect(service.updateDeployedEmployee(ORGANIZATION_ID, ADMIN_ID, DEPLOYMENT_ID, MEMBER_ID, {
        endDate: '2026-03-31',
      })).rejects.toThrow(BadRequestException);

      // Days in the old window (Manila midnight keys) that fall after the new end.
      expect(tx.attendance.count).toHaveBeenCalledWith({
        where: {
          deploymentId: DEPLOYMENT_ID,
          employeeId: EMPLOYEE_ID,
          date: { gte: new Date('2025-12-31T16:00:00.000Z'), lte: new Date('2026-06-29T16:00:00.000Z') },
          OR: [
            { date: { lt: new Date('2025-12-31T16:00:00.000Z') } },
            { date: { gt: new Date('2026-03-30T16:00:00.000Z') } },
          ],
        },
      });
      expect(tx.deploymentMember.update).not.toHaveBeenCalled();
    });

    it('changes the dates when no client day is stranded', async () => {
      tx.attendance.count.mockResolvedValue(0);

      await service.updateDeployedEmployee(ORGANIZATION_ID, ADMIN_ID, DEPLOYMENT_ID, MEMBER_ID, { endDate: '2026-03-31' });

      expect(tx.deploymentMember.update).toHaveBeenCalledWith({
        where: { id: MEMBER_ID },
        data: { startDate: day('2026-01-01'), endDate: day('2026-03-31') },
      });
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: AuditAction.DEPLOYED_EMPLOYEE_CHANGED,
          changes: { deployedEmployeeId: MEMBER_ID, endDate: { from: '2026-06-30', to: '2026-03-31' } },
        }),
      });
    });
  });

  describe('removeDeployedEmployee', () => {
    it('refuses to remove a person who has client days', async () => {
      tx.deploymentMember.findFirst.mockResolvedValue(DEPLOYED_EMPLOYEE);
      tx.attendance.count.mockResolvedValue(1);

      await expect(service.removeDeployedEmployee(ORGANIZATION_ID, ADMIN_ID, DEPLOYMENT_ID, MEMBER_ID))
        .rejects.toThrow('Chester has 1 day charged to this deployment. Change those days\' "Working for" first, then remove them.');
      expect(tx.deploymentMember.delete).not.toHaveBeenCalled();
    });

    it('removes a person with no client days and audits it', async () => {
      tx.deploymentMember.findFirst.mockResolvedValue(DEPLOYED_EMPLOYEE);
      tx.attendance.count.mockResolvedValue(0);

      await service.removeDeployedEmployee(ORGANIZATION_ID, ADMIN_ID, DEPLOYMENT_ID, MEMBER_ID);

      expect(tx.deploymentMember.delete).toHaveBeenCalledWith({ where: { id: MEMBER_ID } });
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: AuditAction.DEPLOYED_EMPLOYEE_REMOVED, employeeId: EMPLOYEE_ID }),
      });
    });
  });

  describe('getDeployment', () => {
    it("counts each person's client days inside their own window", async () => {
      prisma.deploymentMember.findMany.mockResolvedValue([DEPLOYED_EMPLOYEE]);
      prisma.attendance.findMany.mockResolvedValue([
        { employeeId: EMPLOYEE_ID, date: new Date('2026-01-04T16:00:00.000Z') },
        { employeeId: EMPLOYEE_ID, date: new Date('2026-07-01T16:00:00.000Z') },
        { employeeId: 'someone-else', date: new Date('2026-01-04T16:00:00.000Z') },
      ]);

      const detail = await service.getDeployment(ORGANIZATION_ID, DEPLOYMENT_ID);

      expect(detail.members).toEqual([
        expect.objectContaining({ id: MEMBER_ID, startDate: '2026-01-01', endDate: '2026-06-30', clientDayCount: 1 }),
      ]);
    });
  });
});
