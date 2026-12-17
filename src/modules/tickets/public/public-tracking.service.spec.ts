import { BadRequestException, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../../core/database/prisma.service';
import { CloudinaryService } from '../../../shared/cloudinary/cloudinary.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { TicketActivityService } from '../activity/ticket-activity.service';
import { generatePublicToken } from '../external/client-links';
import { PublicTrackingService } from './public-tracking.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const token = generatePublicToken();
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

/** Every key anywhere in a value, to prove a field is not in the response at any depth. */
function keysOf(value: unknown): string[] {
  if (value instanceof Date || value === null || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(keysOf);
  return Object.entries(value).flatMap(([key, child]) => [key, ...keysOf(child)]);
}

describe('PublicTrackingService', () => {
  // A row richer than the query selects, so a leak would show even if the select were widened.
  const row = {
    id: 'ticket-1', organizationId: 'org-1', ticketNumber: 123456, title: 'Login fails', description: 'It fails.',
    priority: 'URGENT', dueDate: new Date(), firstRespondedAt: new Date(), teamId: 'team-1', createdById: 'user-1', trackingToken: token,
    assignees: [{ memberId: 'member-1', member: { user: { email: 'staff@geoplanph.com' } } }],
    activities: [{ type: 'PRIORITY_CHANGED' }], relatedTickets: [{ id: 'other' }], sla: { policyId: 'sla-1' },
    requesterName: 'Ana Cruz', requesterEmail: 'ana@meralco.com.ph', createdAt: new Date(), updatedAt: new Date(), resolvedAt: null as Date | null,
    organization: { id: 'org-1', name: 'Geoplan', logo: null, slug: 'geoplan' },
    client: { id: 'client-1', customerName: 'Meralco', displayName: null },
    project: { id: 'p1', displayName: 'RTLS', quoteSubject: null, workOrderNumber: 'WO-1', total: 999 },
    ticketStatusId: 'todo', ticketStatus: { id: 'todo', name: 'Todo', color: '#3B82F6', category: 'UNSTARTED' },
    comments: [
      { id: 'c1', body: 'Any news?', attachments: null, createdAt: new Date(1), externalAuthorName: 'Ana Cruz', externalAuthorEmail: 'ana@meralco.com.ph', author: null },
      { id: 'c2', body: 'Ask @[Ben](user-9)', attachments: [{ url: 'u', name: 'n', mimeType: 'm', bytes: 1, resourceType: 'raw' }], createdAt: new Date(2), externalAuthorName: null, authorMemberId: 'member-1', author: { id: 'member-1', user: { name: 'Ben Reyes', email: 'ben@geoplanph.com' } } },
      { id: 'c3', body: 'Done', attachments: null, createdAt: new Date(3), externalAuthorName: null, author: { user: { name: null, email: 'noname@geoplanph.com' } } },
    ],
  };
  const closedRow = (category: string, resolvedAt: Date | null) => ({
    ...row, resolvedAt, ticketStatusId: 'done', ticketStatus: { id: 'done', name: 'Done', color: null, category },
  });
  const prisma = {
    tickets: { findFirst: jest.fn(), updateMany: jest.fn() },
    ticketComment: { create: jest.fn() },
    ticketStatus: { findMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const activity = { record: jest.fn() };
  const notifications = { externalTicketEvent: jest.fn() };
  const cloudinary = { uploadFile: jest.fn() };
  const service = new PublicTrackingService(
    prisma as unknown as PrismaService,
    activity as unknown as TicketActivityService,
    notifications as unknown as NotificationsService,
    cloudinary as unknown as CloudinaryService,
  );
  const recorded = () => (activity.record.mock.calls as [unknown, { type: string; meta?: object }][]).map(([, entry]) => [entry.type, entry.meta]);

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.tickets.findFirst.mockResolvedValue(row);
    prisma.tickets.updateMany.mockResolvedValue({ count: 1 });
    prisma.ticketStatus.findMany.mockResolvedValue([{ id: 'todo', name: 'Todo', category: 'UNSTARTED' }]);
    prisma.ticketComment.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: 'new', createdAt: new Date(), author: null, attachments: null, ...data }));
    prisma.$transaction.mockImplementation((run: (tx: unknown) => unknown) => run(prisma));
  });

  describe('what the client can see', () => {
    it('returns exactly the whitelisted fields', async () => {
      const ticket = await service.getTrackedTicket(token);
      expect(Object.keys(ticket).sort()).toEqual([
        'canReopen', 'canReply', 'clientName', 'comments', 'createdAt', 'description', 'organization', 'projectName',
        'reopenWindowEndsAt', 'requesterName', 'resolvedAt', 'status', 'ticketNumber', 'title', 'updatedAt',
      ]);
      expect(ticket).toMatchObject({
        organization: { name: 'Geoplan', logo: null }, projectName: 'RTLS', clientName: 'Meralco',
        status: { name: 'Todo', color: '#3B82F6', category: 'UNSTARTED' }, canReply: true, canReopen: false,
      });
    });

    it('leaks no internal field, member email, or internal id at any depth', async () => {
      const ticket = await service.getTrackedTicket(token);
      const keys = new Set(keysOf(ticket));
      for (const hidden of ['priority', 'dueDate', 'sla', 'assignees', 'activities', 'relatedTickets', 'teamId', 'createdById', 'organizationId',
        'firstRespondedAt', 'email', 'requesterEmail', 'externalAuthorEmail', 'authorMemberId', 'memberId', 'userId', 'trackingToken', 'visibility']) {
        expect(keys).not.toContain(hidden);
      }
      const json = JSON.stringify(ticket);
      for (const value of ['@geoplanph.com', 'member-1', 'user-9', 'user-1', 'org-1', 'client-1']) expect(json).not.toContain(value);
    });

    it('asks the database only for PUBLIC comments, oldest first', async () => {
      await service.getTrackedTicket(token);
      const [[query]] = prisma.tickets.findFirst.mock.calls as [[{ select: Record<string, unknown> }]];
      expect(query.select.comments).toMatchObject({ where: { visibility: 'PUBLIC' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      for (const hidden of ['priority', 'dueDate', 'assignees', 'activities', 'relatedTickets', 'requesterEmail', 'trackingToken', 'team']) {
        expect(query.select).not.toHaveProperty(hidden);
      }
    });

    it('names staff by display name, then by organization', async () => {
      const { comments } = await service.getTrackedTicket(token);
      expect(comments.map(({ authorType, authorName, body }) => [authorType, authorName, body])).toEqual([
        ['client', 'Ana Cruz', 'Any news?'], ['staff', 'Ben Reyes', 'Ask @Ben'], ['staff', 'Geoplan', 'Done'],
      ]);
      expect(comments.map(({ attachments }) => attachments.length)).toEqual([0, 1, 0]);
    });
  });

  it('finds only active, unrevoked EXTERNAL tickets of an active organization', async () => {
    await service.getTrackedTicket(token);
    expect(prisma.tickets.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { trackingToken: token, source: 'EXTERNAL', trackingRevokedAt: null, isArchived: false, organization: { status: 'ACTIVE' } },
    }));
    prisma.tickets.findFirst.mockResolvedValue(null);
    const calls = [
      service.getTrackedTicket(token), service.replyToTrackedTicket(token, { body: 'x' }), service.reopenTrackedTicket(token, {}),
      service.uploadTrackingAttachment(token, {} as Express.Multer.File), service.getTrackedTicket('short'),
    ];
    for (const call of calls) await expect(call).rejects.toThrow(NotFoundException);
  });

  describe('reply', () => {
    it('adds a PUBLIC client comment, records it, and tells staff', async () => {
      const comment = await service.replyToTrackedTicket(token, { body: 'Still broken @[Ben](user-9)' });
      expect(prisma.ticketComment.create).toHaveBeenCalledWith(expect.objectContaining({
        data: {
          ticketId: 'ticket-1', body: 'Still broken @Ben', visibility: 'PUBLIC', authorMemberId: null,
          externalAuthorName: 'Ana Cruz', externalAuthorEmail: 'ana@meralco.com.ph', attachments: undefined,
        },
      }));
      expect(recorded()).toEqual([['CLIENT_REPLIED', { commentId: 'new' }]]);
      expect(notifications.externalTicketEvent).toHaveBeenCalledWith('ticket-1', 'org-1', 'external_ticket_replied');
      expect(Object.keys(comment).sort()).toEqual(['attachments', 'authorName', 'authorType', 'body', 'createdAt', 'id']);
      expect(comment).toMatchObject({ authorType: 'client', authorName: 'Ana Cruz', attachments: [] });
    });

    it.each(['COMPLETED', 'CANCELED'])('is blocked, with uploads, once the ticket is %s', async (category) => {
      prisma.tickets.findFirst.mockResolvedValue(closedRow(category, daysAgo(1)));
      await expect(service.replyToTrackedTicket(token, { body: 'x' })).rejects.toThrow(BadRequestException);
      await expect(service.uploadTrackingAttachment(token, {} as Express.Multer.File)).rejects.toThrow(BadRequestException);
      expect(prisma.ticketComment.create).not.toHaveBeenCalled();
      expect(cloudinary.uploadFile).not.toHaveBeenCalled();
    });

    it('rejects a file hosted elsewhere', async () => {
      const attachments = [{ url: 'https://evil.example/a.png', name: 'a', mimeType: 'image/png', bytes: 1, resourceType: 'image' }];
      await expect(service.replyToTrackedTicket(token, { body: 'x', attachments })).rejects.toThrow(BadRequestException);
    });
  });

  describe('reopen', () => {
    it('moves a resolved ticket back to Todo, clears its resolution, and tells staff', async () => {
      prisma.tickets.findFirst.mockResolvedValueOnce(closedRow('COMPLETED', daysAgo(13)));
      const ticket = await service.reopenTrackedTicket(token, {});
      expect(prisma.tickets.updateMany).toHaveBeenCalledWith({
        where: { id: 'ticket-1', ticketStatusId: 'done' }, data: { ticketStatusId: 'todo', resolvedAt: null },
      });
      expect(recorded()).toEqual([['CLIENT_REOPENED', undefined], ['STATUS_CHANGED', { from: 'done', to: 'todo' }]]);
      expect(prisma.ticketComment.create).not.toHaveBeenCalled();
      expect(notifications.externalTicketEvent).toHaveBeenCalledWith('ticket-1', 'org-1', 'external_ticket_reopened');
      expect(ticket).toMatchObject({ canReply: true, canReopen: false });
    });

    it('posts the reason as a PUBLIC client comment', async () => {
      prisma.tickets.findFirst.mockResolvedValueOnce(closedRow('COMPLETED', daysAgo(1)));
      await service.reopenTrackedTicket(token, { reason: 'It came back' });
      expect(prisma.ticketComment.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ body: 'It came back', visibility: 'PUBLIC', externalAuthorName: 'Ana Cruz' }) as object,
      }));
      expect(recorded()[0]).toEqual(['CLIENT_REOPENED', { commentId: 'new' }]);
    });

    it.each([
      ['after 14 days', closedRow('COMPLETED', daysAgo(15)), 'within 14 days'],
      ['when canceled', closedRow('CANCELED', daysAgo(1)), 'canceled'],
      ['while open', row, 'already open'],
    ])('is refused %s', async (_case, ticket, message) => {
      prisma.tickets.findFirst.mockResolvedValue(ticket);
      await expect(service.reopenTrackedTicket(token, {})).rejects.toThrow(message);
      expect(prisma.tickets.updateMany).not.toHaveBeenCalled();
    });

    it('reopens once when two requests race', async () => {
      prisma.tickets.findFirst.mockResolvedValue(closedRow('COMPLETED', daysAgo(1)));
      prisma.tickets.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.reopenTrackedTicket(token, { reason: 'x' })).rejects.toThrow(BadRequestException);
      expect(prisma.ticketComment.create).not.toHaveBeenCalled();
      expect(notifications.externalTicketEvent).not.toHaveBeenCalled();
    });
  });
});
