/**
 * Category title prefixes: a category's `titlePrefix` (e.g. BUG) is written at
 * the start of its tickets' titles as "[BUG] ". These helpers are pure so the
 * rules (no stacking, no duplicates, swap on category change) are easy to test.
 * The client keeps a copy of `applyTitlePrefix` for the live title preview.
 */

/** A stored prefix: uppercase, no brackets, 2 to 10 letters or digits. */
export const TITLE_PREFIX_PATTERN = /^[A-Z0-9]{2,10}$/;

// One leading "[TAG]" and the spaces after it. Case-insensitive so "[bug]" counts as BUG.
const LEADING_TAG = /^\[\s*([A-Za-z0-9]{2,10})\s*\]\s*/;

/**
 * Normalizes user input for a prefix: trims, drops surrounding brackets and
 * uppercases. Blank becomes null (no prefix). Anything that is not a string is
 * returned untouched so validation can reject it.
 */
export function normalizeTitlePrefix(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const bare = value.trim().replace(/^\[\s*/, '').replace(/\s*\]$/, '').trim().toUpperCase();
  return bare || null;
}

/** Removes every leading "[TAG]" whose tag is one of `removable` (case-insensitive). */
export function stripTitlePrefixes(title: string, removable: Iterable<string | null | undefined>): string {
  const known = new Set<string>();
  for (const prefix of removable) if (prefix) known.add(prefix.toUpperCase());
  let rest = title.trim();
  for (let match = LEADING_TAG.exec(rest); match && known.has(match[1].toUpperCase()); match = LEADING_TAG.exec(rest)) {
    rest = rest.slice(match[0].length);
  }
  return rest;
}

/**
 * The title with `prefix` in front, after taking off any leading tags listed in
 * `removable` and the prefix itself, so prefixes never stack or repeat. With no
 * prefix, only the removable tags are taken off. A title that would end up
 * empty keeps its text.
 */
export function applyTitlePrefix(
  title: string,
  prefix: string | null | undefined,
  removable: Iterable<string | null | undefined> = [],
): string {
  const rest = stripTitlePrefixes(title, prefix ? [...removable, prefix] : removable);
  if (!prefix) return rest || title.trim();
  return rest ? `[${prefix}] ${rest}` : `[${prefix}]`;
}
