const PER_MINUTE = 60_000;

/** Per IP address and route, for the anonymous support and tracking pages. */
export const PUBLIC_READ_LIMIT = { default: { limit: 60, ttl: PER_MINUTE } };
export const PUBLIC_UPLOAD_LIMIT = { default: { limit: 15, ttl: PER_MINUTE } };
export const PUBLIC_REPLY_LIMIT = { default: { limit: 10, ttl: PER_MINUTE } };
export const PUBLIC_SUBMIT_LIMIT = { default: { limit: 5, ttl: PER_MINUTE } };
