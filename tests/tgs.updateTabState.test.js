import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gsStorage } from '../src/js/gsStorage.js';
import { gsUtils } from '../src/js/gsUtils.js';
import { tgs } from '../src/js/tgs.js';

// H5: a tab-state patch is one read plus one awaited write. unsuspendTab() used to do
// three read-modify-write cycles (scroll position, history url, autodiscardable), each
// with its own session read and an unawaited write.

const SUSPENDED_URL = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/suspended.html#ttl=Example&pos=0&uri=https://example.com/page';

function deferred() {
  let resolveWrite;
  let rejectWrite;
  const promise = new Promise((resolve, reject) => {
    resolveWrite = resolve;
    rejectWrite = reject;
  });
  return { promise, resolve: resolveWrite, reject: rejectWrite };
}

beforeEach(() => {
  vi.spyOn(gsUtils, 'log').mockImplementation(() => {});
  vi.spyOn(gsUtils, 'warning').mockImplementation(() => {});
  vi.spyOn(gsUtils, 'getSuspendedScrollPosition').mockReturnValue('42');
  vi.spyOn(gsUtils, 'getOriginalUrl').mockReturnValue('https://example.com/page');
  vi.spyOn(gsStorage, 'getOption').mockResolvedValue(false);
  vi.spyOn(gsStorage, 'getStorageJSON').mockResolvedValue(undefined);
  vi.spyOn(gsStorage, 'getTabState').mockResolvedValue({ kept: true });
  vi.spyOn(gsStorage, 'saveTabState').mockResolvedValue();
  chrome.history.getVisits = vi.fn((query, callback) => callback([{ visitTime: 1234567890 }]));
  chrome.history.deleteRange = vi.fn((range, callback) => callback());
});

afterEach(() => {
  vi.restoreAllMocks();
  delete chrome.tabs.update;
  delete chrome.history.getVisits;
  delete chrome.history.deleteRange;
});

describe('tgs.updateTabState', () => {
  it('merges a patch into one read and one awaited write', async () => {
    const state = await tgs.updateTabState(7, { scrollPos: '42', setAutodiscardable: 'url' });

    expect(gsStorage.getTabState).toHaveBeenCalledTimes(1);
    expect(gsStorage.getTabState).toHaveBeenCalledWith(7);
    expect(gsStorage.saveTabState).toHaveBeenCalledTimes(1);
    expect(gsStorage.saveTabState).toHaveBeenCalledWith(7, {
      kept: true,
      scrollPos: '42',
      setAutodiscardable: 'url',
    });
    expect(state).toEqual({ kept: true, scrollPos: '42', setAutodiscardable: 'url' });
  });

  it('logs and resolves when a single-property write fails', async () => {
    gsStorage.saveTabState.mockRejectedValue(new Error('session write failed'));

    await expect(tgs.setTabStatePropForTabId(7, 'scrollPos', '42')).resolves.toBeNull();

    expect(gsUtils.warning).toHaveBeenCalledWith(
      7,
      'tgs',
      'setTabStatePropForTabId',
      "Failed to persist tab state 'scrollPos'",
      expect.any(Error),
    );
  });

  it('does not resolve before the awaited write settles', async () => {
    const write = deferred();
    gsStorage.saveTabState.mockReturnValue(write.promise);
    let settled = false;
    const updating = tgs.updateTabState(7, { a: 1 }).then(() => {
      settled = true;
      return undefined;
    });

    await vi.waitFor(() => expect(gsStorage.saveTabState).toHaveBeenCalled());
    expect(settled).toBe(false);

    write.resolve();
    await updating;
    expect(settled).toBe(true);
  });
});

