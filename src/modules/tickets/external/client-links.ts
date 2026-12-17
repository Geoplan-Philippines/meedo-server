import { randomBytes } from 'node:crypto';

import { env } from '../../../core/config/env.config';

const PUBLIC_TOKEN_BYTES = 32;
/** 32 bytes in base64url. Anything else can't be one of our tokens, so it never reaches the database. */
const PUBLIC_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** A 256-bit random secret for a public support or tracking URL. */
export function generatePublicToken(): string {
  return randomBytes(PUBLIC_TOKEN_BYTES).toString('base64url');
}

export function isPublicToken(value: string): boolean {
  return PUBLIC_TOKEN_PATTERN.test(value);
}

/** Absolute when CLIENT_URL is set, else the bare path for the client app to complete. */
function clientAppUrl(path: string): string {
  return `${env.CLIENT_URL?.replace(/\/+$/, '') ?? ''}${path}`;
}

export const supportUrl = (token: string): string => clientAppUrl(`/support/${token}`);
export const trackingUrl = (token: string): string => clientAppUrl(`/track/${token}`);

/** The tracking URL staff can share, or null once the link is revoked (or the ticket never had one). */
export function activeTrackingUrl(ticket: {
  trackingToken: string | null;
  trackingRevokedAt: Date | null;
}): string | null {
  if (ticket.trackingRevokedAt) return null;
  return ticket.trackingToken && trackingUrl(ticket.trackingToken);
}
