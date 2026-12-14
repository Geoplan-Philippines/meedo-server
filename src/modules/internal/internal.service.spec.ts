jest.mock('../../core/auth/auth', () => ({
  auth: {
    api: { createOrganization: jest.fn(), addMember: jest.fn() },
    $context: Promise.resolve({ password: { hash: jest.fn() } }),
  },
}));

import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { OrganizationStatus } from '@prisma/client';

import { auth } from '../../core/auth/auth';
import { PrismaService } from '../../core/database/prisma.service';
import { NotificationEvents } from '../notifications/notification-events';
import { CreateOrganizationDTO } from './dto/create-organization.dto';
import { InternalService } from './internal.service';
import { slugifyOrganizationName } from './organization-slug';
import { PlatformAuditService } from './platform-audit.service';

const ORG_ID = 'org-1';
const PASSWORD = 'a-strong-password';
const actor = { userId: 'platform-admin', ipAddress: '203.0.113.7' };
const owner = { id: 'owner-1', name: 'Juan Dela Cruz', email: 'juan@geoplanph.com' };
const createBody: CreateOrganizationDTO = {
  name: 'Geoplan Philippines Inc.',
  owner: { name: owner.name, email: owner.email, password: PASSWORD },
};
const createdAt = new Date('2026-12-14T00:00:00.000Z');
const organizationDetailRow = {
  id: ORG_ID,
  name: createBody.name,
  slug: 'geoplan-philippines-inc',
  status: OrganizationStatus.ACTIVE,
  suspendedAt: null,
  suspendedReason: null,
  createdAt,
  updatedAt: createdAt,
  _count: { members: 1 },
  members: [{ user: owner }],
  teams: [{ id: 'team-1', name: createBody.name, createdAt, _count: { teamMembers: 1 } }],
};
const organizationStatusRow = {
  id: ORG_ID,
  name: createBody.name,
  slug: 'geoplan-philippines-inc',
  status: OrganizationStatus.ACTIVE,
  suspendedAt: null as Date | null,
  suspendedReason: null as string | null,
};

