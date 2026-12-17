import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { PrismaService } from '../../core/database/prisma.service';
import { MailService } from '../../core/mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TicketDepartmentAccessService } from './access/ticket-department-access.service';
import { TicketActivityService } from './activity/ticket-activity.service';
import { UpdateTicketDTO } from './dto/update-ticket.dto';
import { isPublicToken, trackingUrl } from './external/client-links';
import { TicketClientMailService } from './external/ticket-client-mail.service';
import { TicketsService } from './tickets.service';
import { TicketTrackingLinksService } from './tracking-links/ticket-tracking-links.service';

const mockEnv = { CLIENT_URL: 'https://erp.example.com/' as string | undefined, CLOUDINARY_CLOUD_NAME: 'example', PUBLIC_SUBMIT_DAILY_CAP: 10 };
jest.mock('../../core/config/env.config', () => ({ get env() { return mockEnv; } }));

const ORG = 'org-1';
const ADMIN = 'admin';

describe('client tickets on the staff side', () => {
  const external = {
    id: 'ticket-1', ticketNumber: 123456, title: 'Login fails', teamId: null, createdById: null as string | null, ticketStatusId: 'todo',
    ticketStatus: { category: 'UNSTARTED' }, resolvedAt: null, firstRespondedAt: null, priority: 'MEDIUM', dueDate: null, projectId: null as string | null,
    clientId: 'client-1' as string | null, categoryId: null, appliedTitlePrefix: null, category: null, assignees: [], relatedTickets: [], isArchived: false,
    source: 'EXTERNAL', requesterName: 'Ana Cruz', requesterEmail: 'ana@meralco.com.ph', trackingToken: 'token-1', trackingRevokedAt: null as Date | null,
    organization: { name: 'Geoplan' },
  };
  const prisma = {
    member: { findUnique: jest.fn(), count: jest.fn() }, teamMember: { findMany: jest.fn() },
    client: { findFirst: jest.fn() }, project: { findFirst: jest.fn() }, ticketStatus: { findFirst: jest.fn() },
    tickets: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn(), update: jest.fn(), findUnique: jest.fn(), findUniqueOrThrow: jest.fn() },
    ticketAssignee: { deleteMany: jest.fn(), createMany: jest.fn() },
    slaPolicy: { findMany: jest.fn() }, $transaction: jest.fn(),
  };
  const mail = { sendTicketReceivedEmail: jest.fn(), sendTicketReplyEmail: jest.fn(), sendTicketResolvedEmail: jest.fn() };
  const db = prisma as unknown as PrismaService;
  const access = new TicketDepartmentAccessService(db);
  const clientMail = new TicketClientMailService(db, mail as unknown as MailService);
  const service = new TicketsService(db, { record: jest.fn() } as unknown as TicketActivityService, access, { ticketEvent: jest.fn() } as unknown as NotificationsService, clientMail);
  const trackingLinks = new TicketTrackingLinksService(db, access, clientMail);
  const requester = { source: 'EXTERNAL' as const, requesterName: 'Ana Cruz', requesterEmail: 'ana@meralco.com.ph' };
  const written = (write: jest.Mock) => (write.mock.calls as [[{ data: Record<string, unknown> }]])[0][0].data;

  beforeEach(() => {
    jest.resetAllMocks();
    mockEnv.CLIENT_URL = 'https://erp.example.com/';
    prisma.member.findUnique.mockImplementation(({ where }: { where: { organizationId_userId: { userId: string } } }) => {
      const { userId } = where.organizationId_userId;
      return Promise.resolve({ id: `member-${userId}`, role: userId === ADMIN ? 'admin' : 'member' });
    });
    prisma.teamMember.findMany.mockResolvedValue([]);
    prisma.member.count.mockResolvedValue(1);
    prisma.client.findFirst.mockResolvedValue({ id: 'client-1' });
    prisma.slaPolicy.findMany.mockResolvedValue([]);
    prisma.$transaction.mockImplementation((run: (tx: unknown) => unknown) => run(prisma));
    prisma.tickets.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ ...external, ...data }));
    prisma.tickets.findFirst.mockResolvedValue(external);
    prisma.tickets.findUnique.mockResolvedValue(external);
    prisma.tickets.findUniqueOrThrow.mockResolvedValue(external);
    for (const send of Object.values(mail)) send.mockResolvedValue({ sent: true });
  });

  describe('createTicket', () => {
    it('files a client ticket with a tracking token, emails it, and leaves first response open', async () => {
      const ticket = await service.createTicket({ title: 'Login fails', clientId: 'client-1', assigneeIds: ['m1'], ...requester }, ORG, ADMIN);
      const data = written(prisma.tickets.create);
      expect(data).toMatchObject({ ...requester, client: { connect: { id: 'client-1' } } });
      expect(data.firstRespondedAt).toBeUndefined();
      expect(isPublicToken(data.trackingToken as string)).toBe(true);
      expect(ticket.trackingUrl).toBe(`https://erp.example.com/track/${data.trackingToken as string}`);
      expect(mail.sendTicketReceivedEmail).toHaveBeenCalledWith({
        to: 'ana@meralco.com.ph', requesterName: 'Ana Cruz', organizationName: 'Geoplan', ticketNumber: 123456, title: 'Login fails',
        trackingUrl: 'https://erp.example.com/track/token-1',
      });
    });

    it('does not email when asked not to', async () => {
      await service.createTicket({ title: 'x', clientId: 'client-1', sendTrackingEmail: false, ...requester }, ORG, ADMIN);
      expect(mail.sendTicketReceivedEmail).not.toHaveBeenCalled();
    });

    it('takes the client from the project, and refuses a different one', async () => {
      prisma.project.findFirst.mockResolvedValue({ id: 'p1', isArchived: false, clientId: 'client-2' });
      await service.createTicket({ title: 'x', projectId: 'p1', ...requester }, ORG, ADMIN);
      expect(written(prisma.tickets.create).client).toEqual({ connect: { id: 'client-2' } });
      await expect(service.createTicket({ title: 'x', projectId: 'p1', clientId: 'client-1', ...requester }, ORG, ADMIN)).rejects.toThrow(BadRequestException);
    });

    it('requires a requester and a client', async () => {
      await expect(service.createTicket({ title: 'x', clientId: 'client-1', source: 'EXTERNAL' }, ORG, ADMIN)).rejects.toThrow('name and email');
      await expect(service.createTicket({ title: 'x', ...requester }, ORG, ADMIN)).rejects.toThrow('Choose a client');
      prisma.client.findFirst.mockResolvedValue(null);
      await expect(service.createTicket({ title: 'x', clientId: 'client-x', ...requester }, ORG, ADMIN)).rejects.toThrow(NotFoundException);
      expect(prisma.tickets.create).not.toHaveBeenCalled();
    });

    it('lets a member pick only a client of one of their projects', async () => {
      await service.createTicket({ title: 'x', clientId: 'client-1', ...requester }, ORG, 'ben');
      expect(prisma.client.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'client-1', organizationId: ORG, isArchived: false, projects: { some: { organizationId: ORG, members: { some: { organizationId: ORG, userId: 'ben' } } } } },
      }));
    });

    it('gives an internal ticket no requester, token or email', async () => {
      await service.createTicket({ title: 'x', requesterName: 'Ana', requesterEmail: 'ana@x.com' }, ORG, ADMIN);
      const data = written(prisma.tickets.create);
      for (const field of ['source', 'requesterName', 'requesterEmail', 'trackingToken']) expect(data).not.toHaveProperty(field);
      expect(mail.sendTicketReceivedEmail).not.toHaveBeenCalled();
    });
  });

  it('filters the list and the facets by source', async () => {
    prisma.tickets.findMany.mockResolvedValue([]);
    prisma.tickets.count.mockResolvedValue(0);
    prisma.tickets.groupBy.mockResolvedValue([]);
    await service.getAllTickets({ page: 1, limit: 20, source: 'EXTERNAL' }, ORG, ADMIN);
    await service.getFacets({ source: 'EXTERNAL' }, ORG, ADMIN);
    const filtered = expect.objectContaining({ where: expect.objectContaining({ source: 'EXTERNAL' }) as object }) as object;
    expect(prisma.tickets.findMany).toHaveBeenCalledWith(filtered);
    expect(prisma.tickets.groupBy).toHaveBeenCalledWith(filtered);
  });

  it('hides the tracking URL once the link is revoked', async () => {
    await expect(service.getTicketById('ticket-1', ORG, ADMIN)).resolves.toMatchObject({ trackingUrl: trackingUrl('token-1') });
    prisma.tickets.findFirst.mockResolvedValue({ ...external, trackingRevokedAt: new Date() });
    await expect(service.getTicketById('ticket-1', ORG, ADMIN)).resolves.toMatchObject({ trackingUrl: null });
  });

  describe('updateTicket', () => {
    const complete = () => service.updateTicket('ticket-1', { ticketStatusId: 'done' }, ORG, ADMIN);

    it('emails the client when the ticket becomes completed', async () => {
      prisma.ticketStatus.findFirst.mockResolvedValue({ id: 'done', category: 'COMPLETED' });
      await complete();
      expect(mail.sendTicketResolvedEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ana@meralco.com.ph', reopenWindowDays: 14 }));
    });

    it('sends nothing when it was already completed, is canceled, is internal, or its link is revoked', async () => {
      prisma.ticketStatus.findFirst.mockResolvedValue({ id: 'done', category: 'COMPLETED' });
      prisma.tickets.findFirst.mockResolvedValue({ ...external, ticketStatusId: 'released', ticketStatus: { category: 'COMPLETED' } });
      await complete();
      prisma.tickets.findFirst.mockResolvedValue(external);
      prisma.tickets.findUnique.mockResolvedValue({ ...external, trackingRevokedAt: new Date() });
      await complete();
      prisma.tickets.findUniqueOrThrow.mockResolvedValue({ ...external, source: 'INTERNAL' });
      await complete();
      prisma.tickets.findUniqueOrThrow.mockResolvedValue(external);
      prisma.tickets.findUnique.mockResolvedValue(external);
      prisma.ticketStatus.findFirst.mockResolvedValue({ id: 'done', category: 'CANCELED' });
      await complete();
      expect(mail.sendTicketResolvedEmail).not.toHaveBeenCalled();
    });

    it('does not count an assignment as the first response', async () => {
      await service.updateTicket('ticket-1', { assigneeIds: ['m1'] }, ORG, ADMIN);
      expect(written(prisma.tickets.update)).not.toHaveProperty('firstRespondedAt');
    });

    it('moves to the new project\'s client, and keeps its own client without one', async () => {
      prisma.project.findFirst.mockResolvedValue({ id: 'p1', isArchived: false, clientId: 'client-2' });
      await service.updateTicket('ticket-1', { projectId: 'p1' }, ORG, ADMIN);
      expect(written(prisma.tickets.update)).toMatchObject({ projectId: 'p1', clientId: 'client-2' });
      prisma.tickets.update.mockClear();
      prisma.tickets.findFirst.mockResolvedValue({ ...external, projectId: 'p1', clientId: 'client-2' });
      await service.updateTicket('ticket-1', { projectId: null } as never, ORG, ADMIN);
      expect(written(prisma.tickets.update)).toMatchObject({ projectId: null, clientId: 'client-2' });
    });

    it('does not accept requester or source changes', async () => {
      const errors = await validate(plainToInstance(UpdateTicketDTO, { title: 'x', ...requester, clientId: 'c', sendTrackingEmail: true }), { whitelist: true, forbidNonWhitelisted: true });
      expect(errors.map(({ property }) => property).sort()).toEqual(['clientId', 'requesterEmail', 'requesterName', 'sendTrackingEmail', 'source']);
    });
  });

  describe('tracking link controls', () => {
    beforeEach(() => {
      prisma.tickets.update.mockImplementation(({ data }: { data: object }) => Promise.resolve({ trackingToken: 'token-1', trackingRevokedAt: null, ...data }));
    });

    it('rotates to a new active link', async () => {
      prisma.tickets.findFirst.mockResolvedValue({ ...external, trackingRevokedAt: new Date() });
      const link = await trackingLinks.rotateTrackingLink('ticket-1', ORG, ADMIN);
      expect(isPublicToken(link.trackingToken!)).toBe(true);
      expect(link).toMatchObject({ trackingRevokedAt: null, trackingUrl: trackingUrl(link.trackingToken!) });
    });

    it('revokes the link', async () => {
      await expect(trackingLinks.revokeTrackingLink('ticket-1', ORG, ADMIN)).resolves.toEqual({
        trackingToken: 'token-1', trackingRevokedAt: expect.any(Date) as Date, trackingUrl: null,
      });
    });

    it('resends the email and reports why it could not', async () => {
      await expect(trackingLinks.resendTrackingLink('ticket-1', ORG, ADMIN)).resolves.toEqual({ sent: true });
      mockEnv.CLIENT_URL = undefined;
      await expect(trackingLinks.resendTrackingLink('ticket-1', ORG, ADMIN)).resolves.toEqual({ sent: false, error: 'CLIENT_URL is not configured' });
      prisma.tickets.findFirst.mockResolvedValue({ ...external, trackingRevokedAt: new Date() });
      await expect(trackingLinks.resendTrackingLink('ticket-1', ORG, ADMIN)).rejects.toThrow(BadRequestException);
    });

    it('refuses internal tickets, and members who did not create the ticket', async () => {
      prisma.tickets.findFirst.mockResolvedValue({ ...external, source: 'INTERNAL' });
      await expect(trackingLinks.rotateTrackingLink('ticket-1', ORG, ADMIN)).rejects.toThrow(BadRequestException);
      prisma.tickets.findFirst.mockResolvedValue(external);
      await expect(trackingLinks.revokeTrackingLink('ticket-1', ORG, 'ben')).rejects.toThrow(ForbiddenException);
      expect(prisma.tickets.update).not.toHaveBeenCalled();
    });
  });

  it('turns a mail failure into a result, never an error', async () => {
    mail.sendTicketReplyEmail.mockRejectedValue(new Error('Invented mail failure'));
    await expect(clientMail.sendTicketReply('ticket-1', { authorName: null, body: 'Hi', attachmentCount: 0 })).resolves.toMatchObject({ sent: false });
    expect(mail.sendTicketReplyEmail).toHaveBeenCalledWith(expect.objectContaining({ authorName: 'Geoplan' }));
  });
});
