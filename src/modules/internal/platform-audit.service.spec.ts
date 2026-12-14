import { Prisma } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { omitSecrets, PlatformAuditService } from './platform-audit.service';

describe('omitSecrets', () => {
  it('drops password, secret, token and hash keys at any depth, and keeps other values as they are', () => {
    const at = new Date('2026-12-14T00:00:00.000Z');

    expect(
      omitSecrets({
        email: 'ana@geoplanph.com',
        password: 'a-strong-password',
        owner: { name: 'Ana', passwordHash: 'x', nested: { apiToken: 'y', role: 'admin' } },
        clientSecret: 'z',
        at,
        teams: ['team-1'],
      }),
    ).toEqual({ email: 'ana@geoplanph.com', owner: { name: 'Ana', nested: { role: 'admin' } }, at, teams: ['team-1'] });
  });
});

describe('PlatformAuditService', () => {
  const prisma = {
    platformAuditLog: { create: jest.fn(), findMany: jest.fn(), count: jest.fn() },
  };
  const service = new PlatformAuditService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('records the actor, IP, targets and metadata without secrets', async () => {
    await service.recordPlatformAction({
      action: 'ORGANIZATION_USER_ADDED',
      actor: { userId: 'platform-admin', ipAddress: '203.0.113.7' },
      targetOrganizationId: 'org-1',
      targetUserId: 'user-1',
      metadata: { email: 'ana@geoplanph.com', password: 'a-strong-password' },
    });

    expect(prisma.platformAuditLog.create).toHaveBeenCalledWith({
      data: {
        action: 'ORGANIZATION_USER_ADDED',
        actorUserId: 'platform-admin',
        ipAddress: '203.0.113.7',
        targetOrganizationId: 'org-1',
        targetUserId: 'user-1',
        metadata: { email: 'ana@geoplanph.com' },
      },
    });
  });

  it('stores SQL NULL metadata and null targets when none are given', async () => {
    await service.recordPlatformAction({ action: 'ORGANIZATION_REACTIVATED', actor: { userId: 'platform-admin', ipAddress: null } });

    const [[{ data }]] = prisma.platformAuditLog.create.mock.calls as [[{ data: Record<string, unknown> }]];
    expect(data).toMatchObject({ targetOrganizationId: null, targetUserId: null });
    expect(data.metadata).toBe(Prisma.JsonNull);
  });

  it('lists newest first, filtered by action and organization', async () => {
    prisma.platformAuditLog.findMany.mockResolvedValue([{ id: 'log-1' }]);
    prisma.platformAuditLog.count.mockResolvedValue(21);

    const page = await service.getPlatformAuditLogs({ page: 3, limit: 10, action: 'ORGANIZATION_SUSPENDED', organizationId: 'org-1' });

    expect(prisma.platformAuditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { action: 'ORGANIZATION_SUSPENDED', targetOrganizationId: 'org-1' },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: 20,
        take: 10,
      }),
    );
    expect(page).toMatchObject({ data: [{ id: 'log-1' }], meta: { total: 21, page: 3, limit: 10 } });
  });
});
