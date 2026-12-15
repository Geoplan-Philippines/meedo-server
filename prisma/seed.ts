import {
  AttendanceEventType,
  AttendanceOrigin,
  AttendanceSource,
  DayOfWeek,
  TicketActivityType,
  TicketPriority,
  TimesheetEntryStatus,
  TimesheetWorkType,
} from '@prisma/client';
import { hashPassword } from 'better-auth/crypto';

import { SYSTEM_STATUSES } from '../src/common/constants/statuses.constants';
import { auth } from '../src/core/auth/auth';
import { prisma } from '../src/core/database/prisma.client';
import { buildDefaultOnboardingContent } from '../src/modules/onboarding/onboarding-defaults';
import { legacyStableId, stableId } from './seed-id';
import { assertSafeSeedTarget } from './seed-target';

const ORG_NAME = 'Geoplan Philippines, Inc.';
const ORG_SLUG = 'geoplan-philippines-inc';
const DEFAULT_MEMBER_PASSWORD = 'default123';
const WORKDAY_COUNT = 10;

interface TeamSeed {
  name: string;
  legacyName?: string;
  parentName?: string;
  sortOrder: number;
  description: string;
  welcomeMessage: string;
}

const TEAM_SEEDS = [
  {
    name: 'President/CEO',
    sortOrder: 0,
    description: 'Executive leadership guiding company vision, strategy, client partnerships, and cross-department alignment.',
    welcomeMessage: 'Our door is always open — bring ideas, raise blockers early, and take pride in building something meaningful together.',
  },
  {
    name: 'Admin',
    legacyName: 'Business Development',
    parentName: 'President/CEO',
    sortOrder: 1,
    description: 'Human resources, office operations, government compliance, facilities, and employee onboarding & support.',
    welcomeMessage: 'Need help with company IDs, biometrics, government benefits, or office logistics? Admin is your first stop!',
  },
  {
    name: 'Sales',
    parentName: 'President/CEO',
    sortOrder: 2,
    description: 'Client acquisition, proposals, account management, and commercial partnerships across enterprise accounts.',
    welcomeMessage: 'Welcome to Sales! Pair up with your team lead during your first week to walk through active accounts and proposal workflows.',
  },
  {
    name: 'AV / Audio Visual',
    parentName: 'President/CEO',
    sortOrder: 3,
    description: 'Design, installation, commissioning, and on-site support for commercial audio-visual and conferencing systems.',
    welcomeMessage: 'Welcome to the AV team! Coordinate with the AV lead for your site safety orientation, equipment checklist, and field schedule.',
  },
  {
    name: 'Finance',
    parentName: 'President/CEO',
    sortOrder: 4,
    description: 'Accounting, payroll, billing, client invoicing, reimbursements, and financial planning.',
    welcomeMessage: 'Welcome to Finance! Reach out for payroll enrollment, expense reimbursement procedures, and billing schedules.',
  },
  {
    name: 'Marketing',
    parentName: 'President/CEO',
    sortOrder: 5,
    description: 'Brand identity, digital campaigns, website leads, newsletters, and event/product communications.',
    welcomeMessage: 'Welcome to Marketing! Dive into our brand guidelines, campaign calendar, and CRM lead pipelines inside Meedo.',
  },
  {
    name: 'IT & Operations',
    parentName: 'President/CEO',
    sortOrder: 6,
    description: 'Umbrella division overseeing field technical engineering, service delivery operations, and internal software development.',
    welcomeMessage: 'Welcome to IT & Operations — home to our Technical and System Developers teams powering Geoplan and client deployments.',
  },
  {
    name: 'Technical',
    parentName: 'IT & Operations',
    sortOrder: 1,
    description: 'Infrastructure setup, hardware servicing, network troubleshooting, field maintenance, and technical SLA support.',
    welcomeMessage: 'Welcome to Technical! Check in with the Technical Lead for toolkits, escalation procedures, and ticket SLA targets.',
  },
  {
    name: 'System Developers',
    legacyName: 'System Developer',
    parentName: 'IT & Operations',
    sortOrder: 2,
    description: 'Full-stack engineering, internal ERP (Meedo), client software integrations, automation, and quality assurance.',
    welcomeMessage: 'Welcome to System Developers! Ask your lead for repository access, local dev setup, and your starter onboarding ticket.',
  },
] as const satisfies readonly TeamSeed[];

type TeamName = (typeof TEAM_SEEDS)[number]['name'];

const TICKET_CATEGORY_SEEDS = [
  { name: 'Incident', description: 'Unexpected interruptions or degraded services that need to be restored.' },
  { name: 'Service Request', description: 'Standard requests for access, information, or an existing service.' },
  { name: 'Change Request', description: 'Planned changes to a system, service, or configuration.' },
  { name: 'Software & Applications', description: 'Issues and requests involving business software or applications.' },
  { name: 'Hardware & Devices', description: 'Issues and requests involving computers, peripherals, or mobile devices.' },
] as const;

type TicketCategoryName = (typeof TICKET_CATEGORY_SEEDS)[number]['name'];

