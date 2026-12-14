import { ORGANIZATION_SLUG_MAX_LENGTH } from './platform.constants';

/**
 * URL slug from an organization name: "Geoplan Philippines Inc." becomes
 * "geoplan-philippines-inc". Accents are dropped; any other run of non-letters
 * and non-digits becomes one hyphen. Empty when the name has no letters or digits.
 */
export function slugifyOrganizationName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, ORGANIZATION_SLUG_MAX_LENGTH)
    .replace(/-+$/, '');
}
