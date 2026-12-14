import ExcelJS from 'exceljs';
import { AttendanceEventType, AttendanceOrigin, TimesheetEntryStatus, TimesheetWorkType } from '@prisma/client';

import { ReportSources, buildDeploymentReport } from './deployment-report.builder';
import { buildDeploymentReportWorkbook } from './exports/deployment-report-excel';
import { reportFilename } from './exports/deployment-report-format';
import { buildDeploymentReportPdfDocument } from './exports/deployment-report-pdf-document';

const DEPLOYMENT_ID = 'deployment-meralco';
const OTHER_DEPLOYMENT_ID = 'deployment-other-client';
const CHESTER = { id: 'user-chester', name: 'Chester', email: 'chester@example.com', employeeCode: 'GP-001' };

const calendar = (date: string) => new Date(`${date}T00:00:00.000Z`);
/** Attendance day key: the instant of Manila midnight. */
const dayKey = (date: string) => new Date(`${date}T00:00:00+08:00`);
const manila = (dateTime: string) => new Date(`${dateTime}:00+08:00`);

function closedDay(date: string, deploymentId: string | null) {
  return {
    employeeId: CHESTER.id,
    date: dayKey(date),
    firstIn: manila(`${date}T08:00`),
    lastOut: manila(`${date}T17:00`),
    billableHours: 9,
    sessionOpenedAt: null,
    deploymentId,
  };
}

function entry(date: string, overrides: Partial<ReportSources['entries'][number]> = {}): ReportSources['entries'][number] {
  return {
    id: `entry-${date}-${overrides.workType ?? 'REGULAR'}-${overrides.isOvertime ? 'ot' : 'rg'}`,
    userId: CHESTER.id,
    workDate: calendar(date),
    hours: 8,
    description: 'Line survey',
    task: 'Survey',
    isOvertime: false,
    isNightDifferential: false,
    workType: TimesheetWorkType.REGULAR,
    status: TimesheetEntryStatus.APPROVED,
    approvedAt: manila(`${date}T18:00`),
    createdAt: manila(`${date}T17:30`),
    approvedBy: { user: { name: 'Admin', email: 'admin@example.com' } },
    project: { displayName: 'Meralco Project Resource Support', quoteSubject: null, workOrderNumber: 'WO-1001' },
    ...overrides,
  };
}

function punch(id: string, date: string, time: string, eventType: AttendanceEventType, origin: AttendanceOrigin = AttendanceOrigin.MANUAL) {
  return {
    id,
    employeeId: CHESTER.id,
    attendanceDate: dayKey(date),
    timestamp: manila(`${date}T${time}`),
    eventType,
    origin,
    latitude: 14.5869,
    longitude: 121.0614,
    correction: null,
  };
}

function sources(overrides: Partial<ReportSources> = {}): ReportSources {
  return {
    client: { id: 'client-1', name: 'Manila Electric Company' },
    from: '2026-06-01',
    to: '2026-06-09',
    now: manila('2026-06-10T12:00'),
    deployments: [{ id: DEPLOYMENT_ID, name: 'Meralco manpower 2026', startDate: calendar('2026-01-01'), endDate: calendar('2026-06-30'), isArchived: false }],
    members: [{ deploymentId: DEPLOYMENT_ID, startDate: calendar('2026-01-01'), endDate: calendar('2026-06-30'), user: CHESTER }],
    attendances: [
      closedDay('2026-06-01', DEPLOYMENT_ID), // verified
      closedDay('2026-06-02', DEPLOYMENT_ID), // timesheet not approved
      closedDay('2026-06-03', DEPLOYMENT_ID), // no timesheet
      { ...closedDay('2026-06-04', DEPLOYMENT_ID), lastOut: null, billableHours: null, sessionOpenedAt: manila('2026-06-04T08:00') },
      closedDay('2026-06-05', null), // internal: not listed
      closedDay('2026-06-06', OTHER_DEPLOYMENT_ID), // another client: not listed
      { ...closedDay('2026-06-09', DEPLOYMENT_ID), lastOut: null, billableHours: null, sessionOpenedAt: manila('2026-06-10T07:00') },
    ],
    entries: [
      entry('2026-06-01'),
      entry('2026-06-01', { isOvertime: true, hours: 2 }),
      entry('2026-06-01', { workType: TimesheetWorkType.LEAVE, hours: 1 }),
      entry('2026-06-02', { status: TimesheetEntryStatus.SUBMITTED, approvedAt: null, approvedBy: null }),
      entry('2026-06-05'),
      entry('2026-06-08'), // no attendance, approved
    ],
    punches: [
      punch('p1', '2026-06-01', '07:58', AttendanceEventType.OFFICE_ACCESS, AttendanceOrigin.BIOMETRICS),
      punch('p2', '2026-06-01', '08:00', AttendanceEventType.FIELD_IN),
      punch('p3', '2026-06-01', '17:00', AttendanceEventType.FIELD_OUT),
      punch('p4', '2026-06-05', '08:00', AttendanceEventType.OFFICE_IN),
    ],
    ...overrides,
  };
}

