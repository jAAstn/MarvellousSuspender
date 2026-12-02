import { describe, it, expect } from 'vitest';
import { collectForeignSuspenders } from '../src/js/gsHistoryMigration.js';

const OWN_ID = 'abcdefghijklmnopabcdefghijklmnop';

describe('collectForeignSuspenders', () => {
  it('counts tabs from other suspender extensions by host', () => {
    const tabs = [
      { url: 'chrome-extension://klbibkeccnjlkjkiokjodocebajanakg/suspended.html#uri=https%3A%2F%2Fa.test' },
      { url: 'chrome-extension://klbibkeccnjlkjkiokjodocebajanakg/suspended.html#uri=https%3A%2F%2Fb.test' },
      { url: 'chrome-extension://pciejkjdekpfadcjaincgoamekjljcfc/park.html?uri=https%3A%2F%2Fc.test' },
    ];

    expect(collectForeignSuspenders(tabs, {
      knownExtensions: { klbibkeccnjlkjkiokjodocebajanakg: 'The Great Suspender' },
      ownExtensionId: OWN_ID,
    })).toEqual({
      klbibkeccnjlkjkiokjodocebajanakg: { name: 'The Great Suspender', count: 2 },
      pciejkjdekpfadcjaincgoamekjljcfc: { name: 'pciejkjdekpfadcjaincgoamekjljcfc', count: 1 },
    });
  });

  // K4: `new URL(tab.url || '')` threw for these, rejecting render() before the list
  // was filled. They are now skipped one by one.
  it.each([
    undefined,
    null,
    '',
    'not a url',
    'chrome://extensions',
    'https://example.com/suspended.html',
    'chrome-extension://abcdefghijklmnopabcdefghijklmnop/suspended.html',
    'chrome-extension:///suspended.html',
  ])('skips %s without throwing', (url) => {
    expect(() => collectForeignSuspenders([{ url }], { ownExtensionId: OWN_ID })).not.toThrow();
    expect(collectForeignSuspenders([{ url }], { ownExtensionId: OWN_ID })).toEqual({});
  });

  it('ignores tabs that are not suspender pages and keeps matching ones', () => {
    const tabs = [
      { url: 'chrome-extension://klbibkeccnjlkjkiokjodocebajanakg/options.html' },
      { url: 'chrome-extension://klbibkeccnjlkjkiokjodocebajanakg/suspend-other.html' },
      { url: 'https://example.com' },
      { url: 'chrome-extension://klbibkeccnjlkjkiokjodocebajanakg/suspended.html' },
    ];
    expect(collectForeignSuspenders(tabs, { ownExtensionId: OWN_ID }))
      .toEqual({ klbibkeccnjlkjkiokjodocebajanakg: { name: 'klbibkeccnjlkjkiokjodocebajanakg', count: 1 } });
  });

  it('is case-insensitive about the extension host, like the old comparison', () => {
    const tabs = [{ url: 'chrome-extension://K L/suspended.html' }];
    // The space makes this an invalid host, but a valid uppercase host must still count.
    expect(collectForeignSuspenders(tabs)).toEqual({});
    expect(collectForeignSuspenders([{ url: 'chrome-extension://KLBIBKECCNJLKJKIOKJODOCEBAJANAKG/suspended.html' }]))
      .toEqual({ klbibkeccnjlkjkiokjodocebajanakg: { name: 'klbibkeccnjlkjkiokjodocebajanakg', count: 1 } });
  });
});
