import ExcelJS from 'exceljs';

import { DEPLOYMENT_DAY_MARK_LABELS, DeploymentReport } from '../deployment-report.types';
import {
  ReportDocumentContext,
  formatManilaDateTime,
  formatManilaTime,
  formatReportDate,
  reportDeploymentLabel,
  workTypeFlags,
} from './deployment-report-format';

const HEADER_FILL = '1F4E78';
const TITLE_ROW = 1;
const SUMMARY_HEADER_ROW = 8;
const HOURS_FORMAT = '0.00';

/**
 * The deployment report as a workbook with four sheets: Summary, Daily record,
 * Timesheet entries and Punch log. Each has a frozen header row and a filter.
 */
export async function buildDeploymentReportWorkbook(
  report: DeploymentReport,
  context: ReportDocumentContext,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Meedo';
  workbook.created = context.generatedAt;

  addSummarySheet(workbook, report, context);
  addDailyRecordSheet(workbook, report);
  addEntriesSheet(workbook, report);
  addPunchLogSheet(workbook, report);

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function addSummarySheet(workbook: ExcelJS.Workbook, report: DeploymentReport, context: ReportDocumentContext): void {
  const sheet = workbook.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: SUMMARY_HEADER_ROW }] });
  const headers = ['Employee', 'Code', 'Verified days', 'Regular', 'OT', 'ND', 'Rest day', 'Total hours', 'Days needing review'];

  sheet.mergeCells(TITLE_ROW, 1, TITLE_ROW, headers.length);
  const title = sheet.getCell(TITLE_ROW, 1);
  title.value = `Deployment report: ${report.client.name}`;
  title.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  title.fill = solidFill(HEADER_FILL);
  title.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(TITLE_ROW).height = 24;

  const metadata: [string, string][] = [
    ['Organization', context.organizationName],
    ['Client', report.client.name],
    ['Deployments', reportDeploymentLabel(report)],
    ['Dates', `${formatReportDate(report.from)} to ${formatReportDate(report.to)}`],
    ['Prepared by', `${context.preparedBy}, ${formatManilaDateTime(context.generatedAt)}`],
  ];
  metadata.forEach(([label, value], index) => {
    const row = sheet.getRow(TITLE_ROW + 1 + index);
    row.getCell(1).value = label;
    row.getCell(1).font = { bold: true };
    row.getCell(2).value = value;
  });

  sheet.getRow(SUMMARY_HEADER_ROW).values = headers;
  styleHeaderRow(sheet.getRow(SUMMARY_HEADER_ROW));

  const summaryRows = [
    ...report.people.map((person) => ({ name: person.employee.name, code: person.employee.employeeCode ?? '', summary: person.summary })),
    { name: 'Total', code: '', summary: report.totals },
  ];
  summaryRows.forEach(({ name, code, summary }, index) => {
    const row = sheet.getRow(SUMMARY_HEADER_ROW + 1 + index);
    row.values = [
      name,
      code,
      summary.verifiedDays,
      summary.hours.regular,
      summary.hours.overtime,
      summary.hours.nightDifferential,
      summary.hours.restDay,
      summary.hours.total,
      summary.reviewDays,
    ];
    [4, 5, 6, 7, 8].forEach((column) => { row.getCell(column).numFmt = HOURS_FORMAT; });
    if (index === summaryRows.length - 1) row.font = { bold: true };
  });

  sheet.autoFilter = {
    from: { row: SUMMARY_HEADER_ROW, column: 1 },
    to: { row: SUMMARY_HEADER_ROW + Math.max(1, report.people.length), column: headers.length },
  };
  sheet.columns = [{ width: 30 }, { width: 22 }, { width: 14 }, ...[1, 2, 3, 4, 5].map(() => ({ width: 11 })), { width: 20 }];
}

