import { TimesheetWorkType } from '@prisma/client';

/** The payroll column an entry's hours go to: OT, ND, leave, rest day, or regular. */
export type PayrollBucket = 'ot' | 'nd' | 'lve' | 'rd' | 'rg';

/**
 * Assigns an entry's hours to exactly one payroll bucket, in this order: overtime,
 * night differential, leave, rest day, else regular. Shared by the payroll export
 * and the deployment report so both split hours the same way.
 */
export function payrollBucketOf(entry: {
  isOvertime: boolean;
  isNightDifferential: boolean;
  workType: TimesheetWorkType;
}): PayrollBucket {
  if (entry.isOvertime) return 'ot';
  if (entry.isNightDifferential) return 'nd';
  if (entry.workType === TimesheetWorkType.LEAVE) return 'lve';
  if (entry.workType === TimesheetWorkType.REST_DAY) return 'rd';
  return 'rg';
}
