import { HttpException, HttpStatus } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { env } from '../../core/config/env.config';

/** Counts one anonymous submit against the organization's daily cap; 429 once the cap is passed. */
export async function consumePublicSubmitCap(
  db: Pick<Prisma.TransactionClient, 'publicSubmitCounter'>,
  organizationId: string,
): Promise<void> {
  const now = new Date();
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const row = await db.publicSubmitCounter.upsert({
    where: { organizationId_day: { organizationId, day } },
    create: { organizationId, day, count: 1 },
    update: { count: { increment: 1 } },
  });
  if (row.count > env.PUBLIC_SUBMIT_DAILY_CAP) {
    throw new HttpException('Daily submit cap reached.', HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** True when a bot filled the hidden form field. */
export function isHoneypotFilled(value?: string): boolean {
  return typeof value === 'string' && value.trim() !== '';
}
