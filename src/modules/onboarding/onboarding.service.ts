import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AttendancePolicy, DayOfWeek, OrganizationOnboarding, Prisma } from '@prisma/client';

import { resolveAdminActor } from '../../common/utils/org-admin';
import { PrismaService } from '../../core/database/prisma.service';
import { CloudinaryService } from '../../shared/cloudinary/cloudinary.service';
import { CompleteOnboardingDTO, UpdateMyBioDTO, UpdateOnboardingSettingsDTO } from './dto/onboarding.dto';
import {
  buildDefaultOnboardingContent,
  type OnboardingBenefitItem,
  type OnboardingContentData,
  type OnboardingCoreValue,
  type OnboardingRuleItem,
  type OnboardingWalkthroughStep,
} from './onboarding-defaults';

const ORG_MEMBER_REQUIRED_MESSAGE = 'You are not a member of this organization.';
const ONBOARDING_ADMIN_REQUIRED_MESSAGE = 'Only organization owners and admins can manage onboarding settings.';
const UPCOMING_HOLIDAY_LIMIT = 6;
const DEFAULT_TIMEZONE = 'Asia/Manila';

const WEEKDAY_ORDER: readonly DayOfWeek[] = [
  DayOfWeek.MONDAY,
  DayOfWeek.TUESDAY,
  DayOfWeek.WEDNESDAY,
  DayOfWeek.THURSDAY,
  DayOfWeek.FRIDAY,
  DayOfWeek.SATURDAY,
  DayOfWeek.SUNDAY,
];

const SCHEDULE_DAYS_INCLUDE = {
  days: {
    include: {
      shift: {
        select: {
          name: true,
          startTime: true,
          endTime: true,
          breakMinutes: true,
          isFlexible: true,
        },
      },
    },
  },
} satisfies Prisma.WeeklyScheduleInclude;

type ScheduleWithShiftDays = Prisma.WeeklyScheduleGetPayload<{
  include: typeof SCHEDULE_DAYS_INCLUDE;
}>;

export interface OrgChartPerson {
  memberId: string;
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
  jobTitle: string | null;
  bio: string | null;
  isLead: boolean;
}

export interface OrgChartDepartment {
  id: string;
  name: string;
  parentTeamId: string | null;
  description: string | null;
  welcomeMessage: string | null;
  sortOrder: number;
  memberCount: number;
  leads: OrgChartPerson[];
  members: OrgChartPerson[];
  children: OrgChartDepartment[];
}

export interface OnboardingAttendancePolicySummary {
  timezone: string;
  standardHoursPerDay: number;
  standardHoursPerWeek: number;
  graceMinutes: number;
  lunchMinutes: number;
  lunchIsPaid: boolean;
  overtimeAfterHoursPerDay: number;
  overtimeMultiplier: number;
  restDayMultiplier: number;
  nightDifferentialMultiplier: number;
  nightDifferentialStart: string;
  nightDifferentialEnd: string;
}

export interface OnboardingScheduleDaySummary {
  dayOfWeek: string;
  isWorkingDay: boolean;
  expectedSource: string | null;
  trackLateness: boolean;
  shift: {
    name: string;
    startTime: string;
    endTime: string;
    breakMinutes: number;
    isFlexible: boolean;
  } | null;
}

export interface OnboardingScheduleSummary {
  name: string;
  source: 'employee' | 'team' | 'organization_default';
  days: OnboardingScheduleDaySummary[];
}

export interface OnboardingHolidaySummary {
  id: string;
  name: string;
  date: string;
  type: string;
}

export interface OnboardingAttendanceSummary {
  policy: OnboardingAttendancePolicySummary | null;
  schedule: OnboardingScheduleSummary | null;
  upcomingHolidays: OnboardingHolidaySummary[];
}

export interface OnboardingMemberProfile {
  memberId: string;
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
  jobTitle: string | null;
  bio: string | null;
  onboardingRequired: boolean;
  onboardingCompletedAt: string | null;
  onboardingDismissedAt: string | null;
  shouldShowPrompt: boolean;
  teamIds: string[];
}

export interface OnboardingGuideResponse {
  organization: {
    id: string;
    name: string;
    logo: string | null;
  };
  content: OnboardingContentData;
  me: OnboardingMemberProfile;
  orgChart: OrgChartDepartment[];
  myTeams: OrgChartDepartment[];
  attendanceSummary: OnboardingAttendanceSummary;
}

