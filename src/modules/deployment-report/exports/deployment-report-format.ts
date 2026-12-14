import { TimesheetWorkType } from '@prisma/client';

import { DeploymentReport, DeploymentReportEntry } from '../deployment-report.types';

const COMPANY_TIMEZONE = 'Asia/Manila';

/** Who produced an export, and for which organization. */
export interface ReportDocumentContext {
  organizationName: string;
  /** PNG or JPEG data URL, or null when the organization has no usable logo. */
  organizationLogo: string | null;
  preparedBy: string;
  generatedAt: Date;
}

/** "Jun 1, 2026" for a `YYYY-MM-DD` calendar date. */
export function formatReportDate(date: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00.000Z`));
}

/** "8:05 AM" in company time. */
export function formatManilaTime(instant: Date): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: COMPANY_TIMEZONE }).format(instant);
}

/** "Jun 1, 2026, 8:05 AM" in company time. */
export function formatManilaDateTime(instant: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: COMPANY_TIMEZONE,
  }).format(instant);
}

/** The deployments in the report, or "All deployments" when none matched. */
export function reportDeploymentLabel(report: DeploymentReport): string {
  return report.deployments.length > 0 ? report.deployments.map((deployment) => deployment.name).join(', ') : 'All deployments';
}

/** "OT, ND, Leave (not counted)" style flags for an entry. */
export function workTypeFlags(entry: DeploymentReportEntry): string {
  const flags = [
    entry.isOvertime ? 'OT' : null,
    entry.isNightDifferential ? 'ND' : null,
    entry.workType === TimesheetWorkType.REST_DAY ? 'Rest day' : null,
    entry.workType === TimesheetWorkType.LEAVE ? 'Leave (not counted)' : null,
    entry.workType === TimesheetWorkType.OFFSET ? 'Offset (not counted)' : null,
  ];
  return flags.filter((flag): flag is string => flag !== null).join(', ');
}

/** `deployment-report_<client-slug>_<from>_to_<to>.<extension>` */
export function reportFilename(report: DeploymentReport, extension: 'pdf' | 'xlsx'): string {
  const slug = report.client.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'client';
  return `deployment-report_${slug}_${report.from}_to_${report.to}.${extension}`;
}

/** Hours with two decimals, e.g. "8.00". */
export function formatHours(hours: number): string {
  return hours.toFixed(2);
}
