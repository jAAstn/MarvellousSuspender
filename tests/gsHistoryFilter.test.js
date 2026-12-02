import { describe, it, expect } from 'vitest';
import { buildSessionSearchText } from '../src/js/gsHistoryFilter.js';

describe('buildSessionSearchText', () => {
  const session = {
    name: 'Work',
    date: '2026-12-02T10:00:00.000Z',
    windows: [{
      tabs: [
        { title: 'Pull request', url: 'https://github.com/a/b/pull/1' },
        { title: 'Video', url: 'chrome-extension://own/suspended.html#uri=https%3A%2F%2Fexample.com%2Fwatch' },
      ],
    }],
  };

  it('covers the session name, date, tab titles and raw urls', () => {
    const text = buildSessionSearchText(session);
    expect(text).toContain('Work');
    expect(text).toContain('2026-12-02');
    expect(text).toContain('Pull request');
    expect(text).toContain('github.com/a/b');
    expect(text).toContain('Video');
  });

  it('includes the original url resolved from a suspended tab', () => {
    const text = buildSessionSearchText(session, (tab) => (
      tab.url.includes('suspended.html') ? 'https://example.com/watch' : tab.url
    ));
    expect(text).toContain('https://example.com/watch');
  });

  it('tolerates empty, missing and malformed sessions', () => {
    expect(buildSessionSearchText(null)).toBe('');
    expect(buildSessionSearchText({})).toBe('');
    expect(buildSessionSearchText({ windows: [{ tabs: [null, {}] }] })).toBe('');
  });
});