export interface OnboardingStatusResponse {
  isEnabled: boolean;
  onboardingRequired: boolean;
  onboardingCompletedAt: string | null;
  onboardingDismissedAt: string | null;
  shouldShowBanner: boolean;
  shouldAutoLaunch: boolean;
}

interface RawTeamRow {
  id: string;
  name: string;
  parentTeamId: string | null;
  description: string | null;
  welcomeMessage: string | null;
  sortOrder: number;
  teamMembers: Array<{
    userId: string;
    isLead: boolean;
    user: {
      id: string;
      name: string | null;
      email: string;
      image: string | null;
    };
  }>;
}

interface OrgMemberRow {
  id: string;
  userId: string;
  role: string;
  jobTitle: string | null;
  bio: string | null;
}

interface MemberStatusFields {
  onboardingRequired: boolean;
  onboardingCompletedAt: Date | null;
  onboardingDismissedAt: Date | null;
}

@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  async getGuide(organizationId: string, userId: string | undefined): Promise<OnboardingGuideResponse> {
    if (!userId) {
      throw new ForbiddenException(ORG_MEMBER_REQUIRED_MESSAGE);
    }

    const [organization, callerMember, onboardingRecord, teams, orgMembers, policy] = await Promise.all([
      this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true, logo: true },
      }),
      this.prisma.member.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
        select: {
          id: true,
          userId: true,
          role: true,
          jobTitle: true,
          bio: true,
          onboardingRequired: true,
          onboardingCompletedAt: true,
          onboardingDismissedAt: true,
          user: { select: { id: true, name: true, email: true, image: true } },
        },
      }),
      this.prisma.organizationOnboarding.findUnique({ where: { organizationId } }),
      this.prisma.team.findMany({
        where: { organizationId },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          parentTeamId: true,
          description: true,
          welcomeMessage: true,
          sortOrder: true,
          teamMembers: {
            select: {
              userId: true,
              isLead: true,
              user: { select: { id: true, name: true, email: true, image: true } },
            },
          },
        },
      }),
      this.prisma.member.findMany({
        where: { organizationId },
        select: { id: true, userId: true, role: true, jobTitle: true, bio: true },
      }),
      this.prisma.attendancePolicy.findUnique({ where: { organizationId } }),
    ]);

    if (!organization) {
      throw new NotFoundException('Organization not found.');
    }
    if (!callerMember) {
      throw new ForbiddenException(ORG_MEMBER_REQUIRED_MESSAGE);
    }

    const content = resolveOnboardingContent(onboardingRecord, organization.name);
    const { roots: orgChart, nodeById } = buildOrgChart(teams, orgMembers);

    const teamIds = teams
      .filter((team) => team.teamMembers.some((tm) => tm.userId === userId))
      .map((team) => team.id);

    const myTeams = teamIds
      .map((teamId) => nodeById.get(teamId))
      .filter((node): node is OrgChartDepartment => node !== undefined)
      .map((node) => ({
        ...node,
        children: node.children.map((child) => ({ ...child, children: [] })),
      }));

    const [schedule, upcomingHolidays] = await Promise.all([
      this.resolveEffectiveSchedule(organizationId, userId, teamIds),
      this.getUpcomingHolidays(organizationId, policy?.timezone ?? DEFAULT_TIMEZONE),
    ]);

    const me: OnboardingMemberProfile = {
      memberId: callerMember.id,
      userId: callerMember.userId,
      name: formatDisplayName(callerMember.user.name, callerMember.user.email),
      email: callerMember.user.email,
      image: callerMember.user.image ?? null,
      role: callerMember.role,
      jobTitle: callerMember.jobTitle ?? null,
      bio: callerMember.bio ?? null,
      onboardingRequired: callerMember.onboardingRequired,
      onboardingCompletedAt: toIsoOrNull(callerMember.onboardingCompletedAt),
      onboardingDismissedAt: toIsoOrNull(callerMember.onboardingDismissedAt),
      shouldShowPrompt:
        content.isEnabled && callerMember.onboardingRequired && callerMember.onboardingCompletedAt === null,
      teamIds,
    };

    return {
      organization: {
        id: organization.id,
        name: organization.name,
        logo: organization.logo ?? null,
      },
      content,
      me,
      orgChart,
      myTeams,
      attendanceSummary: {
        policy: policy ? mapPolicySummary(policy) : null,
        schedule,
        upcomingHolidays,
      },
    };
  }

  async getStatus(organizationId: string, userId: string | undefined): Promise<OnboardingStatusResponse> {
    const [member, onboarding] = await Promise.all([
      this.requireCallerMember(organizationId, userId),
      this.prisma.organizationOnboarding.findUnique({
        where: { organizationId },
        select: { isEnabled: true },
      }),
    ]);

    return buildStatusResponse(onboarding?.isEnabled ?? true, member);
  }

  async completeOnboarding(
    organizationId: string,
    userId: string | undefined,
    dto: CompleteOnboardingDTO,
  ): Promise<OnboardingStatusResponse & { bio: string | null }> {
    const [member, onboarding] = await Promise.all([
      this.requireCallerMember(organizationId, userId),
      this.prisma.organizationOnboarding.findUnique({
        where: { organizationId },
        select: { isEnabled: true },
      }),
    ]);

    const data: Prisma.MemberUpdateInput = {
      onboardingCompletedAt: new Date(),
      onboardingDismissedAt: null,
      ...(dto.bio !== undefined ? { bio: normalizeBio(dto.bio) } : {}),
    };

    const updated = await this.prisma.member.update({
      where: { id: member.id },
      data,
      select: {
        bio: true,
        onboardingRequired: true,
        onboardingCompletedAt: true,
        onboardingDismissedAt: true,
      },
    });

    return {
      ...buildStatusResponse(onboarding?.isEnabled ?? true, updated),
      bio: updated.bio ?? null,
    };
  }

  async dismissOnboarding(
    organizationId: string,
    userId: string | undefined,
  ): Promise<OnboardingStatusResponse> {
    const [member, onboarding] = await Promise.all([
      this.requireCallerMember(organizationId, userId),
      this.prisma.organizationOnboarding.findUnique({
        where: { organizationId },
        select: { isEnabled: true },
      }),
    ]);

    const updated = await this.prisma.member.update({
      where: { id: member.id },
      data: { onboardingDismissedAt: new Date() },
      select: {
        onboardingRequired: true,
        onboardingCompletedAt: true,
        onboardingDismissedAt: true,
      },
    });

    return buildStatusResponse(onboarding?.isEnabled ?? true, updated);
  }

  async updateMyBio(
    organizationId: string,
    userId: string | undefined,
    dto: UpdateMyBioDTO,
  ): Promise<{ bio: string | null }> {
    const member = await this.requireCallerMember(organizationId, userId);

    const updated = await this.prisma.member.update({
      where: { id: member.id },
      data: { bio: normalizeBio(dto.bio) },
      select: { bio: true },
    });

    return { bio: updated.bio ?? null };
  }

  async uploadMyPhoto(
    organizationId: string,
    userId: string | undefined,
    file: Express.Multer.File,
  ): Promise<{ image: string }> {
    await this.requireCallerMember(organizationId, userId);

    const result = await this.cloudinary.uploadImage(
      file,
      `meedo-v3/avatars/${organizationId}`,
    );

    const updated = await this.prisma.user.update({
      where: { id: userId! },
      data: { image: result.secure_url },
      select: { image: true },
    });

    return { image: updated.image ?? result.secure_url };
  }

  async getSettings(organizationId: string, userId: string | undefined): Promise<OnboardingContentData> {
    await resolveAdminActor(this.prisma, organizationId, userId, ONBOARDING_ADMIN_REQUIRED_MESSAGE);

    const [organization, onboarding] = await Promise.all([
      this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true },
      }),
      this.prisma.organizationOnboarding.findUnique({ where: { organizationId } }),
    ]);

    if (!organization) {
      throw new NotFoundException('Organization not found.');
    }

    return resolveOnboardingContent(onboarding, organization.name);
  }

  async updateSettings(
    organizationId: string,
    userId: string | undefined,
    dto: UpdateOnboardingSettingsDTO,
  ): Promise<OnboardingContentData> {
    await resolveAdminActor(this.prisma, organizationId, userId, ONBOARDING_ADMIN_REQUIRED_MESSAGE);

    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true },
    });
    if (!organization) {
      throw new NotFoundException('Organization not found.');
    }

    const sanitized = sanitizeSettingsInput(dto);
    const dbPayload = toPrismaOnboardingData(sanitized);

    const saved = await this.prisma.organizationOnboarding.upsert({
      where: { organizationId },
      create: { organizationId, ...dbPayload },
      update: dbPayload,
    });

    return resolveOnboardingContent(saved, organization.name);
  }

  async resetDefaults(organizationId: string, userId: string | undefined): Promise<OnboardingContentData> {
    await resolveAdminActor(this.prisma, organizationId, userId, ONBOARDING_ADMIN_REQUIRED_MESSAGE);

    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true },
    });
    if (!organization) {
      throw new NotFoundException('Organization not found.');
    }

    const defaults = buildDefaultOnboardingContent(organization.name);
    const dbPayload = toPrismaOnboardingData(defaults);

    const saved = await this.prisma.organizationOnboarding.upsert({
      where: { organizationId },
      create: { organizationId, ...dbPayload },
      update: dbPayload,
    });

    return resolveOnboardingContent(saved, organization.name);
  }

  private async requireCallerMember(organizationId: string, userId: string | undefined) {
    if (!userId) {
      throw new ForbiddenException(ORG_MEMBER_REQUIRED_MESSAGE);
    }

    const member = await this.prisma.member.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: {
        id: true,
        onboardingRequired: true,
        onboardingCompletedAt: true,
        onboardingDismissedAt: true,
      },
    });

    if (!member) {
      throw new ForbiddenException(ORG_MEMBER_REQUIRED_MESSAGE);
    }

    return member;
  }

  /**
   * Resolves the caller's effective weekly schedule in precedence order:
   * 1. Employee override, 2. Team assignment, 3. Active organization default.
   */
  private async resolveEffectiveSchedule(
    organizationId: string,
    userId: string,
    teamIds: string[],
  ): Promise<OnboardingScheduleSummary | null> {
    const employeeAssignment = await this.prisma.employeeScheduleAssignment.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      include: { weeklySchedule: { include: SCHEDULE_DAYS_INCLUDE } },
    });
    if (isUsableSchedule(employeeAssignment?.weeklySchedule)) {
      return formatScheduleSummary(employeeAssignment.weeklySchedule, 'employee');
    }

    if (teamIds.length > 0) {
      const teamAssignment = await this.prisma.teamScheduleAssignment.findFirst({
        where: {
          organizationId,
          teamId: { in: teamIds },
          weeklySchedule: { isActive: true, isArchived: false },
        },
        orderBy: { createdAt: 'asc' },
        include: { weeklySchedule: { include: SCHEDULE_DAYS_INCLUDE } },
      });
      if (isUsableSchedule(teamAssignment?.weeklySchedule)) {
        return formatScheduleSummary(teamAssignment.weeklySchedule, 'team');
      }
    }

    const orgDefault = await this.prisma.weeklySchedule.findFirst({
      where: {
        organizationId,
        isDefault: true,
        isActive: true,
        isArchived: false,
      },
      include: SCHEDULE_DAYS_INCLUDE,
    });
    if (orgDefault) {
      return formatScheduleSummary(orgDefault, 'organization_default');
    }

    return null;
  }

  private async getUpcomingHolidays(
    organizationId: string,
    timezone: string,
  ): Promise<OnboardingHolidaySummary[]> {
    const startOfToday = getStartOfTodayInTimezone(timezone);
    const holidays = await this.prisma.holiday.findMany({
      where: {
        organizationId,
        date: { gte: startOfToday },
      },
      orderBy: [{ date: 'asc' }, { name: 'asc' }],
      take: UPCOMING_HOLIDAY_LIMIT,
      select: {
        id: true,
        name: true,
        date: true,
        type: true,
      },
    });

    return holidays.map((holiday) => ({
      id: holiday.id,
      name: holiday.name,
      date: holiday.date.toISOString().slice(0, 10),
      type: holiday.type,
    }));
  }
}

