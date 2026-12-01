import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gsChrome } from '../src/js/gsChrome.js';
import { gsCustomSuspend } from '../src/js/gsCustomSuspend.js';
import { gsMessages } from '../src/js/gsMessages.js';
import { gsStorage } from '../src/js/gsStorage.js';
import { gsUtils } from '../src/js/gsUtils.js';
import { tgs } from '../src/js/tgs.js';

// A normal page finishing its load goes through handleUnsuspendedTabStateChanged() with
// status 'complete' on every page load of every tab. That path used to read the same
// gsTab<id> session cell once per property (four sequential chrome.storage.session.get
// calls) and then remove it. It must read the cell once and still act on all four values.

const baseHistoryDeleteUrl = chrome.history.deleteUrl;

const tab = {
  id: 7,
  windowId: 1,
  index: 0,
  active: false,
  status: 'complete',
  discarded: false,
  url: 'https://example.com/page',
  title: 'Example',
};

const SUSPENDED_URL = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/suspended.html#ttl=Example&pos=0&uri=https://example.com/page';

const savedState = {
  whitelistOnReload: true,
  scrollPos: '1234',
  historyUrlToRemove: null,
  setAutodiscardable: true,
};

let sendInitTab;

beforeEach(() => {
  vi.spyOn(gsUtils, 'log').mockImplementation(() => {});
  vi.spyOn(gsUtils, 'warning').mockImplementation(() => {});
  vi.spyOn(gsStorage, 'getOption').mockImplementation(async (option) => {
    if (option === gsStorage.SUSPEND_TIME) return 30;
    return false;
  });
  vi.spyOn(gsStorage, 'getStorageJSON').mockResolvedValue(undefined);
  vi.spyOn(gsStorage, 'getTabState').mockResolvedValue({ ...savedState });
  vi.spyOn(gsStorage, 'deleteTabState').mockResolvedValue();
  vi.spyOn(gsCustomSuspend, 'resolveSuspendTime').mockResolvedValue({ minutes: 30, isCustom: false });
  vi.spyOn(gsUtils, 'isProtectedActiveTab').mockResolvedValue(false);
  vi.spyOn(gsChrome, 'tabsUpdate').mockResolvedValue({});
  sendInitTab = vi.spyOn(gsMessages, 'sendInitTabToContentScript').mockImplementation((tabId, ignoreForms, tempWhitelist, scrollPos, callback) => {
    if (callback) callback(null, {});
  });

  chrome.alarms.clear = vi.fn(async () => true);
  chrome.alarms.create = vi.fn(async () => {});
  // chrome.tabs.sendMessage's callback gets the response alone, which gsMessages hands on
  // as (null, response); a response without a status would fall into a real tab check.
  chrome.tabs.sendMessage = vi.fn((tabId, message, options, callback) => {
    callback({ status: 'normal' });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  delete chrome.alarms.clear;
  delete chrome.alarms.create;
  delete chrome.tabs.sendMessage;
  chrome.history.deleteUrl = baseHistoryDeleteUrl;
  delete chrome.history.getVisits;
  delete chrome.history.deleteRange;
});

describe('tgs.handleUnsuspendedTabStateChanged on status complete', () => {
  it('reads the tab state once and removes it once', async () => {
    await tgs.handleUnsuspendedTabStateChanged(tab, { status: 'complete' });

    expect(gsStorage.getTabState).toHaveBeenCalledTimes(1);
    expect(gsStorage.getTabState).toHaveBeenCalledWith(tab.id);
    expect(gsStorage.deleteTabState).toHaveBeenCalledTimes(1);
    expect(gsStorage.deleteTabState).toHaveBeenCalledWith(tab.id);
  });

  it('still applies every property of the single read', async () => {
    await tgs.handleUnsuspendedTabStateChanged(tab, { status: 'complete' });

    expect(gsChrome.tabsUpdate).toHaveBeenCalledWith(tab.id, { autoDiscardable: true });
    await vi.waitFor(() => {
      expect(sendInitTab).toHaveBeenCalledWith(tab.id, false, true, '1234', expect.any(Function));
    });
  });

  it('treats a missing cell as no saved properties', async () => {
    gsStorage.getTabState.mockResolvedValue(undefined);

    await tgs.handleUnsuspendedTabStateChanged(tab, { status: 'complete' });

    expect(gsStorage.getTabState).toHaveBeenCalledTimes(1);
    expect(gsChrome.tabsUpdate).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(sendInitTab).toHaveBeenCalledWith(tab.id, false, undefined, null, expect.any(Function));
    });
  });

  it('removes the history entry recorded for the suspended url', async () => {
    gsStorage.getTabState.mockResolvedValue({
      ...savedState,
      historyUrlToRemove: SUSPENDED_URL,
      setAutodiscardable: false,
    });
    chrome.history.deleteUrl = vi.fn(async () => {});
    chrome.history.getVisits = vi.fn((query, callback) => callback([{ visitTime: 1234567890 }]));
    chrome.history.deleteRange = vi.fn(async () => {});

    await tgs.handleUnsuspendedTabStateChanged(tab, { status: 'complete' });

    expect(chrome.history.deleteUrl).toHaveBeenCalledWith({ url: SUSPENDED_URL });
    expect(chrome.history.getVisits).toHaveBeenCalledWith(
      { url: 'https://example.com/page' },
      expect.any(Function),
    );
    expect(chrome.history.deleteRange).toHaveBeenCalledWith(
      { startTime: 1234567889.9, endTime: 1234567890.1 },
      expect.any(Function),
    );
  });
});
