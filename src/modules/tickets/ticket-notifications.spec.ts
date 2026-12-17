import { PrismaService } from '../../core/database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TicketDepartmentAccessService } from './access/ticket-department-access.service';
import { TicketActivityService } from './activity/ticket-activity.service';
import { TicketClientMailService } from './external/ticket-client-mail.service';
import { TicketCommentsService } from './comments/ticket-comments.service';
import { TicketMentionsService } from './mentions/ticket-mentions.service';
import { TicketsService } from './tickets.service';

describe('Ticket notifications after commit', () => {
  const ticket = { id: 'example-ticket', title: 'Example ticket', priority: 'MEDIUM', ticketStatusId: 'example-old-status', projectId: null, teamId: null, resolvedAt: null, firstRespondedAt: null, dueDate: null, assignees: [{ memberId: 'example-old-member' }], relatedTickets: [] };
  const prisma = {
    tickets: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn(), findUniqueOrThrow: jest.fn() },
    member: { count: jest.fn() }, ticketStatus: { findFirst: jest.fn() },
    ticketAssignee: { createMany: jest.fn(), deleteMany: jest.fn() },
    ticketComment: { create: jest.fn() }, slaPolicy: { findMany: jest.fn() }, $transaction: jest.fn(),
  };
  const scope = { organizationId: 'example-org', userId: 'example-actor', memberId: 'example-member', isAdmin: true };
  const access = { resolve: jest.fn(), assertTeam: jest.fn(), assertTicket: jest.fn(), where: jest.fn(), detailInclude: jest.fn() };
  const activity = { record: jest.fn() }; const notifications = { ticketEvent: jest.fn(), ticketMention: jest.fn() };
  const mentions = { resolve: jest.fn() };
  const clientMail = { sendTicketReceived: jest.fn(), sendTicketReply: jest.fn(), sendTicketResolved: jest.fn() } as unknown as TicketClientMailService;
  let service: TicketsService; let comments: TicketCommentsService; let transactionOpen: boolean;
  beforeEach(() => {
    jest.resetAllMocks(); transactionOpen = false;
    prisma.$transaction.mockImplementation(async (run: (tx: unknown) => Promise<unknown>) => { transactionOpen = true; try { return await run(prisma); } finally { transactionOpen = false; } });
    prisma.tickets.create.mockResolvedValue(ticket); prisma.tickets.findFirst.mockResolvedValue(ticket); prisma.tickets.update.mockResolvedValue(ticket); prisma.tickets.findUniqueOrThrow.mockResolvedValue(ticket);
    prisma.member.count.mockImplementation(({ where }: { where: { id: { in: string[] } } }) => Promise.resolve(where.id.in.length)); prisma.ticketStatus.findFirst.mockResolvedValue({ id: 'example-new-status', category: 'STARTED' }); prisma.slaPolicy.findMany.mockResolvedValue([]);
    prisma.ticketComment.create.mockImplementation(({ data }: { data: { body: string } }) => Promise.resolve({ id: 'example-comment', body: data.body }));
    access.resolve.mockResolvedValue(scope); access.where.mockImplementation((_scope: unknown, filter: object = {}) => ({ organizationId: scope.organizationId, ...filter })); access.detailInclude.mockReturnValue({});
    notifications.ticketEvent.mockImplementation(() => { expect(transactionOpen).toBe(false); return Promise.resolve(); });
    notifications.ticketMention.mockImplementation(() => { expect(transactionOpen).toBe(false); return Promise.resolve(); });
    mentions.resolve.mockImplementation((_tx: unknown, _scope: unknown, _ticketId: string, body: string) => Promise.resolve({ body, userIds: [], viewerIds: [] }));
    service = new TicketsService(prisma as unknown as PrismaService, activity as unknown as TicketActivityService, access as unknown as TicketDepartmentAccessService, notifications as unknown as NotificationsService, clientMail);
    comments = new TicketCommentsService(prisma as unknown as PrismaService, activity as unknown as TicketActivityService, access as unknown as TicketDepartmentAccessService, notifications as unknown as NotificationsService, mentions as unknown as TicketMentionsService, clientMail);
  });
  it('notifies new assignees after ticket creation commits', async () => {
    await service.createTicket({ title: 'Example ticket', assigneeIds: ['example-new-member'] }, scope.organizationId, scope.userId);
    expect(notifications.ticketEvent).toHaveBeenCalledWith(ticket.id, scope.organizationId, scope.userId, 'ticket_assigned', ['example-new-member']);
  });
  it('notifies only added assignees and a changed status after update commits', async () => {
    await service.updateTicket(ticket.id, { assigneeIds: ['example-old-member', 'example-new-member'], ticketStatusId: 'example-new-status' }, scope.organizationId, scope.userId);
    expect(notifications.ticketEvent).toHaveBeenCalledWith(ticket.id, scope.organizationId, scope.userId, 'ticket_assigned', ['example-new-member']);
    expect(notifications.ticketEvent).toHaveBeenCalledWith(ticket.id, scope.organizationId, scope.userId, 'ticket_status_changed');
  });
  it('does not notify unchanged assignments or status', async () => {
    await service.updateTicket(ticket.id, { assigneeIds: ['example-old-member'], ticketStatusId: ticket.ticketStatusId }, scope.organizationId, scope.userId);
    expect(notifications.ticketEvent).not.toHaveBeenCalled();
  });
  it('notifies after a comment commits', async () => {
    await comments.addComment(ticket.id, scope.organizationId, scope.userId, { body: 'Invented comment' });
    expect(notifications.ticketEvent).toHaveBeenCalledWith(ticket.id, scope.organizationId, scope.userId, 'ticket_comment', undefined, []);
    expect(notifications.ticketMention).not.toHaveBeenCalled();
  });
  it('notifies mentioned people after the comment commits and leaves them out of the generic comment notice', async () => {
    mentions.resolve.mockResolvedValue({ body: 'Hi @[Example Mentioned](example-mentioned)', userIds: ['example-mentioned'], viewerIds: ['example-mentioned'] });
    await comments.addComment(ticket.id, scope.organizationId, scope.userId, { body: 'Hi @[Old label](example-mentioned)', mentionUserIds: ['example-mentioned'] });
    expect(notifications.ticketMention).toHaveBeenCalledWith(ticket.id, scope.organizationId, scope.userId, ['example-mentioned'], 'Hi @Example Mentioned');
    expect(notifications.ticketEvent).toHaveBeenCalledWith(ticket.id, scope.organizationId, scope.userId, 'ticket_comment', undefined, ['example-mentioned']);
  });
  it('keeps a comment successful when the mention notification fails', async () => {
    mentions.resolve.mockResolvedValue({ body: 'Hi @[Example](example-mentioned)', userIds: ['example-mentioned'], viewerIds: ['example-mentioned'] });
    notifications.ticketMention.mockRejectedValue(new Error('Invented delivery failure'));
    await expect(comments.addComment(ticket.id, scope.organizationId, scope.userId, { body: 'Hi @[Example](example-mentioned)' })).resolves.toBeDefined();
  });
  it('keeps successful actions successful when notification creation or emit fails', async () => {
    notifications.ticketEvent.mockRejectedValue(new Error('Invented delivery failure'));
    await expect(service.createTicket({ title: 'Example ticket' }, scope.organizationId, scope.userId)).resolves.toBeDefined();
    await expect(service.updateTicket(ticket.id, { ticketStatusId: 'example-new-status' }, scope.organizationId, scope.userId)).resolves.toBeDefined();
    await expect(comments.addComment(ticket.id, scope.organizationId, scope.userId, { body: 'Invented comment' })).resolves.toBeDefined();
  });
  it('never notifies when the business transaction rolls back', async () => {
    prisma.tickets.update.mockRejectedValue(new Error('Invented transaction failure'));
    await expect(service.updateTicket(ticket.id, { ticketStatusId: 'example-new-status' }, scope.organizationId, scope.userId)).rejects.toThrow('Invented transaction failure');
    expect(notifications.ticketEvent).not.toHaveBeenCalled();
  });
});