function isUsableSchedule(
  schedule: ScheduleWithShiftDays | null | undefined,
): schedule is ScheduleWithShiftDays {
  return Boolean(schedule && schedule.isActive !== false && schedule.isArchived !== true);
}

function formatScheduleSummary(
  schedule: ScheduleWithShiftDays,
  source: OnboardingScheduleSummary['source'],
): OnboardingScheduleSummary {
  const days = [...schedule.days]
    .sort((a, b) => WEEKDAY_ORDER.indexOf(a.dayOfWeek) - WEEKDAY_ORDER.indexOf(b.dayOfWeek))
    .map((day) => ({
      dayOfWeek: day.dayOfWeek,
      isWorkingDay: day.isWorkingDay,
      expectedSource: day.expectedSource ?? null,
      trackLateness: day.trackLateness,
      shift: day.shift
        ? {
            name: day.shift.name,
            startTime: day.shift.startTime,
            endTime: day.shift.endTime,
            breakMinutes: day.shift.breakMinutes,
            isFlexible: day.shift.isFlexible,
          }
        : null,
    }));

  return {
    name: schedule.name,
    source,
    days,
  };
}

function mapPolicySummary(policy: AttendancePolicy): OnboardingAttendancePolicySummary {
  return {
    timezone: policy.timezone,
    standardHoursPerDay: policy.standardHoursPerDay,
    standardHoursPerWeek: policy.standardHoursPerWeek,
    graceMinutes: policy.graceMinutes,
    lunchMinutes: policy.lunchMinutes,
    lunchIsPaid: policy.lunchIsPaid,
    overtimeAfterHoursPerDay: policy.overtimeAfterHoursPerDay,
    overtimeMultiplier: policy.overtimeMultiplier,
    restDayMultiplier: policy.restDayMultiplier,
    nightDifferentialMultiplier: policy.nightDifferentialMultiplier,
    nightDifferentialStart: policy.nightDifferentialStart,
    nightDifferentialEnd: policy.nightDifferentialEnd,
  };
}

