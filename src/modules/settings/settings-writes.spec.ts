import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { PrismaService } from '../../core/database/prisma.service';
import { SlaPoliciesController } from '../sla/sla-policies.controller';
import { SlaPoliciesService } from '../sla/sla-policies.service';
import { ScheduleResolverService } from './attendance/assignments/resolver/schedule-resolver.service';
import { ScheduleAssignmentsController } from './attendance/assignments/schedule-assignments.controller';
import { ScheduleAssignmentsService } from './attendance/assignments/schedule-assignments.service';
import { HolidaysController } from './attendance/holidays/holidays.controller';
import { HolidaysService } from './attendance/holidays/holidays.service';
import { AttendancePolicyController } from './attendance/policy/attendance-policy.controller';
import { AttendancePolicyService } from './attendance/policy/attendance-policy.service';
import { ShiftsController } from './attendance/shifts/shifts.controller';
import { ShiftsService } from './attendance/shifts/shifts.service';
import { WeeklySchedulesController } from './attendance/weekly-schedules/weekly-schedules.controller';
import { WeeklySchedulesService } from './attendance/weekly-schedules/weekly-schedules.service';
import { StatusesController } from './statuses/statuses.controller';
import { StatusesService } from './statuses/statuses.service';
import { TeamsController } from './teams/teams.controller';
import { TeamsService } from './teams/teams.service';

const id = '11111111-1111-4111-8111-111111111111';
const org = 'example-org';
const ACTOR_USER_ID = 'actor-user';

/** One row shape that satisfies every service's reads (ownership checks, SLA times, documents). */
const row = {
  id,
  organizationId: org,
  name: 'Example',
  isSystem: false,
  isArchived: false,
  documentUrl: 'https://example.test/sla.pdf',
  firstResponseMinutes: 60,
  resolutionMinutes: 480,
  priority: 'HIGH',
  projectId: null,
  days: [],
};

type HttpMethod = 'post' | 'patch' | 'put' | 'delete';

/** Every admin-only write from the permission gap list, with a valid body. */
const writes: ReadonlyArray<readonly [HttpMethod, string, object | undefined]> = [
  ['post', '/settings/statuses', { name: 'Waiting on client' }],
  ['patch', `/settings/statuses/${id}`, { name: 'Renamed' }],
  ['patch', `/settings/statuses/${id}/archive`, undefined],
  ['patch', `/settings/statuses/${id}/restore`, undefined],
  ['patch', '/settings/attendance/policy', { standardHoursPerDay: 8 }],
  ['post', '/settings/attendance/shifts', { name: 'Day', startTime: '08:00', endTime: '17:00' }],
  ['patch', `/settings/attendance/shifts/${id}`, { name: 'Renamed' }],
  ['patch', `/settings/attendance/shifts/${id}/archive`, undefined],
  ['patch', `/settings/attendance/shifts/${id}/restore`, undefined],
  ['post', '/settings/attendance/holidays', { name: 'Founding Day', date: '2026-03-01' }],
  ['post', '/settings/attendance/holidays/generate', { year: 2026 }],
  ['delete', '/settings/attendance/holidays?year=2026', undefined],
  ['patch', `/settings/attendance/holidays/${id}`, { name: 'Renamed' }],
  ['delete', `/settings/attendance/holidays/${id}`, undefined],
  ['post', '/settings/attendance/weekly-schedules', { name: 'Office week' }],
  ['patch', `/settings/attendance/weekly-schedules/${id}`, { name: 'Renamed' }],
  ['put', `/settings/attendance/weekly-schedules/${id}/days`, { days: [] }],
  ['patch', `/settings/attendance/weekly-schedules/${id}/default`, undefined],
  ['delete', `/settings/attendance/weekly-schedules/${id}`, undefined],
  ['put', `/settings/attendance/assignments/teams/${id}`, { weeklyScheduleId: id }],
  ['delete', `/settings/attendance/assignments/teams/${id}`, undefined],
  ['put', `/settings/attendance/assignments/employees/${id}`, { weeklyScheduleId: id }],
  ['delete', `/settings/attendance/assignments/employees/${id}`, undefined],
  ['post', '/sla-policies', { name: 'Standard', priority: 'HIGH', firstResponseMinutes: 60, resolutionMinutes: 480 }],
  ['patch', `/sla-policies/${id}`, { name: 'Renamed' }],
  ['patch', `/sla-policies/${id}/document`, { documentUrl: 'https://example.test/new.pdf' }],
  ['delete', `/sla-policies/${id}/document`, undefined],
  ['delete', `/sla-policies/${id}`, undefined],
  ['post', `/settings/teams/${id}/members`, { userId: id }],
  ['delete', `/settings/teams/${id}/members/${id}`, undefined],
];

