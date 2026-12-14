import { Transform } from 'class-transformer';

export const DEPLOYMENT_NAME_MAX_LENGTH = 120;
export const DEPLOYMENT_NOTES_MAX_LENGTH = 2000;
export const DEPLOYMENT_HEADCOUNT_MAX = 10_000;

/** Calendar dates travel as `YYYY-MM-DD`. */
export const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const CALENDAR_DATE_MESSAGE = 'Enter the date as YYYY-MM-DD.';

/** Trims a string; leaves anything else for the validators. */
export const TrimString = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

/** Trims a string and turns a blank one into null ("clear it"). */
export const TrimToNull = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value));
