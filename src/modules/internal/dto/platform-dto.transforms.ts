export { trimString } from '../../admin/dto/member-field.transforms';

/** class-transformer helper: trims and lowercases strings (emails, slugs). */
export const trimLowercase = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;
