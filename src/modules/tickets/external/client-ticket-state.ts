import { TicketStatusCategory } from '@prisma/client';

/** How long after resolution a client may still reopen their ticket. */
export const REOPEN_WINDOW_DAYS = 14;
const REOPEN_WINDOW_MS = REOPEN_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export interface ClientTicketState {
  isClosed: boolean;
  /** Open tickets only; a resolved ticket has to be reopened first. */
  canReply: boolean;
  /** Completed (not canceled) tickets, up to REOPEN_WINDOW_DAYS after resolution. */
  canReopen: boolean;
  /** Set only while the ticket is completed and its resolution time is known. */
  reopenWindowEndsAt: Date | null;
}

/** What the client may still do from the tracking page. A ticket with no status counts as open. */
export function clientTicketState(
  category: TicketStatusCategory | null | undefined,
  resolvedAt: Date | null,
  now: Date = new Date(),
): ClientTicketState {
  const isCompleted = category === TicketStatusCategory.COMPLETED;
  const isClosed = isCompleted || category === TicketStatusCategory.CANCELED;
  const reopenWindowEndsAt = isCompleted && resolvedAt ? new Date(resolvedAt.getTime() + REOPEN_WINDOW_MS) : null;
  return {
    isClosed,
    canReply: !isClosed,
    canReopen: reopenWindowEndsAt !== null && now.getTime() <= reopenWindowEndsAt.getTime(),
    reopenWindowEndsAt,
  };
}
