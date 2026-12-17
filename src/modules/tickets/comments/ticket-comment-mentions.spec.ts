import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { PrismaService } from '../../../core/database/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { TicketDepartmentAccessService, TicketDepartmentScope } from '../access/ticket-department-access.service';
import { TicketActivityService } from '../activity/ticket-activity.service';
import { TicketClientMailService } from '../external/ticket-client-mail.service';
import { TicketMentionsService } from '../mentions/ticket-mentions.service';
import { CreateTicketCommentDTO } from './dto/create-ticket-comment.dto';
import { TicketCommentsService } from './ticket-comments.service';

describe('comment mention payloads', () => {
  const errorsFor = async (payload: object) => (await validate(plainToInstance(CreateTicketCommentDTO, payload))).map((error) => error.property);

  it('accepts the documented payload', async () => {
    expect(await errorsFor({ body: 'noiceee @[Chester Luke Maligaso](user_123) can you check?', mentionUserIds: ['user_123'] })).toEqual([]);
  });

  it.each([
    ['a non-array', 'user_123'],
    ['an id with spaces', ['user 123']],
    ['an id with markup', ['user_123)']],
    ['a non-string id', [42]],
    ['more than 20 ids', Array.from({ length: 21 }, (_, index) => `user_${index}`)],
  ])('rejects %s in mentionUserIds', async (_case, mentionUserIds) => {
    expect(await errorsFor({ body: 'hi', mentionUserIds })).toEqual(['mentionUserIds']);
  });
});

describe('TicketCommentsService mention rows', () => {
  const scope: TicketDepartmentScope = { organizationId: 'org-1', userId: 'author', memberId: 'member-author', role: 'admin', isAdmin: true, teamIds: [] };
  const tx = {
    ticketComment: { create: jest.fn(), update: jest.fn(), findFirst: jest.fn(), findUniqueOrThrow: jest.fn() },
    ticketCommentMention: { findMany: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
  };
  const prisma = { ...tx, $transaction: jest.fn((run: (client: unknown) => unknown) => run(tx)) };
  const access = { resolve: jest.fn(() => Promise.resolve(scope)), assertTicket: jest.fn(), where: jest.fn(() => ({ organizationId: 'org-1' })) };
  const mentions = { resolve: jest.fn() };
  const notifications = { ticketEvent: jest.fn(), ticketMention: jest.fn() };
  const service = new TicketCommentsService(
    prisma as unknown as PrismaService,
    { record: jest.fn() } as unknown as TicketActivityService,
    access as unknown as TicketDepartmentAccessService,
    notifications as unknown as NotificationsService,
    mentions as unknown as TicketMentionsService,
    { sendTicketReceived: jest.fn(), sendTicketReply: jest.fn(), sendTicketResolved: jest.fn() } as unknown as TicketClientMailService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    tx.ticketComment.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: 'comment-1', ...data }));
    tx.ticketComment.update.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: 'comment-1', ...data }));
    tx.ticketComment.findFirst.mockResolvedValue({ authorMemberId: 'member-author' });
  });

  it('stores the refreshed body and one row per mentioned person', async () => {
    mentions.resolve.mockResolvedValue({ body: 'hi @[Chester Luke Maligaso](user_123)', userIds: ['user_123'], viewerIds: ['user_123'] });
    const comment = await service.addComment('ticket-1', 'org-1', 'author', { body: 'hi @[Chester](user_123)', mentionUserIds: ['user_123'] });
    expect(mentions.resolve).toHaveBeenCalledWith(tx, scope, 'ticket-1', 'hi @[Chester](user_123)', ['user_123']);
    const [[created]] = tx.ticketComment.create.mock.calls as [[{ data: object }]];
    expect(created.data).toMatchObject({ body: 'hi @[Chester Luke Maligaso](user_123)', mentions: { createMany: { data: [{ userId: 'user_123' }] } } });
    expect(comment.body).toBe('hi @[Chester Luke Maligaso](user_123)');
    expect(notifications.ticketMention).toHaveBeenCalledWith('ticket-1', 'org-1', 'author', ['user_123'], 'hi @Chester Luke Maligaso');
  });

  it('on edit, adds and removes mention rows and notifies only people newly mentioned', async () => {
    tx.ticketCommentMention.findMany.mockResolvedValue([{ userId: 'kept' }, { userId: 'dropped' }]);
    mentions.resolve.mockResolvedValue({ body: '@[K](kept) @[N](new-person)', userIds: ['kept', 'new-person'], viewerIds: ['kept', 'new-person'] });
    await service.updateComment('comment-1', 'ticket-1', 'org-1', 'author', { body: '@[K](kept) @[N](new-person)' });
    expect(mentions.resolve).toHaveBeenCalledWith(tx, scope, 'ticket-1', '@[K](kept) @[N](new-person)', undefined, new Set(['kept', 'dropped']));
    expect(tx.ticketCommentMention.deleteMany).toHaveBeenCalledWith({ where: { commentId: 'comment-1', userId: { in: ['dropped'] } } });
    expect(tx.ticketCommentMention.createMany).toHaveBeenCalledWith({ data: [{ commentId: 'comment-1', userId: 'new-person' }], skipDuplicates: true });
    expect(notifications.ticketMention).toHaveBeenCalledWith('ticket-1', 'org-1', 'author', ['new-person'], '@K @N');
  });

  it('sends no mention notification when an edit adds no one', async () => {
    tx.ticketCommentMention.findMany.mockResolvedValue([{ userId: 'kept' }]);
    mentions.resolve.mockResolvedValue({ body: 'still @[K](kept)', userIds: ['kept'], viewerIds: ['kept'] });
    await service.updateComment('comment-1', 'ticket-1', 'org-1', 'author', { body: 'still @[K](kept)' });
    expect(tx.ticketCommentMention.deleteMany).not.toHaveBeenCalled();
    expect(tx.ticketCommentMention.createMany).not.toHaveBeenCalled();
    expect(notifications.ticketMention).not.toHaveBeenCalled();
  });

  it('does not write a comment whose mentions fail validation', async () => {
    mentions.resolve.mockRejectedValue(new Error('Invented validation failure'));
    await expect(service.addComment('ticket-1', 'org-1', 'author', { body: 'hi @[X](x)' })).rejects.toThrow('Invented validation failure');
    expect(tx.ticketComment.create).not.toHaveBeenCalled();
    expect(notifications.ticketMention).not.toHaveBeenCalled();
    expect(notifications.ticketEvent).not.toHaveBeenCalled();
  });
});

