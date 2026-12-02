import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gsCustomSuspend } from '../src/js/gsCustomSuspend.js';
import { gsStorage } from '../src/js/gsStorage.js';
import { gsUtils } from '../src/js/gsUtils.js';
import { tgs } from '../src/js/tgs.js';

// resetAutoSuspendTimerForAllTabs() swept the numeric per-tab alarms in an unsequenced
// chrome.alarms.getAll() callback while chrome.tabs.query() immediately re-armed timers.
// A slow sweep could clear an alarm created moments earlier, leaving that tab without an
// auto-suspend timer for the rest of the session, and every tab paid a second clear for
// an alarm the sweep had already removed.

const tabs = [
  { id: 1, windowId: 1, url: 'https://one.example/', status: 'complete', discarded: false },
  { id: 2, windowId: 1, url: 'https://two.example/', status: 'complete', discarded: false },
];

const NAMED_ALARM = 'autoBackup';

let originalAlarms;
let originalTabsQuery;

beforeEach(() => {
  originalAlarms = {
    getAll: chrome.alarms.getAll,
    clear: chrome.alarms.clear,
    create: chrome.alarms.create,
  };
  originalTabsQuery = chrome.tabs.query;

  vi.spyOn(gsUtils, 'log').mockImplementation(() => {});
  vi.spyOn(gsUtils, 'warning').mockImplementation(() => {});
  vi.spyOn(gsStorage, 'getOption').mockImplementation(async (option) => {
    if (option === gsStorage.SUSPEND_TIME) return 30;
    return false;
  });
  vi.spyOn(gsStorage, 'getStorageJSON').mockResolvedValue(undefined);
  vi.spyOn(gsCustomSuspend, 'resolveSuspendTime').mockResolvedValue({ minutes: 30, isCustom: false });
  vi.spyOn(gsUtils, 'isProtectedActiveTab').mockResolvedValue(false);

  chrome.alarms.getAll = vi.fn(async () => [{ name: '1' }, { name: '2' }, { name: NAMED_ALARM }]);
  chrome.alarms.create = vi.fn(async () => {});
  chrome.tabs.query = vi.fn((queryInfo, callback) => callback(tabs));
});

afterEach(() => {
  for (const [name, value] of Object.entries(originalAlarms)) {
    if (value === undefined) delete chrome.alarms[name];
    else chrome.alarms[name] = value;
  }
  if (originalTabsQuery === undefined) delete chrome.tabs.query;
  else chrome.tabs.query = originalTabsQuery;
  vi.restoreAllMocks();
});