describe('buildDeploymentReport', () => {
  const report = buildDeploymentReport(sources());
  const [person] = report.people;
  const markOf = (date: string) => person.days.find((day) => day.date === date)?.mark;

  it('marks each client day and leaves out internal and other-client days', () => {
    expect(person.days.map((day) => [day.date, day.mark])).toEqual([
      ['2026-06-01', 'VERIFIED'],
      ['2026-06-02', 'TIMESHEET_NOT_APPROVED'],
      ['2026-06-03', 'NO_TIMESHEET'],
      ['2026-06-04', 'MISSING_TIME_OUT'],
      ['2026-06-08', 'NO_ATTENDANCE'],
      ['2026-06-09', 'IN_PROGRESS'],
    ]);
    expect(markOf('2026-06-05')).toBeUndefined();
    expect(markOf('2026-06-06')).toBeUndefined();
  });

  it('counts approved hours on verified days only, split like payroll, leaving leave out', () => {
    const verified = person.days[0];
    expect(verified.counted).toEqual({ regular: 8, overtime: 2, nightDifferential: 0, restDay: 0, total: 10 });
    expect(verified.timesheetHours).toBe(10);
    expect(verified.clockedHours).toBe(9);
    expect(person.days.slice(1).every((day) => day.counted.total === 0)).toBe(true);
    expect(person.summary).toEqual({
      verifiedDays: 1,
      reviewDays: 5,
      hours: { regular: 8, overtime: 2, nightDifferential: 0, restDay: 0, total: 10 },
    });
    expect(report.totals).toEqual(person.summary);
  });

  it('shows the first clock-in and the closing clock-out with their mode', () => {
    const verified = person.days[0];
    expect(verified.timeIn).toEqual({ at: manila('2026-06-01T07:58'), mode: 'Door tap' });
    expect(verified.timeOut).toEqual({ at: manila('2026-06-01T17:00'), mode: 'Field' });
    expect(verified.projects).toEqual(['Meralco Project Resource Support · WO-1001']);
  });

  it('lists entries and punches of listed days only', () => {
    expect(person.entries.map((item) => [item.date, item.isCounted])).toEqual([
      ['2026-06-01', true],
      ['2026-06-01', true],
      ['2026-06-01', false],
      ['2026-06-02', false],
      ['2026-06-08', false],
    ]);
    expect(person.punches.map((item) => [item.id, item.recordedBy])).toEqual([
      ['p1', 'Door device'],
      ['p2', 'App'],
      ['p3', 'App'],
    ]);
    expect(person.punches[1].mapUrl).toBe('https://www.google.com/maps?q=14.5869,121.0614');
  });

  it('lists nothing for a person with no client days or approved hours', () => {
    const empty = buildDeploymentReport(sources({ attendances: [], entries: [], punches: [] }));
    expect(empty.people[0].days).toEqual([]);
    expect(empty.totals.verifiedDays).toBe(0);
  });
});

describe('deployment report exports', () => {
  const report = buildDeploymentReport(sources());
  const context = {
    organizationName: 'Geoplan Philippines',
    organizationLogo: null,
    preparedBy: 'Admin',
    generatedAt: manila('2026-06-10T12:00'),
  };

  it('names files after the client and range', () => {
    expect(reportFilename(report, 'pdf')).toBe('deployment-report_manila-electric-company_2026-06-01_to_2026-06-09.pdf');
  });

  it('lays out the PDF: header on every page, summary, then one section per person', () => {
    const document = buildDeploymentReportPdfDocument(report, context);
    const header = JSON.stringify((document.header as () => unknown)());
    const content = JSON.stringify(document.content);

    expect(document.pageOrientation).toBe('landscape');
    expect(header).toContain('Deployment report');
    expect(header).toContain('Client: Manila Electric Company');
    expect(header).toContain('Prepared by Admin on Jun 10, 2026, 12:00 PM (Asia/Manila)');
    expect((document.footer as (page: number, pages: number) => { text: string })(2, 5).text).toBe('Page 2 of 5');
    expect(content).toContain('Chester (GP-001)');
    expect(content).toContain('https://www.google.com/maps?q=14.5869,121.0614');
    expect(content).toContain('Missing time-out');
  });

  it('renders a workbook with the four sheets', async () => {
    const buffer = await buildDeploymentReportWorkbook(report, context);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);

    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['Summary', 'Daily record', 'Timesheet entries', 'Punch log']);
    const summary = workbook.getWorksheet('Summary')!;
    expect(summary.getRow(9).getCell(1).value).toBe('Chester');
    expect(summary.getRow(9).getCell(8).value).toBe(10);
    expect(workbook.getWorksheet('Daily record')!.getRow(2).getCell(18).value).toBe('Verified');
  });
});
