import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TeamsService } from './teams.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { UpdateTeamDTO } from './dto/update-team.dto';
import { UpdateTeamHierarchyDTO } from './dto/update-team-hierarchy.dto';
import { UpdateTeamMemberDTO } from './dto/update-team-member.dto';

/** Mirrors TEAM_MEMBER_SELECT in teams.service.ts (the const isn't exported). */
const TEAM_MEMBER_SELECT = {
  id: true,
  teamId: true,
  userId: true,
  isLead: true,
  createdAt: true,
  user: { select: { id: true, name: true, email: true, image: true } },
};

const mockMember = {
  id: 'team-member-1',
  teamId: 'team-1',
  userId: 'user-1',
  isLead: false,
  createdAt: new Date(),
  user: { id: 'user-1', name: 'Ada', email: 'ada@geo.dev', image: null },
};

const mockTeamRecord = {
  id: 'team-1',
  name: 'Engineering',
  organizationId: 'org-geo',
  parentTeamId: null,
  parentTeam: null,
  description: 'Builds software',
  welcomeMessage: 'Welcome aboard!',
  sortOrder: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
  teamMembers: [
    {
      userId: 'user-1',
      user: { name: 'Ada', email: 'ada@geo.dev', image: null },
    },
  ],
  _count: { teamMembers: 3 },
};

const ADMIN_USER_ID = 'admin-user';

const mockPrismaService = {
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
  team: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
  member: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
  },
  teamMember: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  },
};