/**
 * Builds the nested org chart tree preserving [sortOrder asc, name asc] ordering.
 * Broken parent references, self-cycles, and multi-node cycles are safely promoted to roots.
 */
function buildOrgChart(
  teams: RawTeamRow[],
  orgMembers: OrgMemberRow[],
): { roots: OrgChartDepartment[]; nodeById: Map<string, OrgChartDepartment> } {
  const memberByUserId = new Map<string, OrgMemberRow>();
  for (const member of orgMembers) {
    memberByUserId.set(member.userId, member);
  }

  const nodeById = new Map<string, OrgChartDepartment>();
  for (const team of teams) {
    const members = buildDepartmentMembers(team, memberByUserId);
    const leads = members.filter((person) => person.isLead);

    nodeById.set(team.id, {
      id: team.id,
      name: team.name,
      parentTeamId: team.parentTeamId,
      description: team.description ?? null,
      welcomeMessage: team.welcomeMessage ?? null,
      sortOrder: team.sortOrder,
      memberCount: members.length,
      leads,
      members,
      children: [],
    });
  }

  const roots: OrgChartDepartment[] = [];
  const attachedParentById = new Map<string, string>();

  for (const team of teams) {
    const node = nodeById.get(team.id);
    if (!node) continue;

    const parent = team.parentTeamId ? nodeById.get(team.parentTeamId) : undefined;
    if (!parent || wouldCreateCycle(node.id, parent.id, attachedParentById)) {
      roots.push(node);
      continue;
    }

    parent.children.push(node);
    attachedParentById.set(node.id, parent.id);
  }

  return { roots, nodeById };
}

