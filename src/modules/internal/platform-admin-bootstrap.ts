import { Prisma, type PrismaClient } from '@prisma/client';

import { CREDENTIAL_PROVIDER_ID, createCredentialUser, USER_SUMMARY_SELECT, type UserSummary } from './credential-user';
import { PLATFORM_ADMIN_ROLE, PLATFORM_PASSWORD_MAX_LENGTH, PLATFORM_PASSWORD_MIN_LENGTH } from './platform.constants';

/** Shell variables `bun run platform:bootstrap` reads. Never read from a .env file or env validation. */
export const PLATFORM_ADMIN_ENV = {
  email: 'PLATFORM_ADMIN_EMAIL',
  name: 'PLATFORM_ADMIN_NAME',
  password: 'PLATFORM_ADMIN_PASSWORD',
} as const;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface PlatformAdminInput {
  email: string;
  name: string;
  password: string;
}

export type PlatformAdminBootstrapResult =
  | { outcome: 'created'; user: UserSummary }
  | { outcome: 'promoted'; user: UserSummary; hasPasswordSignIn: boolean };

/** A refusal the script prints as is before exiting non-zero. */
export class PlatformBootstrapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlatformBootstrapError';
  }
}

/** Validates the PLATFORM_ADMIN_* values; the email is trimmed and lowercased. */
export function readPlatformAdminInput(source: Record<string, string | undefined>): PlatformAdminInput {
  const email = source[PLATFORM_ADMIN_ENV.email]?.trim().toLowerCase() ?? '';
  const name = source[PLATFORM_ADMIN_ENV.name]?.trim() ?? '';
  const password = source[PLATFORM_ADMIN_ENV.password] ?? '';

  const missing = [
    [PLATFORM_ADMIN_ENV.email, email],
    [PLATFORM_ADMIN_ENV.name, name],
    [PLATFORM_ADMIN_ENV.password, password],
  ]
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missing.length) throw new PlatformBootstrapError(`Set ${missing.join(', ')} in the shell and run again.`);

  if (!EMAIL_PATTERN.test(email)) {
    throw new PlatformBootstrapError(`${PLATFORM_ADMIN_ENV.email} is not a valid email address.`);
  }
  if (password.length < PLATFORM_PASSWORD_MIN_LENGTH) {
    throw new PlatformBootstrapError(
      `${PLATFORM_ADMIN_ENV.password} must be at least ${PLATFORM_PASSWORD_MIN_LENGTH} characters.`,
    );
  }
  if (password.length > PLATFORM_PASSWORD_MAX_LENGTH) {
    throw new PlatformBootstrapError(
      `${PLATFORM_ADMIN_ENV.password} must be at most ${PLATFORM_PASSWORD_MAX_LENGTH} characters.`,
    );
  }
  return { email, name, password };
}

/**
 * Makes the first platform admin, and only the first: refuses when one exists.
 * An existing user with the email is promoted and keeps their password;
 * otherwise a verified user with an email-and-password account is created.
 * Serializable, so two runs at once cannot both create an admin.
 */
export async function bootstrapPlatformAdmin(
  db: Pick<PrismaClient, '$transaction'>,
  input: PlatformAdminInput,
  hashPassword: (password: string) => Promise<string>,
): Promise<PlatformAdminBootstrapResult> {
  try {
    return await db.$transaction(
      async (tx) => {
        const existingAdmin = await tx.user.findFirst({
          where: { platformRole: PLATFORM_ADMIN_ROLE },
          select: { id: true },
        });
        if (existingAdmin) {
          throw new PlatformBootstrapError(
            'A platform admin already exists. This script only creates the first one; nothing was changed.',
          );
        }

        const existingUser = await tx.user.findUnique({ where: { email: input.email }, select: { id: true } });
        if (existingUser) {
          const user = await tx.user.update({
            where: { id: existingUser.id },
            data: { platformRole: PLATFORM_ADMIN_ROLE },
            select: USER_SUMMARY_SELECT,
          });
          const credentialAccounts = await tx.account.count({
            where: { userId: user.id, providerId: CREDENTIAL_PROVIDER_ID },
          });
          return { outcome: 'promoted', user, hasPasswordSignIn: credentialAccounts > 0 };
        }

        const user = await createCredentialUser(tx, {
          name: input.name,
          email: input.email,
          passwordHash: await hashPassword(input.password),
          platformRole: PLATFORM_ADMIN_ROLE,
        });
        return { outcome: 'created', user };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      throw new PlatformBootstrapError('Another bootstrap ran at the same time. Run it again to see the result.');
    }
    throw error;
  }
}