describe('TeamsService', () => {
  let service: TeamsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeamsService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<TeamsService>(TeamsService);
    jest.resetAllMocks();
    // Every write checks the caller's role first; these tests act as an organization admin.
    mockPrismaService.member.findUnique.mockResolvedValue({ id: 'admin-member', role: 'admin' });
    mockPrismaService.member.findMany.mockResolvedValue([]);
  });

  describe('listTeamMembers', () => {
    it('rejects a team that does not belong to the organization', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue(null);

      await expect(service.listTeamMembers('team-1', 'org-geo')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrismaService.teamMember.findMany).not.toHaveBeenCalled();
    });

    it('scopes the team lookup to the organization', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue({ id: 'team-1' });
      mockPrismaService.teamMember.findMany.mockResolvedValue([mockMember]);
      mockPrismaService.member.findMany.mockResolvedValue([{ userId: 'user-1', jobTitle: 'GIS Engineer' }]);

      await service.listTeamMembers('team-1', 'org-geo');

      expect(mockPrismaService.team.findFirst).toHaveBeenCalledWith({
        where: { id: 'team-1', organizationId: 'org-geo' },
        select: { id: true },
      });
    });

    it('returns members ordered by createdAt with isLead and jobTitle', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue({ id: 'team-1' });
      mockPrismaService.teamMember.findMany.mockResolvedValue([mockMember]);
      mockPrismaService.member.findMany.mockResolvedValue([{ userId: 'user-1', jobTitle: 'GIS Engineer' }]);

      const result = await service.listTeamMembers('team-1', 'org-geo');

      expect(mockPrismaService.teamMember.findMany).toHaveBeenCalledWith({
        where: { teamId: 'team-1' },
        orderBy: { createdAt: 'asc' },
        select: TEAM_MEMBER_SELECT,
      });
      expect(mockPrismaService.member.findMany).toHaveBeenCalledWith({
        where: { organizationId: 'org-geo', userId: { in: ['user-1'] } },
        select: { userId: true, jobTitle: true },
      });
      expect(result).toEqual([{ ...mockMember, jobTitle: 'GIS Engineer' }]);
    });

    it('returns null jobTitle when member has no jobTitle set', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue({ id: 'team-1' });
      mockPrismaService.teamMember.findMany.mockResolvedValue([mockMember]);
      mockPrismaService.member.findMany.mockResolvedValue([{ userId: 'user-1', jobTitle: null }]);

      const result = await service.listTeamMembers('team-1', 'org-geo');

      expect(result).toEqual([{ ...mockMember, jobTitle: null }]);
    });

    it('returns an empty roster for a team with no members without querying members', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue({ id: 'team-1' });
      mockPrismaService.teamMember.findMany.mockResolvedValue([]);

      const result = await service.listTeamMembers('team-1', 'org-geo');

      expect(result).toEqual([]);
      expect(mockPrismaService.member.findMany).not.toHaveBeenCalled();
    });
  });

  describe('updateTeam', () => {
    it('updates team metadata, parent, and sortOrder and returns TeamListRow', async () => {
      mockPrismaService.team.findFirst
        .mockResolvedValueOnce({ id: 'team-1' }) // assertTeamInOrg
        .mockResolvedValueOnce({ id: 'parent-1', parentTeamId: null }); // assertValidParentTeam
      mockPrismaService.team.update.mockResolvedValue({
        ...mockTeamRecord,
        parentTeamId: 'parent-1',
        parentTeam: { id: 'parent-1', name: 'Operations' },
      });

      const result = await service.updateTeam(
        'team-1',
        {
          name: '  Engineering  ',
          parentTeamId: 'parent-1',
          description: '  Builds software  ',
          welcomeMessage: '  Welcome aboard!  ',
          sortOrder: 1,
        },
        'org-geo',
        ADMIN_USER_ID,
      );

      expect(mockPrismaService.team.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'team-1' },
          data: {
            name: 'Engineering',
            parentTeamId: 'parent-1',
            description: 'Builds software',
            welcomeMessage: 'Welcome aboard!',
            sortOrder: 1,
          },
        }),
      );
      expect(result).toMatchObject({
        id: 'team-1',
        name: 'Engineering',
        parentTeamId: 'parent-1',
        parentTeam: { id: 'parent-1', name: 'Operations' },
        memberCount: 3,
        leads: [{ userId: 'user-1', name: 'Ada', email: 'ada@geo.dev', image: null }],
      });
    });

    it('allows clearing parentTeamId, description, and welcomeMessage with null/empty string', async () => {
      mockPrismaService.team.findFirst.mockResolvedValueOnce({ id: 'team-1' });
      mockPrismaService.team.update.mockResolvedValue({
        ...mockTeamRecord,
        parentTeamId: null,
        parentTeam: null,
        description: null,
        welcomeMessage: null,
      });

      await service.updateTeam(
        'team-1',
        { parentTeamId: null, description: '   ', welcomeMessage: null },
        'org-geo',
        ADMIN_USER_ID,
      );

      expect(mockPrismaService.team.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            parentTeamId: null,
            description: null,
            welcomeMessage: null,
          },
        }),
      );
    });

    it('rejects non-admin callers', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'member-1', role: 'member' });

      await expect(
        service.updateTeam('team-1', { name: 'New' }, 'org-geo', 'regular-user'),
      ).rejects.toThrow(ForbiddenException);
      expect(mockPrismaService.team.update).not.toHaveBeenCalled();
    });

    it('rejects setting a team as its own parent', async () => {
      mockPrismaService.team.findFirst.mockResolvedValueOnce({ id: 'team-1' });

      await expect(
        service.updateTeam('team-1', { parentTeamId: 'team-1' }, 'org-geo', ADMIN_USER_ID),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrismaService.team.update).not.toHaveBeenCalled();
    });

    it('rejects a parent team outside the organization', async () => {
      mockPrismaService.team.findFirst
        .mockResolvedValueOnce({ id: 'team-1' })
        .mockResolvedValueOnce(null);

      await expect(
        service.updateTeam('team-1', { parentTeamId: 'foreign-team' }, 'org-geo', ADMIN_USER_ID),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrismaService.team.update).not.toHaveBeenCalled();
    });

    it('rejects setting a descendant department as the parent (multi-hop cycle)', async () => {
      mockPrismaService.team.findFirst
        .mockResolvedValueOnce({ id: 'team-a' }) // assertTeamInOrg
        .mockResolvedValueOnce({ id: 'team-c', parentTeamId: 'team-b' }) // C -> B
        .mockResolvedValueOnce({ id: 'team-b', parentTeamId: 'team-a' }); // B -> A (cycle!)

      await expect(
        service.updateTeam('team-a', { parentTeamId: 'team-c' }, 'org-geo', ADMIN_USER_ID),
      ).rejects.toThrow(new BadRequestException('Cannot set a descendant department as the parent.'));
      expect(mockPrismaService.team.update).not.toHaveBeenCalled();
    });

    it('throws ConflictException on duplicate team name (P2002)', async () => {
      mockPrismaService.team.findFirst.mockResolvedValueOnce({ id: 'team-1' });
      mockPrismaService.team.update.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(
        service.updateTeam('team-1', { name: 'Ops' }, 'org-geo', ADMIN_USER_ID),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('updateHierarchy', () => {
    const teams = [
      { id: 'ops', name: 'Operations', parentTeamId: null },
      { id: 'av', name: 'Audio Visual', parentTeamId: 'ops' },
      { id: 'gis', name: 'GIS', parentTeamId: 'av' },
    ];
    const move = (teamId: string, parentTeamId: string | null) => ({ teamId, parentTeamId });

    beforeEach(() => {
      mockPrismaService.$transaction.mockImplementation((work: (tx: typeof mockPrismaService) => unknown) =>
        work(mockPrismaService),
      );
      mockPrismaService.team.findMany.mockResolvedValue(teams);
    });

    it('saves every move, locked and scoped to the organization', async () => {
      await expect(
        service.updateHierarchy([move('gis', 'ops'), move('av', null)], 'org-geo', ADMIN_USER_ID),
      ).resolves.toEqual({ updated: 2 });

      expect(mockPrismaService.$queryRaw).toHaveBeenCalledTimes(1);
      expect(mockPrismaService.team.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { organizationId: 'org-geo' } }),
      );
      expect(mockPrismaService.team.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'gis' }, data: { parentTeamId: 'ops' } }),
      );
      expect(mockPrismaService.team.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'av' }, data: { parentTeamId: null } }),
      );
    });

    it('accepts a swap that is only a loop halfway through', async () => {
      await expect(
        service.updateHierarchy([move('ops', 'av'), move('av', null)], 'org-geo', ADMIN_USER_ID),
      ).resolves.toEqual({ updated: 2 });
    });

    it('skips teams that already report there', async () => {
      await expect(service.updateHierarchy([move('av', 'ops')], 'org-geo', ADMIN_USER_ID)).resolves.toEqual({ updated: 0 });
      expect(mockPrismaService.team.update).not.toHaveBeenCalled();
    });

    it.each([
      ['itself', [move('av', 'av')]],
      ['a team under it', [move('ops', 'gis')]],
      ['each other', [move('ops', 'av')]],
    ])('rejects a team reporting to %s and saves nothing', async (_case, changes) => {
      await expect(service.updateHierarchy(changes, 'org-geo', ADMIN_USER_ID)).rejects.toThrow(BadRequestException);
      expect(mockPrismaService.team.update).not.toHaveBeenCalled();
    });

    it('rejects teams and parents outside the organization', async () => {
      await expect(service.updateHierarchy([move('foreign', null)], 'org-geo', ADMIN_USER_ID)).rejects.toThrow(NotFoundException);
      await expect(service.updateHierarchy([move('av', 'foreign')], 'org-geo', ADMIN_USER_ID)).rejects.toThrow(BadRequestException);
      expect(mockPrismaService.team.update).not.toHaveBeenCalled();
    });

    it('rejects non-admin callers', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'member-1', role: 'member' });
      await expect(service.updateHierarchy([move('av', null)], 'org-geo', 'regular-user')).rejects.toThrow(ForbiddenException);
      expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('updateTeamMember', () => {
    it('updates isLead and returns member row with isLead and jobTitle', async () => {
      mockPrismaService.team.findFirst.mockResolvedValueOnce({ id: 'team-1' });
      mockPrismaService.teamMember.findUnique.mockResolvedValueOnce({ id: 'team-member-1' });
      mockPrismaService.teamMember.update.mockResolvedValueOnce({ ...mockMember, isLead: true });
      mockPrismaService.member.findFirst.mockResolvedValueOnce({ jobTitle: 'Lead Architect' });

      const result = await service.updateTeamMember(
        'team-1',
        'user-1',
        { isLead: true },
        'org-geo',
        ADMIN_USER_ID,
      );

      expect(mockPrismaService.teamMember.update).toHaveBeenCalledWith({
        where: { teamId_userId: { teamId: 'team-1', userId: 'user-1' } },
        data: { isLead: true },
        select: TEAM_MEMBER_SELECT,
      });
      expect(result).toEqual({ ...mockMember, isLead: true, jobTitle: 'Lead Architect' });
    });

    it('throws NotFoundException when team member link does not exist', async () => {
      mockPrismaService.team.findFirst.mockResolvedValueOnce({ id: 'team-1' });
      mockPrismaService.teamMember.findUnique.mockResolvedValueOnce(null);

      await expect(
        service.updateTeamMember('team-1', 'user-1', { isLead: true }, 'org-geo', ADMIN_USER_ID),
      ).rejects.toThrow(NotFoundException);
      expect(mockPrismaService.teamMember.update).not.toHaveBeenCalled();
    });

    it('rejects non-admin callers', async () => {
      mockPrismaService.member.findUnique.mockResolvedValue({ id: 'member-1', role: 'member' });

      await expect(
        service.updateTeamMember('team-1', 'user-1', { isLead: true }, 'org-geo', 'regular-user'),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('team update DTOs', () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const validate = <T>(metatype: new () => T, value: Record<string, unknown>): Promise<T> =>
      pipe.transform(value, { type: 'body', metatype }) as Promise<T>;

    it('validates UpdateTeamDTO fields and rejects invalid values', async () => {
      const valid = await validate(UpdateTeamDTO, {
        name: '  GIS  ',
        parentTeamId: '44444444-4444-4444-8444-444444444444',
        description: '  Maps  ',
        welcomeMessage: '  Hi!  ',
        sortOrder: 5,
      });
      expect(valid).toMatchObject({
        name: 'GIS',
        parentTeamId: '44444444-4444-4444-8444-444444444444',
        description: 'Maps',
        welcomeMessage: 'Hi!',
        sortOrder: 5,
      });

      const clearedParent = await validate(UpdateTeamDTO, { parentTeamId: null, description: null });
      expect(clearedParent).toMatchObject({ parentTeamId: null, description: null });

      await expect(validate(UpdateTeamDTO, { name: '   ' })).rejects.toThrow(BadRequestException);
      await expect(validate(UpdateTeamDTO, { parentTeamId: 'not-a-uuid' })).rejects.toThrow(BadRequestException);
      await expect(validate(UpdateTeamDTO, { sortOrder: -1 })).rejects.toThrow(BadRequestException);
      await expect(validate(UpdateTeamDTO, { sortOrder: 1000 })).rejects.toThrow(BadRequestException);
    });

    it('validates UpdateTeamHierarchyDTO changes', async () => {
      const teamId = '44444444-4444-4444-8444-444444444444';
      const parentTeamId = '55555555-5555-4555-8555-555555555555';
      const valid = { changes: [{ teamId, parentTeamId }, { teamId: parentTeamId, parentTeamId: null }] };
      await expect(validate(UpdateTeamHierarchyDTO, valid)).resolves.toMatchObject(valid);

      for (const changes of [
        [],
        [{ teamId }],
        [{ teamId: 'nope', parentTeamId: null }],
        [{ teamId, parentTeamId: 'nope' }],
        [{ teamId, parentTeamId }, { teamId, parentTeamId: null }],
      ]) {
        await expect(validate(UpdateTeamHierarchyDTO, { changes })).rejects.toThrow(BadRequestException);
      }
    });

    it('validates UpdateTeamMemberDTO requires boolean isLead', async () => {
      const valid = await validate(UpdateTeamMemberDTO, { isLead: true });
      expect(valid.isLead).toBe(true);

      await expect(validate(UpdateTeamMemberDTO, { isLead: 'yes' })).rejects.toThrow(BadRequestException);
      await expect(validate(UpdateTeamMemberDTO, {})).rejects.toThrow(BadRequestException);
    });
  });

  describe('addTeamMember', () => {
    it('rejects a team outside the organization before touching membership', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue(null);

      await expect(service.addTeamMember('team-1', 'user-1', 'org-geo', ADMIN_USER_ID)).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrismaService.member.findFirst).not.toHaveBeenCalled();
      expect(mockPrismaService.teamMember.upsert).not.toHaveBeenCalled();
    });

    it('rejects a user who is not a member of the organization', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue({ id: 'team-1' });
      mockPrismaService.member.findFirst.mockResolvedValue(null);

      await expect(service.addTeamMember('team-1', 'user-1', 'org-geo', ADMIN_USER_ID)).rejects.toThrow(
        BadRequestException,
      );
      expect(mockPrismaService.member.findFirst).toHaveBeenCalledWith({
        where: { userId: 'user-1', organizationId: 'org-geo' },
        select: { id: true },
      });
      expect(mockPrismaService.teamMember.upsert).not.toHaveBeenCalled();
    });

    it('upserts the link idempotently and returns it', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue({ id: 'team-1' });
      mockPrismaService.member.findFirst.mockResolvedValue({ id: 'member-1' });
      mockPrismaService.teamMember.upsert.mockResolvedValue(mockMember);

      const result = await service.addTeamMember('team-1', 'user-1', 'org-geo', ADMIN_USER_ID);

      // update:{} makes re-adding an existing member a no-op — never a duplicate.
      expect(mockPrismaService.teamMember.upsert).toHaveBeenCalledWith({
        where: { teamId_userId: { teamId: 'team-1', userId: 'user-1' } },
        update: {},
        create: { teamId: 'team-1', userId: 'user-1' },
        select: TEAM_MEMBER_SELECT,
      });
      expect(result).toEqual(mockMember);
    });
  });

  describe('removeTeamMember', () => {
    it('rejects a team outside the organization before deleting', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue(null);

      await expect(service.removeTeamMember('team-1', 'user-1', 'org-geo', ADMIN_USER_ID)).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrismaService.teamMember.deleteMany).not.toHaveBeenCalled();
    });

    it('deletes only the team-user link and echoes the identifiers', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue({ id: 'team-1' });
      mockPrismaService.teamMember.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.removeTeamMember('team-1', 'user-1', 'org-geo', ADMIN_USER_ID);

      expect(mockPrismaService.teamMember.deleteMany).toHaveBeenCalledWith({
        where: { teamId: 'team-1', userId: 'user-1' },
      });
      expect(result).toEqual({ teamId: 'team-1', userId: 'user-1' });
    });

    it('is a no-op when the user is not on the team', async () => {
      mockPrismaService.team.findFirst.mockResolvedValue({ id: 'team-1' });
      mockPrismaService.teamMember.deleteMany.mockResolvedValue({ count: 0 });

      const result = await service.removeTeamMember('team-1', 'user-1', 'org-geo', ADMIN_USER_ID);

      expect(result).toEqual({ teamId: 'team-1', userId: 'user-1' });
    });
  });
});