function buildDepartmentMembers(
  team: RawTeamRow,
  memberByUserId: Map<string, OrgMemberRow>,
): OrgChartPerson[] {
  const members: OrgChartPerson[] = [];

  for (const tm of team.teamMembers) {
    const orgMember = memberByUserId.get(tm.userId);
    if (!orgMember) continue;

    members.push({
      memberId: orgMember.id,
      userId: tm.user.id,
      name: formatDisplayName(tm.user.name, tm.user.email),
      email: tm.user.email,
      image: tm.user.image ?? null,
      role: orgMember.role,
      jobTitle: orgMember.jobTitle ?? null,
      bio: orgMember.bio ?? null,
      isLead: tm.isLead,
    });
  }

  members.sort((a, b) => {
    if (a.isLead !== b.isLead) return a.isLead ? -1 : 1;
    const caseInsensitive = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    return caseInsensitive !== 0 ? caseInsensitive : a.name.localeCompare(b.name);
  });

  return members;
}

function wouldCreateCycle(
  childId: string,
  candidateParentId: string,
  attachedParentById: Map<string, string>,
): boolean {
  let cursor: string | undefined = candidateParentId;
  while (cursor !== undefined) {
    if (cursor === childId) return true;
    cursor = attachedParentById.get(cursor);
  }
  return false;
}

