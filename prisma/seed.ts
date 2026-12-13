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
import { legacyStableId, stableId } from './seed-id';
import { assertSafeSeedTarget } from './seed-target';

const ORG_NAME = 'Geoplan Philippines Inc.';
const ORG_SLUG = 'geoplan-philippines-inc';
const DEFAULT_MEMBER_PASSWORD = 'default123';
const WORKDAY_COUNT = 10;

const TEAM_SEEDS = [
  {
    name: 'System Developer',
    legacyName: 'IT / System Developer',
  },
  {
    name: 'Business Development',
    legacyName: 'Business Development Group',
  },
  {
    name: 'Sales',
  },
  {
    name: 'Marketing',
  },
] as const;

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
  role: 'member' | 'owner';
  teamName?: TeamName;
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
  },
  {
    name: 'Ace Gabriel',
    email: 'acegabriel0809@gmail.com',
    password: 'pogingace',
    employeeCode: 'DEMO-SD-001',
    role: 'member',
    teamName: 'System Developer',
  },
  {
    name: 'Mary Jairelle Mangune',
    email: 'geo.maryjairellemangune@gmail.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SD-002',
    role: 'member',
    teamName: 'System Developer',
  },
  {
    name: 'Miguel Santos',
    email: 'demo.miguel.santos@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SD-003',
    role: 'member',
    teamName: 'System Developer',
  },
  {
    name: 'Lara Reyes',
    email: 'demo.lara.reyes@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SD-004',
    role: 'member',
    teamName: 'System Developer',
  },
  {
    name: 'Marco Villanueva',
    email: 'demo.marco.villanueva@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-BD-001',
    role: 'member',
    teamName: 'Business Development',
  },
  {
    name: 'Sofia Mendoza',
    email: 'demo.sofia.mendoza@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-BD-002',
    role: 'member',
    teamName: 'Business Development',
  },
  {
    name: 'Daniel Cruz',
    email: 'demo.daniel.cruz@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SALES-001',
    role: 'member',
    teamName: 'Sales',
  },
  {
    name: 'Angela Torres',
    email: 'demo.angela.torres@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-SALES-002',
    role: 'member',
    teamName: 'Sales',
  },
  {
    name: 'Luis Navarro',
    email: 'demo.luis.navarro@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-MKT-001',
    role: 'member',
    teamName: 'Marketing',
  },
  {
    name: 'Bea Ramos',
    email: 'demo.bea.ramos@geoplanph.com',
    password: DEFAULT_MEMBER_PASSWORD,
    employeeCode: 'DEMO-MKT-002',
    role: 'member',
    teamName: 'Marketing',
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
  { ticketNumber: 910001, title: 'Implement attendance report filters', teamName: 'System Developer', categoryName: 'Change Request', statusName: 'Done', priority: TicketPriority.HIGH },
  { ticketNumber: 910002, title: 'Complete timesheet-ticket linking', teamName: 'System Developer', categoryName: 'Software & Applications', statusName: 'Done', priority: TicketPriority.HIGH },
  { ticketNumber: 910003, title: 'Prepare partner demo proposal', teamName: 'Business Development', categoryName: 'Service Request', statusName: 'Done', priority: TicketPriority.MEDIUM },
  { ticketNumber: 910004, title: 'Replace sales demo tablet', teamName: 'Sales', categoryName: 'Hardware & Devices', statusName: 'Done', priority: TicketPriority.HIGH },
  { ticketNumber: 910005, title: 'Publish product awareness campaign', teamName: 'Marketing', categoryName: 'Service Request', statusName: 'Done', priority: TicketPriority.MEDIUM },
  { ticketNumber: 910101, title: 'Add dashboard CSV export', teamName: 'System Developer', categoryName: 'Change Request', statusName: 'Todo', priority: TicketPriority.MEDIUM },
  { ticketNumber: 910102, title: 'Investigate mobile attendance login failures', teamName: 'System Developer', categoryName: 'Incident', statusName: 'In Progress', priority: TicketPriority.HIGH },
  { ticketNumber: 910103, title: 'Improve ticket notification copy', teamName: 'System Developer', categoryName: 'Software & Applications', statusName: 'In Review', priority: TicketPriority.LOW },
  { ticketNumber: 910104, title: 'Schedule partner discovery workshop', teamName: 'Business Development', categoryName: 'Service Request', statusName: 'Todo', priority: TicketPriority.MEDIUM },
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
    update: { role: seed.role },
    create: { organizationId, userId: user.id, role: seed.role },
  });

  return { id: user.id, memberId: member.id, email: user.email };
}

