import { BadRequestException } from '@nestjs/common';

export const MAX_ALLOWED_EMAIL_DOMAINS = 50;

const EMAIL_DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/** Trims, lowercases, drops a leading "@" and repeats. Blank entries are skipped; anything else invalid is a 400. */
export function normalizeEmailDomains(values: readonly string[]): string[] {
  const domains = values.map((value) => value.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  const invalid = domains.find((domain) => !EMAIL_DOMAIN_PATTERN.test(domain));
  if (invalid) {
    throw new BadRequestException(`"${invalid}" isn't a valid email domain. Use a format like company.com.`);
  }
  return [...new Set(domains)];
}

/** Exact domain match, ignoring case. An empty list allows every address. */
export function isEmailDomainAllowed(email: string, allowedDomains: readonly string[]): boolean {
  if (!allowedDomains.length) return true;
  const domain = email.slice(email.lastIndexOf('@') + 1).trim().toLowerCase();
  return allowedDomains.some((allowed) => allowed.toLowerCase() === domain);
}
