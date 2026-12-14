import { createHash } from 'node:crypto';

const DEMO_ID_NAMESPACE = 'meedo-production-demo-seed';
const DNS_UUID_NAMESPACE = Buffer.from('6ba7b8109dad11d180b400c04fd430c8', 'hex');

function formatUuid(hex: string): string {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Reproduce IDs emitted by the original seed so a rerun can migrate them. */
export function legacyStableId(key: string): string {
  const hex = createHash('sha256').update(`${DEMO_ID_NAMESPACE}:${key}`).digest('hex');
  return formatUuid(hex);
}

/** RFC 4122 UUIDv5 derived from the DNS namespace and the demo seed key. */
export function stableId(key: string): string {
  const bytes = createHash('sha1')
    .update(DNS_UUID_NAMESPACE)
    .update(`${DEMO_ID_NAMESPACE}:${key}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return formatUuid(bytes.toString('hex'));
}