interface UserSeed {
  name: string;
  email: string;
  password: string;
  employeeCode: string;
  role: 'member' | 'owner' | 'admin';
  teamName?: TeamName;
  jobTitle?: string;
  bio?: string;
  image?: string;
  isLead?: boolean;
  onboardingRequired?: boolean;
}

interface SeededUser {
  id: string;
  memberId: string;
  email: string;
}

const USER_SEEDS: UserSeed[] = [
  {
    name: 'Geoplan Admin',
    email: 'admin@geoplanph.com',
    password: 'admin123',
    employeeCode: 'DEMO-ADMIN-001',
    role: 'owner',
    teamName: 'President/CEO',
    jobTitle: 'President & Chief Executive Officer',
    bio: 'Leading Geoplan Philippines with a focus on engineering excellence, client trust, and team growth.',
    isLead: true,
  },
  {
    name: 'Marco Villanueva',
    email: 'demo.marco.villanueva@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-BD-001',
    role: 'admin',
    teamName: 'Admin',
    jobTitle: 'HR & Admin Manager',
    bio: 'Handles people operations, workplace policies, and making sure every new teammate feels right at home.',
    isLead: true,
  },
  {
    name: 'Sofia Mendoza',
    email: 'demo.sofia.mendoza@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-BD-002',
    role: 'member',
    teamName: 'Admin',
    jobTitle: 'Admin & HR Specialist',
    bio: 'Coordinates employee records, biometrics enrollment, and day-to-day office operations.',
  },
  {
    name: 'Daniel Cruz',
    email: 'demo.daniel.cruz@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SALES-001',
    role: 'member',
    teamName: 'Sales',
    jobTitle: 'Sales Manager',
    bio: 'Partners with enterprise clients to scope solutions and build long-term relationships.',
    isLead: true,
  },
  {
    name: 'Angela Torres',
    email: 'demo.angela.torres@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SALES-002',
    role: 'member',
    teamName: 'Sales',
    jobTitle: 'Account Executive',
    bio: 'Manages proposals, client demos, and account renewals across Metro Manila.',
  },
  {
    name: 'Rafael Bautista',
    email: 'demo.rafael.bautista@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-AV-001',
    role: 'member',
    teamName: 'AV / Audio Visual',
    jobTitle: 'Audio Visual Lead Engineer',
    bio: 'Designs and commissions boardroom, auditorium, and digital signage AV systems.',
    isLead: true,
  },
  {
    name: 'Carlo Navarro',
    email: 'demo.carlo.navarro@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-AV-002',
    role: 'member',
    teamName: 'AV / Audio Visual',
    jobTitle: 'AV Systems Technician',
    bio: 'Specializes in on-site AV wiring, calibration, and preventive system maintenance.',
  },
  {
    name: 'Clarissa Aquino',
    email: 'demo.clarissa.aquino@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-FIN-001',
    role: 'member',
    teamName: 'Finance',
    jobTitle: 'Finance & Accounting Head',
    bio: 'Oversees payroll, statutory remittances, client billing, and annual budgeting.',
    isLead: true,
  },
  {
    name: 'Patricia Lim',
    email: 'demo.patricia.lim@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-FIN-002',
    role: 'member',
    teamName: 'Finance',
    jobTitle: 'Accounting Associate',
    bio: 'Processes reimbursements, vendor disbursements, and monthly financial reconciliations.',
  },
  {
    name: 'Luis Navarro',
    email: 'demo.luis.navarro@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-MKT-001',
    role: 'member',
    teamName: 'Marketing',
    jobTitle: 'Marketing Lead',
    bio: 'Drives brand storytelling, digital campaigns, and lead generation across channels.',
    isLead: true,
  },
  {
    name: 'Bea Ramos',
    email: 'demo.bea.ramos@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-MKT-002',
    role: 'member',
    teamName: 'Marketing',
    jobTitle: 'Content & Digital Specialist',
    bio: 'Crafts social campaigns, client case studies, and company newsletters.',
  },
  {
    name: 'Paolo Mercado',
    email: 'demo.paolo.mercado@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-ITO-001',
    role: 'admin',
    teamName: 'IT & Operations',
    jobTitle: 'Head of IT & Operations',
    bio: 'Leads technical service delivery, infrastructure reliability, and engineering teams.',
    isLead: true,
  },
  {
    name: 'Jerome Dizon',
    email: 'demo.jerome.dizon@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-TECH-001',
    role: 'member',
    teamName: 'Technical',
    jobTitle: 'Technical Support Lead',
    bio: 'Manages field deployments, network diagnostics, and client technical SLAs.',
    isLead: true,
  },
  {
    name: 'Kevin Morales',
    email: 'demo.kevin.morales@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-TECH-002',
    role: 'member',
    teamName: 'Technical',
    jobTitle: 'Field Technical Engineer',
    bio: 'Handles on-site hardware installation, network maintenance, and rapid incident response.',
  },
  {
    name: 'Ace Gabriel',
    email: 'acegabriel0809@gmail.com',
    password: 'pogingace',
    employeeCode: 'DEMO-SD-001',
    role: 'member',
    teamName: 'System Developers',
    jobTitle: 'Lead System Developer',
    bio: 'Architects core Meedo services and mentors engineers across full-stack releases.',
    isLead: true,
  },
  {
    name: 'Mary Jairelle Mangune',
    email: 'geo.maryjairellemangune@gmail.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SD-002',
    role: 'member',
    teamName: 'System Developers',
    jobTitle: 'Full-Stack Developer',
    bio: 'Builds internal web applications, dashboards, and seamless API integrations.',
  },
  {
    name: 'Miguel Santos',
    email: 'demo.miguel.santos@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SD-003',
    role: 'member',
    teamName: 'System Developers',
    jobTitle: 'Backend Developer',
    bio: 'Focuses on database performance, authentication, and reliable integrations.',
  },
  {
    name: 'Lara Reyes',
    email: 'demo.lara.reyes@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SD-004',
    role: 'member',
    teamName: 'System Developers',
    jobTitle: 'Frontend Engineer',
    bio: 'Crafts accessible interfaces and component libraries in Angular.',
  },
  {
    name: 'Jamie Rivera',
    email: 'demo.new.hire@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SD-005',
    role: 'member',
    teamName: 'System Developers',
    jobTitle: 'Junior System Developer',
    onboardingRequired: true,
  },
];

