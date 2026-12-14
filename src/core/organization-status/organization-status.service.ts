import { Injectable } from '@nestjs/common';
import { OrganizationStatus } from '@prisma/client';

import { PrismaService } from '../database/prisma.service';

/** Returned as the 403 message, and as the websocket refusal, for a suspended organization. */
export const ORGANIZATION_SUSPENDED_MESSAGE = 'This organization is suspended';

/** Thrown outside HTTP (the notifications websocket) when the active organization is suspended. */
export class OrganizationSuspendedError extends Error {
  constructor() {
    super(ORGANIZATION_SUSPENDED_MESSAGE);
    this.name = 'OrganizationSuspendedError';
  }
}

@Injectable()
export class OrganizationStatusService {
  constructor(private readonly prisma: PrismaService) {}

  /** True only for an existing organization a platform admin has suspended. */
  async isSuspended(organizationId: string): Promise<boolean> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { status: true },
    });
    return organization?.status === OrganizationStatus.SUSPENDED;
  }
}
