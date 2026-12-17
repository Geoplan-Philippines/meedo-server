import 'reflect-metadata';
import { HttpStatus, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { env } from '../../../core/config/env.config';
import { PrismaService } from '../../../core/database/prisma.service';
import { CloudinaryService } from '../../../shared/cloudinary/cloudinary.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { TicketActivityService } from '../activity/ticket-activity.service';
import { generatePublicToken, isPublicToken, trackingUrl } from '../external/client-links';
import { TicketClientMailService } from '../external/ticket-client-mail.service';
import { SubmitSupportTicketDTO } from './dto/submit-support-ticket.dto';
import { PublicSupportController } from './public-support.controller';
import { PublicSupportService } from './public-support.service';
import { PublicTrackingController } from './public-tracking.controller';

const ORG = 'org-1';
const token = generatePublicToken();

describe('PublicSupportService', () => {
  const project = { id: 'p1', displayName: 'RTLS', quoteSubject: null, workOrderNumber: 'WO-1', clientId: 'client-1', isArchived: false, isClosed: false };
  const link = {
    id: 'link-1', organizationId: ORG, clientId: 'client-1', projectId: null as string | null, defaultTeamId: 'team-1' as string | null,
    defaultStatus: null as object | null, label: 'Meralco support', allowedEmailDomains: [] as string[],
    organization: { name: 'Geoplan', logo: null }, client: { customerName: 'Meralco', displayName: null }, project: null as typeof project | null,
  };
  const body = { requesterName: 'Ana Cruz', requesterEmail: 'ana@meralco.com.ph', title: 'Login fails', description: 'It fails.' };
  const prisma = {
    clientIntakeLink: { findFirst: jest.fn() },
    publicSubmitCounter: { upsert: jest.fn() },
    project: { findFirst: jest.fn(), findMany: jest.fn() },
    ticketCategory: { findFirst: jest.fn(), findMany: jest.fn() },
    ticketStatus: { findMany: jest.fn() },
    tickets: { create: jest.fn() },
    $transaction: jest.fn(),
  };
  const activity = { record: jest.fn() };
  const notifications = { externalTicketEvent: jest.fn() };
  const clientMail = { sendTicketReceived: jest.fn() };
  const cloudinary = { uploadFile: jest.fn() };
  const service = new PublicSupportService(
    prisma as unknown as PrismaService,
    activity as unknown as TicketActivityService,
    notifications as unknown as NotificationsService,
    clientMail as unknown as TicketClientMailService,
    cloudinary as unknown as CloudinaryService,
  );
  const created = () => (prisma.tickets.create.mock.calls as [[{ data: Record<string, unknown> }]])[0][0].data;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.clientIntakeLink.findFirst.mockResolvedValue(link);
    prisma.publicSubmitCounter.upsert.mockResolvedValue({ count: 1 });
    prisma.project.findMany.mockResolvedValue([project]);
    prisma.ticketCategory.findMany.mockResolvedValue([]);
    prisma.ticketStatus.findMany.mockResolvedValue([
      { id: 'progress', name: 'In Progress', category: 'STARTED' },
      { id: 'triage', name: 'Triage', category: 'UNSTARTED' },
      { id: 'todo', name: 'Todo', category: 'UNSTARTED' },
    ]);
    prisma.$transaction.mockImplementation((run: (tx: unknown) => unknown) => run(prisma));
    prisma.tickets.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: 'ticket-1', ...data }));
    clientMail.sendTicketReceived.mockResolvedValue({ sent: true });
  });

  it('is anonymous, like the tracking page', () => {
    for (const controller of [PublicSupportController, PublicTrackingController]) {
      expect(Reflect.getMetadata('allowAnonymous', controller)).toBe(true);
    }
  });

  describe('support page', () => {
    it('returns only safe metadata and never the allowed domains', async () => {
      prisma.clientIntakeLink.findFirst.mockResolvedValue({ ...link, allowedEmailDomains: ['meralco.com.ph'] });
      prisma.ticketCategory.findMany.mockResolvedValue([{ id: 'c1', name: 'Bug', description: null }]);
      expect(await service.getSupportPage(token)).toEqual({
        organization: { name: 'Geoplan', logo: null },
        client: { name: 'Meralco' },
        label: 'Meralco support',
        lockedProject: null,
        projects: [{ id: 'p1', name: 'RTLS', workOrderNumber: 'WO-1' }],
        categories: [{ id: 'c1', name: 'Bug', description: null }],
        hasDomainRestriction: true,
      });
      expect(prisma.project.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { organizationId: ORG, clientId: 'client-1', isArchived: false, isClosed: false },
      }));
    });

    it('shows only the locked project on a project link', async () => {
      prisma.clientIntakeLink.findFirst.mockResolvedValue({ ...link, projectId: 'p1', project });
      const page = await service.getSupportPage(token);
      expect(page.lockedProject).toEqual({ id: 'p1', name: 'RTLS', workOrderNumber: 'WO-1' });
      expect(page.projects).toEqual([page.lockedProject]);
      expect(prisma.project.findMany).not.toHaveBeenCalled();
    });

    it('requires an enabled link, an active organization and an active client', async () => {
      await service.getSupportPage(token);
      expect(prisma.clientIntakeLink.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: { token, isEnabled: true, organization: { status: 'ACTIVE' }, client: { isArchived: false } },
      }));
      prisma.clientIntakeLink.findFirst.mockResolvedValue(null);
      await expect(service.getSupportPage(token)).rejects.toThrow(NotFoundException);
    });

    it.each([{ isArchived: true }, { isClosed: true }, { clientId: 'client-2' }])('is a 404 when the locked project has %p', async (change) => {
      prisma.clientIntakeLink.findFirst.mockResolvedValue({ ...link, projectId: 'p1', project: { ...project, ...change } });
      await expect(service.getSupportPage(token)).rejects.toThrow(NotFoundException);
    });

    it('never queries a malformed token', async () => {
      await expect(service.getSupportPage('short')).rejects.toThrow(NotFoundException);
      expect(prisma.clientIntakeLink.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('submit', () => {
    it('files an EXTERNAL ticket with the link\'s client and team, then tells staff and the client', async () => {
      const result = await service.submitSupportTicket(token, body);
      const data = created();
      expect(data).toMatchObject({
        source: 'EXTERNAL', priority: 'MEDIUM', organizationId: ORG, clientId: 'client-1', projectId: null, teamId: 'team-1',
        ticketStatusId: 'todo', categoryId: null, title: 'Login fails', appliedTitlePrefix: null, description: 'It fails.',
        requesterName: 'Ana Cruz', requesterEmail: 'ana@meralco.com.ph', createdById: null,
      });
      expect(isPublicToken(data.trackingToken as string)).toBe(true);
      expect(data.trackingToken).not.toBe(token);
      expect(activity.record).toHaveBeenCalledWith(prisma, expect.objectContaining({ type: 'CREATED', actorMemberId: null }));
      expect(notifications.externalTicketEvent).toHaveBeenCalledWith('ticket-1', ORG, 'external_ticket_created');
      expect(result).toEqual({
        ticketNumber: data.ticketNumber, title: 'Login fails', trackingToken: data.trackingToken,
        trackingUrl: trackingUrl(data.trackingToken as string), emailSent: true,
      });
    });

    it('still succeeds when the email and the notification fail', async () => {
      clientMail.sendTicketReceived.mockResolvedValue({ sent: false, error: 'Resend is not configured' });
      notifications.externalTicketEvent.mockRejectedValue(new Error('Invented delivery failure'));
      await expect(service.submitSupportTicket(token, body)).resolves.toMatchObject({ emailSent: false });
    });

    it('accepts only allowed email domains', async () => {
      prisma.clientIntakeLink.findFirst.mockResolvedValue({ ...link, allowedEmailDomains: ['meralco.com.ph'] });
      await expect(service.submitSupportTicket(token, { ...body, requesterEmail: 'ana@gmail.com' }))
        .rejects.toThrow('Please use an authorized company email address for this support link.');
      expect(prisma.tickets.create).not.toHaveBeenCalled();
      await expect(service.submitSupportTicket(token, { ...body, requesterEmail: 'Ana@MERALCO.com.ph' })).resolves.toBeDefined();
    });

    it('discards a filled honeypot with a normal-looking answer', async () => {
      const result = await service.submitSupportTicket(token, { ...body, website: 'https://spam.example' });
      expect(result).toEqual({
        ticketNumber: expect.any(Number) as number, title: 'Login fails', trackingToken: expect.any(String) as string,
        trackingUrl: expect.stringContaining('/track/') as string, emailSent: false,
      });
      expect(prisma.publicSubmitCounter.upsert).not.toHaveBeenCalled();
      expect(prisma.tickets.create).not.toHaveBeenCalled();
      expect(clientMail.sendTicketReceived).not.toHaveBeenCalled();
      expect(notifications.externalTicketEvent).not.toHaveBeenCalled();
    });

    it('stops at the daily cap', async () => {
      prisma.publicSubmitCounter.upsert.mockResolvedValue({ count: env.PUBLIC_SUBMIT_DAILY_CAP + 1 });
      const error = await service.submitSupportTicket(token, body).catch((caught: unknown) => caught) as { getStatus(): number };
      expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(prisma.tickets.create).not.toHaveBeenCalled();
    });

    it('keeps a locked project whatever the form sends', async () => {
      prisma.clientIntakeLink.findFirst.mockResolvedValue({ ...link, projectId: 'p1', project });
      await service.submitSupportTicket(token, { ...body, projectId: 'p-other' });
      expect(created().projectId).toBe('p1');
      expect(prisma.project.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a project of another client and an unknown category', async () => {
      prisma.project.findFirst.mockResolvedValue(null);
      await expect(service.submitSupportTicket(token, { ...body, projectId: 'p-other' })).rejects.toThrow('Choose one from the list');
      expect(prisma.project.findFirst).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'p-other', organizationId: ORG, clientId: 'client-1', isArchived: false, isClosed: false },
      }));
      prisma.ticketCategory.findFirst.mockResolvedValue(null);
      await expect(service.submitSupportTicket(token, { ...body, categoryId: 'c-other' })).rejects.toThrow('Choose one from the list');
    });

    it('puts the category prefix on the title and the files in the description', async () => {
      prisma.ticketCategory.findFirst.mockResolvedValue({ id: 'c1', titlePrefix: 'BUG' });
      prisma.ticketCategory.findMany.mockResolvedValue([{ titlePrefix: 'BUG' }]);
      const url = `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/image/upload/v1/meedo-v3/external-ticket-attachments/${ORG}/a.png`;
      await service.submitSupportTicket(token, { ...body, categoryId: 'c1', attachments: [{ url, name: 'a.png', mimeType: 'image/png', bytes: 1, resourceType: 'image' }] });
      expect(created()).toMatchObject({ title: '[BUG] Login fails', appliedTitlePrefix: 'BUG', categoryId: 'c1', description: `It fails.\n\n![a.png](${url})` });
    });

    it('uses the link\'s status only while it is active and open', async () => {
      prisma.clientIntakeLink.findFirst.mockResolvedValue({ ...link, defaultStatus: { id: 'triage', isArchived: false, category: 'UNSTARTED' } });
      await service.submitSupportTicket(token, body);
      expect(created().ticketStatusId).toBe('triage');
      prisma.tickets.create.mockClear();
      prisma.clientIntakeLink.findFirst.mockResolvedValue({ ...link, defaultStatus: { id: 'triage', isArchived: true, category: 'UNSTARTED' } });
      await service.submitSupportTicket(token, body);
      expect(created().ticketStatusId).toBe('todo');
    });
  });

  it('checks the link before storing an upload in the organization\'s own folder', async () => {
    const file = { originalname: 'a.png', mimetype: 'image/png', size: 5 } as Express.Multer.File;
    cloudinary.uploadFile.mockResolvedValue({ secure_url: 'https://x/a.png', bytes: 4, resource_type: 'image' });
    await expect(service.uploadSupportAttachment(token, file)).resolves.toEqual({
      url: 'https://x/a.png', name: 'a.png', mimeType: 'image/png', bytes: 4, resourceType: 'image',
    });
    expect(cloudinary.uploadFile).toHaveBeenCalledWith(file, `meedo-v3/external-ticket-attachments/${ORG}`);
    cloudinary.uploadFile.mockClear();
    prisma.clientIntakeLink.findFirst.mockResolvedValue(null);
    await expect(service.uploadSupportAttachment(token, file)).rejects.toThrow(NotFoundException);
    expect(cloudinary.uploadFile).not.toHaveBeenCalled();
  });
});

describe('SubmitSupportTicketDTO', () => {
  const valid = { requesterName: ' Ana\nCruz ', requesterEmail: ' Ana@Meralco.com.ph ', title: ' Login fails ', description: ' It fails. ' };
  const errors = async (body: object) => (await validate(plainToInstance(SubmitSupportTicketDTO, body))).map(({ property }) => property);

  it('trims and normalizes text', async () => {
    expect(await errors(valid)).toEqual([]);
    expect(plainToInstance(SubmitSupportTicketDTO, valid)).toMatchObject({
      requesterName: 'Ana Cruz', requesterEmail: 'ana@meralco.com.ph', title: 'Login fails', description: 'It fails.',
    });
  });

  it.each([
    ['requesterName', '  '], ['requesterName', 'x'.repeat(151)], ['requesterEmail', 'nope'], ['title', ' '],
    ['title', 'x'.repeat(201)], ['description', ''], ['projectId', 'nope'],
    ['attachments', Array.from({ length: 6 }, () => ({ url: 'https://x.com/a.png', name: 'a', mimeType: 'image/png', bytes: 1, resourceType: 'image' }))],
  ])('rejects a bad %s', async (property, value) => {
    expect(await errors({ ...valid, [property]: value })).toEqual([property]);
  });
});
