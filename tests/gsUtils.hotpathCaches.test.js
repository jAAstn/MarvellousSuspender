import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gsUtils } from '../src/js/gsUtils.js';

// These are cache tests only where the cache is observable. The URL matcher itself must
// keep classifying internal pages exactly as before; the window cache must not hide a live
// window after a removal or cache a failed lookup.

describe('gsUtils.isBrowserInternalURL', () => {
  it('matches browser-internal schemes, but not a normal site whose name contains one', () => {
    expect(gsUtils.isBrowserInternalURL('chrome://settings/')).toBe(true);
    expect(gsUtils.isBrowserInternalURL('about:blank')).toBe(true);
    expect(gsUtils.isBrowserInternalURL('brave://extensions/')).toBe(true);
    expect(gsUtils.isBrowserInternalURL('https://chrome.com/')).toBe(false);
    expect(gsUtils.isBrowserInternalURL('https://example.com/chrome://')).toBe(false);
    expect(gsUtils.isBrowserInternalURL(undefined)).toBe(false);
  });

  it('applies a custom suffix without treating every page on the scheme as the shortcuts page', () => {
    expect(gsUtils.isBrowserInternalURL('chrome://extensions/shortcuts', '://extensions/shortcuts')).toBe(true);
    expect(gsUtils.isBrowserInternalURL('brave://extensions/shortcuts', '://extensions/shortcuts')).toBe(true);
    expect(gsUtils.isBrowserInternalURL('chrome://settings/', '://extensions/shortcuts')).toBe(false);
    expect(gsUtils.isBrowserInternalURL('https://extensions/shortcuts', '://extensions/shortcuts')).toBe(false);
    expect(gsUtils.isBrowserInternalURL('chrome://extensions/shortcuts', '[')).toBe(false);
  });

  it('keeps the default and custom suffix results independent', () => {
    expect(gsUtils.isBrowserInternalURL('chrome://settings/')).toBe(true);
    expect(gsUtils.isBrowserInternalURL('chrome://settings/', '://extensions/shortcuts')).toBe(false);
    expect(gsUtils.isBrowserInternalURL('chrome://extensions/shortcuts')).toBe(true);
    expect(gsUtils.isBrowserInternalURL('chrome://extensions/shortcuts', '://extensions/shortcuts')).toBe(true);
  });
});

describe('gsUtils.isTabInAppWindow', () => {
  let originalWindowsGet;

  beforeEach(() => {
    originalWindowsGet = chrome.windows.get;
    gsUtils.enableWindowTypeCaching();
    gsUtils.clearWindowTypeCache();
  });

  afterEach(() => {
    if (originalWindowsGet === undefined) delete chrome.windows.get;
    else chrome.windows.get = originalWindowsGet;
    gsUtils.clearWindowTypeCache();
  });

  it('looks up a window once and answers later candidates from the cache', async () => {
    const windowsGet = vi.fn(async (windowId) => ({ id: windowId, type: windowId === 1 ? 'app' : 'normal' }));
    chrome.windows.get = windowsGet;

    expect(await gsUtils.isTabInAppWindow({ windowId: 1 })).toBe(true);
    expect(await gsUtils.isTabInAppWindow({ windowId: 1 })).toBe(true);
    expect(await gsUtils.isTabInAppWindow({ windowId: 2 })).toBe(false);
    expect(await gsUtils.isTabInAppWindow({ windowId: 2 })).toBe(false);
    expect(windowsGet).toHaveBeenCalledTimes(2);
  });

  it('drops an entry when its window is removed, including reused window ids', async () => {
    const windowsGet = vi.fn(async (windowId) => ({ id: windowId, type: 'app' }));
    chrome.windows.get = windowsGet;

    expect(await gsUtils.isTabInAppWindow({ windowId: 7 })).toBe(true);
    expect(await gsUtils.isTabInAppWindow({ windowId: 7 })).toBe(true);
    expect(windowsGet).toHaveBeenCalledTimes(1);

    gsUtils.clearWindowTypeCache(7);
    windowsGet.mockResolvedValue({ id: 7, type: 'normal' });
    expect(await gsUtils.isTabInAppWindow({ windowId: 7 })).toBe(false);
    expect(windowsGet).toHaveBeenCalledTimes(2);
  });

  it('does not cache a failed lookup', async () => {
    const windowsGet = vi.fn()
      .mockRejectedValueOnce(new Error('No window with id: 9'))
      .mockResolvedValueOnce({ id: 9, type: 'normal' });
    chrome.windows.get = windowsGet;

    expect(await gsUtils.isTabInAppWindow({ windowId: 9 })).toBe(false);
    expect(await gsUtils.isTabInAppWindow({ windowId: 9 })).toBe(false);
    expect(windowsGet).toHaveBeenCalledTimes(2);
  });

  it('does not cache an answer that arrives after the window was removed', async () => {
    let resolveLookup;
    const windowsGet = vi.fn(() => new Promise((resolve) => {
      resolveLookup = resolve;
    }));
    chrome.windows.get = windowsGet;

    const pending = gsUtils.isTabInAppWindow({ windowId: 10 });
    await Promise.resolve();
    gsUtils.clearWindowTypeCache(10);
    resolveLookup({ id: 10, type: 'app' });
    expect(await pending).toBe(true);

    windowsGet.mockResolvedValue({ id: 10, type: 'normal' });
    expect(await gsUtils.isTabInAppWindow({ windowId: 10 })).toBe(false);
    expect(windowsGet).toHaveBeenCalledTimes(2);
  });
});

// tgs registers itself and its managers here when it loads. The service worker cannot use
// import(), so the focused-tab check must read the registered instance.
describe('gsUtils tab-manager registry', () => {
  it('uses the registered tgs for the focused-tab check', async () => {
    const isCurrentFocusedTab = vi.fn().mockResolvedValue(true);
    gsUtils.registerTabManagers({
      tgs: { isCurrentFocusedTab },
      getSuspendManager: () => null,
      getDiscardManager: () => null,
    });
    const tab = { id: 7, windowId: 1, active: false };

    await expect(gsUtils.isProtectedActiveTab(tab, { ignoreActiveTabs: false })).resolves.toBe(true);
    expect(isCurrentFocusedTab).toHaveBeenCalledWith(tab);
  });
});
