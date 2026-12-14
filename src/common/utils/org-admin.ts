import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { isOrgAdminRole } from '../constants/org-roles.constants';

export const ORG_ADMIN_REQUIRED_MESSAGE = 'Only organization owners and admins can do this.';

/**
 * Member id of the acting owner/admin in the organization, or 403.
 *
 * The global `@AllowAnonymous()` on most routes skips `@OrgRoles`, so admin-only
 * writes call this from the service, next to the write, before touching any data.
 */
export async function resolveAdminActor(
  db: Pick<Prisma.TransactionClient, 'member'>,
  organizationId: string,
  userId: string | undefined,
  message: string = ORG_ADMIN_REQUIRED_MESSAGE,
): Promise<string> {
  const member = userId
    ? await db.member.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
        select: { id: true, role: true },
      })
    : null;

  if (!member || !isOrgAdminRole(member.role)) {
    throw new ForbiddenException(message);
  }
  return member.id;
}