interface TicketSeed {
  ticketNumber: number;
  title: string;
  teamName: TeamName;
  categoryName: TicketCategoryName;
  statusName: 'Done' | 'Todo' | 'In Progress' | 'In Review';
  priority: TicketPriority;
}

const TICKET_SEEDS: TicketSeed[] = [
  { ticketNumber: 910001, title: 'Implement attendance report filters', teamName: 'System Developers', categoryName: 'Change Request', statusName: 'Done', priority: TicketPriority.HIGH },
  { ticketNumber: 910002, title: 'Complete timesheet-ticket linking', teamName: 'System Developers', categoryName: 'Software & Applications', statusName: 'Done', priority: TicketPriority.HIGH },
  { ticketNumber: 910003, title: 'Prepare partner demo proposal', teamName: 'Admin', categoryName: 'Service Request', statusName: 'Done', priority: TicketPriority.MEDIUM },
  { ticketNumber: 910004, title: 'Replace sales demo tablet', teamName: 'Sales', categoryName: 'Hardware & Devices', statusName: 'Done', priority: TicketPriority.HIGH },
  { ticketNumber: 910005, title: 'Publish product awareness campaign', teamName: 'Marketing', categoryName: 'Service Request', statusName: 'Done', priority: TicketPriority.MEDIUM },
  { ticketNumber: 910101, title: 'Add dashboard CSV export', teamName: 'System Developers', categoryName: 'Change Request', statusName: 'Todo', priority: TicketPriority.MEDIUM },
  { ticketNumber: 910102, title: 'Investigate mobile attendance login failures', teamName: 'System Developers', categoryName: 'Incident', statusName: 'In Progress', priority: TicketPriority.HIGH },
  { ticketNumber: 910103, title: 'Improve ticket notification copy', teamName: 'System Developers', categoryName: 'Software & Applications', statusName: 'In Review', priority: TicketPriority.LOW },
  { ticketNumber: 910104, title: 'Schedule partner discovery workshop', teamName: 'Admin', categoryName: 'Service Request', statusName: 'Todo', priority: TicketPriority.MEDIUM },
  { ticketNumber: 910105, title: 'Follow up with high-value leads', teamName: 'Sales', categoryName: 'Service Request', statusName: 'In Progress', priority: TicketPriority.URGENT },
];

interface SeededTicket {
  id: string;
  title: string;
}

function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function manilaToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

function previousWorkdays(count: number, now = new Date()): string[] {
  const cursor = new Date(`${manilaToday(now)}T00:00:00.000Z`);
  const result: string[] = [];

  while (result.length < count) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) result.push(dateOnly(cursor));
  }

  return result.reverse();
}

