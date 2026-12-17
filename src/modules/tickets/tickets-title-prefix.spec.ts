import { BadRequestException } from '@nestjs/common';

import { PrismaService } from '../../core/database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TicketDepartmentAccessService } from './access/ticket-department-access.service';
import { TicketActivityService } from './activity/ticket-activity.service';
import { TicketClientMailService } from './external/ticket-client-mail.service';
import { TicketsService } from './tickets.service';

type Category = { id: string; name: string; titlePrefix: string | null };


interface TicketWrite {
  title?: string;
  appliedTitlePrefix?: string | null;
}
describe('TicketsService category title prefixes', () => {
  const organizationId = 'org-1';
  const categories: Category[] = [
    { id: 'bug-fix', name: 'Bug Fix', titlePrefix: 'BUG' },
    { id: 'improvement', name: 'Improvement', titlePrefix: 'IMPROV' },
    { id: 'question', name: 'Question', titlePrefix: null },
  ];
  const existing = {
    id: 'ticket-1', teamId: null, createdById: 'admin-user', ticketStatusId: null, resolvedAt: null, firstRespondedAt: null,
    priority: 'MEDIUM', dueDate: null, projectId: null, assignees: [],
    title: '[BUG] Login fails', categoryId: 'bug-fix', appliedTitlePrefix: 'BUG' as string | null, category: { titlePrefix: 'BUG' } as { titlePrefix: string | null } | null,
  };

  const prisma = {
    ticketCategory: {
      findFirst: jest.fn(({ where }: { where: { id: string } }) => Promise.resolve(categories.find((category) => category.id === where.id) ?? null)),
      findMany: jest.fn(() => Promise.resolve(categories.filter((category) => category.titlePrefix).map(({ titlePrefix }) => ({ titlePrefix })))),
    },
    tickets: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn(), findUniqueOrThrow: jest.fn() },
    ticketAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    slaPolicy: { findMany: jest.fn(() => Promise.resolve([])) },
    $transaction: jest.fn(),
  };
  const access = {
    resolve: jest.fn(() => Promise.resolve({ organizationId, userId: 'admin-user', memberId: 'admin-member', role: 'admin', isAdmin: true, teamIds: [] })),
    assertTeam: jest.fn(),
    where: jest.fn((_scope: unknown, filter: object = {}) => ({ organizationId, ...filter })),
    detailInclude: jest.fn(() => ({})),
  };
  const service = new TicketsService(
    prisma as unknown as PrismaService,
    { record: jest.fn() } as unknown as TicketActivityService,
    access as unknown as TicketDepartmentAccessService,
    { ticketEvent: jest.fn() } as unknown as NotificationsService,
    { sendTicketReceived: jest.fn(), sendTicketReply: jest.fn(), sendTicketResolved: jest.fn() } as unknown as TicketClientMailService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation((run: (tx: unknown) => unknown) => run(prisma));
    prisma.tickets.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: 'ticket-1', ...data }));
    prisma.tickets.findFirst.mockResolvedValue(existing);
    prisma.tickets.findUniqueOrThrow.mockResolvedValue({ ...existing, relatedTickets: [] });
  });

  /** The `data` of every create or update call, in order. */
  const written = (write: jest.Mock) => (write.mock.calls as [{ data: TicketWrite }][]).map(([args]) => args.data);
  const created = () => written(prisma.tickets.create)[0] as Required<TicketWrite>;
  const updated = () => written(prisma.tickets.update)[0];

  describe('on create', () => {
    it('puts the category prefix in front of the title and records it', async () => {
      await service.createTicket({ title: 'Login fails', categoryId: 'bug-fix' }, organizationId, 'admin-user');
      expect(created()).toMatchObject({ title: '[BUG] Login fails', appliedTitlePrefix: 'BUG' });
    });

    it('does not add the prefix again when the title already starts with it', async () => {
      await service.createTicket({ title: '[bug] Login fails', categoryId: 'bug-fix' }, organizationId, 'admin-user');
      expect(created().title).toBe('[BUG] Login fails');
    });

    it('replaces another category\'s prefix instead of stacking', async () => {
      await service.createTicket({ title: '[IMPROV] Login fails', categoryId: 'bug-fix' }, organizationId, 'admin-user');
      expect(created().title).toBe('[BUG] Login fails');
    });

    it('leaves the title as typed for a category without a prefix, or no category', async () => {
      await service.createTicket({ title: '[WIP] Login fails', categoryId: 'question' }, organizationId, 'admin-user');
      await service.createTicket({ title: 'Login fails' }, organizationId, 'admin-user');
      expect(written(prisma.tickets.create).map((data) => [data.title, data.appliedTitlePrefix]))
        .toEqual([['[WIP] Login fails', null], ['Login fails', null]]);
      expect(prisma.ticketCategory.findMany).not.toHaveBeenCalled();
    });

    it('rejects a title the prefix would push past 200 characters', async () => {
      await expect(service.createTicket({ title: 'x'.repeat(195), categoryId: 'bug-fix' }, organizationId, 'admin-user'))
        .rejects.toThrow(BadRequestException);
      expect(prisma.tickets.create).not.toHaveBeenCalled();
    });
  });

  describe('on category change', () => {
    it('swaps the old prefix for the new one, leaving one prefix', async () => {
      await service.updateTicket('ticket-1', { categoryId: 'improvement' }, organizationId, 'admin-user');
      expect(updated()).toMatchObject({ categoryId: 'improvement', title: '[IMPROV] Login fails', appliedTitlePrefix: 'IMPROV' });
    });

    it('removes the prefix when the new category has none, or the category is cleared', async () => {
      await service.updateTicket('ticket-1', { categoryId: 'question' }, organizationId, 'admin-user');
      await service.updateTicket('ticket-1', { categoryId: null } as never, organizationId, 'admin-user');
      expect(written(prisma.tickets.update).map((data) => [data.title, data.appliedTitlePrefix]))
        .toEqual([['Login fails', null], ['Login fails', null]]);
    });

    it('removes the prefix the server applied even after the category\'s prefix was renamed', async () => {
      prisma.tickets.findFirst.mockResolvedValue({ ...existing, category: { titlePrefix: 'DEFECT' } });
      await service.updateTicket('ticket-1', { categoryId: 'improvement' }, organizationId, 'admin-user');
      expect(updated().title).toBe('[IMPROV] Login fails');
    });

    it('applies the prefix to a title sent in the same save', async () => {
      await service.updateTicket('ticket-1', { categoryId: 'improvement', title: '[BUG] Login fails on Safari' }, organizationId, 'admin-user');
      expect(updated().title).toBe('[IMPROV] Login fails on Safari');
    });

    it('adds a prefix to a ticket that had no category', async () => {
      prisma.tickets.findFirst.mockResolvedValue({ ...existing, title: 'Login fails', categoryId: null, appliedTitlePrefix: null, category: null });
      await service.updateTicket('ticket-1', { categoryId: 'bug-fix' }, organizationId, 'admin-user');
      expect(updated()).toMatchObject({ title: '[BUG] Login fails', appliedTitlePrefix: 'BUG' });
    });

    it('keeps a user tag that is not a prefix when the category is removed', async () => {
      prisma.tickets.findFirst.mockResolvedValue({ ...existing, title: '[WIP] Login fails', categoryId: 'question', appliedTitlePrefix: null, category: { titlePrefix: null } });
      await service.updateTicket('ticket-1', { categoryId: null } as never, organizationId, 'admin-user');
      expect(updated().title).toBe('[WIP] Login fails');
    });
  });

  it('does not touch the title when the category is unchanged or not sent', async () => {
    await service.updateTicket('ticket-1', { categoryId: 'bug-fix', priority: 'HIGH' }, organizationId, 'admin-user');
    await service.updateTicket('ticket-1', { title: 'Login fails' }, organizationId, 'admin-user');
    expect(written(prisma.tickets.update).map((data) => [data.title, 'appliedTitlePrefix' in data]))
      .toEqual([[undefined, false], ['Login fails', false]]);
  });
});