function addDailyRecordSheet(workbook: ExcelJS.Workbook, report: DeploymentReport): void {
  addTableSheet(
    workbook,
    'Daily record',
    [
      ['Employee', 28], ['Code', 18], ['Date', 12], ['Day', 6], ['Deployment', 26], ['Time in', 10], ['In mode', 10],
      ['Time out', 10], ['Out mode', 10], ['Clocked hours', 13], ['Timesheet hours', 15], ['Counted hours', 14],
      ['Regular', 10], ['OT', 8], ['ND', 8], ['Rest day', 10], ['Projects and work orders', 44], ['Mark', 22],
    ],
    report.people.flatMap((person) =>
      person.days.map((day) => [
        person.employee.name,
        person.employee.employeeCode ?? '',
        day.date,
        day.weekday,
        day.deploymentName ?? '',
        day.timeIn ? formatManilaTime(day.timeIn.at) : '',
        day.timeIn?.mode ?? '',
        day.timeOut ? formatManilaTime(day.timeOut.at) : '',
        day.timeOut?.mode ?? '',
        day.clockedHours ?? '',
        day.timesheetHours,
        day.counted.total,
        day.counted.regular,
        day.counted.overtime,
        day.counted.nightDifferential,
        day.counted.restDay,
        day.projects.join('\n'),
        DEPLOYMENT_DAY_MARK_LABELS[day.mark],
      ]),
    ),
    { hourColumns: [10, 11, 12, 13, 14, 15, 16], wrapColumns: [17] },
  );
}

function addEntriesSheet(workbook: ExcelJS.Workbook, report: DeploymentReport): void {
  addTableSheet(
    workbook,
    'Timesheet entries',
    [
      ['Employee', 28], ['Code', 18], ['Date', 12], ['Project', 30], ['Work order', 18], ['Description', 44],
      ['Hours', 9], ['Flags', 16], ['Status', 12], ['Counted', 9], ['Approved by', 24], ['Approved at', 20],
    ],
    report.people.flatMap((person) =>
      person.entries.map((entry) => [
        person.employee.name,
        person.employee.employeeCode ?? '',
        entry.date,
        entry.project,
        entry.workOrder ?? '',
        entry.description,
        entry.hours,
        workTypeFlags(entry),
        entry.status,
        entry.isCounted ? 'Yes' : 'No',
        entry.approvedBy ?? '',
        entry.approvedAt ? formatManilaDateTime(entry.approvedAt) : '',
      ]),
    ),
    { hourColumns: [7], wrapColumns: [6] },
  );
}

function addPunchLogSheet(workbook: ExcelJS.Workbook, report: DeploymentReport): void {
  const sheet = addTableSheet(
    workbook,
    'Punch log',
    [
      ['Employee', 28], ['Code', 18], ['Attendance day', 14], ['Date and time', 22], ['Punch', 12], ['Recorded by', 26],
      ['Latitude', 12], ['Longitude', 12], ['Map', 14], ['Correction reason', 40], ['Requested by', 22], ['Approved by', 22],
      ['Approved at', 20],
    ],
    report.people.flatMap((person) =>
      person.punches.map((punch) => [
        person.employee.name,
        person.employee.employeeCode ?? '',
        punch.date,
        formatManilaDateTime(punch.at),
        punch.typeLabel,
        punch.recordedBy,
        punch.latitude ?? '',
        punch.longitude ?? '',
        punch.mapUrl ? { text: 'Open map', hyperlink: punch.mapUrl } : '',
        punch.correction?.reason ?? '',
        punch.correction?.requestedBy ?? '',
        punch.correction?.approvedBy ?? '',
        punch.correction?.decidedAt ? formatManilaDateTime(punch.correction.decidedAt) : '',
      ]),
    ),
    { wrapColumns: [10] },
  );
  sheet.getColumn(9).font = { color: { argb: 'FF0563C1' }, underline: true };
  sheet.getCell(1, 9).font = { bold: true, color: { argb: 'FFFFFFFF' } };
}

/** A sheet with a frozen, filtered header row and one row per value list. */
function addTableSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  columns: [header: string, width: number][],
  rows: ExcelJS.CellValue[][],
  options: { hourColumns?: number[]; wrapColumns?: number[] } = {},
): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.getRow(1).values = columns.map(([header]) => header);
  styleHeaderRow(sheet.getRow(1));

  rows.forEach((values, index) => {
    const row = sheet.getRow(index + 2);
    row.values = values;
    options.hourColumns?.forEach((column) => { row.getCell(column).numFmt = HOURS_FORMAT; });
    options.wrapColumns?.forEach((column) => { row.getCell(column).alignment = { wrapText: true, vertical: 'top' }; });
  });

  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(2, rows.length + 1), column: columns.length } };
  sheet.columns = columns.map(([, width]) => ({ width }));
  return sheet;
}

function styleHeaderRow(row: ExcelJS.Row): void {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  row.eachCell((cell) => { cell.fill = solidFill(HEADER_FILL); });
}

function solidFill(hex: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${hex}` } };
}
