/**
 * Real better-auth, run with Bun (`bun run test:integration`): better-auth is
 * ESM-only, which ts-jest cannot load. The organization plugin is the one
 * production uses (createOrganizationPlugin); the database is better-auth's
 * in-memory adapter, and the Prisma calls made by the organization hooks are
 * recorded instead of hitting Postgres.
 */
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';

import type { createOrganizationPlugin } from '../../src/core/auth/organization-plugin';

type SeededStatus = { organizationId: string; isSystem: boolean };
const seededStatuses = jest.fn<Promise<{ count: number }>, [{ data: SeededStatus[] }]>(() => Promise.resolve({ count: 6 }));
const mockPrisma = { ticketStatus: { createMany: seededStatuses } };
const seedLeadSystemFields = jest.fn<Promise<void>, [unknown, string]>(() => Promise.resolve());
const seedSubscriberSystemFields = jest.fn<Promise<void>, [unknown, string]>(() => Promise.resolve());

jest.mock('../../src/core/database/prisma.client', () => ({ prisma: mockPrisma }));
jest.mock('../../src/modules/crm/field-definitions/system-fields', () => ({ seedLeadSystemFields, seedSubscriberSystemFields }));

const BASE_URL = 'http://localhost:3000';
const ORIGIN = BASE_URL;
const OWNER = { name: 'Juan Dela Cruz', email: 'juan@geoplanph.com', password: 'a-strong-password' };
const ORGANIZATION = { name: 'Geoplan Philippines Inc.', slug: 'geoplan-philippines-inc' };

type Row = Record<string, unknown> & { id: string };
type Tables = Record<'user' | 'session' | 'account' | 'verification' | 'organization' | 'member' | 'invitation' | 'team' | 'teamMember', Row[]>;

/** better-auth as production configures organizations, with sign-up and the database swapped for tests. */
const createTestAuth = (db: Tables, organizationPlugin: ReturnType<typeof createOrganizationPlugin>, disabledPaths: string[]) =>
  betterAuth({
    baseURL: BASE_URL,
    basePath: '/api/v1/auth',
    secret: 'integration-test-secret-that-is-long-enough',
    database: memoryAdapter(db),
    disabledPaths,
    emailAndPassword: { enabled: true, disableSignUp: true },
    trustedOrigins: [ORIGIN],
    plugins: [organizationPlugin],
  });

describe('organization creation through better-auth', () => {
  let auth: ReturnType<typeof createTestAuth>;
  let db: Tables;
  let ownerId: string;
  let ownerCookie: string;
  let organizationId: string;

  const http = (method: string, path: string, body?: object) =>
    auth.handler(
      new Request(`${BASE_URL}/api/v1/auth${path}`, {
        method,
        headers: { cookie: ownerCookie, origin: ORIGIN, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  beforeAll(async () => {
    // Imported after jest.mock so the organization hooks get the recording Prisma.
    const organizationPlugin = await import('../../src/core/auth/organization-plugin.js');

    db = { user: [], session: [], account: [], verification: [], organization: [], member: [], invitation: [], team: [], teamMember: [] };
    auth = createTestAuth(db, organizationPlugin.createOrganizationPlugin(), organizationPlugin.AUTH_DISABLED_PATHS);

    // The owner is written the way InternalService and the bootstrap write users:
    // a verified user plus a credential account hashed with better-auth's hasher.
    const now = new Date();
    ownerId = crypto.randomUUID();
    const passwordHash = await (await auth.$context).password.hash(OWNER.password);
    db.user.push({ id: ownerId, name: OWNER.name, email: OWNER.email, emailVerified: true, image: null, createdAt: now, updatedAt: now });
    db.account.push({ id: crypto.randomUUID(), accountId: ownerId, providerId: 'credential', userId: ownerId, password: passwordHash, createdAt: now, updatedAt: now });
  });

  it('lets a user written with a credential account sign in by email', async () => {
    const signIn = await auth.api.signInEmail({ body: { email: OWNER.email, password: OWNER.password }, returnHeaders: true });

    expect(signIn.response.user.id).toBe(ownerId);
    ownerCookie = (signIn.headers.get('set-cookie') ?? '').split(';')[0];
    expect(ownerCookie).toContain('session_token=');
  });

  it('runs the seeding hooks and makes the owner when created server-side with userId', async () => {
    const organization = await auth.api.createOrganization({ body: { ...ORGANIZATION, userId: ownerId } });
    organizationId = organization.id;

    expect(seededStatuses).toHaveBeenCalledTimes(1);
    const statuses = seededStatuses.mock.calls[0][0].data;
    expect(statuses).toHaveLength(6);
    expect(statuses.every((status) => status.organizationId === organizationId && status.isSystem)).toBe(true);
    expect(seedLeadSystemFields).toHaveBeenCalledWith(mockPrisma, organizationId);
    expect(seedSubscriberSystemFields).toHaveBeenCalledWith(mockPrisma, organizationId);

    expect(db.member).toEqual([expect.objectContaining({ organizationId, userId: ownerId, role: 'owner' })]);
    expect(db.team).toEqual([expect.objectContaining({ organizationId, name: ORGANIZATION.name })]);
    expect(db.teamMember).toEqual([expect.objectContaining({ teamId: db.team[0].id, userId: ownerId })]);
  });

  it('answers 404 to POST /organization/create over HTTP, even for a signed-in user', async () => {
    const response = await http('POST', '/organization/create', { name: 'Other Org', slug: 'other-org' });

    expect(response.status).toBe(404);
    expect(db.organization).toHaveLength(1);
  });

  it('refuses createOrganization for a signed-in user calling with their session', async () => {
    const error = await auth.api
      .createOrganization({ body: { name: 'Other Org', slug: 'other-org' }, headers: new Headers({ cookie: ownerCookie }) })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ statusCode: 403, body: { code: 'YOU_ARE_NOT_ALLOWED_TO_CREATE_A_NEW_ORGANIZATION' } });
    expect(db.organization).toHaveLength(1);
  });

  it('keeps the other organization routes working', async () => {
    const setActive = await http('POST', '/organization/set-active', { organizationId });
    const fullOrganization = await http('GET', `/organization/get-full-organization?organizationId=${organizationId}`);
    const members = await http('GET', `/organization/list-members?organizationId=${organizationId}`);

    expect([setActive.status, fullOrganization.status, members.status]).toEqual([200, 200, 200]);
    expect(((await fullOrganization.json()) as { slug: string }).slug).toBe(ORGANIZATION.slug);
  });

  it('adds a member to a team server-side, as the internal API does', async () => {
    const now = new Date();
    const memberId = crypto.randomUUID();
    db.user.push({ id: memberId, name: 'Ana Cruz', email: 'ana@geoplanph.com', emailVerified: true, image: null, createdAt: now, updatedAt: now });

    await auth.api.addMember({ body: { userId: memberId, organizationId, role: 'admin', teamId: db.team[0].id } });

    expect(db.member).toContainEqual(expect.objectContaining({ organizationId, userId: memberId, role: 'admin' }));
    expect(db.teamMember).toContainEqual(expect.objectContaining({ teamId: db.team[0].id, userId: memberId }));
  });
});
