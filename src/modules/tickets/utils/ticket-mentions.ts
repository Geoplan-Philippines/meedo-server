/**
 * Extracts member IDs from @mention chips in a ticket description.
 * Chips are stored as `<span data-mention="true" data-id="<memberId>" ...>`.
 */
export function extractMentionIds(description?: string | null): string[] {
  if (!description) return [];
  const ids: string[] = [];
  const tagRe = /<[^>]*data-mention="true"[^>]*>/g;
  const idRe = /data-id="([^"]+)"/;
  let tag: RegExpExecArray | null;
  while ((tag = tagRe.exec(description)) !== null) {
    const idMatch = idRe.exec(tag[0]);
    if (idMatch?.[1]) ids.push(idMatch[1]);
  }
  return [...new Set(ids)];
}
