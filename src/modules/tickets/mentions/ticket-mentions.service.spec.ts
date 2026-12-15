import { BadRequestException, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../../core/database/prisma.service';
import { TicketDepartmentAccessService, TicketDepartmentScope } from '../access/ticket-department-access.service';
import { TicketMentionsService } from './ticket-mentions.service';

type MemberRow = { userId: string; role: string; name: string | null; email: string; teamIds: string[]; assignedTicketIds: string[] };
type Where = Record<string, unknown>;

describe('TicketMentionsService', () => {
  const organizationId = 'org-1';
  const ticket = { id: 'ticket-1', organizationId, createdById: 'creator', teamId: 'team-a' };
  const scope: TicketDepartmentScope = { organizationId, userId: 'author', memberId: 'member-author', role: 'member', isAdmin: false, teamIds: ['team-a'] };

  let members: MemberRow[];
  let ticketFound: boolean;
  const prisma = {
    tickets: { findFirst: jest.fn(() => Promise.resolve(ticketFound ? ticket : null)) },
    member: { findMany: jest.fn(({ where, take }: { where: Where; take?: number }) => Promise.resolve(members.filter((member) => matches(member, where)).slice(0, take).map(toRow))) },
  };
  const access = new TicketDepartmentAccessService(prisma as unknown as PrismaService);
  const service = new TicketMentionsService(prisma as unknown as PrismaService, access);

  // Interprets just the member filters the service builds: org, ids, roles, assignments, teams, and name/email search.
  function matches(member: MemberRow, where: Where): boolean {
    return Object.entries(where).every(([key, value]) => {
      const filter = value as Where;
      switch (key) {
        case 'AND': return (value as Where[]).every((part) => matches(member, part));
        case 'OR': return (value as Where[]).some((part) => matches(member, part));
        case 'organizationId': return value === organizationId;
        case 'userId': return typeof value === 'string' ? value === member.userId : (filter.in as string[]).includes(member.userId);
        case 'role': return (filter.in as string[]).includes(member.role);
        case 'ticketAssignees': return member.assignedTicketIds.includes(((filter.some as Where).ticketId) as string);
        case 'user': {
          const user = filter;
          if ('teamMembers' in user) return member.teamIds.includes(((user.teamMembers as Where).some as Where).teamId as string);
          const field = 'name' in user ? 'name' : 'email';
          const term = String((user[field] as Where).contains).toLowerCase();
          return (member[field] ?? '').toLowerCase().includes(term);
        }
        default: throw new Error(`Unexpected filter ${key}`);
      }
    });
  }

  function toRow(member: MemberRow) {
    return { id: `member-${member.userId}`, userId: member.userId, user: { id: member.userId, name: member.name, email: member.email, image: null } };
  }

  const person = (userId: string, overrides: Partial<MemberRow> = {}): MemberRow => ({
    userId, role: 'member', name: userId.replace(/^\w/, (c) => c.toUpperCase()), email: `${userId}@example.test`, teamIds: [], assignedTicketIds: [], ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    ticketFound = true;
    members = [
      person('author', { teamIds: ['team-a'] }),
      person('teammate', { name: 'Chester Luke Maligaso', teamIds: ['team-a'] }),
      person('admin', { role: 'admin' }),
      person('creator'),
      person('assignee', { assignedTicketIds: ['ticket-1'] }),
      person('outsider', { teamIds: ['team-b'] }),
    ];
  });

  describe('resolve', () => {
    it('accepts members who can open the ticket and refreshes their labels', async () => {
      const result = await service.resolve(prisma as never, scope, ticket.id,
        'noiceee @[Chester](teammate) can you check? @[x](admin) @[y](creator) @[z](assignee)', ['teammate', 'admin', 'creator', 'assignee']);
      expect(result.body).toBe('noiceee @[Chester Luke Maligaso](teammate) can you check? @[Admin](admin) @[Creator](creator) @[Assignee](assignee)');
      expect(result.userIds).toEqual(['teammate', 'admin', 'creator', 'assignee']);
      expect(result.viewerIds).toEqual(['teammate', 'admin', 'creator', 'assignee']);
    });

    it('skips all lookups for a comment without mentions', async () => {
      await expect(service.resolve(prisma as never, scope, ticket.id, 'No mentions here', undefined)).resolves.toEqual({ body: 'No mentions here', userIds: [], viewerIds: [] });
      expect(prisma.member.findMany).not.toHaveBeenCalled();
    });

    it('derives mentions from the body when mentionUserIds is not sent', async () => {
      const result = await service.resolve(prisma as never, scope, ticket.id, 'hi @[T](teammate)', undefined);
      expect(result.userIds).toEqual(['teammate']);
    });

    it('rejects mentionUserIds that do not match the body', async () => {
      await expect(service.resolve(prisma as never, scope, ticket.id, 'hi @[T](teammate)', ['admin'])).rejects.toThrow(BadRequestException);
      await expect(service.resolve(prisma as never, scope, ticket.id, 'hi', ['teammate'])).rejects.toThrow('don\'t match the comment text');
    });

    it('rejects people who are not in the organization', async () => {
      await expect(service.resolve(prisma as never, scope, ticket.id, 'hi @[Ghost](ghost-user)', ['ghost-user']))
        .rejects.toThrow('One mentioned person isn\'t in this organization');
    });

    it('rejects members who cannot open the ticket, by name', async () => {
      await expect(service.resolve(prisma as never, scope, ticket.id, 'hi @[O](outsider)', ['outsider']))
        .rejects.toThrow('Outsider can\'t open this ticket');
    });

    it('rejects more than 20 mentions', async () => {
      const many = Array.from({ length: 21 }, (_, index) => `@[P${index}](p-${index})`).join(' ');
      await expect(service.resolve(prisma as never, scope, ticket.id, many, undefined)).rejects.toThrow('at most 20 people');
    });

    it('keeps mentions the comment already had, even after that person left or lost access', async () => {
      const result = await service.resolve(prisma as never, scope, ticket.id,
        'edited @[Gone](ghost-user) @[O](outsider) @[T](teammate)', undefined, new Set(['ghost-user', 'outsider']));
      expect(result.body).toBe('edited @[Gone](ghost-user) @[Outsider](outsider) @[Chester Luke Maligaso](teammate)');
      expect(result.userIds).toEqual(['ghost-user', 'outsider', 'teammate']);
      expect(result.viewerIds).toEqual(['teammate']);
    });

    it('allows mentioning yourself (the notification layer skips self-notifications)', async () => {
      const result = await service.resolve(prisma as never, scope, ticket.id, 'note to self @[me](author)', ['author']);
      expect(result.viewerIds).toEqual(['author']);
    });

    it('rejects a body that grows past the limit once labels are refreshed', async () => {
      members.push(person('long', { name: 'L'.repeat(100), teamIds: ['team-a'] }));
      const body = `${'x'.repeat(4980)} @[L](long)`;
      await expect(service.resolve(prisma as never, scope, ticket.id, body, undefined)).rejects.toThrow('Shorten it to 5000');
    });

    it('404s on a ticket the author cannot see', async () => {
      ticketFound = false;
      await expect(service.resolve(prisma as never, scope, ticket.id, 'hi @[T](teammate)', undefined)).rejects.toThrow(NotFoundException);
    });
  });

  describe('candidates', () => {
    beforeEach(() => {
      jest.spyOn(access, 'resolve').mockResolvedValue(scope);
    });

    it('lists only members who can open the ticket, sorted by name, limited', async () => {
      const result = await service.candidates(ticket.id, organizationId, 'author', { limit: 8 });
      expect(result.map((candidate) => candidate.userId).sort()).toEqual(['admin', 'assignee', 'author', 'creator', 'teammate']);
      expect(prisma.member.findMany).toHaveBeenCalledWith(expect.objectContaining({
        take: 8,
        orderBy: [{ user: { name: { sort: 'asc', nulls: 'last' } } }, { id: 'asc' }],
      }));
    });

    it('filters by name or email, every word matching', async () => {
      const result = await service.candidates(ticket.id, organizationId, 'author', { search: 'chester maligaso', limit: 8 });
      expect(result).toEqual([{ memberId: 'member-teammate', userId: 'teammate', name: 'Chester Luke Maligaso', email: 'teammate@example.test', image: null }]);
    });

    it('404s for a ticket outside the caller\'s access', async () => {
      ticketFound = false;
      await expect(service.candidates(ticket.id, organizationId, 'author', { limit: 8 })).rejects.toThrow(NotFoundException);
    });
  });
});
