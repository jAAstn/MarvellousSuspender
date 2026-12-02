import { describe, expect, it } from 'vitest';
import { gsCustomSuspend } from '../src/js/gsCustomSuspend.js';

// The popup used to show only "Automatic tab suspension disabled." when a custom
// rule of 0 matched. It now appends the existing " (custom)" suffix; these tests
// pin the small decision helper and the formatter it feeds.

describe('gsCustomSuspend.isCustomNever', () => {
  it('is true only for a custom rule that resolved to zero', () => {
    expect(gsCustomSuspend.isCustomNever({ minutes: 0, isCustom: true })).toBe(true);
    expect(gsCustomSuspend.isCustomNever({ minutes: 0, isCustom: false })).toBe(false);
    expect(gsCustomSuspend.isCustomNever({ minutes: 30, isCustom: true })).toBe(false);
    expect(gsCustomSuspend.isCustomNever(null)).toBe(false);
  });
});

describe('gsCustomSuspend.formatSuspendTimeDetail', () => {
  it('appends the custom marker to a positive custom timeout', () => {
    const text = gsCustomSuspend.formatSuspendTimeDetail({ minutes: 30, isCustom: true });
    expect(text).toContain('js_popup_suspend_time_minutes');
    expect(text.endsWith('js_popup_suspend_time_custom')).toBe(true);
  });

  it('leaves a plain timeout unmarked and a zero timeout empty', () => {
    const text = gsCustomSuspend.formatSuspendTimeDetail({ minutes: 30, isCustom: false });
    expect(text.endsWith('js_popup_suspend_time_custom')).toBe(false);
    expect(gsCustomSuspend.formatSuspendTimeDetail({ minutes: 0, isCustom: true })).toBe('');
  });
});