function utcDate(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

function manilaInstant(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+08:00`);
}

function addUtcDays(date: string, days: number): string {
  const value = utcDate(date);
  value.setUTCDate(value.getUTCDate() + days);
  return dateOnly(value);
}

async function seedOrgUser(organizationId: string, seed: UserSeed): Promise<SeededUser> {
  let user = await prisma.user.findUnique({ where: { email: seed.email } });
  if (!user) {
    // Bypass auth.api.signUpEmail (blocked by disableSignUp:true); create directly.
    user = await prisma.user.create({
      data: {
        id: stableId(`user:${seed.email}`),
        email: seed.email,
        name: seed.name,
        emailVerified: true,
      },
    });
  }

  user = await prisma.user.update({
    where: { id: user.id },
    data: {
      name: seed.name,
      emailVerified: true,
      employeeCode: seed.employeeCode,
      ...(seed.image ? { image: seed.image } : {}),
    },
  });

  const password = await hashPassword(seed.password);
  const accountKey = `account:${seed.email}`;
  await prisma.account.updateMany({
    where: { id: legacyStableId(accountKey), userId: user.id, providerId: 'credential' },
    data: { id: stableId(accountKey) },
  });
  const credentials = await prisma.account.updateMany({
    where: { userId: user.id, providerId: 'credential' },
    data: { password },
  });
  if (credentials.count === 0) {
    await prisma.account.create({
      data: {
        id: stableId(accountKey),
        accountId: user.id,
        providerId: 'credential',
        password,
        userId: user.id,
      },
    });
  }

  const member = await prisma.member.upsert({
    where: { organizationId_userId: { organizationId, userId: user.id } },
    update: {
      role: seed.role,
      jobTitle: seed.jobTitle ?? null,
      ...(seed.bio !== undefined ? { bio: seed.bio } : {}),
      ...(seed.onboardingRequired !== undefined ? { onboardingRequired: seed.onboardingRequired } : {}),
    },
    create: {
      organizationId,
      userId: user.id,
      role: seed.role,
      jobTitle: seed.jobTitle ?? null,
      bio: seed.bio ?? null,
      onboardingRequired: seed.onboardingRequired ?? false,
    },
  });

  return { id: user.id, memberId: member.id, email: user.email };
}

async function seedTeams(organizationId: string): Promise<Map<TeamName, string>> {
  const teams = new Map<TeamName, string>();

  // First pass: ensure every team row exists with metadata.
  for (const seed of TEAM_SEEDS) {
    let team = await prisma.team.findUnique({
      where: { organizationId_name: { organizationId, name: seed.name } },
    });
    if (!team && 'legacyName' in seed && seed.legacyName) {
      const legacyTeam = await prisma.team.findUnique({
        where: { organizationId_name: { organizationId, name: seed.legacyName } },
      });
      if (legacyTeam) {
        team = await prisma.team.update({ where: { id: legacyTeam.id }, data: { name: seed.name } });
      }
    }
    const metadata = {
      description: seed.description,
      welcomeMessage: seed.welcomeMessage,
      sortOrder: seed.sortOrder,
    };
    if (!team) {
      team = await prisma.team.create({ data: { name: seed.name, organizationId, ...metadata } });
    } else {
      team = await prisma.team.update({ where: { id: team.id }, data: metadata });
    }
    teams.set(seed.name, team.id);
  }

  // Second pass: wire parentTeamId hierarchy.
  for (const seed of TEAM_SEEDS) {
    const teamId = teams.get(seed.name)!;
    const parentTeamId = 'parentName' in seed && seed.parentName ? (teams.get(seed.parentName) ?? null) : null;
    await prisma.team.update({
      where: { id: teamId },
      data: { parentTeamId },
    });
  }

  return teams;
}

async function seedOnboarding(organizationId: string): Promise<void> {
  const defaults = buildDefaultOnboardingContent(ORG_NAME);
  await prisma.organizationOnboarding.upsert({
    where: { organizationId },
    update: {},
    create: {
      organizationId,
      isEnabled: defaults.isEnabled,
      welcomeHeadline: defaults.welcomeHeadline,
      welcomeSubheadline: defaults.welcomeSubheadline,
      ceoMessage: defaults.ceoMessage,
      ceoName: 'Geoplan Executive Office',
      ceoTitle: defaults.ceoTitle,
      companyStory: defaults.companyStory,
      mission: defaults.mission,
      vision: defaults.vision,
      coreValues: defaults.coreValues as unknown as object,
      rules: defaults.rules as unknown as object,
      benefits: defaults.benefits as unknown as object,
      walkthroughSteps: defaults.walkthroughSteps as unknown as object,
      acknowledgmentText: defaults.acknowledgmentText,
    },
  });
}

async function seedStatusesAndCategories(organizationId: string): Promise<{
  statusIds: Map<string, string>;
  categoryIds: Map<TicketCategoryName, string>;
}> {
  const statusIds = new Map<string, string>();
  for (const status of SYSTEM_STATUSES) {
    const record = await prisma.ticketStatus.upsert({
      where: { organizationId_name: { organizationId, name: status.name } },
      update: { color: status.color, category: status.category, isArchived: false, isSystem: true },
      create: { ...status, organizationId, isSystem: true },
    });
    statusIds.set(record.name, record.id);
  }

  const categoryIds = new Map<TicketCategoryName, string>();
  for (const seed of TICKET_CATEGORY_SEEDS) {
    const category = await prisma.ticketCategory.upsert({
      where: { organizationId_name: { organizationId, name: seed.name } },
      update: { description: seed.description },
      create: {
        name: seed.name,
        description: seed.description,
        organizationId,
      },
    });
    categoryIds.set(seed.name, category.id);
  }

  return { statusIds, categoryIds };
}

/** Remove the old team-as-category demo rows once no tickets depend on them.
 *  Referenced rows are preserved so rerunning the seed never unclassifies user data. */
async function cleanupLegacyTeamCategories(organizationId: string): Promise<void> {
  await prisma.ticketCategory.deleteMany({
    where: {
      organizationId,
      tickets: { none: {} },
      OR: TEAM_SEEDS.map((seed) => ({
        name: seed.name,
        description: `${seed.name} demo tickets`,
      })),
    },
  });
}

async function seedWorkSchedule(
  organizationId: string,
  teamIds: Map<TeamName, string>,
): Promise<void> {
  await prisma.attendancePolicy.upsert({
    where: { organizationId },
    update: {
      timezone: 'Asia/Manila',
      standardHoursPerDay: 8,
      standardHoursPerWeek: 40,
      graceMinutes: 5,
      lunchMinutes: 60,
      lunchIsPaid: false,
      overtimeAfterHoursPerDay: 8,
      nightDifferentialMultiplier: 1.1,
      nightDifferentialStart: '22:00',
      nightDifferentialEnd: '06:00',
    },
    create: {
      organizationId,
      timezone: 'Asia/Manila',
      standardHoursPerDay: 8,
      standardHoursPerWeek: 40,
      graceMinutes: 5,
      lunchMinutes: 60,
      lunchIsPaid: false,
      overtimeAfterHoursPerDay: 8,
      nightDifferentialMultiplier: 1.1,
      nightDifferentialStart: '22:00',
      nightDifferentialEnd: '06:00',
    },
  });

  // Migrate legacy demo shift name cleanly so existing references stay intact.
  const officeShiftName = 'Geoplan Office Shift';
  const legacyShift = await prisma.shift.findUnique({
    where: { organizationId_name: { organizationId, name: 'Demo Day Shift' } },
  });
  const existingOfficeShift = await prisma.shift.findUnique({
    where: { organizationId_name: { organizationId, name: officeShiftName } },
  });
  if (legacyShift && !existingOfficeShift) {
    await prisma.shift.update({
      where: { id: legacyShift.id },
      data: { name: officeShiftName },
    });
  }

  const officeShift = await prisma.shift.upsert({
    where: { organizationId_name: { organizationId, name: officeShiftName } },
    update: {
      startTime: '08:00',
      endTime: '18:00',
      breakMinutes: 60,
      graceMinutes: 5,
      crossesMidnight: false,
      isFlexible: false,
      isActive: true,
      isArchived: false,
      color: '#0B4EA2',
    },
    create: {
      name: officeShiftName,
      startTime: '08:00',
      endTime: '18:00',
      breakMinutes: 60,
      graceMinutes: 5,
      crossesMidnight: false,
      isFlexible: false,
      isActive: true,
      isArchived: false,
      color: '#0B4EA2',
      organizationId,
    },
  });

  const fridayWfhShift = await prisma.shift.upsert({
    where: { organizationId_name: { organizationId, name: 'Friday WFH (4 hrs)' } },
    update: {
      startTime: '08:00',
      endTime: '12:00',
      breakMinutes: 0,
      graceMinutes: 5,
      crossesMidnight: false,
      isFlexible: false,
      isActive: true,
      isArchived: false,
      color: '#146347',
    },
    create: {
      name: 'Friday WFH (4 hrs)',
      startTime: '08:00',
      endTime: '12:00',
      breakMinutes: 0,
      graceMinutes: 5,
      crossesMidnight: false,
      isFlexible: false,
      isActive: true,
      isArchived: false,
      color: '#146347',
      organizationId,
    },
  });

  const scheduleName = 'Geoplan Standard Workweek';
  const legacySchedule = await prisma.weeklySchedule.findUnique({
    where: { organizationId_name: { organizationId, name: 'Demo Monday-Friday' } },
  });
  const existingSchedule = await prisma.weeklySchedule.findUnique({
    where: { organizationId_name: { organizationId, name: scheduleName } },
  });
  if (legacySchedule && !existingSchedule) {
    await prisma.weeklySchedule.update({
      where: { id: legacySchedule.id },
      data: { name: scheduleName },
    });
  }

  const schedule = await prisma.weeklySchedule.upsert({
    where: { organizationId_name: { organizationId, name: scheduleName } },
    update: { isDefault: true, isActive: true, isArchived: false },
    create: {
      name: scheduleName,
      isDefault: true,
      isActive: true,
      isArchived: false,
      organizationId,
    },
  });

  const days = [
    DayOfWeek.SUNDAY,
    DayOfWeek.MONDAY,
    DayOfWeek.TUESDAY,
    DayOfWeek.WEDNESDAY,
    DayOfWeek.THURSDAY,
    DayOfWeek.FRIDAY,
    DayOfWeek.SATURDAY,
  ];
  for (const dayOfWeek of days) {
    const isWorkingDay = dayOfWeek !== DayOfWeek.SUNDAY && dayOfWeek !== DayOfWeek.SATURDAY;
    const isFriday = dayOfWeek === DayOfWeek.FRIDAY;
    const expectedSource = !isWorkingDay
      ? null
      : isFriday
        ? AttendanceSource.WFH
        : AttendanceSource.OFFICE;
    const shiftId = !isWorkingDay
      ? null
      : isFriday
        ? fridayWfhShift.id
        : officeShift.id;

    await prisma.weeklyScheduleDay.upsert({
      where: {
        weeklyScheduleId_dayOfWeek: { weeklyScheduleId: schedule.id, dayOfWeek },
      },
      update: {
        isWorkingDay,
        expectedSource,
        trackLateness: isWorkingDay,
        shiftId,
      },
      create: {
        weeklyScheduleId: schedule.id,
        dayOfWeek,
        isWorkingDay,
        expectedSource,
        trackLateness: isWorkingDay,
        shiftId,
      },
    });
  }

  for (const teamId of teamIds.values()) {
    await prisma.teamScheduleAssignment.upsert({
      where: { teamId },
      update: { organizationId, weeklyScheduleId: schedule.id },
      create: { organizationId, teamId, weeklyScheduleId: schedule.id },
    });
  }
}

/** Remove only the old internal demo client/projects. Apptivo-backed records have
 *  a source ID and are never matched. Dependent demo work stays available but
 *  becomes unassigned, which is supported by both tickets and timesheets. */
async function cleanupSeededProjects(organizationId: string): Promise<void> {
  const projects = await prisma.project.findMany({
    where: {
      organizationId,
      apptivoId: null,
      displayName: { in: [
        'Meedo Platform Improvements',
        'Partner Growth Program',
        'Sales Pipeline Enablement',
        'Product Awareness Campaign',
      ] },
      client: { is: { apptivoId: null, displayName: 'Geoplan Demo Operations' } },
    },
    select: { id: true },
  });
  const projectIds = projects.map((project) => project.id);
  if (projectIds.length) {
    await prisma.timesheetEntry.updateMany({
      where: { organizationId, projectId: { in: projectIds } },
      data: { projectId: null, projectDescription: null },
    });
    await prisma.tickets.updateMany({
      where: { organizationId, projectId: { in: projectIds } },
      data: { projectId: null },
    });
    await prisma.project.deleteMany({ where: { id: { in: projectIds }, organizationId } });
  }
  await prisma.client.deleteMany({
    where: {
      organizationId,
      apptivoId: null,
      displayName: 'Geoplan Demo Operations',
      projects: { none: {} },
    },
  });
}

async function seedTickets(params: {
  organizationId: string;
  admin: SeededUser;
  teamIds: Map<TeamName, string>;
  categoryIds: Map<TicketCategoryName, string>;
  statusIds: Map<string, string>;
  teamMembers: Map<TeamName, SeededUser[]>;
  workDates: string[];
}): Promise<Map<TeamName, { completed: SeededTicket[]; open: SeededTicket[] }>> {
  const {
    organizationId,
    admin,
    teamIds,
    categoryIds,
    statusIds,
    teamMembers,
    workDates,
  } = params;
  const result = new Map<TeamName, { completed: SeededTicket[]; open: SeededTicket[] }>();
  const createdAt = manilaInstant(workDates[0], '07:30');
  const standardResolvedAt = manilaInstant(workDates[5], '17:30');
  const marketingResolvedAt = manilaInstant(workDates[workDates.length - 1], '17:30');
  const dueDate = manilaInstant(addUtcDays(workDates[workDates.length - 1], 7), '17:00');

  for (const team of TEAM_SEEDS) result.set(team.name, { completed: [], open: [] });

  for (const seed of TICKET_SEEDS) {
    const completed = seed.statusName === 'Done';
    const resolvedAt = completed
      ? seed.teamName === 'Marketing' ? marketingResolvedAt : standardResolvedAt
      : null;
    const ticketStatusId = statusIds.get(seed.statusName)!;
    const ticketData = {
      title: seed.title,
      description: `Demo work item for the ${seed.teamName} team.`,
      priority: seed.priority,
      isArchived: false,
      teamId: teamIds.get(seed.teamName)!,
      projectId: null,
      categoryId: categoryIds.get(seed.categoryName)!,
      ticketStatusId,
      createdById: admin.id,
      firstRespondedAt: seed.statusName === 'Todo' ? null : manilaInstant(workDates[0], '09:00'),
      resolvedAt,
      dueDate: completed ? resolvedAt : dueDate,
      createdAt,
      updatedAt: resolvedAt ?? createdAt,
    };
    const ticketKey = `ticket:${seed.ticketNumber}`;
    const ticketId = stableId(ticketKey);
    await prisma.tickets.updateMany({
      where: {
        id: legacyStableId(ticketKey),
        organizationId,
        ticketNumber: seed.ticketNumber,
      },
      data: { id: ticketId },
    });
    const ticketUsingNumber = await prisma.tickets.findUnique({
      where: { organizationId_ticketNumber: { organizationId, ticketNumber: seed.ticketNumber } },
      select: { id: true },
    });
    if (ticketUsingNumber && ticketUsingNumber.id !== ticketId) {
      throw new Error(`Demo ticket number ${seed.ticketNumber} is already used by a non-demo ticket.`);
    }
    const ticket = await prisma.tickets.upsert({
      where: { id: ticketId },
      update: { ticketNumber: seed.ticketNumber, ...ticketData },
      create: {
        id: ticketId,
        organizationId,
        ticketNumber: seed.ticketNumber,
        ...ticketData,
      },
    });

    for (const member of teamMembers.get(seed.teamName) ?? []) {
      await prisma.ticketAssignee.upsert({
        where: { ticketId_memberId: { ticketId: ticket.id, memberId: member.memberId } },
        update: {},
        create: { ticketId: ticket.id, memberId: member.memberId },
      });
    }

    const createdActivityKey = `ticket-activity:${seed.ticketNumber}:created`;
    const createdActivityId = stableId(createdActivityKey);
    await prisma.ticketActivity.updateMany({
      where: { id: legacyStableId(createdActivityKey), ticketId: ticket.id },
      data: { id: createdActivityId },
    });
    await prisma.ticketActivity.upsert({
      where: { id: createdActivityId },
      update: {
        ticketId: ticket.id,
        actorMemberId: admin.memberId,
        type: TicketActivityType.CREATED,
        meta: { source: 'demo-seed' },
        createdAt,
      },
      create: {
        id: createdActivityId,
        ticketId: ticket.id,
        actorMemberId: admin.memberId,
        type: TicketActivityType.CREATED,
        meta: { source: 'demo-seed' },
        createdAt,
      },
    });
    if (resolvedAt) {
      const completedActivityKey = `ticket-activity:${seed.ticketNumber}:completed`;
      const completedActivityId = stableId(completedActivityKey);
      await prisma.ticketActivity.updateMany({
        where: { id: legacyStableId(completedActivityKey), ticketId: ticket.id },
        data: { id: completedActivityId },
      });
      await prisma.ticketActivity.upsert({
        where: { id: completedActivityId },
        update: {
          ticketId: ticket.id,
          actorMemberId: admin.memberId,
          type: TicketActivityType.STATUS_CHANGED,
          meta: { from: statusIds.get('In Progress')!, to: statusIds.get('Done')! },
          createdAt: resolvedAt,
        },
        create: {
          id: completedActivityId,
          ticketId: ticket.id,
          actorMemberId: admin.memberId,
          type: TicketActivityType.STATUS_CHANGED,
          meta: { from: statusIds.get('In Progress')!, to: statusIds.get('Done')! },
          createdAt: resolvedAt,
        },
      });
    }

    result.get(seed.teamName)![completed ? 'completed' : 'open'].push({
      id: ticket.id,
      title: ticket.title,
    });
  }

  return result;
}

async function seedAttendanceAndTimesheets(params: {
  organizationId: string;
  admin: SeededUser;
  teamMembers: Map<TeamName, SeededUser[]>;
  ticketsByTeam: Map<TeamName, { completed: SeededTicket[]; open: SeededTicket[] }>;
  workDates: string[];
}): Promise<{ attendanceCount: number; leaveCount: number; timesheetCount: number }> {
  const { organizationId, admin, teamMembers, ticketsByTeam, workDates } = params;
  const leaveDayByEmail = new Map<string, number>([
    ['geo.maryjairellemangune@gmail.com', 2],
    ['demo.sofia.mendoza@geoplanph.com', 4],
    ['demo.angela.torres@geoplanph.com', 6],
    ['demo.bea.ramos@geoplanph.com', 8],
  ]);
  let attendanceCount = 0;
  let leaveCount = 0;
  let timesheetCount = 0;

  for (const [teamIndex, team] of TEAM_SEEDS.entries()) {
    const members = teamMembers.get(team.name) ?? [];
    const teamTickets = ticketsByTeam.get(team.name)!;
    if (teamTickets.completed.length === 0 && teamTickets.open.length === 0) continue;

    for (const [memberIndex, member] of members.entries()) {
      for (const [dayIndex, workDate] of workDates.entries()) {
        const isLeave = leaveDayByEmail.get(member.email) === dayIndex;
        const attendanceDate = manilaInstant(workDate, '00:00');
        const eventPrefix = `demo-seed:${member.id}:${workDate}:`;
        let timesheetLocation = 'OFC - DW';
        await prisma.attendanceEvent.deleteMany({
          where: { employeeId: member.id, externalId: { startsWith: eventPrefix } },
        });

        if (isLeave) {
          // LEAVE is a timesheet work type; leave days intentionally have no clock punches.
          await prisma.attendance.deleteMany({
            where: { employeeId: member.id, date: attendanceDate },
          });
          leaveCount += 1;
        } else {
          const isLate = (teamIndex + memberIndex + dayIndex) % 7 === 0;
          const isWfh = (teamIndex + memberIndex + dayIndex) % 5 === 2;
          timesheetLocation = isWfh ? 'WFH - Home' : 'OFC - DW';
          const source = isWfh ? AttendanceSource.WFH : AttendanceSource.OFFICE;
          const firstIn = manilaInstant(workDate, isLate ? '08:30' : '08:00');
          const lastOut = new Date(firstIn.getTime() + 8 * 60 * 60 * 1000);
          const inEventType = isWfh ? AttendanceEventType.WFH_IN : AttendanceEventType.OFFICE_IN;
          const outEventType = isWfh ? AttendanceEventType.WFH_OUT : AttendanceEventType.OFFICE_OUT;

          await prisma.attendance.upsert({
            where: { employeeId_date: { employeeId: member.id, date: attendanceDate } },
            update: { firstIn, lastOut, billableHours: 8 },
            create: {
              employeeId: member.id,
              date: attendanceDate,
              firstIn,
              lastOut,
              billableHours: 8,
            },
          });
          await prisma.attendanceEvent.createMany({
            data: [
              {
                employeeId: member.id,
                source,
                eventType: inEventType,
                origin: AttendanceOrigin.MANUAL,
                externalId: `${eventPrefix}in`,
                timestamp: firstIn,
                attendanceDate,
              },
              {
                employeeId: member.id,
                source,
                eventType: outEventType,
                origin: AttendanceOrigin.MANUAL,
                externalId: `${eventPrefix}out`,
                timestamp: lastOut,
                attendanceDate,
              },
            ],
          });
          attendanceCount += 1;
        }

        const useCompletedTicket = dayIndex < 6 || teamTickets.open.length === 0;
        const candidateTickets = useCompletedTicket ? teamTickets.completed : teamTickets.open;
        const ticket = candidateTickets[(memberIndex + dayIndex) % candidateTickets.length];
        const submittedAt = manilaInstant(workDate, '17:00');
        const approvedAt = manilaInstant(workDate, '18:00');
        const entryKey = `timesheet:${member.email}:${workDate}`;
        const entryId = stableId(entryKey);
        await prisma.timesheetEntry.updateMany({
          where: {
            id: legacyStableId(entryKey),
            organizationId,
            userId: member.id,
            workDate: utcDate(workDate),
          },
          data: { id: entryId },
        });
        const entryData = isLeave
          ? {
              organizationId,
              userId: member.id,
              projectId: null,
              ticketId: null,
              description: 'Approved leave',
              workDate: utcDate(workDate),
              hours: 8,
              location: 'LEAVE',
              workType: TimesheetWorkType.LEAVE,
              task: 'Approved leave',
              projectDescription: null,
              isOvertime: false,
              isNightDifferential: false,
              status: TimesheetEntryStatus.APPROVED,
              submittedAt,
              approvedAt,
              approvedByMemberId: admin.memberId,
              rejectedAt: null,
              rejectedByMemberId: null,
              rejectionReason: null,
              createdAt: manilaInstant(workDate, '08:00'),
              updatedAt: approvedAt,
            }
          : {
              organizationId,
              userId: member.id,
              projectId: null,
              ticketId: ticket.id,
              description: ticket.title,
              workDate: utcDate(workDate),
              hours: 8,
              location: timesheetLocation,
              workType: TimesheetWorkType.REGULAR,
              task: ticket.title,
              projectDescription: null,
              isOvertime: false,
              isNightDifferential: false,
              status: TimesheetEntryStatus.APPROVED,
              submittedAt,
              approvedAt,
              approvedByMemberId: admin.memberId,
              rejectedAt: null,
              rejectedByMemberId: null,
              rejectionReason: null,
              createdAt: manilaInstant(workDate, '08:00'),
              updatedAt: approvedAt,
            };

        await prisma.timesheetEntry.upsert({
          where: { id: entryId },
          update: entryData,
          create: { id: entryId, ...entryData },
        });
        timesheetCount += 1;
      }
    }
  }

  return { attendanceCount, leaveCount, timesheetCount };
}

async function main(): Promise<void> {
  assertSafeSeedTarget(process.env);
  console.info('Seeding production demo data...');

  const organization = await prisma.organization.upsert({
    where: { slug: ORG_SLUG },
    update: { name: ORG_NAME },
    create: { name: ORG_NAME, slug: ORG_SLUG },
  });
  const teamIds = await seedTeams(organization.id);
  const { statusIds, categoryIds } = await seedStatusesAndCategories(organization.id);

  const seededUsers = new Map<string, SeededUser>();
  for (const seed of USER_SEEDS) {
    seededUsers.set(seed.email, await seedOrgUser(organization.id, seed));
  }
  const admin = seededUsers.get('admin@geoplanph.com')!;
  const teamMembers = new Map<TeamName, SeededUser[]>();
  for (const team of TEAM_SEEDS) teamMembers.set(team.name, []);
  for (const seed of USER_SEEDS) {
    if (!seed.teamName) continue;
    const member = seededUsers.get(seed.email)!;
    const teamId = teamIds.get(seed.teamName)!;
    await prisma.teamMember.upsert({
      where: { teamId_userId: { teamId, userId: member.id } },
      update: { isLead: seed.isLead ?? false },
      create: { teamId, userId: member.id, isLead: seed.isLead ?? false },
    });
    teamMembers.get(seed.teamName)!.push(member);
  }

  await seedOnboarding(organization.id);
  await seedWorkSchedule(organization.id, teamIds);
  await cleanupSeededProjects(organization.id);
  const workDates = previousWorkdays(WORKDAY_COUNT);
  const ticketsByTeam = await seedTickets({
    organizationId: organization.id,
    admin,
    teamIds,
    categoryIds,
    statusIds,
    teamMembers,
    workDates,
  });
  await cleanupLegacyTeamCategories(organization.id);
  const history = await seedAttendanceAndTimesheets({
    organizationId: organization.id,
    admin,
    teamMembers,
    ticketsByTeam,
    workDates,
  });

  console.info(
    `Seed complete: ${USER_SEEDS.length} users, ${TEAM_SEEDS.length} teams, ` +
    `${TICKET_SEEDS.filter((ticket) => ticket.statusName === 'Done').length} completed tickets, ` +
    `${TICKET_SEEDS.filter((ticket) => ticket.statusName !== 'Done').length} open tickets, ` +
    `${history.attendanceCount} attendance records, ${history.leaveCount} leave days, ` +
    `${history.timesheetCount} timesheet entries (${workDates[0]} to ${workDates.at(-1)}).`,
  );
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
