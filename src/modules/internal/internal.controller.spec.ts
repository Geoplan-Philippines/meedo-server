jest.mock('../../core/auth/auth', () => ({ auth: { api: { getSession: jest.fn() } } }));
jest.mock('better-auth/node', () => ({ fromNodeHeaders: (headers: Record<string, string>) => new Headers(headers) }));

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';

import { PrismaService } from '../../core/database/prisma.service';
import { OrganizationStatusGuard } from '../../core/organization-status/organization-status.guard';
import { OrganizationStatusService } from '../../core/organization-status/organization-status.service';
import { InternalController } from './internal.controller';
import { InternalService } from './internal.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { PlatformAuditService } from './platform-audit.service';

const ORG_ID = '7d0c5b0e-4a51-4c32-9d7f-3c8f1f2f6a10';
const TEAM_ID = '0b7c6c47-5f43-4f7e-8f53-1b0c55a1f9d2';
const PASSWORD = 'a-strong-password';

/** Users the test middleware can sign in, and their users.platform_role. */
const PLATFORM_ROLES: Record<string, string | null> = {
  'platform-admin': 'platform_admin',
  'org-owner': null,
  'org-member': null,
  'other-role': 'support',
};

const createBody = {
  name: 'Geoplan Philippines Inc.',
  slug: 'geoplan-philippines-inc',
  owner: { name: 'Juan Dela Cruz', email: 'juan@geoplanph.com', password: PASSWORD },
};

type Method = 'get' | 'post';
const routes: [Method, string, object | undefined, number, keyof InternalService | 'getPlatformAuditLogs'][] = [
  ['post', '/internal/organizations', createBody, 201, 'createOrganization'],
  ['get', '/internal/organizations?search=geo&page=1&limit=10', undefined, 200, 'getAllOrganizations'],
  ['get', `/internal/organizations/${ORG_ID}`, undefined, 200, 'getOrganization'],
  [
    'post',
    `/internal/organizations/${ORG_ID}/users`,
    { email: 'ana@geoplanph.com', name: 'Ana Cruz', password: PASSWORD, role: 'admin', teamId: TEAM_ID },
    201,
    'addOrganizationUser',
  ],
  ['post', `/internal/organizations/${ORG_ID}/suspend`, { reason: 'Contract paused' }, 200, 'suspendOrganization'],
  ['post', `/internal/organizations/${ORG_ID}/reactivate`, undefined, 200, 'reactivateOrganization'],
  ['get', '/internal/audit-logs?action=ORGANIZATION_CREATED', undefined, 200, 'getPlatformAuditLogs'],
];

