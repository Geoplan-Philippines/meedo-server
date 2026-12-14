import type { Prisma } from '@prisma/client';

/** better-auth's provider id for email-and-password accounts. */
export const CREDENTIAL_PROVIDER_ID = 'credential';

export const USER_SUMMARY_SELECT = { id: true, name: true, email: true } satisfies Prisma.UserSelect;
export type UserSummary = Prisma.UserGetPayload<{ select: typeof USER_SUMMARY_SELECT }>;

export interface CredentialUserInput {
  name: string;
  /** Lowercased already. */
  email: string;
  /** From better-auth's password hasher; never the plain password. */
  passwordHash: string;
  platformRole?: string;
}

/**
 * Creates a verified user who signs in with email and password, the same rows
 * better-auth's sign-up writes. Sign-up itself is disabled and its user-create
 * hook only admits invited Google users, so platform code writes the rows
 * directly. Run it inside a transaction so the user never exists without its
 * credential account.
 */
export async function createCredentialUser(
  db: Pick<Prisma.TransactionClient, 'user' | 'account'>,
  input: CredentialUserInput,
): Promise<UserSummary> {
  const user = await db.user.create({
    data: {
      name: input.name,
      email: input.email,
      emailVerified: true,
      platformRole: input.platformRole ?? null,
    },
    select: USER_SUMMARY_SELECT,
  });
  await db.account.create({
    data: {
      accountId: user.id,
      providerId: CREDENTIAL_PROVIDER_ID,
      password: input.passwordHash,
      userId: user.id,
    },
  });
  return user;
}
