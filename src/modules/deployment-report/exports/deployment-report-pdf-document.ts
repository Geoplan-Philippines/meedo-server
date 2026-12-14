import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';

import {
  DEPLOYMENT_DAY_MARK_LABELS,
  DeploymentReport,
  DeploymentReportPerson,
  DeploymentReportSummary,
} from '../deployment-report.types';
import {
  ReportDocumentContext,
  formatHours,
  formatManilaDateTime,
  formatManilaTime,
  formatReportDate,
  reportDeploymentLabel,
  workTypeFlags,
} from './deployment-report-format';

const HEADER_FILL = '#1F4E78';
const MUTED_TEXT = '#555555';
const ZEBRA_FILL = '#F3F6FA';
const PAGE_MARGINS: [number, number, number, number] = [32, 104, 32, 36];
const LOGO_SIZE = 44;

/** Font family the document uses; the renderer registers it as PDFKit's built-in Helvetica. */
export const REPORT_PDF_FONT = 'Helvetica';

/**
 * The deployment report as an A4 landscape pdfmake document: a header on every
 * page, the summary table, then for each person their daily record, timesheet
 * entries and punch log.
 */
export function buildDeploymentReportPdfDocument(report: DeploymentReport, context: ReportDocumentContext): TDocumentDefinitions {
  return {
    pageSize: 'A4',
    pageOrientation: 'landscape',
    pageMargins: PAGE_MARGINS,
    info: { title: `Deployment report: ${report.client.name}`, author: context.organizationName, creator: 'Meedo' },
    defaultStyle: { font: REPORT_PDF_FONT, fontSize: 8 },
    styles: {
      sectionTitle: { fontSize: 12, bold: true, margin: [0, 0, 0, 6] },
      subTitle: { fontSize: 10, bold: true, margin: [0, 10, 0, 4] },
      tableHeader: { bold: true, color: '#FFFFFF', fillColor: HEADER_FILL },
      muted: { color: MUTED_TEXT },
      link: { color: '#0563C1', decoration: 'underline' },
    },
    header: () => pageHeader(report, context),
    footer: (currentPage: number, pageCount: number) => ({
      text: `Page ${currentPage} of ${pageCount}`,
      alignment: 'right',
      style: 'muted',
      margin: [0, 10, 32, 0],
    }),
    content: [
      { text: 'Summary', style: 'sectionTitle' },
      summaryTable(report),
      ...report.people.flatMap(personSection),
    ],
  };
}

function pageHeader(report: DeploymentReport, context: ReportDocumentContext): Content {
  const details: Content = {
    stack: [
      { text: context.organizationName, bold: true, fontSize: 10 },
      { text: 'Deployment report', bold: true, fontSize: 14, margin: [0, 2, 0, 2] },
      { text: `Client: ${report.client.name}    Deployments: ${reportDeploymentLabel(report)}` },
      { text: `Dates: ${formatReportDate(report.from)} to ${formatReportDate(report.to)}` },
      {
        text: `Prepared by ${context.preparedBy} on ${formatManilaDateTime(context.generatedAt)} (Asia/Manila)`,
        style: 'muted',
      },
    ],
  };
  return {
    margin: [32, 20, 32, 0],
    columns: context.organizationLogo
      ? [{ image: context.organizationLogo, fit: [LOGO_SIZE, LOGO_SIZE], width: LOGO_SIZE + 10 }, details]
      : [details],
  };
}