describe('tgs.unsuspendTab tab state', () => {
  it('writes scroll, history and autodiscardable state in one read and one write', async () => {
    chrome.tabs.update = vi.fn(async () => ({}));
    const tab = {
      id: 7,
      windowId: 1,
      url: SUSPENDED_URL,
      autoDiscardable: true,
    };

    await tgs.unsuspendTab(tab);

    expect(gsStorage.getTabState).toHaveBeenCalledTimes(1);
    expect(gsStorage.getTabState).toHaveBeenCalledWith(7);
    expect(gsStorage.saveTabState).toHaveBeenCalledTimes(1);
    expect(gsStorage.saveTabState).toHaveBeenCalledWith(7, {
      kept: true,
      scrollPos: '42',
      historyUrlToRemove: SUSPENDED_URL,
      setAutodiscardable: SUSPENDED_URL,
    });
    expect(chrome.history.getVisits).toHaveBeenCalledWith(
      { url: 'https://example.com/page' },
      expect.any(Function),
    );
    expect(chrome.history.deleteRange).toHaveBeenCalledWith(
      { startTime: 1234567889, endTime: 1234567891 },
      expect.any(Function),
    );
    expect(chrome.tabs.update).toHaveBeenCalledWith(7, {
      url: 'https://example.com/page',
      autoDiscardable: false,
    });
  });

  it('uses the visit time recorded at suspension and keeps the fallback lookup unused', async () => {
    gsStorage.getTabState.mockResolvedValue({
      kept: true,
      originalUrlVisitTime: 1234567890,
    });
    chrome.tabs.update = vi.fn(async () => ({}));

    await tgs.unsuspendTab({
      id: 7,
      windowId: 1,
      url: SUSPENDED_URL,
      autoDiscardable: true,
    });

    expect(chrome.history.getVisits).not.toHaveBeenCalled();
    expect(chrome.history.deleteRange).toHaveBeenCalledWith(
      { startTime: 1234567889, endTime: 1234567891 },
      expect.any(Function),
    );
  });

  it('still navigates when the history lookup throws', async () => {
    chrome.history.getVisits = vi.fn(() => {
      throw new Error('history unavailable');
    });
    chrome.tabs.update = vi.fn(async () => ({}));

    await expect(tgs.unsuspendTab({
      id: 7,
      windowId: 1,
      url: SUSPENDED_URL,
      autoDiscardable: true,
    })).resolves.toBeUndefined();

    expect(chrome.tabs.update).toHaveBeenCalledWith(7, {
      url: 'https://example.com/page',
      autoDiscardable: false,
    });
  });

  it('continues when the history lookup callback never arrives', async () => {
    vi.useFakeTimers();
    try {
      chrome.history.getVisits = vi.fn(() => {});
      chrome.tabs.update = vi.fn(async () => ({}));

      const unsuspending = tgs.unsuspendTab({
        id: 7,
        windowId: 1,
        url: SUSPENDED_URL,
        autoDiscardable: true,
      });
      await vi.advanceTimersByTimeAsync(1000);

      await expect(unsuspending).resolves.toBeUndefined();
      expect(chrome.tabs.update).toHaveBeenCalledWith(7, {
        url: 'https://example.com/page',
        autoDiscardable: false,
      });
    }
    finally {
      vi.useRealTimers();
    }
  });

  it('continues when the history cleanup callback never arrives', async () => {
    vi.useFakeTimers();
    try {
      chrome.history.deleteRange = vi.fn(() => {});
      chrome.tabs.update = vi.fn(async () => ({}));

      const unsuspending = tgs.unsuspendTab({
        id: 7,
        windowId: 1,
        url: SUSPENDED_URL,
        autoDiscardable: true,
      });
      await vi.advanceTimersByTimeAsync(1000);

      await expect(unsuspending).resolves.toBeUndefined();
      expect(chrome.tabs.update).toHaveBeenCalledWith(7, {
        url: 'https://example.com/page',
        autoDiscardable: false,
      });
    }
    finally {
      vi.useRealTimers();
    }
  });

  it('still navigates when the history cleanup throws', async () => {
    chrome.history.deleteRange = vi.fn(() => {
      throw new Error('history unavailable');
    });
    chrome.tabs.update = vi.fn(async () => ({}));

    await expect(tgs.unsuspendTab({
      id: 7,
      windowId: 1,
      url: SUSPENDED_URL,
      autoDiscardable: true,
    })).resolves.toBeUndefined();

    expect(chrome.tabs.update).toHaveBeenCalledWith(7, {
      url: 'https://example.com/page',
      autoDiscardable: false,
    });
  });

  it('still navigates when the state write fails', async () => {
    gsStorage.saveTabState.mockRejectedValue(new Error('session write failed'));
    chrome.tabs.update = vi.fn(async () => ({}));
    const tab = {
      id: 7,
      windowId: 1,
      url: SUSPENDED_URL,
      autoDiscardable: true,
    };

    await expect(tgs.unsuspendTab(tab)).resolves.toBeUndefined();

    expect(chrome.tabs.update).toHaveBeenCalledWith(7, {
      url: 'https://example.com/page',
      autoDiscardable: false,
    });
    expect(gsUtils.warning).toHaveBeenCalledWith(
      7,
      'tgs',
      'unsuspendTab',
      'Failed to save tab state; continuing',
      expect.any(Error),
    );
  });
});

describe('tgs.handleSuspendedTabStateChanged on loading', () => {
  const suspendedTab = {
    id: 9,
    windowId: 1,
    url: SUSPENDED_URL,
  };

  it('uses the same one-read/one-write state update', async () => {
    await tgs.handleSuspendedTabStateChanged(suspendedTab, { status: 'loading' });

    expect(gsStorage.getTabState).toHaveBeenCalledTimes(1);
    expect(gsStorage.saveTabState).toHaveBeenCalledTimes(1);
    expect(gsStorage.saveTabState).toHaveBeenCalledWith(9, {
      kept: true,
      initialiseSuspendedTab: true,
    });
  });

  it('keeps handling the load when the state write fails', async () => {
    gsStorage.saveTabState.mockRejectedValue(new Error('session write failed'));

    await expect(tgs.handleSuspendedTabStateChanged(
      suspendedTab,
      { status: 'loading' },
    )).resolves.toBeUndefined();

    expect(gsUtils.warning).toHaveBeenCalledWith(
      9,
      'tgs',
      'handleSuspendedTabStateChanged',
      'Failed to save tab state; continuing',
      expect.any(Error),
    );
  });
});

describe('tgs.handleUnsuspendedTabStateChanged on loading', () => {
  it('uses the same one-read/one-write state update', async () => {
    await tgs.handleUnsuspendedTabStateChanged(
      { id: 8, windowId: 1, url: 'https://example.com/page' },
      { status: 'loading' },
    );

    expect(gsStorage.getTabState).toHaveBeenCalledTimes(1);
    expect(gsStorage.saveTabState).toHaveBeenCalledTimes(1);
    expect(gsStorage.saveTabState).toHaveBeenCalledWith(8, {
      kept: true,
      unloadedUrl: null,
    });
  });

  it('keeps handling the load when the state write fails', async () => {
    gsStorage.saveTabState.mockRejectedValue(new Error('session write failed'));

    await expect(tgs.handleUnsuspendedTabStateChanged(
      { id: 8, windowId: 1, url: 'https://example.com/page' },
      { status: 'loading' },
    )).resolves.toBeUndefined();

    expect(gsUtils.warning).toHaveBeenCalledWith(
      8,
      'tgs',
      'handleUnsuspendedTabStateChanged',
      'Failed to save tab state; continuing',
      expect.any(Error),
    );
  });
});
