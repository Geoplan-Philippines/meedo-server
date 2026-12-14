import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { createAuthMiddleware, APIError } from "better-auth/api";

import { env } from "../config/env.config";
import { prisma } from "../database/prisma.client";
import { sessionHooks, inviteGuardHook } from "./auth.hooks";
import { AUTH_DISABLED_PATHS, createOrganizationPlugin } from "./organization-plugin";
import { sessionDiagnostics } from "./session-diagnostics.plugin";

export const auth = betterAuth({
  baseURL: env.APP_URL,
  basePath: "/api/v1/auth",

  database: prismaAdapter(prisma, { provider: 'postgresql' }),

  advanced: { database: { generateId: false } },

  // Only the platform internal API creates organizations (see organization-plugin.ts).
  disabledPaths: AUTH_DISABLED_PATHS,

  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
  },

  ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? {
        socialProviders: {
          google: {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          },
        },
      }
    : {}),

  databaseHooks: {
    session: sessionHooks,
    user: {
      create: {
        before: inviteGuardHook,
      },
    },
  },

  plugins: [
    createOrganizationPlugin(),
    // Says in the API log why a session 401 happened; better-auth reports them all as "Unauthorized".
    sessionDiagnostics(),
  ],

  hooks: {
    // Intercept email/password sign-in and return a clear message when the
    // user has no credential account (Google-only user).
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-in/email') return;

      const body = (ctx.body ?? {}) as Record<string, unknown>;
      const email = typeof body.email === 'string' ? body.email.toLowerCase() : null;
      if (!email) return;

      const user = await prisma.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (!user) return; // Let better-auth return its own "user not found" error.

      const credAccount = await prisma.account.findFirst({
        where: { userId: user.id, providerId: 'credential' },
        select: { password: true },
      });

      if (!credAccount?.password) {
        throw new APIError('BAD_REQUEST', {
          message: 'This account has no password. Sign in with Google.',
        });
      }
    }),
  },

  trustedOrigins: env.CORS_ALLOWED_ORIGINS,
});