function buildStatusResponse(
  isEnabled: boolean,
  member: MemberStatusFields,
): OnboardingStatusResponse {
  const completed = member.onboardingCompletedAt !== null;
  const dismissed = member.onboardingDismissedAt !== null;
  const shouldShowBanner = isEnabled && member.onboardingRequired && !completed;
  const shouldAutoLaunch = shouldShowBanner && !dismissed;

  return {
    isEnabled,
    onboardingRequired: member.onboardingRequired,
    onboardingCompletedAt: toIsoOrNull(member.onboardingCompletedAt),
    onboardingDismissedAt: toIsoOrNull(member.onboardingDismissedAt),
    shouldShowBanner,
    shouldAutoLaunch,
  };
}

function resolveOnboardingContent(
  record: OrganizationOnboarding | null,
  organizationName: string,
): OnboardingContentData {
  const defaults = buildDefaultOnboardingContent(organizationName);
  if (!record) return defaults;

  return {
    isEnabled: record.isEnabled,
    welcomeHeadline: record.welcomeHeadline,
    welcomeSubheadline: record.welcomeSubheadline ?? '',
    ceoMessage: record.ceoMessage,
    ceoName: record.ceoName ?? '',
    ceoTitle: record.ceoTitle ?? '',
    companyStory: record.companyStory ?? '',
    mission: record.mission ?? '',
    vision: record.vision ?? '',
    coreValues: parseCoreValues(record.coreValues, defaults.coreValues),
    rules: parseRules(record.rules, defaults.rules),
    benefits: parseBenefits(record.benefits, defaults.benefits),
    walkthroughSteps: parseWalkthroughSteps(record.walkthroughSteps, defaults.walkthroughSteps),
    acknowledgmentText: record.acknowledgmentText,
  };
}

function sanitizeSettingsInput(dto: UpdateOnboardingSettingsDTO): OnboardingContentData {
  return {
    isEnabled: dto.isEnabled,
    welcomeHeadline: dto.welcomeHeadline.trim(),
    welcomeSubheadline: dto.welcomeSubheadline?.trim() ?? '',
    ceoMessage: dto.ceoMessage.trim(),
    ceoName: dto.ceoName?.trim() ?? '',
    ceoTitle: dto.ceoTitle?.trim() ?? '',
    companyStory: dto.companyStory?.trim() ?? '',
    mission: dto.mission?.trim() ?? '',
    vision: dto.vision?.trim() ?? '',
    coreValues: dto.coreValues.map((item) => ({
      id: item.id.trim(),
      title: item.title.trim(),
      description: item.description.trim(),
      icon: item.icon.trim(),
    })),
    rules: dto.rules.map((item) => ({
      id: item.id.trim(),
      title: item.title.trim(),
      category: item.category.trim(),
      summary: item.summary.trim(),
      points: cleanStringList(item.points),
      icon: item.icon.trim(),
    })),
    benefits: dto.benefits.map((item) => ({
      id: item.id.trim(),
      title: item.title.trim(),
      category: item.category.trim(),
      description: item.description.trim(),
      highlights: cleanStringList(item.highlights),
      icon: item.icon.trim(),
    })),
    walkthroughSteps: dto.walkthroughSteps.map((item) => ({
      id: item.id.trim(),
      title: item.title.trim(),
      route: item.route.trim(),
      summary: item.summary.trim(),
      steps: cleanStringList(item.steps),
      icon: item.icon.trim(),
    })),
    acknowledgmentText: dto.acknowledgmentText.trim(),
  };
}