describe('tgs.resetAutoSuspendTimerForAllTabs', () => {
  it('leaves every tab with a live alarm even when a sweep clear finishes late', async () => {
    // The browser's alarm set, so the test can assert the state after all interleavings.
    const alarms = new Set(['1', '2']);
    const clearCount = {};
    chrome.alarms.getAll = vi.fn((callback) => {
      const list = [...alarms].map((name) => ({ name }));
      if (callback) setTimeout(() => callback(list), 0);
      return Promise.resolve(list);
    });
    chrome.alarms.clear = vi.fn((name) => new Promise((resolve) => {
      clearCount[name] = (clearCount[name] ?? 0) + 1;
      // In the old code the per-tab clear ran first (the tabs query answered before the
      // sweep's callback) and was fast; the sweep's second clear was slow. That is the
      // interleaving that removed a freshly created alarm: create finished, then the
      // sweep's clear landed on the same name. The fixed code has only the fast first
      // clear, then creates.
      const delay = clearCount[name] === 1 ? 5 : 60;
      setTimeout(() => {
        alarms.delete(name);
        resolve(true);
      }, delay);
    }));
    chrome.alarms.create = vi.fn(async (name) => { alarms.add(name); });

    // Run every delayed clear and create to completion, including the old code's
    // fire-and-forget sweep that made the function return before its work had settled.
    vi.useFakeTimers();
    try {
      const done = tgs.resetAutoSuspendTimerForAllTabs();
      await vi.runAllTimersAsync();
      await done;
    }
    finally {
      vi.useRealTimers();
    }

    expect(alarms.has('1')).toBe(true);
    expect(alarms.has('2')).toBe(true);
    expect(chrome.alarms.clear).toHaveBeenCalledTimes(2);
  });

  it('clears each numeric alarm once and leaves named alarms alone', async () => {
    chrome.alarms.clear = vi.fn(async () => true);

    await tgs.resetAutoSuspendTimerForAllTabs();

    expect(chrome.alarms.clear.mock.calls.map(([name]) => name)).toEqual(['1', '2']);
    expect(chrome.alarms.clear).not.toHaveBeenCalledWith(NAMED_ALARM);
    expect(chrome.alarms.create).toHaveBeenCalledTimes(2);
  });

  it('keeps focused and active tabs protected in the batch path', async () => {
    gsUtils.isProtectedActiveTab.mockRestore();
    const batchTabs = [
      { id: 1, windowId: 1, url: 'https://focused.example/', status: 'complete', discarded: false, active: false },
      { id: 2, windowId: 1, url: 'https://active.example/', status: 'complete', discarded: false, active: true },
      { id: 3, windowId: 1, url: 'https://normal.example/', status: 'complete', discarded: false, active: false },
    ];
    chrome.tabs.query = vi.fn((queryInfo, callback) => callback(batchTabs));
    gsStorage.getOption.mockImplementation(async (option) => {
      if (option === gsStorage.SUSPEND_TIME) return 30;
      if (option === gsStorage.IGNORE_ACTIVE_TABS) return true;
      return false;
    });
    gsStorage.getStorageJSON.mockImplementation(async (area, key) => {
      if (key === 'gsCurrentFocusedWindowId') return 1;
      if (key === 'gsCurrentFocusedTabIdByWindowId') return { 1: 1 };
      return undefined;
    });

    await tgs.resetAutoSuspendTimerForAllTabs();

    // Tab 1 is the focused tab, tab 2 is the active tab with IGNORE_ACTIVE_TABS on.
    expect(chrome.alarms.create).toHaveBeenCalledTimes(1);
    expect(chrome.alarms.create.mock.calls[0][0]).toBe('3');
  });

  it('applies a custom zero rule in the batch path', async () => {
    gsUtils.isProtectedActiveTab.mockRestore();
    const batchTabs = [
      { id: 1, windowId: 1, url: 'https://timed.example/', status: 'complete', discarded: false, active: false },
      { id: 2, windowId: 1, url: 'https://custom.example/', status: 'complete', discarded: false, active: false },
    ];
    chrome.tabs.query = vi.fn((queryInfo, callback) => callback(batchTabs));
    gsStorage.getOption.mockImplementation(async (option) => {
      if (option === gsStorage.SUSPEND_TIME) return 30;
      return false;
    });
    gsStorage.getStorageJSON.mockImplementation(async (area, key) => {
      if (key === 'gsCurrentFocusedWindowId') return 1;
      if (key === 'gsCurrentFocusedTabIdByWindowId') return {};
      return undefined;
    });
    gsCustomSuspend.resolveSuspendTime.mockImplementation(async (url) => (
      url.includes('custom.example') ? { minutes: 0, isCustom: true } : { minutes: 30, isCustom: false }
    ));

    const before = Date.now();
    await tgs.resetAutoSuspendTimerForAllTabs();
    const after = Date.now();

    expect(gsCustomSuspend.resolveSuspendTime).toHaveBeenCalledWith('https://timed.example/', 30);
    expect(gsCustomSuspend.resolveSuspendTime).toHaveBeenCalledWith('https://custom.example/', 30);
    expect(chrome.alarms.create).toHaveBeenCalledTimes(1);
    expect(chrome.alarms.create.mock.calls[0][0]).toBe('1');
    const alarmWhen = chrome.alarms.create.mock.calls[0][1].when;
    const thirtyMinutes = 30 * 60 * 1000;
    expect(alarmWhen).toBeGreaterThanOrEqual(before + thirtyMinutes);
    expect(alarmWhen).toBeLessThanOrEqual(after + thirtyMinutes + 1000);
  });

  it('reads the invariant timer inputs once for the whole sweep', async () => {
    gsStorage.getStorageJSON.mockImplementation(async (area, key) => {
      if (key === 'gsCurrentFocusedWindowId') return 1;
      if (key === 'gsCurrentFocusedTabIdByWindowId') return { 1: 2 };
      return undefined;
    });
    gsStorage.getStorageJSON.mockClear();
    chrome.alarms.clear = vi.fn(async () => true);

    await tgs.resetAutoSuspendTimerForAllTabs();

    // Before H4 every tab re-read the two focus values; with two tabs that would be
    // four session reads. The batch reads each invariant once instead. Q3's pause read
    // may already be cached from an earlier test in this module, so allow at most one
    // (never one per tab).
    const keys = gsStorage.getStorageJSON.mock.calls.map(([, key]) => key);
    expect(keys.filter((key) => key.startsWith('gsCurrent')).sort()).toEqual([
      'gsCurrentFocusedTabIdByWindowId',
      'gsCurrentFocusedWindowId',
    ]);
    expect(keys.filter((key) => key === 'gsAutoSuspendPausedUntil').length).toBeLessThanOrEqual(1);
  });
});