describe('Internal platform API', () => {
  const prisma = { user: { findUnique: jest.fn() } };
  const internalService = {
    createOrganization: jest.fn(),
    getAllOrganizations: jest.fn(),
    getOrganization: jest.fn(),
    addOrganizationUser: jest.fn(),
    suspendOrganization: jest.fn(),
    reactivateOrganization: jest.fn(),
  };
  const platformAuditService = { getPlatformAuditLogs: jest.fn() };
  const handlers: Record<string, jest.Mock> = { ...internalService, ...platformAuditService };
  /** Every signed-in user's active organization is suspended: internal routes must still work. */
  const organizationStatus = { isSuspended: jest.fn() };

  const createApp = async (withThrottler: boolean): Promise<INestApplication> => {
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }])],
      controllers: [InternalController],
      providers: [
        PlatformAdminGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: InternalService, useValue: internalService },
        { provide: PlatformAuditService, useValue: platformAuditService },
        { provide: OrganizationStatusService, useValue: organizationStatus },
        ...(withThrottler ? [{ provide: APP_GUARD, useClass: ThrottlerGuard }] : []),
        { provide: APP_GUARD, useClass: OrganizationStatusGuard },
      ],
    }).compile();

    const app = module.createNestApplication();
    // Stands in for better-auth's AuthGuard, which sets these from the session cookie.
    app.use((req: { headers: Record<string, string>; user?: object | null; session?: object | null }, _res: unknown, next: () => void) => {
      const userId = req.headers['test-user'];
      req.user = userId ? { id: userId } : null;
      req.session = userId ? { user: req.user, session: { activeOrganizationId: 'suspended-org' } } : null;
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    return app;
  };

  const send = (app: INestApplication, method: Method, path: string, body: object | undefined, userId?: string) => {
    const call = request(app.getHttpServer())[method](path).set('x-forwarded-for', '203.0.113.7, 10.0.0.1');
    if (userId) call.set('test-user', userId);
    return body ? call.send(body) : call;
  };

  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp(false);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.user.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
      Promise.resolve(where.id in PLATFORM_ROLES ? { platformRole: PLATFORM_ROLES[where.id] } : null),
    );
    organizationStatus.isSuspended.mockResolvedValue(true);
    for (const handler of Object.values(handlers)) handler.mockResolvedValue({ ok: true });
  });

  describe.each(routes)('%s %s', (method, path, body, successStatus, handlerName) => {
    it.each(['org-owner', 'org-member', 'other-role', undefined])('returns 403 for %s', async (userId) => {
      const response = await send(app, method, path, body, userId);

      expect(response.status).toBe(403);
      expect((response.body as { message: string }).message).toBe('Only platform admins can use the internal API.');
      for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled();
    });

    it('runs for a platform admin, even with a suspended active organization', async () => {
      const response = await send(app, method, path, body, 'platform-admin');

      expect(response.status).toBe(successStatus);
      expect(handlers[handlerName]).toHaveBeenCalledTimes(1);
    });
  });

  it('passes the actor id and the first forwarded IP for the audit trail', async () => {
    await send(app, 'post', `/internal/organizations/${ORG_ID}/suspend`, { reason: '  Contract paused  ' }, 'platform-admin');

    expect(internalService.suspendOrganization).toHaveBeenCalledWith(ORG_ID, 'Contract paused', {
      userId: 'platform-admin',
      ipAddress: '203.0.113.7',
    });
  });

  it('prefers CF-Connecting-IP over X-Forwarded-For for the audit trail', async () => {
    await request(app.getHttpServer())
      .post(`/internal/organizations/${ORG_ID}/suspend`)
      .set('cf-connecting-ip', '198.51.100.42')
      .set('x-forwarded-for', '203.0.113.7, 10.0.0.1')
      .set('test-user', 'platform-admin')
      .send({ reason: 'Contract paused' });

    expect(internalService.suspendOrganization).toHaveBeenCalledWith(ORG_ID, 'Contract paused', {
      userId: 'platform-admin',
      ipAddress: '198.51.100.42',
    });
  });

  it('lowercases emails and trims names before the service sees them', async () => {
    await send(
      app,
      'post',
      '/internal/organizations',
      { name: '  Geoplan Philippines Inc. ', owner: { name: ' Juan Dela Cruz ', email: '  Juan@GeoplanPH.com ', password: PASSWORD } },
      'platform-admin',
    );

    expect(internalService.createOrganization).toHaveBeenCalledWith(
      { name: 'Geoplan Philippines Inc.', owner: { name: 'Juan Dela Cruz', email: 'juan@geoplanph.com', password: PASSWORD } },
      expect.anything(),
    );
  });

  it.each([
    ['a short owner password', { ...createBody, owner: { ...createBody.owner, password: 'short-pass' } }],
    ['an invalid owner email', { ...createBody, owner: { ...createBody.owner, email: 'not-an-email' } }],
    ['an invalid slug', { ...createBody, slug: 'Geoplan PH' }],
    ['a missing owner', { name: createBody.name }],
    ['an unknown owner field', { ...createBody, owner: { ...createBody.owner, role: 'admin' } }],
    ['an unknown top-level field', { ...createBody, status: 'SUSPENDED' }],
  ])('rejects a create body with %s', async (_case, body) => {
    const response = await send(app, 'post', '/internal/organizations', body, 'platform-admin');

    expect(response.status).toBe(400);
    expect(internalService.createOrganization).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown role', { email: 'ana@geoplanph.com', role: 'superadmin' }],
    ['a team id that is not a uuid', { email: 'ana@geoplanph.com', teamId: 'team-1' }],
    ['a short password', { email: 'ana@geoplanph.com', name: 'Ana', password: 'too-short' }],
  ])('rejects an add-user body with %s', async (_case, body) => {
    const response = await send(app, 'post', `/internal/organizations/${ORG_ID}/users`, body, 'platform-admin');

    expect(response.status).toBe(400);
    expect(internalService.addOrganizationUser).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ reason: '   ' }]])('requires a suspension reason (%j)', async (body) => {
    const response = await send(app, 'post', `/internal/organizations/${ORG_ID}/suspend`, body, 'platform-admin');

    expect(response.status).toBe(400);
    expect(internalService.suspendOrganization).not.toHaveBeenCalled();
  });

  it('rejects an organization id that is not a uuid', async () => {
    const response = await send(app, 'get', '/internal/organizations/not-a-uuid', undefined, 'platform-admin');

    expect(response.status).toBe(400);
    expect(internalService.getOrganization).not.toHaveBeenCalled();
  });

  describe('rate limit', () => {
    let throttledApp: INestApplication;
    const LIMIT_PER_MINUTE = 10;

    beforeAll(async () => {
      throttledApp = await createApp(true);
    });

    afterAll(async () => {
      await throttledApp?.close();
    });

    it('allows 10 requests a minute per route, then answers 429', async () => {
      for (let attempt = 0; attempt < LIMIT_PER_MINUTE; attempt += 1) {
        const response = await send(throttledApp, 'get', '/internal/organizations', undefined, 'platform-admin');
        expect(response.status).toBe(200);
      }

      const limited = await send(throttledApp, 'get', '/internal/organizations', undefined, 'platform-admin');
      const otherRoute = await send(throttledApp, 'get', '/internal/audit-logs', undefined, 'platform-admin');

      expect(limited.status).toBe(429);
      expect(otherRoute.status).toBe(200);
    });
  });
});
