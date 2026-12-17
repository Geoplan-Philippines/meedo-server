import 'reflect-metadata';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { PrismaService } from '../../../core/database/prisma.service';
import { isPublicToken, supportUrl } from '../external/client-links';
import { ClientIntakeLinksController } from './client-intake-links.controller';
import { ClientIntakeLinksService } from './client-intake-links.service';
import { UpdateClientIntakeLinkDTO } from './dto/update-client-intake-link.dto';
import { isEmailDomainAllowed, normalizeEmailDomains } from './email-domains';

const ORG = 'org-1';
const CLIENT = 'client-1';
const ADMIN = 'user-admin';

describe('ClientIntakeLinksService', () => {
  const row = {
    id: 'link-1', clientId: CLIENT, projectId: null as string | null, project: null as object | null,
    defaultTeamId: null as string | null, defaultTeam: null, defaultStatusId: null as string | null,
    token: 'old-token', label: 'Support', isEnabled: true, allowedEmailDomains: [] as string[], createdAt: new Date(), updatedAt: new Date(),
  };
  const prisma = {
    member: { findUnique: jest.fn() },
    client: { findFirst: jest.fn() },
    project: { findFirst: jest.fn() },
    team: { findFirst: jest.fn() },
    ticketStatus: { findFirst: jest.fn() },
    clientIntakeLink: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), deleteMany: jest.fn() },
  };
  const service = new ClientIntakeLinksService(prisma as unknown as PrismaService);
  type Write = { data: Record<string, unknown>; where: object };
  const written = (write: jest.Mock): Write => (write.mock.calls as [[Write]])[0][0];

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.member.findUnique.mockImplementation(({ where }: { where: { organizationId_userId: { userId: string } } }) =>
      Promise.resolve({ id: 'member-1', role: where.organizationId_userId.userId === ADMIN ? 'admin' : 'member' }));
    prisma.client.findFirst.mockResolvedValue({ isArchived: false });
    prisma.clientIntakeLink.findFirst.mockResolvedValue(row);
    const save = ({ data }: { data: object }) => Promise.resolve({ ...row, ...JSON.parse(JSON.stringify(data)) as object });
    prisma.clientIntakeLink.create.mockImplementation(save);
    prisma.clientIntakeLink.update.mockImplementation(save);
  });

  it('is limited to owners and admins, in the route and in every method', async () => {
    expect(Reflect.getMetadata('orgRoles', ClientIntakeLinksController)).toEqual([['owner', 'admin']]);
    expect(Reflect.getMetadata('allowAnonymous', ClientIntakeLinksController)).toBeUndefined();
    const member = 'user-member';
    const calls = [
      service.getClientIntakeLinks(CLIENT, {}, ORG, member),
      service.createClientIntakeLink(CLIENT, { label: 'x' }, ORG, member),
      service.updateClientIntakeLink(CLIENT, 'link-1', { label: 'x' }, ORG, member),
      service.rotateClientIntakeLink(CLIENT, 'link-1', ORG, member),
      service.deleteClientIntakeLink(CLIENT, 'link-1', ORG, member),
    ];
    for (const call of calls) await expect(call).rejects.toThrow(ForbiddenException);
    expect(prisma.clientIntakeLink.create).not.toHaveBeenCalled();
    expect(prisma.clientIntakeLink.update).not.toHaveBeenCalled();
    expect(prisma.clientIntakeLink.deleteMany).not.toHaveBeenCalled();
  });

  it('lists a client\'s links, narrowed to a project, with the URL to share', async () => {
    prisma.clientIntakeLink.findMany.mockResolvedValue([
      { ...row, projectId: 'p1', project: { id: 'p1', displayName: 'RTLS', quoteSubject: null, workOrderNumber: 'WO-1' } },
    ]);
    const [link] = await service.getClientIntakeLinks(CLIENT, { projectId: 'p1' }, ORG, ADMIN);
    expect(prisma.clientIntakeLink.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId: ORG, clientId: CLIENT, projectId: 'p1' },
    }));
    expect(link).toMatchObject({ project: { id: 'p1', name: 'RTLS', workOrderNumber: 'WO-1' }, shareUrl: supportUrl('old-token') });
    expect(link.shareUrl.endsWith('/support/old-token')).toBe(true);
  });

  it('creates a link with a 256-bit token, its creator, and normalized domains', async () => {
    await service.createClientIntakeLink(CLIENT, { label: 'Support', allowedEmailDomains: [' @Meralco.com.PH ', 'meralco.com.ph', 'geoplanph.com'] }, ORG, ADMIN);
    const { data } = written(prisma.clientIntakeLink.create);
    expect(data).toMatchObject({
      organizationId: ORG, clientId: CLIENT, createdByMemberId: 'member-1', isEnabled: true, projectId: null,
      allowedEmailDomains: ['meralco.com.ph', 'geoplanph.com'],
    });
    expect(isPublicToken(data.token as string)).toBe(true);
    expect(Buffer.from(data.token as string, 'base64url')).toHaveLength(32);
  });

  it('rejects a client, project, team or status outside the organization or client', async () => {
    const create = (body: object) => service.createClientIntakeLink(CLIENT, { label: 'x', ...body }, ORG, ADMIN);
    prisma.project.findFirst.mockResolvedValue(null);
    await expect(create({ projectId: 'p-other' })).rejects.toThrow(NotFoundException);
    expect(prisma.project.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p-other', organizationId: ORG, clientId: CLIENT } }));
    prisma.team.findFirst.mockResolvedValue(null);
    await expect(create({ defaultTeamId: 't-other' })).rejects.toThrow(NotFoundException);
    prisma.ticketStatus.findFirst.mockResolvedValue(null);
    await expect(create({ defaultStatusId: 's-other' })).rejects.toThrow(NotFoundException);
    prisma.client.findFirst.mockResolvedValue(null);
    await expect(create({})).rejects.toThrow(NotFoundException);
    expect(prisma.clientIntakeLink.create).not.toHaveBeenCalled();
  });

  it('rejects a closed project, a closing default status, and an invalid domain', async () => {
    const create = (body: object) => service.createClientIntakeLink(CLIENT, { label: 'x', ...body }, ORG, ADMIN);
    prisma.project.findFirst.mockResolvedValue({ isArchived: false, isClosed: true });
    await expect(create({ projectId: 'p1' })).rejects.toThrow(BadRequestException);
    prisma.ticketStatus.findFirst.mockResolvedValue({ isArchived: false, category: 'COMPLETED' });
    await expect(create({ defaultStatusId: 's1' })).rejects.toThrow(BadRequestException);
    await expect(create({ allowedEmailDomains: ['not a domain'] })).rejects.toThrow(BadRequestException);
  });

  it('updates only what was sent, clears targets on null, and skips checks for unchanged ones', async () => {
    prisma.clientIntakeLink.findFirst.mockResolvedValue({ ...row, projectId: 'p-archived', defaultTeamId: 't1' });
    await service.updateClientIntakeLink(CLIENT, 'link-1', { projectId: 'p-archived', defaultTeamId: null, isEnabled: false }, ORG, ADMIN);
    expect(prisma.project.findFirst).not.toHaveBeenCalled();
    const { data, where } = written(prisma.clientIntakeLink.update);
    expect(where).toEqual({ id: 'link-1', organizationId: ORG, clientId: CLIENT });
    expect(data).toEqual({ projectId: 'p-archived', defaultTeamId: null, isEnabled: false });
  });

  it('rotates to a new token', async () => {
    const link = await service.rotateClientIntakeLink(CLIENT, 'link-1', ORG, ADMIN);
    expect(isPublicToken(link.token)).toBe(true);
    expect(link.shareUrl).toContain(link.token);
  });

  it('returns 404 for a link of another client', async () => {
    prisma.clientIntakeLink.findFirst.mockResolvedValue(null);
    prisma.clientIntakeLink.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.rotateClientIntakeLink(CLIENT, 'link-x', ORG, ADMIN)).rejects.toThrow(NotFoundException);
    await expect(service.deleteClientIntakeLink(CLIENT, 'link-x', ORG, ADMIN)).rejects.toThrow(NotFoundException);
  });

  it('accepts null for optional targets but not for the label', async () => {
    const errors = async (body: object) => (await validate(plainToInstance(UpdateClientIntakeLinkDTO, body))).map(({ property }) => property);
    expect(await errors({ projectId: null, defaultTeamId: null, defaultStatusId: null })).toEqual([]);
    expect(await errors({})).toEqual([]);
    expect(await errors({ label: null })).toEqual(['label']);
  });
});

describe('email domains', () => {
  it('matches the whole domain, ignoring case', () => {
    const allowed = normalizeEmailDomains(['@Meralco.com.ph', '']);
    expect(allowed).toEqual(['meralco.com.ph']);
    expect(isEmailDomainAllowed('Ana@MERALCO.com.ph', allowed)).toBe(true);
    for (const email of ['ana@gmail.com', 'ana@notmeralco.com.ph', 'ana@meralco.com.ph.evil.com', 'meralco.com.ph@gmail.com']) {
      expect(isEmailDomainAllowed(email, allowed)).toBe(false);
    }
    expect(isEmailDomainAllowed('ana@gmail.com', [])).toBe(true);
  });
});
