/** The only `users.platform_role` value. Separate from organization roles (owner, admin, member). */
export const PLATFORM_ADMIN_ROLE = 'platform_admin';

export const PLATFORM_ADMIN_REQUIRED_MESSAGE = 'Only platform admins can use the internal API.';

/** Passwords set through the internal API and the bootstrap script. 128 is better-auth's maximum. */
export const PLATFORM_PASSWORD_MIN_LENGTH = 12;
export const PLATFORM_PASSWORD_MAX_LENGTH = 128;

/** Per route, per client IP. */
export const INTERNAL_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

export const ORGANIZATION_NAME_MAX_LENGTH = 120;
export const ORGANIZATION_SLUG_MAX_LENGTH = 64;
export const ORGANIZATION_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PERSON_NAME_MAX_LENGTH = 120;
export const SUSPENSION_REASON_MAX_LENGTH = 500;

export const ORGANIZATION_ROLES = ['owner', 'admin', 'member'] as const;
export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];

/** Values of `platform_audit_logs.action`. */
export const PlatformAuditAction = {
  ORGANIZATION_CREATED: 'ORGANIZATION_CREATED',
  ORGANIZATION_USER_ADDED: 'ORGANIZATION_USER_ADDED',
  ORGANIZATION_SUSPENDED: 'ORGANIZATION_SUSPENDED',
  ORGANIZATION_REACTIVATED: 'ORGANIZATION_REACTIVATED',
} as const;
export type PlatformAuditAction = (typeof PlatformAuditAction)[keyof typeof PlatformAuditAction];
export const PLATFORM_AUDIT_ACTIONS = Object.values(PlatformAuditAction);
