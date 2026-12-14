jest.mock('../auth/auth', () => ({ auth: { api: { getSession: jest.fn() } } }));
jest.mock('better-auth/node', () => ({ fromNodeHeaders: (headers: Record<string, string>) => new Headers(headers) }));

import { Controller, ExecutionContext, Get, INestApplication, Post } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { auth } from '../auth/auth';
import { PrismaService } from '../database/prisma.service';
import { AllowSuspendedOrganization } from './allow-suspended-organization.decorator';
import { OrganizationStatusGuard } from './organization-status.guard';
import { OrganizationStatusService } from './organization-status.service';

const reached = jest.fn();

@Controller('probe')
class ProbeController {
  @Get('scoped')
  getScoped(): { ok: boolean } {
    reached();
    return { ok: true };
  }

  @Post('scoped')
  createScoped(): { ok: boolean } {
    reached();
    return { ok: true };
  }

  @Get('exempt')
  @AllowSuspendedOrganization()
  getExempt(): { ok: boolean } {
    reached();
    return { ok: true };
  }
}

const STATUSES: Record<string, string> = { 'active-org': 'ACTIVE', 'suspended-org': 'SUSPENDED' };

describe('OrganizationStatusGuard', () => {
  const prisma = { organization: { findUnique: jest.fn() } };
  const getSession = jest.mocked(auth.api.getSession);
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ProbeController],
      providers: [
        OrganizationStatusService,
        { provide: PrismaService, useValue: prisma },
        { provide: APP_GUARD, useClass: OrganizationStatusGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    // Stands in for better-auth's AuthGuard. "unset" leaves request.session undefined, as if this guard ran first.
    app.use((req: { headers: Record<string, string>; session?: object | null }, _res: unknown, next: () => void) => {
      const org = req.headers['test-org'];
      if (org === 'unset') return next();
      req.session = org === 'signed-out' ? null : { user: { id: 'user-1' }, session: { activeOrganizationId: org || null } };
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.organization.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve(STATUSES[where.id] ? { status: STATUSES[where.id] } : null),
    );
  });

  it.each(['get', 'post'] as const)('answers 403 "This organization is suspended" to a %s with a suspended active organization', async (method) => {
    const response = await request(app.getHttpServer())[method]('/probe/scoped').set('test-org', 'suspended-org');

    expect(response.status).toBe(403);
    expect((response.body as { message: string }).message).toBe('This organization is suspended');
    expect(reached).not.toHaveBeenCalled();
  });

  it.each([
    ['an active organization', 'active-org'],
    ['no active organization', ''],
    ['an organization that no longer exists', 'deleted-org'],
    ['no session at all', 'signed-out'],
  ])('lets a request through with %s', async (_case, org) => {
    const response = await request(app.getHttpServer()).get('/probe/scoped').set('test-org', org);

    expect(response.status).toBe(200);
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it('does not query the database for signed-out requests', async () => {
    await request(app.getHttpServer()).get('/probe/scoped').set('test-org', 'signed-out');

    expect(prisma.organization.findUnique).not.toHaveBeenCalled();
    expect(getSession).not.toHaveBeenCalled();
  });

  it('lets exempt routes through for a suspended organization', async () => {
    const response = await request(app.getHttpServer()).get('/probe/exempt').set('test-org', 'suspended-org');

    expect(response.status).toBe(200);
    expect(prisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it('resolves the session itself when no earlier guard attached one', async () => {
    getSession.mockResolvedValue({ session: { activeOrganizationId: 'suspended-org' } } as Awaited<ReturnType<typeof auth.api.getSession>>);

    const response = await request(app.getHttpServer()).get('/probe/scoped').set('test-org', 'unset').set('cookie', 'session=abc');

    expect(response.status).toBe(403);
    expect(getSession).toHaveBeenCalledTimes(1);
  });

  it('leaves websocket contexts to the notifications gateway', async () => {
    const guard = new OrganizationStatusGuard(new Reflector(), { isSuspended: jest.fn() } as unknown as OrganizationStatusService);

    await expect(guard.canActivate({ getType: () => 'ws' } as unknown as ExecutionContext)).resolves.toBe(true);
  });
});
