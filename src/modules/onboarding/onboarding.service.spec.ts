import { BadRequestException, ForbiddenException, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AttendanceSource, DayOfWeek, HolidayType } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { CloudinaryService } from '../../shared/cloudinary/cloudinary.service';
import {
  CompleteOnboardingDTO,
  UpdateMyBioDTO,
  UpdateOnboardingSettingsDTO,
} from './dto/onboarding.dto';
import { buildDefaultOnboardingContent } from './onboarding-defaults';
import { OnboardingService } from './onboarding.service';

const ORG_ID = 'org-1';
const ORG_NAME = 'Geoplan Philippines Inc.';
const CALLER_USER_ID = 'user-dev-1';
const ADMIN_USER_ID = 'user-admin-1';

function getFirstCallArg<T>(fn: jest.Mock): T {
  const calls = fn.mock.calls as unknown[][];
  return calls[0][0] as T;
}

function createPrismaMock() {
  return {
    organization: {
      findUnique: jest.fn(),
    },
    user: {
      update: jest.fn(),
    },
    member: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    organizationOnboarding: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    team: {
      findMany: jest.fn(),
    },
    attendancePolicy: {
      findUnique: jest.fn(),
    },
    employeeScheduleAssignment: {
      findUnique: jest.fn(),
    },
    teamScheduleAssignment: {
      findFirst: jest.fn(),
    },
    weeklySchedule: {
      findFirst: jest.fn(),
    },
    holiday: {
      findMany: jest.fn(),
    },
  };
}