const WRITE_METHODS = ['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany'] as const;

/**
 * A model delegate whose lookups by id find `row` and whose other lookups
 * (duplicate-name and duplicate-policy checks) find nothing.
 */
const delegate = () => ({
  findFirst: jest.fn(({ where }: { where?: { id?: unknown } }) =>
    Promise.resolve(typeof where?.id === 'string' ? row : null),
  ),
  findUniqueOrThrow: jest.fn().mockResolvedValue(row),
  findMany: jest.fn().mockResolvedValue([]),
  count: jest.fn().mockResolvedValue(0),
  create: jest.fn().mockResolvedValue(row),
  createMany: jest.fn().mockResolvedValue({ count: 1 }),
  update: jest.fn().mockResolvedValue(row),
  updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  upsert: jest.fn().mockResolvedValue(row),
  delete: jest.fn().mockResolvedValue(row),
  deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
});

describe('Every admin-only settings and SLA write checks the acting organization role', () => {
  let app: INestApplication;
  let role = 'member';
  const writable = {
    ticketStatus: delegate(),
    attendancePolicy: delegate(),
    shift: delegate(),
    holiday: delegate(),
    weeklySchedule: delegate(),
    weeklyScheduleDay: delegate(),
    teamScheduleAssignment: delegate(),
    employeeScheduleAssignment: delegate(),
    slaPolicy: delegate(),
    teamMember: delegate(),
  };
  const transaction = jest.fn();
  const db = {
    ...writable,
    member: {
      findUnique: jest.fn(() => Promise.resolve({ id: 'actor-member', role })),
      findFirst: jest.fn().mockResolvedValue({ id: 'target-member' }),
    },
    team: delegate(),
    $transaction: transaction,
  };
  transaction.mockImplementation((run: (client: typeof db) => unknown) => run(db));
  const fetchHolidays = jest.spyOn(globalThis, 'fetch');

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        StatusesController,
        AttendancePolicyController,
        ShiftsController,
        HolidaysController,
        WeeklySchedulesController,
        ScheduleAssignmentsController,
        SlaPoliciesController,
        TeamsController,
      ],
      providers: [
        StatusesService,
        AttendancePolicyService,
        ShiftsService,
        HolidaysService,
        WeeklySchedulesService,
        ScheduleAssignmentsService,
        SlaPoliciesService,
        TeamsService,
        { provide: ScheduleResolverService, useValue: {} },
        { provide: PrismaService, useValue: db },
      ],
    }).compile();

    app = module.createNestApplication();
    app.use((req: { user?: unknown; session?: unknown }, _res: unknown, next: () => void) => {
      req.user = { id: ACTOR_USER_ID };
      req.session = { user: req.user, session: { activeOrganizationId: org } };
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    // The holiday import calls an external provider; answer with one holiday instead.
    fetchHolidays.mockResolvedValue(
      new Response(JSON.stringify([{ date: '2026-01-01', localName: 'Bagong Taon', name: "New Year's Day" }]), {
        status: 200,
      }),
    );
  });

  afterAll(async () => {
    fetchHolidays.mockRestore();
    await app?.close();
  });

  const expectedSuccess = (method: HttpMethod, path: string): number => {
    if (method === 'post') return 201;
    if (method === 'delete' && /^\/sla-policies\/[^/]+$/.test(path)) return 204;
    return 200;
  };

  for (const [method, path, body] of writes) {
    it.each(['member', 'admin', 'owner'])(`${method.toUpperCase()} ${path} as %s`, async (actorRole) => {
      role = actorRole;

      const response = await request(app.getHttpServer())[method](path).send(body);

      expect(db.member.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { organizationId_userId: { organizationId: org, userId: ACTOR_USER_ID } },
        }),
      );
      if (actorRole !== 'member') {
        expect(response.status).toBe(expectedSuccess(method, path));
        return;
      }
      expect(response.status).toBe(403);
      for (const model of Object.values(writable)) {
        for (const write of WRITE_METHODS) {
          expect(model[write]).not.toHaveBeenCalled();
        }
      }
      expect(db.$transaction).not.toHaveBeenCalled();
      expect(fetchHolidays).not.toHaveBeenCalled();
    });
  }

  it('leaves reads open to members', async () => {
    role = 'member';
    const reads = ['/settings/attendance/policy', `/settings/attendance/shifts/`, `/settings/attendance/weekly-schedules/${id}`];
    db.attendancePolicy.upsert.mockResolvedValue(row);
    db.weeklySchedule.findFirst.mockResolvedValue(row);

    for (const path of reads) {
      const response = await request(app.getHttpServer()).get(path);
      expect(response.status).toBe(200);
    }
    expect(db.member.findUnique).not.toHaveBeenCalled();
  });
});
