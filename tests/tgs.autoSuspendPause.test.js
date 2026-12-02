import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createChromeStub } from './setup/chrome-stub.js';

let originalChrome;
let tgs;
let gsCustomSuspend;
let gsTabDiscardManager;
let gsTabSuspendManager;

const TAB = {
  id: 7,
  windowId: 1,
  url: 'https://example.com/',
  title: 'Example',
  status: 'complete',
  active: false,
  pinned: false,
  audible: false,
  discarded: false,
};

const SNAPSHOT = {
  suspendTime: 5,
  ignoreActiveTabs: false,
  focusedWindowId: -1,
  focusedTabIdByWindow: {},
};

beforeEach(async () => {
  originalChrome = globalThis.chrome;
  vi.resetModules();
  globalThis.chrome = createChromeStub();
  ({ tgs } = await import('../src/js/tgs.js'));
  ({ gsCustomSuspend } = await import('../src/js/gsCustomSuspend.js'));
  ({ gsTabDiscardManager } = await import('../src/js/gsTabDiscardManager.js'));
  ({ gsTabSuspendManager } = await import('../src/js/gsTabSuspendManager.js'));
});

afterEach(() => {
  vi.restoreAllMocks();
  globalThis.chrome = originalChrome;
});

describe('global auto-suspend pause', () => {
  it('does not arm a per-tab timer while paused', async () => {
    await gsCustomSuspend.pauseAutoSuspend(60);
    const create = vi.spyOn(chrome.alarms, 'create');

    await tgs.resetAutoSuspendTimerForTab(TAB);

    expect(create).not.toHaveBeenCalled();
  });

  it('still arms a timer when not paused', async () => {
    const create = vi.spyOn(chrome.alarms, 'create');

    await tgs.resetAutoSuspendTimerForTab(TAB, { timerSnapshot: SNAPSHOT });

    expect(create).toHaveBeenCalledWith('7', expect.objectContaining({ when: expect.any(Number) }));
  });

  it('clears the sweep alarms but arms nothing while paused', async () => {
    await gsCustomSuspend.pauseAutoSuspend(60);
    await chrome.alarms.create('7', { when: Date.now() + 60_000 });
    const create = vi.spyOn(chrome.alarms, 'create');

    await tgs.resetAutoSuspendTimerForAllTabs();

    expect(await chrome.alarms.get('7')).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
  });

  it('reports never for a normal tab while paused', async () => {
    await gsCustomSuspend.pauseAutoSuspend(60);
    const status = await new Promise((resolve) => {
      tgs.calculateTabStatus(TAB, null, resolve);
    });

    expect(status).toBe('never');
  });

  it('does not convert a discarded tab into a suspended one while paused', async () => {
    await gsCustomSuspend.pauseAutoSuspend(60);
    const execute = vi.spyOn(gsTabSuspendManager, 'executeTabSuspension').mockResolvedValue(undefined);

    await gsTabDiscardManager.handleDiscardedUnsuspendedTab(TAB);

    expect(execute).not.toHaveBeenCalled();
  });
});