describe('InternalService', () => {
  const prisma = {
    organization: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      deleteMany: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    user: { findUnique: jest.fn(), create: jest.fn(), deleteMany: jest.fn() },
    account: { create: jest.fn() },
    member: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn() },
    team: { findFirst: jest.fn() },
    platformAuditLog: { create: jest.fn() },
    $transaction: jest.fn(),
  };
  const notificationEvents = { disconnectOrganization: jest.fn() };
  const createOrganization = jest.mocked(auth.api.createOrganization);
  const addMember = jest.mocked(auth.api.addMember);
  let hashPassword: jest.Mock;
  let service: InternalService;

  const auditRows = (): unknown[] =>
    (prisma.platformAuditLog.create.mock.calls as [{ data: unknown }][]).map(([args]) => args.data);
  /** Everything the service wrote or returned, to check no secret leaks into any of it. */
  const everythingWritten = (result: unknown) =>
    JSON.stringify([result, prisma.user.create.mock.calls, auditRows(), prisma.member.findUniqueOrThrow.mock.calls]);

  beforeAll(async () => {
    hashPassword = (await auth.$context).password.hash as unknown as jest.Mock;
  });

  beforeEach(() => {
    jest.resetAllMocks();
    hashPassword.mockImplementation((password: string) => Promise.resolve(`scrypt-hash-of-${password.length}-chars`));
    prisma.$transaction.mockImplementation((run: (tx: typeof prisma) => unknown) => run(prisma));
    prisma.organization.findUnique.mockImplementation(({ where, select }: { where: { id?: string; slug?: string }; select: object }) => {
      if (where.slug) return Promise.resolve(null);
      if (where.id !== ORG_ID) return Promise.resolve(null);
      return Promise.resolve('teams' in select ? organizationDetailRow : organizationStatusRow);
    });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockImplementation(({ data }: { data: { email: string; name: string } }) =>
      Promise.resolve({ id: data.email === owner.email ? owner.id : 'new-user', name: data.name, email: data.email }),
    );
    createOrganization.mockResolvedValue({ id: ORG_ID } as Awaited<ReturnType<typeof auth.api.createOrganization>>);

    service = new InternalService(
      prisma as unknown as PrismaService,
      new PlatformAuditService(prisma as unknown as PrismaService),
      notificationEvents as unknown as NotificationEvents,
    );
  });

  describe('createOrganization', () => {
    it('creates a verified owner with a hashed password, then the organization through better-auth', async () => {
      const result = await service.createOrganization(createBody, actor);

      expect(prisma.user.create).toHaveBeenCalledWith({
        data: { name: owner.name, email: owner.email, emailVerified: true, platformRole: null },
        select: { id: true, name: true, email: true },
      });
      expect(hashPassword).toHaveBeenCalledWith(PASSWORD);
      expect(prisma.account.create).toHaveBeenCalledWith({
        data: { accountId: owner.id, providerId: 'credential', password: 'scrypt-hash-of-17-chars', userId: owner.id },
      });
      // Server-side call with userId and no session: better-auth runs its organization hooks.
      expect(createOrganization).toHaveBeenCalledWith({
        body: { name: createBody.name, slug: 'geoplan-philippines-inc', userId: owner.id },
      });
      expect(result).toEqual({
        id: ORG_ID,
        name: createBody.name,
        slug: 'geoplan-philippines-inc',
        status: OrganizationStatus.ACTIVE,
        suspendedAt: null,
        suspendedReason: null,
        createdAt,
        updatedAt: createdAt,
        memberCount: 1,
        owner,
        teams: [{ id: 'team-1', name: createBody.name, createdAt, memberCount: 1 }],
        ownerCreated: true,
      });
    });

    it('writes an audit row without the password', async () => {
      const result = await service.createOrganization(createBody, actor);

      expect(auditRows()).toEqual([
        {
          action: 'ORGANIZATION_CREATED',
          actorUserId: actor.userId,
          ipAddress: actor.ipAddress,
          targetOrganizationId: ORG_ID,
          targetUserId: owner.id,
          metadata: { name: createBody.name, slug: 'geoplan-philippines-inc', ownerEmail: owner.email, ownerCreated: true },
        },
      ]);
      expect(everythingWritten(result)).not.toContain(PASSWORD);
      expect(JSON.stringify([result, auditRows()])).not.toContain('scrypt-hash');
    });

    it('uses an existing user as the owner without touching their account', async () => {
      prisma.user.findUnique.mockResolvedValue(owner);

      const result = await service.createOrganization(
        { name: createBody.name, slug: 'geoplan', owner: { email: owner.email } },
        actor,
      );

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.account.create).not.toHaveBeenCalled();
      expect(createOrganization).toHaveBeenCalledWith({ body: { name: createBody.name, slug: 'geoplan', userId: owner.id } });
      expect(result.ownerCreated).toBe(false);
    });

    it('answers 409 for a taken slug before creating anyone', async () => {
      prisma.organization.findUnique.mockResolvedValueOnce({ id: 'someone-else' });

      await expect(service.createOrganization(createBody, actor)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(createOrganization).not.toHaveBeenCalled();
    });

    it('needs a name and password to create a new owner', async () => {
      await expect(
        service.createOrganization({ ...createBody, owner: { email: owner.email, name: owner.name } }, actor),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('asks for a slug when the name has no letters or digits', async () => {
      await expect(service.createOrganization({ ...createBody, name: '!!!' }, actor)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('removes the half-made organization and the new owner when better-auth fails', async () => {
      createOrganization.mockRejectedValue(new Error('A hook failed'));

      await expect(service.createOrganization(createBody, actor)).rejects.toThrow('A hook failed');
      const [[deleteArgs]] = prisma.organization.deleteMany.mock.calls as [[{ where: { slug: string; createdAt: { gte: Date } } }]];
      expect(deleteArgs.where.slug).toBe('geoplan-philippines-inc');
      expect(deleteArgs.where.createdAt.gte).toBeInstanceOf(Date);
      expect(prisma.user.deleteMany).toHaveBeenCalledWith({ where: { id: owner.id } });
      expect(prisma.platformAuditLog.create).not.toHaveBeenCalled();
    });

    it('keeps an existing owner and the other request\'s organization when the slug was taken meanwhile', async () => {
      prisma.user.findUnique.mockResolvedValue(owner);
      createOrganization.mockRejectedValue({
        statusCode: 400,
        body: { code: 'ORGANIZATION_ALREADY_EXISTS', message: 'Organization already exists' },
      });

      const error = await service.createOrganization(createBody, actor).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(400);
      expect((error as HttpException).message).toBe('Organization already exists');
      expect(prisma.organization.deleteMany).not.toHaveBeenCalled();
      expect(prisma.user.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('addOrganizationUser', () => {
    beforeEach(() => {
      prisma.member.findUniqueOrThrow.mockResolvedValue({ id: 'member-9', role: 'member', createdAt });
    });

    it('answers 404 for an unknown organization', async () => {
      await expect(service.addOrganizationUser('missing', { email: 'ana@geoplanph.com' }, actor)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('refuses a team from another organization', async () => {
      prisma.team.findFirst.mockResolvedValue(null);

      await expect(
        service.addOrganizationUser(ORG_ID, { email: 'ana@geoplanph.com', teamId: 'team-x' }, actor),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.team.findFirst).toHaveBeenCalledWith({ where: { id: 'team-x', organizationId: ORG_ID }, select: { id: true } });
      expect(addMember).not.toHaveBeenCalled();
    });

    it('answers 409 when the user is already a member', async () => {
      prisma.user.findUnique.mockResolvedValue(owner);
      prisma.member.findUnique.mockResolvedValue({ id: 'member-1' });

      await expect(service.addOrganizationUser(ORG_ID, { email: owner.email }, actor)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(addMember).not.toHaveBeenCalled();
    });

    it('gives an existing user a membership, as a member by default', async () => {
      const existing = { id: 'user-5', name: 'Ana Cruz', email: 'ana@geoplanph.com' };
      prisma.user.findUnique.mockResolvedValue(existing);
      prisma.member.findUnique.mockResolvedValue(null);

      const result = await service.addOrganizationUser(ORG_ID, { email: existing.email }, actor);

      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(addMember).toHaveBeenCalledWith({ body: { userId: existing.id, organizationId: ORG_ID, role: 'member' } });
      expect(result).toEqual({
        organizationId: ORG_ID,
        user: existing,
        member: { id: 'member-9', role: 'member', createdAt },
        teamId: null,
        userCreated: false,
      });
    });

    it('creates a new user with a credential account, adds them with the role and team, and audits it', async () => {
      prisma.team.findFirst.mockResolvedValue({ id: 'team-1' });

      const result = await service.addOrganizationUser(
        ORG_ID,
        { email: 'ana@geoplanph.com', name: 'Ana Cruz', password: PASSWORD, role: 'admin', teamId: 'team-1' },
        actor,
      );

      expect(prisma.account.create).toHaveBeenCalledWith({
        data: { accountId: 'new-user', providerId: 'credential', password: 'scrypt-hash-of-17-chars', userId: 'new-user' },
      });
      expect(addMember).toHaveBeenCalledWith({
        body: { userId: 'new-user', organizationId: ORG_ID, role: 'admin', teamId: 'team-1' },
      });
      expect(auditRows()).toEqual([
        expect.objectContaining({
          action: 'ORGANIZATION_USER_ADDED',
          targetOrganizationId: ORG_ID,
          targetUserId: 'new-user',
          metadata: { email: 'ana@geoplanph.com', role: 'admin', teamId: 'team-1', userCreated: true },
        }),
      ]);
      expect(result.userCreated).toBe(true);
      expect(everythingWritten(result)).not.toContain(PASSWORD);
      expect(JSON.stringify(result)).not.toContain('scrypt-hash');
    });

    it('needs a name and password for an email with no user', async () => {
      await expect(
        service.addOrganizationUser(ORG_ID, { email: 'ana@geoplanph.com', name: 'Ana Cruz' }, actor),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('removes the new user when better-auth refuses the membership', async () => {
      addMember.mockRejectedValue({ statusCode: 403, body: { message: 'Organization membership limit reached' } });

      const error = await service
        .addOrganizationUser(ORG_ID, { email: 'ana@geoplanph.com', name: 'Ana Cruz', password: PASSWORD }, actor)
        .catch((caught: unknown) => caught);

      expect((error as HttpException).getStatus()).toBe(403);
      expect(prisma.user.deleteMany).toHaveBeenCalledWith({ where: { id: 'new-user' } });
      expect(prisma.platformAuditLog.create).not.toHaveBeenCalled();
    });
  });

  describe('suspendOrganization and reactivateOrganization', () => {
    it('suspends an active organization, audits it, and closes its sockets', async () => {
      prisma.organization.updateMany.mockResolvedValue({ count: 1 });
      prisma.organization.findUniqueOrThrow.mockResolvedValue({ ...organizationStatusRow, status: OrganizationStatus.SUSPENDED });

      const result = await service.suspendOrganization(ORG_ID, 'Contract paused', actor);

      const [[suspendArgs]] = prisma.organization.updateMany.mock.calls as [[{ where: object; data: { suspendedAt: unknown } }]];
      expect(suspendArgs).toMatchObject({
        where: { id: ORG_ID, status: OrganizationStatus.ACTIVE },
        data: { status: OrganizationStatus.SUSPENDED, suspendedReason: 'Contract paused' },
      });
      expect(suspendArgs.data.suspendedAt).toBeInstanceOf(Date);
      expect(auditRows()).toEqual([
        expect.objectContaining({ action: 'ORGANIZATION_SUSPENDED', targetOrganizationId: ORG_ID, metadata: { reason: 'Contract paused' } }),
      ]);
      expect(notificationEvents.disconnectOrganization).toHaveBeenCalledWith(ORG_ID);
      expect(result.status).toBe(OrganizationStatus.SUSPENDED);
    });

    it('answers 409 when the organization is already suspended, without auditing', async () => {
      prisma.organization.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.suspendOrganization(ORG_ID, 'Again', actor)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.platformAuditLog.create).not.toHaveBeenCalled();
      expect(notificationEvents.disconnectOrganization).not.toHaveBeenCalled();
    });

    it('reactivates a suspended organization and records what the suspension was', async () => {
      const suspendedAt = new Date('2026-12-13T00:00:00.000Z');
      prisma.organization.findUnique.mockResolvedValue({
        ...organizationStatusRow,
        status: OrganizationStatus.SUSPENDED,
        suspendedAt,
        suspendedReason: 'Contract paused',
      });
      prisma.organization.updateMany.mockResolvedValue({ count: 1 });
      prisma.organization.findUniqueOrThrow.mockResolvedValue(organizationStatusRow);

      await service.reactivateOrganization(ORG_ID, actor);

      expect(prisma.organization.updateMany).toHaveBeenCalledWith({
        where: { id: ORG_ID, status: OrganizationStatus.SUSPENDED },
        data: { status: OrganizationStatus.ACTIVE, suspendedAt: null, suspendedReason: null },
      });
      expect(auditRows()).toEqual([
        expect.objectContaining({
          action: 'ORGANIZATION_REACTIVATED',
          metadata: { suspendedAt: suspendedAt.toISOString(), suspendedReason: 'Contract paused' },
        }),
      ]);
    });

    it('answers 409 when reactivating an active organization', async () => {
      prisma.organization.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.reactivateOrganization(ORG_ID, actor)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.platformAuditLog.create).not.toHaveBeenCalled();
    });

    it('answers 404 when suspending or reactivating an unknown organization', async () => {
      await expect(service.suspendOrganization('missing', 'reason', actor)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.reactivateOrganization('missing', actor)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('getAllOrganizations and getOrganization', () => {
    it('lists organizations with member count and owner email, searching name and slug', async () => {
      prisma.organization.findMany.mockResolvedValue([
        { id: ORG_ID, name: 'Geoplan', slug: 'geoplan', status: 'ACTIVE', createdAt, _count: { members: 3 }, members: [{ user: { email: owner.email } }] },
        { id: 'org-2', name: 'Empty', slug: 'empty', status: 'SUSPENDED', createdAt, _count: { members: 0 }, members: [] },
      ]);
      prisma.organization.count.mockResolvedValue(12);

      const page = await service.getAllOrganizations({ page: 2, limit: 10, search: 'geo' });

      expect(prisma.organization.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { OR: [{ name: { contains: 'geo', mode: 'insensitive' } }, { slug: { contains: 'geo', mode: 'insensitive' } }] },
          skip: 10,
          take: 10,
        }),
      );
      expect(page.data).toEqual([
        { id: ORG_ID, name: 'Geoplan', slug: 'geoplan', status: 'ACTIVE', createdAt, memberCount: 3, ownerEmail: owner.email },
        { id: 'org-2', name: 'Empty', slug: 'empty', status: 'SUSPENDED', createdAt, memberCount: 0, ownerEmail: null },
      ]);
      expect(page.meta).toEqual(expect.objectContaining({ total: 12, page: 2, limit: 10 }));
    });

    it('answers 404 for an unknown organization', async () => {
      await expect(service.getOrganization('missing')).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});

describe('slugifyOrganizationName', () => {
  it.each([
    ['Geoplan Philippines Inc.', 'geoplan-philippines-inc'],
    ['  Café  Niño & Co. ', 'cafe-nino-co'],
    ['ACME---Corp', 'acme-corp'],
    ['!!!', ''],
  ])('%j becomes %j', (name, slug) => {
    expect(slugifyOrganizationName(name)).toBe(slug);
  });

  it('stays within 64 characters without a trailing hyphen', () => {
    const slug = slugifyOrganizationName(`${'a'.repeat(63)} b`);

    expect(slug).toBe('a'.repeat(63));
  });
});