describe('TicketActivityService comment entries', () => {
  it('attaches each COMMENTED entry\'s comment text and mentions, and null once it is gone', async () => {
    const prisma = {
      ticketActivity: {
        findMany: jest.fn(() => Promise.resolve([
          { id: 'a1', type: 'COMMENTED', meta: { commentId: 'c1' } },
          { id: 'a2', type: 'COMMENTED', meta: { commentId: 'deleted' } },
          { id: 'a3', type: 'CREATED', meta: null },
        ])),
        count: jest.fn(() => Promise.resolve(3)),
      },
      ticketComment: { findMany: jest.fn(() => Promise.resolve([{ id: 'c1', body: 'hi @[Ana](u1)', mentions: [{ userId: 'u1', user: { id: 'u1', name: 'Ana Cruz' } }] }])) },
    };
    const access = { resolve: jest.fn(), assertTicket: jest.fn(), where: jest.fn(() => ({})) };
    const service = new TicketActivityService(prisma as unknown as PrismaService, access as unknown as TicketDepartmentAccessService);

    const result = await service.getActivity('ticket-1', 'org-1', { page: 1, limit: 20 }, 'author');

    expect(prisma.ticketComment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['c1', 'deleted'] }, ticketId: 'ticket-1' } }));
    expect(result.data.map((item) => item.comment)).toEqual([
      { id: 'c1', body: 'hi @[Ana](u1)', mentions: [{ userId: 'u1', user: { id: 'u1', name: 'Ana Cruz' } }] },
      null,
      undefined,
    ]);
  });
});
