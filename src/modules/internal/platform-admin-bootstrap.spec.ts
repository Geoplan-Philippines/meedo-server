import { Prisma, type PrismaClient } from '@prisma/client';

import {
  bootstrapPlatformAdmin,
  PlatformBootstrapError,
  readPlatformAdminInput,
} from './platform-admin-bootstrap';

const PASSWORD = 'a-strong-password';
const validEnv = {
  PLATFORM_ADMIN_EMAIL: '  Admin@GeoplanPH.com ',
  PLATFORM_ADMIN_NAME: ' Platform Admin ',
  PLATFORM_ADMIN_PASSWORD: PASSWORD,
};

describe('readPlatformAdminInput', () => {
  it('trims the values and lowercases the email', () => {
    expect(readPlatformAdminInput(validEnv)).toEqual({
      email: 'admin@geoplanph.com',
      name: 'Platform Admin',
      password: PASSWORD,
    });
  });

  it('names every missing value', () => {
    expect(() => readPlatformAdminInput({ PLATFORM_ADMIN_NAME: 'Admin' })).toThrow(
      'Set PLATFORM_ADMIN_EMAIL, PLATFORM_ADMIN_PASSWORD in the shell and run again.',
    );
  });

  it.each([
    ['a blank name', { ...validEnv, PLATFORM_ADMIN_NAME: '   ' }],
    ['an invalid email', { ...validEnv, PLATFORM_ADMIN_EMAIL: 'admin' }],
    ['an 11-character password', { ...validEnv, PLATFORM_ADMIN_PASSWORD: 'a'.repeat(11) }],
    ['a 129-character password', { ...validEnv, PLATFORM_ADMIN_PASSWORD: 'a'.repeat(129) }],
  ])('refuses %s', (_case, env) => {
    expect(() => readPlatformAdminInput(env)).toThrow(PlatformBootstrapError);
  });

  it('accepts a 12-character password', () => {
    expect(readPlatformAdminInput({ ...validEnv, PLATFORM_ADMIN_PASSWORD: 'a'.repeat(12) }).password).toHaveLength(12);
  });
});

describe('bootstrapPlatformAdmin', () => {
  /** In-memory users and accounts behind the Prisma calls the bootstrap makes. */
  const createStore = () => {
    const users: { id: string; name: string; email: string; emailVerified: boolean; platformRole: string | null }[] = [];
    const accounts: { userId: string; providerId: string; password: string }[] = [];
    const summary = ({ id, name, email }: (typeof users)[number]) => ({ id, name, email });
    const tx = {
      user: {
        findFirst: jest.fn(({ where }: { where: { platformRole: string } }) =>
          Promise.resolve(users.find((user) => user.platformRole === where.platformRole) ?? null),
        ),
        findUnique: jest.fn(({ where }: { where: { email: string } }) =>
          Promise.resolve(users.find((user) => user.email === where.email) ?? null),
        ),
        update: jest.fn(({ where, data }: { where: { id: string }; data: { platformRole: string } }) => {
          const user = users.find((candidate) => candidate.id === where.id)!;
          user.platformRole = data.platformRole;
          return Promise.resolve(summary(user));
        }),
        create: jest.fn(({ data }: { data: Omit<(typeof users)[number], 'id'> }) => {
          const user = { id: `user-${users.length + 1}`, ...data };
          users.push(user);
          return Promise.resolve(summary(user));
        }),
      },
      account: {
        create: jest.fn(({ data }: { data: (typeof accounts)[number] }) => {
          accounts.push(data);
          return Promise.resolve(data);
        }),
        count: jest.fn(({ where }: { where: { userId: string; providerId: string } }) =>
          Promise.resolve(accounts.filter((account) => account.userId === where.userId && account.providerId === where.providerId).length),
        ),
      },
    };
    const db = { $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)) };
    return { users, accounts, tx, db: db as unknown as Pick<PrismaClient, '$transaction'> };
  };
  const hash = jest.fn((password: string) => Promise.resolve(`hash-of-${password.length}`));
  const input = readPlatformAdminInput(validEnv);

  beforeEach(() => {
    hash.mockClear();
  });

  it('creates the first admin with a hashed password, then refuses a second run', async () => {
    const store = createStore();

    const first = await bootstrapPlatformAdmin(store.db, input, hash);

    expect(first).toEqual({ outcome: 'created', user: { id: 'user-1', name: 'Platform Admin', email: 'admin@geoplanph.com' } });
    expect(store.users).toEqual([
      { id: 'user-1', name: 'Platform Admin', email: 'admin@geoplanph.com', emailVerified: true, platformRole: 'platform_admin' },
    ]);
    expect(store.accounts).toEqual([
      expect.objectContaining({ userId: 'user-1', providerId: 'credential', password: `hash-of-${PASSWORD.length}` }),
    ]);
    expect(JSON.stringify([first, store.users, store.accounts])).not.toContain(PASSWORD);

    await expect(
      bootstrapPlatformAdmin(store.db, { ...input, email: 'second@geoplanph.com' }, hash),
    ).rejects.toThrow('A platform admin already exists');
    expect(store.users).toHaveLength(1);
  });

  it('promotes an existing user without changing their password', async () => {
    const store = createStore();
    store.users.push({ id: 'existing', name: 'Ana', email: 'admin@geoplanph.com', emailVerified: true, platformRole: null });
    store.accounts.push({ userId: 'existing', providerId: 'credential', password: 'old-hash' });

    const result = await bootstrapPlatformAdmin(store.db, input, hash);

    expect(result).toEqual({
      outcome: 'promoted',
      user: { id: 'existing', name: 'Ana', email: 'admin@geoplanph.com' },
      hasPasswordSignIn: true,
    });
    expect(store.users[0].platformRole).toBe('platform_admin');
    expect(store.accounts).toEqual([{ userId: 'existing', providerId: 'credential', password: 'old-hash' }]);
    expect(hash).not.toHaveBeenCalled();
  });

  it('runs serializable so two runs cannot both create an admin', async () => {
    const store = createStore();

    await bootstrapPlatformAdmin(store.db, input, hash);

    expect(store.db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
  });

  it('explains a serialization conflict with a concurrent run', async () => {
    const db = {
      $transaction: jest.fn(() =>
        Promise.reject(new Prisma.PrismaClientKnownRequestError('conflict', { code: 'P2034', clientVersion: 'test' })),
      ),
    };

    await expect(
      bootstrapPlatformAdmin(db as unknown as Pick<PrismaClient, '$transaction'>, input, hash),
    ).rejects.toThrow('Another bootstrap ran at the same time');
  });
});
