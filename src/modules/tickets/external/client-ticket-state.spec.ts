import { REOPEN_WINDOW_DAYS, clientTicketState } from './client-ticket-state';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('clientTicketState', () => {
  const now = new Date('2026-12-16T00:00:00Z');
  const resolvedDaysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS);

  it.each(['BACKLOG', 'UNSTARTED', 'STARTED', null] as const)('lets the client reply, not reopen, while %s', (category) => {
    expect(clientTicketState(category, null, now)).toEqual({ isClosed: false, canReply: true, canReopen: false, reopenWindowEndsAt: null });
  });

  it('allows reopening up to and including the last moment of day 14', () => {
    expect(REOPEN_WINDOW_DAYS).toBe(14);
    expect(clientTicketState('COMPLETED', resolvedDaysAgo(14), now)).toEqual({
      isClosed: true, canReply: false, canReopen: true, reopenWindowEndsAt: now,
    });
    expect(clientTicketState('COMPLETED', new Date(resolvedDaysAgo(14).getTime() - 1), now).canReopen).toBe(false);
  });

  it('does not reopen a completed ticket whose resolution time is unknown', () => {
    expect(clientTicketState('COMPLETED', null, now)).toMatchObject({ canReopen: false, reopenWindowEndsAt: null });
  });

  it('never reopens a canceled ticket', () => {
    expect(clientTicketState('CANCELED', resolvedDaysAgo(1), now)).toEqual({
      isClosed: true, canReply: false, canReopen: false, reopenWindowEndsAt: null,
    });
  });
});
