import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { Prisma, TicketStatusCategory } from '@prisma/client';
import { randomInt } from 'node:crypto';

import {
  MAX_TICKET_NUMBER_RETRIES,
  TICKET_NUMBER_MAX,
  TICKET_NUMBER_MIN,
  TICKET_TITLE_MAX_LENGTH,
} from '../constants/ticket.constants';
import { applyTitlePrefix } from './ticket-title-prefix';

/** Steps shared by every way a ticket is created: staff, and the public support page. */

export function generateTicketNumber(): number {
  return randomInt(TICKET_NUMBER_MIN, TICKET_NUMBER_MAX + 1);
}

/** Runs `create` with a random ticket number, trying another when that number is already taken. */
export async function createWithTicketNumber<T>(create: (ticketNumber: number) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < MAX_TICKET_NUMBER_RETRIES; attempt++) {
    try {
      return await create(generateTicketNumber());
    } catch (error) {
      if (!isTicketNumberCollision(error)) throw error;
    }
  }
  throw new InternalServerErrorException('Couldn\'t assign a ticket number. Try again.');
}

function isTicketNumberCollision(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  // meta.target may be a string (constraint name) or string[] (field/column names)
  // depending on the connector/version; match either against the ticket-number unique.
  const target = error.meta?.target;
  const haystack = typeof target === 'string' ? target : Array.isArray(target) ? target.filter((value): value is string => typeof value === 'string').join(',') : '';
  return haystack.toLowerCase().includes('ticket_number') || haystack.includes('ticketNumber');
}

/** Every prefix in use in the organization: the tags a new prefix replaces instead of stacking on. */
export async function organizationTitlePrefixes(
  client: Pick<Prisma.TransactionClient, 'ticketCategory'>,
  organizationId: string,
): Promise<string[]> {
  const categories = await client.ticketCategory.findMany({
    where: { organizationId, titlePrefix: { not: null } },
    select: { titlePrefix: true },
  });
  return categories.flatMap((category) => (category.titlePrefix ? [category.titlePrefix] : []));
}

/** `applyTitlePrefix`, rejecting a title the prefix pushes past the limit. */
export function prefixedTicketTitle(title: string, prefix: string | null, removable: (string | null)[]): string {
  const result = applyTitlePrefix(title, prefix, removable);
  if (result.length > TICKET_TITLE_MAX_LENGTH) {
    throw new BadRequestException(
      `With the [${prefix}] prefix the title is ${result.length} characters. Shorten it to ${TICKET_TITLE_MAX_LENGTH} or fewer.`,
    );
  }
  return result;
}

/** A new ticket's title for its category: "[PREFIX] title", or the title as typed without one. */
export async function titleForNewTicket(
  client: Pick<Prisma.TransactionClient, 'ticketCategory'>,
  organizationId: string,
  title: string,
  titlePrefix: string | null,
): Promise<string> {
  return titlePrefix
    ? prefixedTicketTitle(title, titlePrefix, await organizationTitlePrefixes(client, organizationId))
    : title;
}

const DEFAULT_OPEN_STATUS_NAME = 'Todo';

/**
 * The status a client's new or reopened ticket starts in: the organization's Todo,
 * else its first unstarted status, else its first started one, else no status.
 */
export async function findDefaultOpenStatusId(
  client: Pick<Prisma.TransactionClient, 'ticketStatus'>,
  organizationId: string,
): Promise<string | null> {
  const statuses = await client.ticketStatus.findMany({
    where: {
      organizationId,
      isArchived: false,
      category: { in: [TicketStatusCategory.UNSTARTED, TicketStatusCategory.STARTED] },
    },
    select: { id: true, name: true, category: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const unstarted = statuses.filter((status) => status.category === TicketStatusCategory.UNSTARTED);
  const status = unstarted.find(({ name }) => name === DEFAULT_OPEN_STATUS_NAME) ?? unstarted[0] ?? statuses[0];
  return status?.id ?? null;
}
