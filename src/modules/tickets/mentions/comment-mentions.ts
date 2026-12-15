/**
 * Comment mentions are stored inline in the body as `@[Label](userId)`.
 *
 * The user id is the source of truth: clients render the user's current name
 * from the comment's `mentions` rows, and fall back to the label only when the
 * user no longer exists. Renaming a user therefore never breaks a mention.
 */

/** Most people one comment may mention. */
export const MAX_MENTIONS_PER_COMMENT = 20;

/** Longest label kept inside a mention token. */
export const MENTION_LABEL_MAX_LENGTH = 100;

/** User ids are UUIDs here; the pattern stays permissive so the parser never depends on the id format. */
export const MENTION_USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// A label may not hold brackets or line breaks, so `](` always ends it.
const MENTION_TOKEN = /@\[([^[\]\r\n]{1,100})\]\(([A-Za-z0-9_-]{1,64})\)/g;

/** Unique mentioned user ids, in the order they first appear. */
export function extractMentionUserIds(body: string): string[] {
  const ids = new Set<string>();
  for (const match of body.matchAll(MENTION_TOKEN)) ids.add(match[2]);
  return [...ids];
}

/** A label that cannot break the token: no brackets or line breaks, collapsed spaces, bounded length. */
export function sanitizeMentionLabel(name: string): string {
  const label = name.replace(/[[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MENTION_LABEL_MAX_LENGTH).trim();
  return label || 'user';
}

/** Rewrites every token's label to the given name, so the stored fallback always matches the user at save time. */
export function relabelMentions(body: string, names: ReadonlyMap<string, string>): string {
  return body.replace(MENTION_TOKEN, (token: string, _label: string, userId: string) => {
    const name = names.get(userId);
    return name === undefined ? token : `@[${sanitizeMentionLabel(name)}](${userId})`;
  });
}

/** The body as people read it, with each token shown as `@Name`. */
export function mentionsToPlainText(body: string, names: ReadonlyMap<string, string> = new Map()): string {
  return body.replace(MENTION_TOKEN, (_token: string, label: string, userId: string) => `@${names.get(userId) ?? label}`);
}

/** True when both lists hold the same ids, ignoring order and repeats. */
export function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === b.size && [...a].every((id) => b.has(id));
}
