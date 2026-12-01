import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gsChrome } from '../src/js/gsChrome.js';
import { gsCustomSuspend } from '../src/js/gsCustomSuspend.js';
import { gsMessages } from '../src/js/gsMessages.js';
import { gsStorage } from '../src/js/gsStorage.js';
import { gsUtils } from '../src/js/gsUtils.js';
import { tgs } from '../src/js/tgs.js';

const tab = {
  id: 7,
  windowId: 1,
  status: 'complete',
  url: 'https://example.com/page',
  title: 'Example',
};

beforeEach(() => {
  vi.spyOn(gsUtils, 'warning').mockImplementation(() => {});
  vi.spyOn(gsStorage, 'getStorageJSON').mockResolvedValue(false);
  vi.spyOn(gsStorage, 'getOption').mockImplementation(async (option) => {
    if (option === gsStorage.SUSPEND_TIME) return 30;
    if (option === gsStorage.SUSPEND_TIME_ON_BATTERY) return '';
    return false;
  });
  vi.spyOn(gsUtils, 'checkWhiteList').mockResolvedValue(false);
  vi.spyOn(gsCustomSuspend, 'resolveSuspendTime').mockResolvedValue({ minutes: 30 });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('calculateTabStatus rejection path', () => {
  it('logs and reports unknown when the content-script probe throws', async () => {
    vi.spyOn(gsMessages, 'sendRequestInfoToContentScript').mockImplementation(() => {
      throw new Error('probe failed');
    });
    const callback = vi.fn();

    await tgs.calculateTabStatus(tab, null, callback);

    await vi.waitFor(() => expect(gsUtils.warning).toHaveBeenCalledWith(
      7,
      'tgs',
      'calculateTabStatus',
      'getContentScriptStatus failed',
      expect.any(Error),
    ));
    expect(callback).toHaveBeenCalledWith(gsUtils.STATUS_UNKNOWN);
  });
});

describe('unwhitelistHighlightedTab rejection path', () => {
  it('logs when removal rejects and leaves the status callback untouched', async () => {
    vi.spyOn(gsChrome, 'tabsQuery').mockResolvedValue([tab]);
    vi.spyOn(gsUtils, 'removeFromWhitelist').mockRejectedValue(new Error('remove failed'));
    const callback = vi.fn();

    tgs.unwhitelistHighlightedTab(callback);

    await vi.waitFor(() => expect(gsUtils.warning).toHaveBeenCalledWith(
      7,
      'tgs',
      'unwhitelistHighlightedTab',
      'Failed to remove from whitelist',
      expect.any(Error),
    ));
    expect(callback).not.toHaveBeenCalled();
  });
});
