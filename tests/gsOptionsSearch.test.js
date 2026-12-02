import { describe, it, expect } from 'vitest';
import { normaliseOptionSearchText, optionRowMatches } from '../src/js/gsOptionsSearch.js';

describe('gsOptionsSearch', () => {
  it('normalises case, diacritics and repeated whitespace', () => {
    expect(normaliseOptionSearchText('  Automatisch  SUSPENDIEREN  ')).toBe('automatisch suspendieren');
    expect(normaliseOptionSearchText('Tab-Gruppe')).toBe('tab-gruppe');
    expect(normaliseOptionSearchText(null)).toBe('');
  });

  it('matches every search term, in any order', () => {
    const row = 'Do not suspend pinned tabs dontSuspendPinned';
    expect(optionRowMatches(row, 'pinned')).toBe(true);
    expect(optionRowMatches(row, 'tabs pinned')).toBe(true);
    expect(optionRowMatches(row, 'pinned audio')).toBe(false);
  });

  it('matches text with different case and accents', () => {
    expect(optionRowMatches('Benachrichtigungen für Gruppen', 'GRUPPEN')).toBe(true);
    expect(optionRowMatches('Benachrichtigungen für Gruppen', 'fur')).toBe(true);
  });

  it('treats an empty or whitespace query as "show everything"', () => {
    expect(optionRowMatches('anything', '')).toBe(true);
    expect(optionRowMatches('anything', '   ')).toBe(true);
  });
});
