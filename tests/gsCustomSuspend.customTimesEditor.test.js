import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createChromeStub } from './setup/chrome-stub.js';

// The options page used to ignore invalid custom-times lines silently. The parser now
// reports each dropped line with a stable reason and the first matching rule, which the
// validation note and the dry-run dialog render.

let originalChrome;
let gsCustomSuspend;

beforeEach(async () => {
  originalChrome = globalThis.chrome;
  vi.resetModules();
  globalThis.chrome = createChromeStub();
  ({ gsCustomSuspend } = await import('../src/js/gsCustomSuspend.js'));
});

afterEach(() => {
  globalThis.chrome = originalChrome;
});

describe('gsCustomSuspend.parseCustomSuspendTimesDetailed', () => {
  it('keeps valid rules and reports the line number and reason of each dropped line', () => {
    const raw = [
      '# comment',
      '',
      'youtube.com : 120',
      'malformed line',
      ': 5',
      'example.com : abc',
      'example.org : -3',
      'https://news.example : 2,5',
    ].join('\n');

    const { rules, invalidLines } = gsCustomSuspend.parseCustomSuspendTimesDetailed(raw);

    expect(rules).toEqual([
      { pattern: 'youtube.com', minutes: 120 },
      { pattern: 'https://news.example', minutes: 2.5 },
    ]);
    expect(invalidLines).toEqual([
      { lineNo: 4, line: 'malformed line', reason: 'no-separator' },
      { lineNo: 5, line: ': 5', reason: 'empty-pattern' },
      { lineNo: 6, line: 'example.com : abc', reason: 'invalid-minutes' },
      { lineNo: 7, line: 'example.org : -3', reason: 'invalid-minutes' },
    ]);
  });

  it('accepts an empty or missing setting without reporting anything', () => {
    for (const raw of ['', '   ', null, undefined]) {
      expect(gsCustomSuspend.parseCustomSuspendTimesDetailed(raw)).toEqual({
        rules: [],
        invalidLines: [],
      });
    }
  });

  it('keeps the plain parser result identical to the detailed rules', () => {
    const raw = 'a.com : 1\nbroken\nb.com : 0';
    expect(gsCustomSuspend.parseCustomSuspendTimes(raw))
      .toEqual(gsCustomSuspend.parseCustomSuspendTimesDetailed(raw).rules);
  });
});

describe('gsCustomSuspend.getCustomSuspendRuleForUrl', () => {
  const rules = [
    { pattern: 'example.com', minutes: 30 },
    { pattern: '*video*', minutes: 5 },
    { pattern: 'example.com', minutes: 90 },
  ];

  it('returns the first matching rule, so the dialog can name the winning line', () => {
    expect(gsCustomSuspend.getCustomSuspendRuleForUrl(rules, 'https://example.com/a'))
      .toEqual({ pattern: 'example.com', minutes: 30 });
    expect(gsCustomSuspend.getCustomSuspendRuleForUrl(rules, 'https://site.test/video/1'))
      .toEqual({ pattern: '*video*', minutes: 5 });
  });

  it('returns null when nothing matches or there is no url', () => {
    expect(gsCustomSuspend.getCustomSuspendRuleForUrl(rules, 'https://other.test/')).toBeNull();
    expect(gsCustomSuspend.getCustomSuspendRuleForUrl(rules, '')).toBeNull();
    expect(gsCustomSuspend.getCustomSuspendRuleForUrl([], 'https://example.com')).toBeNull();
  });

  it('still exposes the minutes helper for the hot path', () => {
    expect(gsCustomSuspend.getCustomSuspendMinutesForUrl(rules, 'https://example.com/a')).toBe(30);
    expect(gsCustomSuspend.getCustomSuspendMinutesForUrl(rules, 'https://other.test/')).toBeNull();
  });
});
