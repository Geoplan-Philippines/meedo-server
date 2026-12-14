import { organization } from 'better-auth/plugins';

import { organizationHooks } from './auth.hooks';

const INVITATION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 7; // 7 days

/**
 * better-auth HTTP routes that answer 404. Organizations are created only by
 * platform admins through /api/v1/internal/organizations, which calls
 * auth.api.createOrganization server-side; that call does not go through the
 * HTTP router, so it is unaffected.
 */
export const AUTH_DISABLED_PATHS = ['/organization/create'];

/**
 * The organization plugin as production configures it. Kept in one place so
 * tests build better-auth with the same hooks and options.
 *
 * `allowUserToCreateOrganization: false` also refuses a signed-in user's
 * create call; a server-side call with `body.userId` and no session is a
 * system action and still runs every organization hook.
 */
export const createOrganizationPlugin = () =>
  organization({
    teams: { enabled: true },
    organizationHooks,
    invitationExpiresIn: INVITATION_EXPIRES_IN_SECONDS,
    allowUserToCreateOrganization: false,
  });
