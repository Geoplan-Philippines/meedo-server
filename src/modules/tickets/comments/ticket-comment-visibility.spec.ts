import { BadRequestException, ForbiddenException } from '@nestjs/common';

import { PrismaService } from '../../../core/database/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { TicketDepartmentAccessService } from '../access/ticket-department-access.service';
import { TicketActivityService } from '../activity/ticket-activity.service';
import { TicketClientMailService } from '../external/ticket-client-mail.service';
import { TicketMentionsService } from '../mentions/ticket-mentions.service';
import { TicketCommentsService } from './ticket-comments.service';

describe('TicketCommentsService visibility', () => {
  const scope = { organizationId: 'org-1', userId: 'author', memberId: 'member-author', role: 'admin', isAdmin: true, teamIds: [] };
  const tx = {
    tickets: { findFirst: jest.fn(), updateMany: jest.fn() },
    ticketComment: { create: jest.fn(), update: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), delete: jest.fn() },
    ticketCommentMention: { findMany: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
    ticketActivity: { deleteMany: jest.fn() },
  };
  const prisma = { ...tx, $transaction: jest.fn() };
  const access = { resolve: jest.fn(), assertTicket: jest.fn(), where: jest.fn() };
  const mentions = { resolve: jest.fn() };
  const notifications = { ticketEvent: jest.fn(), ticketMention: jest.fn() };
  const clientMail = { sendTicketReply: jest.fn() };
  const service = new TicketCommentsService(
    prisma as unknown as PrismaService,
    { record: jest.fn() } as unknown as TicketActivityService,
    access as unknown as TicketDepartmentAccessService,
    notifications as unknown as NotificationsService,
    mentions as unknown as TicketMentionsService,
    clientMail as unknown as TicketClientMailService,
  );
  const add = (dto: object) => service.addComment('ticket-1', 'org-1', 'author', { body: 'Hello', ...dto });
  const created = () => (tx.ticketComment.create.mock.calls as [[{ data: Record<string, unknown> }]])[0][0].data;

  beforeEach(() => {
    jest.resetAllMocks();
    access.resolve.mockResolvedValue(scope);
    access.where.mockImplementation((_scope: unknown, filter: object = {}) => ({ organizationId: 'org-1', ...filter }));
    prisma.$transaction.mockImplementation((run: (client: unknown) => unknown) => run(tx));
    mentions.resolve.mockImplementation((_tx: unknown, _scope: unknown, _id: string, body: string) => Promise.resolve({ body, userIds: [], viewerIds: [] }));
    tx.tickets.findFirst.mockResolvedValue({ source: 'EXTERNAL' });
    tx.ticketComment.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: 'c1', author: { user: { name: 'Ben Reyes' } }, ...data }));
    tx.ticketComment.update.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: 'c1', ...data }));
  });

  it('is INTERNAL by default, and internal notes neither stamp first response nor reach the client', async () => {
    await add({});
    await add({ visibility: 'INTERNAL' });
    expect(created().visibility).toBe('INTERNAL');
    expect(tx.tickets.updateMany).not.toHaveBeenCalled();
    expect(clientMail.sendTicketReply).not.toHaveBeenCalled();
  });

  it('forces INTERNAL on an internal ticket', async () => {
    tx.tickets.findFirst.mockResolvedValue({ source: 'INTERNAL' });
    await add({ visibility: 'PUBLIC' });
    expect(created().visibility).toBe('INTERNAL');
    expect(tx.tickets.updateMany).not.toHaveBeenCalled();
    expect(clientMail.sendTicketReply).not.toHaveBeenCalled();
  });

  it('stamps the first response once and emails the client on a PUBLIC reply', async () => {
    await add({ visibility: 'PUBLIC' });
    expect(created().visibility).toBe('PUBLIC');
    expect(tx.tickets.updateMany).toHaveBeenCalledWith({
      where: { id: 'ticket-1', firstRespondedAt: null }, data: { firstRespondedAt: expect.any(Date) as Date },
    });
    expect(clientMail.sendTicketReply).toHaveBeenCalledWith('ticket-1', { authorName: 'Ben Reyes', body: 'Hello', attachmentCount: 0 });
  });

  it('turns mentions in a PUBLIC reply into names: no ids stored, nobody notified', async () => {
    const comment = await add({ visibility: 'PUBLIC', body: 'Ask @[Ana Cruz](user-123)', mentionUserIds: ['user-123'] });
    expect(created().body).toBe('Ask @Ana Cruz');
    expect(created()).not.toHaveProperty('mentions');
    expect(JSON.stringify(comment)).not.toContain('user-123');
    expect(mentions.resolve).not.toHaveBeenCalled();
    expect(notifications.ticketMention).not.toHaveBeenCalled();
  });

  it('refuses a PUBLIC reply under an internal note, and allows an internal note under a public reply', async () => {
    tx.ticketComment.findFirst.mockResolvedValue({ id: 'note', parentId: null, visibility: 'INTERNAL' });
    await expect(add({ visibility: 'PUBLIC', parentId: 'note' })).rejects.toThrow(BadRequestException);
    expect(tx.ticketComment.create).not.toHaveBeenCalled();
    tx.ticketComment.findFirst.mockResolvedValue({ id: 'public', parentId: null, visibility: 'PUBLIC' });
    await add({ parentId: 'public' });
    expect(created()).toMatchObject({ parentId: 'public', visibility: 'INTERNAL' });
  });

  it('refuses attachments hosted elsewhere', async () => {
    const attachments = [{ url: 'https://evil.example/a.png', name: 'a', mimeType: 'image/png', bytes: 1, resourceType: 'image' }];
    await expect(add({ visibility: 'PUBLIC', attachments })).rejects.toThrow(BadRequestException);
  });

  it('keeps mentions out when a PUBLIC reply is edited', async () => {
    tx.ticketComment.findFirst.mockResolvedValue({ authorMemberId: 'member-author', externalAuthorName: null, visibility: 'PUBLIC' });
    tx.ticketCommentMention.findMany.mockResolvedValue([]);
    await service.updateComment('c1', 'ticket-1', 'org-1', 'author', { body: 'Ask @[Ana](user-123)' });
    expect(tx.ticketComment.update).toHaveBeenCalledWith(expect.objectContaining({ data: { body: 'Ask @Ana' } }));
    expect(mentions.resolve).not.toHaveBeenCalled();
  });

  it('never lets staff reword a client\'s message, though an admin may delete it', async () => {
    const clientComment = { id: 'c9', authorMemberId: null, externalAuthorName: 'Ana Cruz', visibility: 'PUBLIC', replies: [] };
    tx.ticketComment.findFirst.mockResolvedValue(clientComment);
    await expect(service.updateComment('c9', 'ticket-1', 'org-1', 'author', { body: 'x' })).rejects.toThrow(ForbiddenException);
    tx.ticketComment.findMany.mockResolvedValue([clientComment]);
    tx.ticketComment.count.mockResolvedValue(1);
    const { data } = await service.getComments('ticket-1', 'org-1', 'author', { page: 1, limit: 20 });
    expect(data[0]).toMatchObject({ canModify: false, visibility: 'PUBLIC', externalAuthorName: 'Ana Cruz' });
    await expect(service.deleteComment('c9', 'ticket-1', 'org-1', 'author')).resolves.toBeUndefined();
  });
});
