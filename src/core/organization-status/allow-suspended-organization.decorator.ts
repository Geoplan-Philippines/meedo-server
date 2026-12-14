import { SetMetadata } from '@nestjs/common';

export const ALLOW_SUSPENDED_ORGANIZATION = 'ALLOW_SUSPENDED_ORGANIZATION';

/**
 * Exempts a controller or route from the suspended-organization check, for
 * routes that are not about the caller's active organization (the platform
 * admin's internal API).
 */
export const AllowSuspendedOrganization = () => SetMetadata(ALLOW_SUSPENDED_ORGANIZATION, true);
