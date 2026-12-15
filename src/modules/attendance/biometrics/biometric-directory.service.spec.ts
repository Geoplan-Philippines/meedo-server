import { PrismaService } from '../../../core/database/prisma.service';
import { BiometricDirectoryService } from './biometric-directory.service';

describe('BiometricDirectoryService', () => {
  const tx = {
    biometricDeviceUser: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const prisma = {
    biometricDeviceUser: {
      findMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  let service: BiometricDirectoryService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((fn: (client: typeof tx) => unknown) => fn(tx));
    service = new BiometricDirectoryService(prisma as unknown as PrismaService);
  });

  describe('listDeviceUsers', () => {
    it('returns empty users and null lastSyncedAt when no snapshot has been pushed', async () => {
      prisma.biometricDeviceUser.findMany.mockResolvedValue([]);

      await expect(service.listDeviceUsers()).resolves.toEqual({
        users: [],
        lastSyncedAt: null,
      });
    });

    it('sorts users numerically by employeeNo and returns the latest syncedAt', async () => {
      const earlier = new Date('2026-12-15T00:00:00.000Z');
      const later = new Date('2026-12-15T01:30:00.000Z');
      prisma.biometricDeviceUser.findMany.mockResolvedValue([
        { employeeNo: '10', name: 'Grace', userType: 'normal', enabled: true, syncedAt: earlier },
        { employeeNo: '2', name: 'Ada', userType: 'normal', enabled: true, syncedAt: later },
        { employeeNo: '1', name: 'Alan', userType: 'visitor', enabled: false, syncedAt: earlier },
      ]);

      await expect(service.listDeviceUsers()).resolves.toEqual({
        users: [
          { employeeNo: '1', name: 'Alan', userType: 'visitor', enabled: false },
          { employeeNo: '2', name: 'Ada', userType: 'normal', enabled: true },
          { employeeNo: '10', name: 'Grace', userType: 'normal', enabled: true },
        ],
        lastSyncedAt: later.toISOString(),
      });
    });
  });

  describe('replaceDirectory', () => {
    it('creates new rows, updates changed rows, refreshes unchanged rows, and deletes removed rows', async () => {
      const now = new Date('2026-12-15T02:00:00.000Z');
      tx.biometricDeviceUser.findMany.mockResolvedValue([
        { employeeNo: '1', name: 'Ada', userType: 'normal', enabled: true },
        { employeeNo: '2', name: 'Grace Old', userType: 'normal', enabled: true },
        { employeeNo: '3', name: 'Removed', userType: 'normal', enabled: true },
      ]);

      const result = await service.replaceDirectory(
        [
          { employeeNo: '1', name: 'Ada', userType: 'normal', enabled: true },
          { employeeNo: '2', name: 'Grace Hopper', userType: 'normal', enabled: false },
          { employeeNo: '4', name: 'Alan Turing', userType: 'normal', enabled: true },
          // Duplicate employeeNo should collapse to the last entry rather than colliding.
          { employeeNo: '4', name: 'Alan M. Turing', userType: 'admin', enabled: true },
        ],
        now,
      );

      expect(tx.biometricDeviceUser.deleteMany).toHaveBeenCalledWith({
        where: { employeeNo: { in: ['3'] } },
      });
      expect(tx.biometricDeviceUser.createMany).toHaveBeenCalledWith({
        data: [
          {
            employeeNo: '4',
            name: 'Alan M. Turing',
            userType: 'admin',
            enabled: true,
            syncedAt: now,
          },
        ],
      });
      expect(tx.biometricDeviceUser.update).toHaveBeenCalledTimes(1);
      expect(tx.biometricDeviceUser.update).toHaveBeenCalledWith({
        where: { employeeNo: '2' },
        data: {
          name: 'Grace Hopper',
          userType: 'normal',
          enabled: false,
          syncedAt: now,
        },
      });
      expect(tx.biometricDeviceUser.updateMany).toHaveBeenCalledWith({
        where: { employeeNo: { in: ['1'] } },
        data: { syncedAt: now },
      });
      expect(result).toEqual({
        total: 3,
        created: 1,
        updated: 1,
        removed: 1,
        syncedAt: now.toISOString(),
      });
    });

    it('clears all cached users when an empty snapshot is pushed', async () => {
      const now = new Date('2026-12-15T02:00:00.000Z');
      tx.biometricDeviceUser.findMany.mockResolvedValue([
        { employeeNo: '1', name: 'Ada', userType: 'normal', enabled: true },
      ]);

      const result = await service.replaceDirectory([], now);

      expect(tx.biometricDeviceUser.deleteMany).toHaveBeenCalledWith({
        where: { employeeNo: { in: ['1'] } },
      });
      expect(tx.biometricDeviceUser.createMany).not.toHaveBeenCalled();
      expect(tx.biometricDeviceUser.update).not.toHaveBeenCalled();
      expect(tx.biometricDeviceUser.updateMany).not.toHaveBeenCalled();
      expect(result).toEqual({
        total: 0,
        created: 0,
        updated: 0,
        removed: 1,
        syncedAt: now.toISOString(),
      });
    });
  });
});
