import { BadRequestException } from '@nestjs/common';

/**
 * Deployment dates are calendar days stored at UTC midnight (`@db.Date`), like
 * timesheet work dates. They travel as `YYYY-MM-DD` and are compared as such.
 */

/** UTC-midnight Date for a `YYYY-MM-DD` string; 400 when it isn't a real date. */
export function parseCalendarDate(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || formatCalendarDate(date) !== value) {
    throw new BadRequestException(`${value} is not a real date.`);
  }
  return date;
}

export function formatCalendarDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Whether `date` falls in the inclusive window. */
export function isWithinWindow(date: Date, window: { startDate: Date; endDate: Date }): boolean {
  return date.getTime() >= window.startDate.getTime() && date.getTime() <= window.endDate.getTime();
}
