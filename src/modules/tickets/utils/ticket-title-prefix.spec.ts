import { TITLE_PREFIX_PATTERN, applyTitlePrefix, normalizeTitlePrefix, stripTitlePrefixes } from './ticket-title-prefix';

describe('ticket title prefixes', () => {
  describe('normalizeTitlePrefix', () => {
    it.each([
      ['bug', 'BUG'],
      ['  Improv ', 'IMPROV'],
      ['[bug]', 'BUG'],
      ['[ OPS ]', 'OPS'],
      ['', null],
      ['   ', null],
      ['[]', null],
    ])('turns %p into %p', (input, expected) => {
      expect(normalizeTitlePrefix(input)).toBe(expected);
    });

    it('passes null, undefined and non-strings through for validation', () => {
      expect(normalizeTitlePrefix(null)).toBeNull();
      expect(normalizeTitlePrefix(undefined)).toBeUndefined();
      expect(normalizeTitlePrefix(42)).toBe(42);
    });
  });

  describe('TITLE_PREFIX_PATTERN', () => {
    it.each(['BUG', 'IMPROV', 'QA', 'V2', 'ABCDEFGHIJ'])('accepts %s', (prefix) => {
      expect(TITLE_PREFIX_PATTERN.test(prefix)).toBe(true);
    });

    it.each(['B', 'ABCDEFGHIJK', 'bug', 'BUG FIX', 'BUG-1', '[BUG]', 'ÑOÑO', ''])('rejects %p', (prefix) => {
      expect(TITLE_PREFIX_PATTERN.test(prefix)).toBe(false);
    });
  });

  describe('applyTitlePrefix', () => {
    it('adds the prefix to a plain title', () => {
      expect(applyTitlePrefix('Login fails', 'BUG')).toBe('[BUG] Login fails');
    });

    it('does not add a prefix the title already starts with, in any case', () => {
      expect(applyTitlePrefix('[BUG] Login fails', 'BUG')).toBe('[BUG] Login fails');
      expect(applyTitlePrefix('[bug]   Login fails', 'BUG')).toBe('[BUG] Login fails');
    });

    it('swaps the old prefix for the new one', () => {
      expect(applyTitlePrefix('[BUG] Login fails', 'IMPROV', ['BUG'])).toBe('[IMPROV] Login fails');
    });

    it('removes the old prefix when the new category has none', () => {
      expect(applyTitlePrefix('[BUG] Login fails', null, ['BUG'])).toBe('Login fails');
    });

    it('never stacks prefixes, even on a title that already has several', () => {
      expect(applyTitlePrefix('[BUG] [IMPROV] Login fails', 'OPS', ['BUG', 'IMPROV'])).toBe('[OPS] Login fails');
      expect(applyTitlePrefix('[IMPROV] [IMPROV] Login fails', 'IMPROV')).toBe('[IMPROV] Login fails');
    });

    it('keeps bracketed text that is not a known prefix', () => {
      expect(applyTitlePrefix('[WIP] Login fails', 'BUG', ['IMPROV'])).toBe('[BUG] [WIP] Login fails');
      expect(applyTitlePrefix('[WIP] Login fails', null, ['BUG'])).toBe('[WIP] Login fails');
    });

    it('leaves a title alone when there is nothing to remove or add', () => {
      expect(applyTitlePrefix('Login fails', null, ['BUG'])).toBe('Login fails');
    });

    it('never empties a title', () => {
      expect(applyTitlePrefix('[BUG]', null, ['BUG'])).toBe('[BUG]');
      expect(applyTitlePrefix('[BUG]', 'IMPROV', ['BUG'])).toBe('[IMPROV]');
    });
  });

  it('stripTitlePrefixes only removes leading tags', () => {
    expect(stripTitlePrefixes('Fix [BUG] in login', ['BUG'])).toBe('Fix [BUG] in login');
    expect(stripTitlePrefixes(' [BUG] Fix login ', ['bug'])).toBe('Fix login');
  });
});