function makeSchedule(name: string, days = [
  {
    dayOfWeek: DayOfWeek.SUNDAY,
    isWorkingDay: false,
    expectedSource: null,
    trackLateness: false,
    shift: null,
  },
  {
    dayOfWeek: DayOfWeek.WEDNESDAY,
    isWorkingDay: true,
    expectedSource: AttendanceSource.WFH,
    trackLateness: false,
    shift: {
      name: 'Flexible Mid',
      startTime: '09:00',
      endTime: '18:00',
      breakMinutes: 60,
      isFlexible: true,
    },
  },
  {
    dayOfWeek: DayOfWeek.MONDAY,
    isWorkingDay: true,
    expectedSource: AttendanceSource.OFFICE,
    trackLateness: true,
    shift: {
      name: 'Regular Day',
      startTime: '08:30',
      endTime: '17:30',
      breakMinutes: 60,
      isFlexible: false,
    },
  },
]) {
  return {
    id: `sched-${name.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    isDefault: false,
    isActive: true,
    isArchived: false,
    days,
  };
}

describe('OnboardingService', () => {
  let service: OnboardingService;
  let prisma: ReturnType<typeof createPrismaMock>;
  let cloudinary: { uploadImage: jest.Mock };

  beforeEach(async () => {
    prisma = createPrismaMock();
    cloudinary = { uploadImage: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OnboardingService,
        { provide: PrismaService, useValue: prisma },
        { provide: CloudinaryService, useValue: cloudinary },
      ],
    }).compile();

    service = module.get(OnboardingService);
  });

  function setupDefaultGuideMocks() {
    prisma.organization.findUnique.mockResolvedValue({
      id: ORG_ID,
      name: ORG_NAME,
      logo: 'https://cdn.example.com/logo.png',
    });
    prisma.member.findUnique.mockResolvedValue({
      id: 'mem-dev-1',
      userId: CALLER_USER_ID,
      role: 'member',
      jobTitle: 'Full-Stack Developer',
      bio: 'Builds internal tools',
      onboardingRequired: true,
      onboardingCompletedAt: null,
      onboardingDismissedAt: null,
      user: {
        id: CALLER_USER_ID,
        name: 'Devon Reyes',
        email: 'devon@geoplan.ph',
        image: null,
      },
    });
    prisma.organizationOnboarding.findUnique.mockResolvedValue(null);
    prisma.team.findMany.mockResolvedValue([]);
    prisma.member.findMany.mockResolvedValue([]);
    prisma.attendancePolicy.findUnique.mockResolvedValue(null);
    prisma.employeeScheduleAssignment.findUnique.mockResolvedValue(null);
    prisma.teamScheduleAssignment.findFirst.mockResolvedValue(null);
    prisma.weeklySchedule.findFirst.mockResolvedValue(null);
    prisma.holiday.findMany.mockResolvedValue([]);
  }

  describe('getGuide — org chart tree nesting & cycle guard', () => {
    it('nests President/CEO -> IT & Operations -> Technical & System Developers and sorts leads first', async () => {
      setupDefaultGuideMocks();

      prisma.member.findMany.mockResolvedValue([
        { id: 'mem-ceo', userId: 'u-ceo', role: 'owner', jobTitle: 'President & CEO', bio: 'Leading Geoplan' },
        { id: 'mem-ops', userId: 'u-ops', role: 'admin', jobTitle: 'IT & Ops Head', bio: null },
        { id: 'mem-tech-1', userId: 'u-tech-1', role: 'member', jobTitle: 'Field Engineer', bio: null },
        { id: 'mem-dev-lead', userId: 'u-dev-lead', role: 'admin', jobTitle: 'Lead Developer', bio: 'Reviews PRs' },
        { id: 'mem-dev-1', userId: CALLER_USER_ID, role: 'member', jobTitle: 'Full-Stack Developer', bio: 'Builds internal tools' },
        { id: 'mem-dev-2', userId: 'u-dev-2', role: 'member', jobTitle: 'QA Engineer', bio: null },
      ]);

      prisma.team.findMany.mockResolvedValue([
        {
          id: 'team-ceo',
          name: 'President/CEO',
          parentTeamId: null,
          description: 'Executive office',
          welcomeMessage: 'Welcome aboard!',
          sortOrder: 0,
          teamMembers: [
            { userId: 'u-ceo', isLead: true, user: { id: 'u-ceo', name: 'Elena Cruz', email: 'elena@geoplan.ph', image: null } },
          ],
        },
        {
          id: 'team-tech',
          name: 'Technical',
          parentTeamId: 'team-it-ops',
          description: 'Infrastructure & field support',
          welcomeMessage: 'Welcome to Technical!',
          sortOrder: 1,
          teamMembers: [
            { userId: 'u-tech-1', isLead: false, user: { id: 'u-tech-1', name: null, email: 'tech1@geoplan.ph', image: null } },
          ],
        },
        {
          id: 'team-sysdev',
          name: 'System Developers',
          parentTeamId: 'team-it-ops',
          description: 'Software engineering',
          welcomeMessage: 'Ask your lead for repo access.',
          sortOrder: 2,
          teamMembers: [
            { userId: 'u-dev-2', isLead: false, user: { id: 'u-dev-2', name: 'Bianca Lim', email: 'bianca@geoplan.ph', image: null } },
            { userId: CALLER_USER_ID, isLead: false, user: { id: CALLER_USER_ID, name: 'Devon Reyes', email: 'devon@geoplan.ph', image: null } },
            { userId: 'u-dev-lead', isLead: true, user: { id: 'u-dev-lead', name: 'Zara Santos', email: 'zara@geoplan.ph', image: 'https://cdn.example.com/zara.png' } },
          ],
        },
        {
          id: 'team-it-ops',
          name: 'IT & Operations',
          parentTeamId: 'team-ceo',
          description: 'Umbrella division',
          welcomeMessage: 'Welcome to IT & Operations.',
          sortOrder: 6,
          teamMembers: [
            { userId: 'u-ops', isLead: true, user: { id: 'u-ops', name: 'Marco Tan', email: 'marco@geoplan.ph', image: null } },
          ],
        },
      ]);

      const guide = await service.getGuide(ORG_ID, CALLER_USER_ID);

      expect(guide.organization).toEqual({
        id: ORG_ID,
        name: ORG_NAME,
        logo: 'https://cdn.example.com/logo.png',
      });
      expect(guide.content).toEqual(buildDefaultOnboardingContent(ORG_NAME));
      expect(prisma.organizationOnboarding.upsert).not.toHaveBeenCalled();

      expect(guide.orgChart).toHaveLength(1);
      const ceoNode = guide.orgChart[0];
      expect(ceoNode.name).toBe('President/CEO');
      expect(ceoNode.children).toHaveLength(1);

      const itOpsNode = ceoNode.children[0];
      expect(itOpsNode.name).toBe('IT & Operations');
      expect(itOpsNode.children.map((child) => child.name)).toEqual(['Technical', 'System Developers']);

      const technicalNode = itOpsNode.children[0];
      expect(technicalNode.members[0].name).toBe('tech1@geoplan.ph');

      const sysDevNode = itOpsNode.children[1];
      expect(sysDevNode.memberCount).toBe(3);
      expect(sysDevNode.leads.map((lead) => lead.name)).toEqual(['Zara Santos']);
      // Lead first (even though Zara sorts alphabetically after Bianca/Devon), then alphabetical non-leads.
      expect(sysDevNode.members.map((member) => member.name)).toEqual([
        'Zara Santos',
        'Bianca Lim',
        'Devon Reyes',
      ]);

      expect(guide.me.teamIds).toEqual(['team-sysdev']);
      expect(guide.me.shouldShowPrompt).toBe(true);
      expect(guide.myTeams).toHaveLength(1);
      expect(guide.myTeams[0].id).toBe('team-sysdev');
      expect(guide.myTeams[0].welcomeMessage).toBe('Ask your lead for repo access.');
      expect(guide.myTeams[0].leads.map((l) => l.name)).toEqual(['Zara Santos']);
    });

    it('promotes broken parent references, self-cycles, and multi-node cycles safely to roots', async () => {
      setupDefaultGuideMocks();

      prisma.team.findMany.mockResolvedValue([
        {
          id: 'team-orphan',
          name: 'Orphan Dept',
          parentTeamId: 'missing-parent-id',
          description: null,
          welcomeMessage: null,
          sortOrder: 0,
          teamMembers: [],
        },
        {
          id: 'team-self',
          name: 'Self Cycle',
          parentTeamId: 'team-self',
          description: null,
          welcomeMessage: null,
          sortOrder: 1,
          teamMembers: [],
        },
        {
          id: 'team-a',
          name: 'Cycle A',
          parentTeamId: 'team-b',
          description: null,
          welcomeMessage: null,
          sortOrder: 2,
          teamMembers: [],
        },
        {
          id: 'team-b',
          name: 'Cycle B',
          parentTeamId: 'team-a',
          description: null,
          welcomeMessage: null,
          sortOrder: 3,
          teamMembers: [],
        },
      ]);

      const guide = await service.getGuide(ORG_ID, CALLER_USER_ID);

      // Every node must appear in the tree and serialize without circular references.
      expect(() => JSON.stringify(guide.orgChart)).not.toThrow();

      const visited = new Set<string>();
      const walk = (nodes: typeof guide.orgChart) => {
        for (const node of nodes) {
          expect(visited.has(node.id)).toBe(false);
          visited.add(node.id);
          walk(node.children);
        }
      };
      walk(guide.orgChart);

      expect(visited).toEqual(new Set(['team-orphan', 'team-self', 'team-a', 'team-b']));
      expect(guide.orgChart.map((root) => root.id)).toContain('team-orphan');
      expect(guide.orgChart.map((root) => root.id)).toContain('team-self');
      expect(guide.orgChart.map((root) => root.id)).toContain('team-b');
    });

    it('falls back to defaults for corrupt Json arrays while respecting intentionally empty arrays', async () => {
      setupDefaultGuideMocks();

      prisma.organizationOnboarding.findUnique.mockResolvedValue({
        id: 'onb-1',
        organizationId: ORG_ID,
        isEnabled: true,
        welcomeHeadline: 'Custom Headline',
        welcomeSubheadline: null,
        ceoMessage: 'Hello team',
        ceoName: 'Jane Doe',
        ceoTitle: null,
        companyStory: 'Story',
        mission: 'Mission',
        vision: 'Vision',
        coreValues: 'not-an-array',
        rules: [],
        benefits: [{ broken: true }],
        walkthroughSteps: [
          {
            id: 'wt-1',
            title: 'Clock In',
            route: '/timekeeping/attendance',
            summary: 'Punch in daily',
            steps: ['Open attendance'],
            icon: 'pi-clock',
          },
        ],
        acknowledgmentText: 'I agree.',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const guide = await service.getGuide(ORG_ID, CALLER_USER_ID);
      const defaults = buildDefaultOnboardingContent(ORG_NAME);

      expect(guide.content.welcomeHeadline).toBe('Custom Headline');
      expect(guide.content.welcomeSubheadline).toBe('');
      expect(guide.content.coreValues).toEqual(defaults.coreValues);
      expect(guide.content.rules).toEqual([]);
      expect(guide.content.benefits).toEqual(defaults.benefits);
      expect(guide.content.walkthroughSteps).toHaveLength(1);
      expect(guide.content.walkthroughSteps[0].title).toBe('Clock In');
    });
  });

  describe('getGuide — schedule precedence & attendance summary', () => {
    it('prefers employee schedule over team and org default and orders days Monday -> Sunday', async () => {
      setupDefaultGuideMocks();

      prisma.team.findMany.mockResolvedValue([
        {
          id: 'team-sysdev',
          name: 'System Developers',
          parentTeamId: null,
          description: null,
          welcomeMessage: null,
          sortOrder: 0,
          teamMembers: [
            { userId: CALLER_USER_ID, isLead: false, user: { id: CALLER_USER_ID, name: 'Devon', email: 'devon@geoplan.ph', image: null } },
          ],
        },
      ]);
      prisma.member.findMany.mockResolvedValue([
        { id: 'mem-dev-1', userId: CALLER_USER_ID, role: 'member', jobTitle: 'Dev', bio: null },
      ]);

      prisma.employeeScheduleAssignment.findUnique.mockResolvedValue({
        weeklySchedule: makeSchedule('Personal Flex Schedule'),
      });
      prisma.teamScheduleAssignment.findFirst.mockResolvedValue({
        weeklySchedule: makeSchedule('Team Hybrid Schedule'),
      });
      prisma.weeklySchedule.findFirst.mockResolvedValue(makeSchedule('Org Default Schedule'));

      prisma.attendancePolicy.findUnique.mockResolvedValue({
        id: 'pol-1',
        organizationId: ORG_ID,
        timezone: 'Asia/Manila',
        standardHoursPerDay: 8,
        standardHoursPerWeek: 40,
        maxHoursPerDay: 24,
        graceMinutes: 15,
        lunchMinutes: 60,
        lunchIsPaid: false,
        overtimeAfterHoursPerDay: 8,
        minimumOvertimeMinutes: 30,
        overtimeMultiplier: 1.25,
        restDayMultiplier: 1.3,
        nightDifferentialMultiplier: 0.1,
        nightDifferentialStart: '22:00',
        nightDifferentialEnd: '06:00',
      });
      prisma.holiday.findMany.mockResolvedValue([
        { id: 'hol-1', name: 'Araw ng Kalayaan', date: new Date('2026-06-12T00:00:00.000Z'), type: HolidayType.REGULAR },
      ]);

      const guide = await service.getGuide(ORG_ID, CALLER_USER_ID);

      expect(guide.attendanceSummary.schedule?.name).toBe('Personal Flex Schedule');
      expect(guide.attendanceSummary.schedule?.source).toBe('employee');
      expect(guide.attendanceSummary.schedule?.days.map((d) => d.dayOfWeek)).toEqual([
        DayOfWeek.MONDAY,
        DayOfWeek.WEDNESDAY,
        DayOfWeek.SUNDAY,
      ]);
      expect(guide.attendanceSummary.schedule?.days[0].shift).toEqual({
        name: 'Regular Day',
        startTime: '08:30',
        endTime: '17:30',
        breakMinutes: 60,
        isFlexible: false,
      });
      expect(prisma.teamScheduleAssignment.findFirst).not.toHaveBeenCalled();
      expect(prisma.weeklySchedule.findFirst).not.toHaveBeenCalled();

      expect(guide.attendanceSummary.policy).toEqual({
        timezone: 'Asia/Manila',
        standardHoursPerDay: 8,
        standardHoursPerWeek: 40,
        graceMinutes: 15,
        lunchMinutes: 60,
        lunchIsPaid: false,
        overtimeAfterHoursPerDay: 8,
        overtimeMultiplier: 1.25,
        restDayMultiplier: 1.3,
        nightDifferentialMultiplier: 0.1,
        nightDifferentialStart: '22:00',
        nightDifferentialEnd: '06:00',
      });
      expect(guide.attendanceSummary.upcomingHolidays).toEqual([
        { id: 'hol-1', name: 'Araw ng Kalayaan', date: '2026-06-12', type: HolidayType.REGULAR },
      ]);
    });

    it('falls back to team schedule when no employee assignment exists', async () => {
      setupDefaultGuideMocks();

      prisma.team.findMany.mockResolvedValue([
        {
          id: 'team-sysdev',
          name: 'System Developers',
          parentTeamId: null,
          description: null,
          welcomeMessage: null,
          sortOrder: 0,
          teamMembers: [
            { userId: CALLER_USER_ID, isLead: false, user: { id: CALLER_USER_ID, name: 'Devon', email: 'devon@geoplan.ph', image: null } },
          ],
        },
      ]);
      prisma.member.findMany.mockResolvedValue([
        { id: 'mem-dev-1', userId: CALLER_USER_ID, role: 'member', jobTitle: 'Dev', bio: null },
      ]);
      prisma.teamScheduleAssignment.findFirst.mockResolvedValue({
        weeklySchedule: makeSchedule('Team Hybrid Schedule'),
      });
      prisma.weeklySchedule.findFirst.mockResolvedValue(makeSchedule('Org Default Schedule'));

      const guide = await service.getGuide(ORG_ID, CALLER_USER_ID);

      expect(guide.attendanceSummary.schedule?.name).toBe('Team Hybrid Schedule');
      expect(guide.attendanceSummary.schedule?.source).toBe('team');
      expect(prisma.weeklySchedule.findFirst).not.toHaveBeenCalled();
    });

    it('falls back to organization default schedule when neither employee nor team assignment exists', async () => {
      setupDefaultGuideMocks();

      prisma.weeklySchedule.findFirst.mockResolvedValue(makeSchedule('Standard Mon-Fri'));

      const guide = await service.getGuide(ORG_ID, CALLER_USER_ID);

      expect(guide.attendanceSummary.schedule?.name).toBe('Standard Mon-Fri');
      expect(guide.attendanceSummary.schedule?.source).toBe('organization_default');
      expect(prisma.weeklySchedule.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            organizationId: ORG_ID,
            isDefault: true,
            isActive: true,
            isArchived: false,
          },
        }),
      );
    });
  });

  describe('status, complete, dismiss, and bio updates', () => {
    it('computes shouldShowBanner and shouldAutoLaunch accurately in getStatus', async () => {
      prisma.organizationOnboarding.findUnique.mockResolvedValue({ isEnabled: true });
      prisma.member.findUnique.mockResolvedValue({
        id: 'mem-1',
        onboardingRequired: true,
        onboardingCompletedAt: null,
        onboardingDismissedAt: null,
      });

      const initial = await service.getStatus(ORG_ID, CALLER_USER_ID);
      expect(initial).toEqual({
        isEnabled: true,
        onboardingRequired: true,
        onboardingCompletedAt: null,
        onboardingDismissedAt: null,
        shouldShowBanner: true,
        shouldAutoLaunch: true,
      });

      const dismissedAt = new Date('2026-04-10T08:00:00.000Z');
      prisma.member.findUnique.mockResolvedValue({
        id: 'mem-1',
        onboardingRequired: true,
        onboardingCompletedAt: null,
        onboardingDismissedAt: dismissedAt,
      });

      const afterDismiss = await service.getStatus(ORG_ID, CALLER_USER_ID);
      expect(afterDismiss.shouldShowBanner).toBe(true);
      expect(afterDismiss.shouldAutoLaunch).toBe(false);
      expect(afterDismiss.onboardingDismissedAt).toBe(dismissedAt.toISOString());

      prisma.organizationOnboarding.findUnique.mockResolvedValue({ isEnabled: false });
      const whenDisabled = await service.getStatus(ORG_ID, CALLER_USER_ID);
      expect(whenDisabled.shouldShowBanner).toBe(false);
      expect(whenDisabled.shouldAutoLaunch).toBe(false);
    });

    it('completes onboarding, clears dismissed timestamp, and saves trimmed bio', async () => {
      const completedAt = new Date('2026-04-11T09:30:00.000Z');
      prisma.organizationOnboarding.findUnique.mockResolvedValue({ isEnabled: true });
      prisma.member.findUnique.mockResolvedValue({
        id: 'mem-1',
        onboardingRequired: true,
        onboardingCompletedAt: null,
        onboardingDismissedAt: new Date('2026-04-10T08:00:00.000Z'),
      });
      prisma.member.update.mockResolvedValue({
        bio: 'Excited to build with Geoplan!',
        onboardingRequired: true,
        onboardingCompletedAt: completedAt,
        onboardingDismissedAt: null,
      });

      const result = await service.completeOnboarding(ORG_ID, CALLER_USER_ID, {
        bio: '  Excited to build with Geoplan!  ',
      });

      const updateArg = getFirstCallArg<{
        where: { id: string };
        data: { onboardingCompletedAt?: Date; onboardingDismissedAt?: Date | null; bio?: string | null };
      }>(prisma.member.update);
      expect(updateArg.where).toEqual({ id: 'mem-1' });
      expect(updateArg.data.onboardingCompletedAt).toBeInstanceOf(Date);
      expect(updateArg.data.onboardingDismissedAt).toBeNull();
      expect(updateArg.data.bio).toBe('Excited to build with Geoplan!');
      expect(result).toEqual({
        isEnabled: true,
        onboardingRequired: true,
        onboardingCompletedAt: completedAt.toISOString(),
        onboardingDismissedAt: null,
        shouldShowBanner: false,
        shouldAutoLaunch: false,
        bio: 'Excited to build with Geoplan!',
      });
    });

    it('completes onboarding without overwriting bio when bio is omitted', async () => {
      const completedAt = new Date('2026-04-11T09:30:00.000Z');
      prisma.organizationOnboarding.findUnique.mockResolvedValue({ isEnabled: true });
      prisma.member.findUnique.mockResolvedValue({
        id: 'mem-1',
        onboardingRequired: true,
        onboardingCompletedAt: null,
        onboardingDismissedAt: null,
      });
      prisma.member.update.mockResolvedValue({
        bio: 'Existing bio',
        onboardingRequired: true,
        onboardingCompletedAt: completedAt,
        onboardingDismissedAt: null,
      });

      const result = await service.completeOnboarding(ORG_ID, CALLER_USER_ID, {});

      const updateCall = getFirstCallArg<{ data: Record<string, unknown> }>(prisma.member.update);
      expect(updateCall.data).not.toHaveProperty('bio');
      expect(result.bio).toBe('Existing bio');
    });

    it('dismisses onboarding by recording onboardingDismissedAt', async () => {
      const dismissedAt = new Date('2026-04-11T10:00:00.000Z');
      prisma.organizationOnboarding.findUnique.mockResolvedValue({ isEnabled: true });
      prisma.member.findUnique.mockResolvedValue({
        id: 'mem-1',
        onboardingRequired: true,
        onboardingCompletedAt: null,
        onboardingDismissedAt: null,
      });
      prisma.member.update.mockResolvedValue({
        onboardingRequired: true,
        onboardingCompletedAt: null,
        onboardingDismissedAt: dismissedAt,
      });

      const result = await service.dismissOnboarding(ORG_ID, CALLER_USER_ID);

      const dismissCall = getFirstCallArg<{
        where: { id: string };
        data: { onboardingDismissedAt?: Date };
      }>(prisma.member.update);
      expect(dismissCall.where).toEqual({ id: 'mem-1' });
      expect(dismissCall.data.onboardingDismissedAt).toBeInstanceOf(Date);
      expect(result).toEqual({
        isEnabled: true,
        onboardingRequired: true,
        onboardingCompletedAt: null,
        onboardingDismissedAt: dismissedAt.toISOString(),
        shouldShowBanner: true,
        shouldAutoLaunch: false,
      });
    });

    it('updates bio and normalizes whitespace-only bio to null', async () => {
      prisma.member.findUnique.mockResolvedValue({
        id: 'mem-1',
        onboardingRequired: false,
        onboardingCompletedAt: null,
        onboardingDismissedAt: null,
      });
      prisma.member.update.mockResolvedValue({ bio: null });

      const cleared = await service.updateMyBio(ORG_ID, CALLER_USER_ID, { bio: '    ' });

      expect(prisma.member.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'mem-1' },
          data: { bio: null },
        }),
      );
      expect(cleared).toEqual({ bio: null });
    });

    it('throws ForbiddenException when caller is not a member of the organization', async () => {
      prisma.member.findUnique.mockResolvedValue(null);
      prisma.organizationOnboarding.findUnique.mockResolvedValue(null);

      await expect(service.getStatus(ORG_ID, 'outsider')).rejects.toThrow(ForbiddenException);
    });
  });

  describe('admin settings — get, upsert, and reset defaults', () => {
    it('forbids non-admin members from accessing or editing onboarding settings', async () => {
      prisma.member.findUnique.mockResolvedValue({ id: 'mem-dev-1', role: 'member' });

      await expect(service.getSettings(ORG_ID, CALLER_USER_ID)).rejects.toThrow(ForbiddenException);
      await expect(
        service.updateSettings(ORG_ID, CALLER_USER_ID, buildDefaultOnboardingContent(ORG_NAME)),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.resetDefaults(ORG_ID, CALLER_USER_ID)).rejects.toThrow(ForbiddenException);
    });

    it('upserts sanitized onboarding settings for admins and returns saved content', async () => {
      prisma.member.findUnique.mockResolvedValue({ id: 'mem-admin', role: 'admin' });
      prisma.organization.findUnique.mockResolvedValue({ id: ORG_ID, name: ORG_NAME });

      const input: UpdateOnboardingSettingsDTO = {
        isEnabled: true,
        welcomeHeadline: '  Welcome to Geoplan!  ',
        welcomeSubheadline: '  Your Day-1 Handbook  ',
        ceoMessage: '  Glad to have you!  ',
        ceoName: '  Elena Cruz  ',
        ceoTitle: '  President & CEO  ',
        companyStory: '  Our story  ',
        mission: '  Our mission  ',
        vision: '  Our vision  ',
        coreValues: [
          { id: 'v-1', title: '  Ownership ', description: ' Own it ', icon: 'pi-verified' },
        ],
        rules: [
          {
            id: 'r-1',
            title: 'Attendance',
            category: 'Policy',
            summary: 'Clock in on time',
            points: ['  Punch daily  ', '   ', 'File corrections early'],
            icon: 'pi-clock',
          },
        ],
        benefits: [
          {
            id: 'b-1',
            title: 'HMO',
            category: 'Health',
            description: 'Medical coverage',
            highlights: [' In-patient ', ''],
            icon: 'pi-heart',
          },
        ],
        walkthroughSteps: [
          {
            id: 'w-1',
            title: 'Attendance',
            route: '/timekeeping/attendance',
            summary: 'Log hours',
            steps: [' Click clock in ', '  '],
            icon: 'pi-clock',
          },
        ],
        acknowledgmentText: '  I acknowledge these policies.  ',
      };

      prisma.organizationOnboarding.upsert.mockImplementation(
        ({ create }: { create: Record<string, unknown> }) =>
          Promise.resolve({
            id: 'onb-1',
            ...create,
            createdAt: new Date(),
            updatedAt: new Date(),
          }),
      );

      const saved = await service.updateSettings(ORG_ID, ADMIN_USER_ID, input);

      expect(prisma.organizationOnboarding.upsert).toHaveBeenCalledTimes(1);
      expect(saved.welcomeHeadline).toBe('Welcome to Geoplan!');
      expect(saved.rules[0].points).toEqual(['Punch daily', 'File corrections early']);
      expect(saved.benefits[0].highlights).toEqual(['In-patient']);
      expect(saved.walkthroughSteps[0].steps).toEqual(['Click clock in']);
      expect(saved.acknowledgmentText).toBe('I acknowledge these policies.');
    });

    it('resets organization onboarding settings to buildDefaultOnboardingContent', async () => {
      prisma.member.findUnique.mockResolvedValue({ id: 'mem-owner', role: 'owner' });
      prisma.organization.findUnique.mockResolvedValue({ id: ORG_ID, name: ORG_NAME });
      prisma.organizationOnboarding.upsert.mockImplementation(
        ({ create }: { create: Record<string, unknown> }) =>
          Promise.resolve({
            id: 'onb-1',
            ...create,
            createdAt: new Date(),
            updatedAt: new Date(),
          }),
      );

      const reset = await service.resetDefaults(ORG_ID, ADMIN_USER_ID);
      const expected = buildDefaultOnboardingContent(ORG_NAME);

      expect(prisma.organizationOnboarding.upsert).toHaveBeenCalledTimes(1);
      expect(reset).toEqual(expected);
    });
  });

  describe('DTO validation with strict ValidationPipe', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    it('accepts valid default onboarding content and rejects unknown nested properties', async () => {
      const defaults = buildDefaultOnboardingContent(ORG_NAME);
      const validated = (await pipe.transform(defaults, {
        type: 'body',
        metatype: UpdateOnboardingSettingsDTO,
      })) as UpdateOnboardingSettingsDTO;
      expect(validated.welcomeHeadline).toBe(defaults.welcomeHeadline);

      const withUnknownNested = {
        ...defaults,
        coreValues: [{ ...defaults.coreValues[0], unexpectedField: 'nope' }],
      };
      await expect(
        pipe.transform(withUnknownNested, {
          type: 'body',
          metatype: UpdateOnboardingSettingsDTO,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates CompleteOnboardingDTO and UpdateMyBioDTO max length and nullability', async () => {
      expect(
        await pipe.transform({}, { type: 'body', metatype: CompleteOnboardingDTO }),
      ).toEqual({});
      expect(
        await pipe.transform({ bio: null }, { type: 'body', metatype: CompleteOnboardingDTO }),
      ).toEqual({ bio: null });
      await expect(
        pipe.transform({ bio: 'a'.repeat(301) }, { type: 'body', metatype: CompleteOnboardingDTO }),
      ).rejects.toThrow(BadRequestException);

      expect(
        await pipe.transform({ bio: null }, { type: 'body', metatype: UpdateMyBioDTO }),
      ).toEqual({ bio: null });
      await expect(
        pipe.transform({}, { type: 'body', metatype: UpdateMyBioDTO }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('uploadMyPhoto', () => {
    it('uploads the caller avatar to Cloudinary and persists the URL on the user record', async () => {
      prisma.member.findUnique.mockResolvedValue({
        id: 'member-dev-1',
        userId: CALLER_USER_ID,
        role: 'member',
        bio: null,
        onboardingRequired: true,
        onboardingCompletedAt: null,
        onboardingDismissedAt: null,
      });
      const secureUrl = 'https://res.cloudinary.com/demo/image/upload/v1/meedo-v3/avatars/org-1/me.jpg';
      cloudinary.uploadImage.mockResolvedValue({ secure_url: secureUrl });
      prisma.user.update.mockResolvedValue({ image: secureUrl });
      const fakeFile = { mimetype: 'image/png', buffer: Buffer.from('png') } as Express.Multer.File;

      const result = await service.uploadMyPhoto(ORG_ID, CALLER_USER_ID, fakeFile);

      expect(cloudinary.uploadImage).toHaveBeenCalledWith(fakeFile, `meedo-v3/avatars/${ORG_ID}`);
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: CALLER_USER_ID },
        data: { image: secureUrl },
        select: { image: true },
      });
      expect(result).toEqual({ image: secureUrl });
    });
  });
});
