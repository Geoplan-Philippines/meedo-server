import {
  extractMentionUserIds,
  mentionsToPlainText,
  relabelMentions,
  sameIdSet,
  sanitizeMentionLabel,
} from './comment-mentions';

describe('comment mention tokens', () => {
  const body = 'noiceee @[Chester Luke Maligaso](user_123) can you check? cc @[Ana](user-456) and @[Chester](user_123)';

  it('extracts each mentioned user once, in order of first appearance', () => {
    expect(extractMentionUserIds(body)).toEqual(['user_123', 'user-456']);
  });

  it('ignores text that only looks like a mention', () => {
    expect(extractMentionUserIds('email me @ ana@example.com or @[](x) or @[Name](bad id) or @[A\nB](id-1)')).toEqual([]);
  });

  it('refreshes labels to current names and keeps unknown users as written', () => {
    const names = new Map([['user_123', 'Chester L. Maligaso']]);
    expect(relabelMentions(body, names)).toBe(
      'noiceee @[Chester L. Maligaso](user_123) can you check? cc @[Ana](user-456) and @[Chester L. Maligaso](user_123)',
    );
  });

  it('keeps a label that would break the token out of the stored body', () => {
    const relabeled = relabelMentions('hi @[x](user_1)', new Map([['user_1', 'Evil] (name)\n[x']]));
    expect(relabeled).toBe('hi @[Evil (name) x](user_1)');
    expect(extractMentionUserIds(relabeled)).toEqual(['user_1']);
  });

  it('bounds label length and never returns an empty label', () => {
    expect(sanitizeMentionLabel('a'.repeat(150))).toHaveLength(100);
    expect(sanitizeMentionLabel('[]')).toBe('user');
  });

  it('renders mentions as @Name for plain-text surfaces like notifications', () => {
    expect(mentionsToPlainText(body)).toBe('noiceee @Chester Luke Maligaso can you check? cc @Ana and @Chester');
    expect(mentionsToPlainText(body, new Map([['user-456', 'Ana Cruz']]))).toContain('@Ana Cruz');
  });

  it('compares id lists as sets', () => {
    expect(sameIdSet(['a', 'b', 'a'], ['b', 'a'])).toBe(true);
    expect(sameIdSet(['a'], ['a', 'b'])).toBe(false);
    expect(sameIdSet([], [])).toBe(true);
  });
});