function summaryTable(report: DeploymentReport): Content {
  const header = ['Employee', 'Code', 'Verified days', 'Regular', 'OT', 'ND', 'Rest day', 'Total hours', 'Days needing review'];
  const row = (name: string, code: string, summary: DeploymentReportSummary, bold = false): TableCell[] =>
    [
      name,
      code,
      `${summary.verifiedDays}`,
      formatHours(summary.hours.regular),
      formatHours(summary.hours.overtime),
      formatHours(summary.hours.nightDifferential),
      formatHours(summary.hours.restDay),
      formatHours(summary.hours.total),
      `${summary.reviewDays}`,
    ].map((text) => ({ text, bold }));

  const body = [
    ...report.people.map((person) => row(person.employee.name, person.employee.employeeCode ?? '', person.summary)),
    row('Total', '', report.totals, true),
  ];
  return table(header, body, ['*', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto']);
}

function personSection(person: DeploymentReportPerson): Content[] {
  const heading = `${person.employee.name}${person.employee.employeeCode ? ` (${person.employee.employeeCode})` : ''}`;
  return [
    { text: heading, style: 'sectionTitle', pageBreak: 'before' },
    { text: 'Daily record', style: 'subTitle' },
    person.days.length > 0 ? dailyRecordTable(person) : emptyNote('No days to list in this range.'),
    { text: 'Timesheet entries', style: 'subTitle' },
    person.entries.length > 0 ? entriesTable(person) : emptyNote('No timesheet entries on the listed days.'),
    { text: 'Punch log', style: 'subTitle' },
    person.punches.length > 0 ? punchLogTable(person) : emptyNote('No punches on the listed days.'),
  ];
}

function dailyRecordTable(person: DeploymentReportPerson): Content {
  const header = ['Date', 'Day', 'Time in', 'Time out', 'Clocked hrs', 'Timesheet hrs', 'Counted hrs', 'Projects and work orders', 'Mark'];
  const body = person.days.map((day): TableCell[] => [
    day.date,
    day.weekday,
    day.timeIn ? `${formatManilaTime(day.timeIn.at)} (${day.timeIn.mode})` : '—',
    day.timeOut ? `${formatManilaTime(day.timeOut.at)} (${day.timeOut.mode})` : '—',
    day.clockedHours === null ? '—' : formatHours(day.clockedHours),
    formatHours(day.timesheetHours),
    formatHours(day.counted.total),
    day.projects.join('\n') || '—',
    { text: DEPLOYMENT_DAY_MARK_LABELS[day.mark], bold: day.mark !== 'VERIFIED' },
  ]);
  return table(header, body, ['auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', '*', 'auto']);
}

function entriesTable(person: DeploymentReportPerson): Content {
  const header = ['Date', 'Project', 'Work order', 'Description', 'Hours', 'Flags', 'Status', 'Counted', 'Approved by', 'Approved at'];
  const body = person.entries.map((entry): TableCell[] => [
    entry.date,
    entry.project,
    entry.workOrder ?? '—',
    entry.description,
    formatHours(entry.hours),
    workTypeFlags(entry) || '—',
    entry.status,
    entry.isCounted ? 'Yes' : 'No',
    entry.approvedBy ?? '—',
    entry.approvedAt ? formatManilaDateTime(entry.approvedAt) : '—',
  ]);
  return table(header, body, ['auto', 90, 'auto', '*', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto']);
}

function punchLogTable(person: DeploymentReportPerson): Content {
  const header = ['Date and time', 'Punch', 'Recorded by', 'GPS', 'Correction'];
  const body = person.punches.map((punch): TableCell[] => [
    formatManilaDateTime(punch.at),
    punch.typeLabel,
    punch.recordedBy,
    punch.mapUrl
      ? { text: `${punch.latitude?.toFixed(6)}, ${punch.longitude?.toFixed(6)}`, link: punch.mapUrl, style: 'link' }
      : '—',
    punch.correction
      ? [
          punch.correction.reason,
          {
            text: [
              punch.correction.requestedBy ? `Requested by ${punch.correction.requestedBy}. ` : '',
              punch.correction.approvedBy ? `Approved by ${punch.correction.approvedBy}` : '',
              punch.correction.decidedAt ? ` on ${formatManilaDateTime(punch.correction.decidedAt)}.` : '',
            ].join(''),
            style: 'muted',
          },
        ]
      : '—',
  ]);
  return table(header, body, ['auto', 'auto', 'auto', 'auto', '*']);
}

function table(header: string[], body: TableCell[][], widths: (string | number)[]): Content {
  return {
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths,
      body: [header.map((text) => ({ text, style: 'tableHeader' })), ...body],
    },
    layout: {
      fillColor: (rowIndex: number) => (rowIndex > 0 && rowIndex % 2 === 0 ? ZEBRA_FILL : null),
      hLineWidth: () => 0.5,
      vLineWidth: () => 0.5,
      hLineColor: () => '#C8CED6',
      vLineColor: () => '#C8CED6',
    },
  };
}

function emptyNote(text: string): Content {
  return { text, style: 'muted', italics: true };
}
