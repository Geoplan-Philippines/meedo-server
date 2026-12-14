/**
 * Creates the first platform admin. Run once per environment:
 *
 *   PLATFORM_ADMIN_EMAIL=... PLATFORM_ADMIN_NAME=... PLATFORM_ADMIN_PASSWORD=... bun run platform:bootstrap
 *
 * The three values come only from the shell (the package script runs Bun with
 * --no-env-file). DATABASE_URL comes from the shell, or else from ./.env.
 * Exits non-zero, changing nothing, when a value is missing, the password is
 * under 12 characters, or a platform admin already exists.
 */
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from 'better-auth/crypto';

import {
  bootstrapPlatformAdmin,
  PlatformBootstrapError,
  readPlatformAdminInput,
} from '../src/modules/internal/platform-admin-bootstrap';

const ENV_FILE = '.env';

/** DATABASE_URL from the shell, else from .env. Nothing else is read from the file. */
function resolveDatabaseUrl(): string {
  const fromShell = process.env.DATABASE_URL?.trim();
  if (fromShell) return fromShell;
  const fromFile = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')).DATABASE_URL?.trim() : undefined;
  if (!fromFile) throw new PlatformBootstrapError(`Set DATABASE_URL in the shell or in ${ENV_FILE}.`);
  return fromFile;
}

async function main(): Promise<void> {
  const input = readPlatformAdminInput(process.env);
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: resolveDatabaseUrl() }) });
  try {
    const result = await bootstrapPlatformAdmin(prisma, input, hashPassword);
    if (result.outcome === 'created') {
      console.log(`Created platform admin ${result.user.email}. Sign in with that email and the password you set.`);
      return;
    }
    console.log(`Promoted existing user ${result.user.email} to platform admin. Their password was not changed.`);
    if (!result.hasPasswordSignIn) {
      console.log('This user has no email-and-password sign-in; they sign in the way they already do.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof PlatformBootstrapError
      ? error.message
      : `Bootstrap failed: ${error instanceof Error ? error.message : String(error)}`;
  console.error(message);
  process.exit(1);
});