async function seedTeams(organizationId: string): Promise<Map<TeamName, string>> {
  const teams = new Map<TeamName, string>();

  for (const seed of TEAM_SEEDS) {
    let team = await prisma.team.findUnique({
      where: { organizationId_name: { organizationId, name: seed.name } },
    });
    if (!team && 'legacyName' in seed) {
      const legacyTeam = await prisma.team.findUnique({
        where: { organizationId_name: { organizationId, name: seed.legacyName } },
      });
      if (legacyTeam) {
        team = await prisma.team.update({ where: { id: legacyTeam.id }, data: { name: seed.name } });
      }
    }
    if (!team) {
      team = await prisma.team.create({ data: { name: seed.name, organizationId } });
    }
    teams.set(seed.name, team.id);
  }

  return teams;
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
      graceMinutes: 15,
      lunchMinutes: 60,
      lunchIsPaid: false,
    },
    create: {
      organizationId,
      timezone: 'Asia/Manila',
      standardHoursPerDay: 8,
      standardHoursPerWeek: 40,
      graceMinutes: 15,
      lunchMinutes: 60,
      lunchIsPaid: false,
    },
  });

  const shift = await prisma.shift.upsert({
    where: { organizationId_name: { organizationId, name: 'Demo Day Shift' } },
    update: {
      startTime: '08:00',
      endTime: '17:00',
      breakMinutes: 60,
      graceMinutes: 15,
      crossesMidnight: false,
      isFlexible: false,
      isActive: true,
      isArchived: false,
      color: '#3B82F6',
    },
    create: {
      name: 'Demo Day Shift',
      startTime: '08:00',
      endTime: '17:00',
      breakMinutes: 60,
      graceMinutes: 15,
      crossesMidnight: false,
      isFlexible: false,
      isActive: true,
      isArchived: false,
      color: '#3B82F6',
      organizationId,
    },
  });

  const schedule = await prisma.weeklySchedule.upsert({
    where: { organizationId_name: { organizationId, name: 'Demo Monday-Friday' } },
    update: { isDefault: true, isActive: true, isArchived: false },
    create: {
      name: 'Demo Monday-Friday',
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
    await prisma.weeklyScheduleDay.upsert({
      where: {
        weeklyScheduleId_dayOfWeek: { weeklyScheduleId: schedule.id, dayOfWeek },
      },
      update: {
        isWorkingDay,
        expectedSource: isWorkingDay ? AttendanceSource.OFFICE : null,
        trackLateness: isWorkingDay,
        shiftId: isWorkingDay ? shift.id : null,
      },
      create: {
        weeklyScheduleId: schedule.id,
        dayOfWeek,
        isWorkingDay,
        expectedSource: isWorkingDay ? AttendanceSource.OFFICE : null,
        trackLateness: isWorkingDay,
        shiftId: isWorkingDay ? shift.id : null,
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
    await prisma.teamMember.upsert({
      where: { teamId_userId: { teamId: teamIds.get(seed.teamName)!, userId: member.id } },
      update: {},
      create: { teamId: teamIds.get(seed.teamName)!, userId: member.id },
    });
    teamMembers.get(seed.teamName)!.push(member);
  }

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