function toPrismaOnboardingData(content: OnboardingContentData) {
  return {
    isEnabled: content.isEnabled,
    welcomeHeadline: content.welcomeHeadline,
    welcomeSubheadline: content.welcomeSubheadline,
    ceoMessage: content.ceoMessage,
    ceoName: content.ceoName,
    ceoTitle: content.ceoTitle,
    companyStory: content.companyStory,
    mission: content.mission,
    vision: content.vision,
    coreValues: content.coreValues as unknown as Prisma.InputJsonValue,
    rules: content.rules as unknown as Prisma.InputJsonValue,
    benefits: content.benefits as unknown as Prisma.InputJsonValue,
    walkthroughSteps: content.walkthroughSteps as unknown as Prisma.InputJsonValue,
    acknowledgmentText: content.acknowledgmentText,
  };
}

function parseCoreValues(raw: unknown, fallback: OnboardingCoreValue[]): OnboardingCoreValue[] {
  if (!Array.isArray(raw)) return fallback;
  const entries = raw as unknown[];

  const parsed: OnboardingCoreValue[] = [];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (!isRecord(entry)) continue;
    const title = readString(entry.title);
    if (!title) continue;

    parsed.push({
      id: readString(entry.id) || `value-${index + 1}`,
      title,
      description: readString(entry.description),
      icon: readString(entry.icon),
    });
  }

  return entries.length > 0 && parsed.length === 0 ? fallback : parsed;
}

function parseRules(raw: unknown, fallback: OnboardingRuleItem[]): OnboardingRuleItem[] {
  if (!Array.isArray(raw)) return fallback;
  const entries = raw as unknown[];

  const parsed: OnboardingRuleItem[] = [];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (!isRecord(entry)) continue;
    const title = readString(entry.title);
    if (!title) continue;

    parsed.push({
      id: readString(entry.id) || `rule-${index + 1}`,
      title,
      category: readString(entry.category),
      summary: readString(entry.summary),
      points: parseStringArray(entry.points),
      icon: readString(entry.icon),
    });
  }

  return entries.length > 0 && parsed.length === 0 ? fallback : parsed;
}

function parseBenefits(raw: unknown, fallback: OnboardingBenefitItem[]): OnboardingBenefitItem[] {
  if (!Array.isArray(raw)) return fallback;
  const entries = raw as unknown[];

  const parsed: OnboardingBenefitItem[] = [];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (!isRecord(entry)) continue;
    const title = readString(entry.title);
    if (!title) continue;

    parsed.push({
      id: readString(entry.id) || `benefit-${index + 1}`,
      title,
      category: readString(entry.category),
      description: readString(entry.description),
      highlights: parseStringArray(entry.highlights),
      icon: readString(entry.icon),
    });
  }

  return entries.length > 0 && parsed.length === 0 ? fallback : parsed;
}

function parseWalkthroughSteps(
  raw: unknown,
  fallback: OnboardingWalkthroughStep[],
): OnboardingWalkthroughStep[] {
  if (!Array.isArray(raw)) return fallback;
  const entries = raw as unknown[];

  const parsed: OnboardingWalkthroughStep[] = [];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (!isRecord(entry)) continue;
    const title = readString(entry.title);
    if (!title) continue;

    parsed.push({
      id: readString(entry.id) || `walkthrough-${index + 1}`,
      title,
      route: readString(entry.route),
      summary: readString(entry.summary),
      steps: parseStringArray(entry.steps),
      icon: readString(entry.icon),
    });
  }

  return entries.length > 0 && parsed.length === 0 ? fallback : parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function cleanStringList(values: string[]): string[] {
  return values.map((item) => item.trim()).filter((item) => item.length > 0);
}

function normalizeBio(bio: string | null): string | null {
  const trimmed = bio?.trim();
  return trimmed ? trimmed : null;
}

function formatDisplayName(name: string | null, email: string): string {
  const trimmed = name?.trim();
  return trimmed ? trimmed : email;
}

function toIsoOrNull(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}

/** UTC midnight representing today's calendar date in the organization's timezone. */
function getStartOfTodayInTimezone(timezone: string, now: Date = new Date()): Date {
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const [year, month, day] = formatted.split('-').map(Number);
    if (year && month && day) {
      return new Date(Date.UTC(year, month - 1, day));
    }
  } catch {
    // Fall back to UTC calendar day when timezone identifier is invalid.
  }

  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
