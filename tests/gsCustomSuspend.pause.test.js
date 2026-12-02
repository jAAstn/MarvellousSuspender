import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createChromeStub } from './setup/chrome-stub.js';

let originalChrome;
let gsCustomSuspend;
let gsStorage;

beforeEach(async () => {
  originalChrome = globalThis.chrome;
  vi.resetModules();
  globalThis.chrome = createChromeStub();
  ({ gsCustomSuspend } = await import('../src/js/gsCustomSuspend.js'));
  ({ gsStorage } = await import('../src/js/gsStorage.js'));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  globalThis.chrome = originalChrome;
});

describe('global auto-suspend pause', () => {
  it('stores a future end, reports paused, and arms the end alarm', async () => {
    const before = Date.now();
    const until = await gsCustomSuspend.pauseAutoSuspend(60);

    expect(until).toBeGreaterThanOrEqual(before + 59 * 60_000);
    expect(await gsCustomSuspend.isAutoSuspendPaused()).toBe(true);
    expect(await chrome.storage.session.get(gsCustomSuspend.AUTO_SUSPEND_PAUSED_UNTIL_KEY))
      .toEqual({ [gsCustomSuspend.AUTO_SUSPEND_PAUSED_UNTIL_KEY]: until });
    expect(await chrome.alarms.get(gsCustomSuspend.AUTO_SUSPEND_PAUSE_ALARM_NAME))
      .toMatchObject({ name: gsCustomSuspend.AUTO_SUSPEND_PAUSE_ALARM_NAME, scheduledTime: until });
  });

  it('resumes by clearing the timestamp and the alarm', async () => {
    await gsCustomSuspend.pauseAutoSuspend(30);
    await gsCustomSuspend.resumeAutoSuspend();

    expect(await gsCustomSuspend.isAutoSuspendPaused()).toBe(false);
    expect(await chrome.storage.session.get(gsCustomSuspend.AUTO_SUSPEND_PAUSED_UNTIL_KEY))
      .toEqual({ [gsCustomSuspend.AUTO_SUSPEND_PAUSED_UNTIL_KEY]: 0 });
    expect(await chrome.alarms.get(gsCustomSuspend.AUTO_SUSPEND_PAUSE_ALARM_NAME)).toBeUndefined();
  });

  it('treats an expired timestamp as not paused without rewriting it', async () => {
    const expired = Date.now() - 1000;
    await chrome.storage.session.set({
      [gsCustomSuspend.AUTO_SUSPEND_PAUSED_UNTIL_KEY]: expired,
    });

    expect(await gsCustomSuspend.isAutoSuspendPaused()).toBe(false);
    // Writing 0 here could clobber a pause another context has just started.
    expect(await chrome.storage.session.get(gsCustomSuspend.AUTO_SUSPEND_PAUSED_UNTIL_KEY))
      .toEqual({ [gsCustomSuspend.AUTO_SUSPEND_PAUSED_UNTIL_KEY]: expired });
  });

  it('does not let a read started before a pause overwrite the pause', async () => {
    let resolveRead;
    vi.spyOn(gsStorage, 'getStorageJSON').mockImplementation(() => new Promise((resolve) => {
      resolveRead = resolve;
    }));

    const before = gsCustomSuspend.isAutoSuspendPaused();
    const until = await gsCustomSuspend.pauseAutoSuspend(60);
    resolveRead(0);

    await expect(before).resolves.toBe(true);
    expect(await gsCustomSuspend.getAutoSuspendPausedUntil()).toBe(until);
  });

  it('keeps the pause deadline in module state instead of reading it per status check', async () => {
    await gsCustomSuspend.pauseAutoSuspend(60);
    const read = vi.spyOn(gsStorage, 'getStorageJSON');

    await expect(gsCustomSuspend.isAutoSuspendPaused()).resolves.toBe(true);
    await expect(gsCustomSuspend.isAutoSuspendPaused()).resolves.toBe(true);

    expect(read).not.toHaveBeenCalled();
  });

  it('rounds a missing or zero duration up to one minute instead of pausing forever', async () => {
    const before = Date.now();
    const until = await gsCustomSuspend.pauseAutoSuspend(0);
    expect(until).toBeGreaterThanOrEqual(before + 59_000);
    expect(until).toBeLessThan(before + 61_000);
  });
});
