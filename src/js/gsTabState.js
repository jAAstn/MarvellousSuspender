// @ts-check
// I5: tab-state properties and the unsuspend path used to live in tgs.js. The suspended
// page needs exactly these (state read/write, unsuspend, hotkey label), but importing
// tgs.js dragged the whole suspend-manager graph into every suspended tab document.
// They live here now; tgs.js imports and re-exports them for its existing callers.
import { gsStorage } from './gsStorage.js';
import { gsUtils } from './gsUtils.js';

// Suspended tab props
export const STATE_TEMP_WHITELIST_ON_RELOAD = 'whitelistOnReload';
export const STATE_DISABLE_UNSUSPEND_ON_RELOAD = 'disableUnsuspendOnReload';
export const STATE_INITIALISE_SUSPENDED_TAB = 'initialiseSuspendedTab';
export const STATE_UNLOADED_URL = 'unloadedUrl';
export const STATE_HISTORY_URL_TO_REMOVE = 'historyUrlToRemove';
export const STATE_ORIGINAL_URL_VISIT_TIME = 'originalUrlVisitTime';
export const STATE_SET_AUTODISCARDABLE = 'setAutodiscardable';
export const STATE_SUSPEND_REASON = 'suspendReason'; // 1=auto-suspend, 2=manual-suspend, 3=discarded
export const STATE_SCROLL_POS = 'scrollPos';

const HISTORY_TIMEOUT_MS = 1000;

export async function getTabStateForTabId(tabId) {
  return gsStorage.getTabState(tabId);
}

export async function getTabStatePropForTabId(tabId, prop) {
  const state = await getTabStateForTabId(tabId);
  return state ? state[prop] : undefined;
}

export async function updateTabState(tabId, patch) {
  const state = (await getTabStateForTabId(tabId)) ?? {};
  Object.assign(state, patch);
  await gsStorage.saveTabState(tabId, state);
  return state;
}

export async function setTabStatePropForTabId(tabId, prop, value) {
  try {
    return await updateTabState(tabId, { [prop]: value });
  }
  catch (error) {
    // Legacy callers (suspension, reload, discard) treat this write as fire-and-forget.
    // Keep that user-visible behaviour now that saveTabState() can reject; callers that
    // need the failure use updateTabState() directly.
    gsUtils.warning(tabId, 'tgs', 'setTabStatePropForTabId', `Failed to persist tab state '${prop}'`, error);
    return null;
  }
}

export async function tryUpdateTabState(tabId, patch, context, existingState) {
  try {
    const state = existingState ?? ((await getTabStateForTabId(tabId)) ?? {});
    Object.assign(state, patch);
    await gsStorage.saveTabState(tabId, state);
    return state;
  }
  catch (error) {
    gsUtils.warning(tabId, 'tgs', context, 'Failed to save tab state; continuing', error);
    return null;
  }
}

function getRecordedHistoryVisitTime(state) {
  const visitTime = state?.[STATE_ORIGINAL_URL_VISIT_TIME];
  return typeof visitTime === 'number' && Number.isFinite(visitTime) ? visitTime : null;
}

export function getLatestHistoryVisitTime(tabId, url) {
  const lookup = new Promise((resolve) => {
    try {
      chrome.history.getVisits({ url }, (visits) => {
        try {
          if (chrome.runtime.lastError) {
            gsUtils.warning(tabId, 'tgs', 'getLatestHistoryVisitTime', chrome.runtime.lastError);
            resolve(null);
            return;
          }
          const latest = (visits ?? []).reduce((newest, visit) => (
            !newest || visit.visitTime > newest.visitTime ? visit : newest
          ), null);
          resolve(latest?.visitTime ?? null);
        }
        catch (error) {
          gsUtils.warning(tabId, 'tgs', 'getLatestHistoryVisitTime', 'Failed to read visits', error);
          resolve(null);
        }
      });
    }
    catch (error) {
      gsUtils.warning(tabId, 'tgs', 'getLatestHistoryVisitTime', 'Failed to read visits', error);
      resolve(null);
    }
  });
  return gsUtils.withTimeout(lookup, HISTORY_TIMEOUT_MS, () => {
    gsUtils.warning(tabId, 'tgs', 'getLatestHistoryVisitTime', 'History lookup timed out');
    return null;
  });
}

function removeHistoryVisitAt(tabId, visitTime) {
  const cleanup = new Promise((resolve) => {
    try {
      chrome.history.deleteRange({
        startTime: visitTime - 1,
        endTime: visitTime + 1,
      }, () => {
        if (chrome.runtime.lastError) {
          gsUtils.warning(tabId, 'tgs', 'removeHistoryVisitAt', chrome.runtime.lastError);
        }
        resolve();
      });
    }
    catch (error) {
      gsUtils.warning(tabId, 'tgs', 'removeHistoryVisitAt', 'Failed to remove visit', error);
      resolve();
    }
  });
  return gsUtils.withTimeout(cleanup, HISTORY_TIMEOUT_MS, () => {
    gsUtils.warning(tabId, 'tgs', 'removeHistoryVisitAt', 'History cleanup timed out');
  });
}

export async function unsuspendTab(tab) {
  gsUtils.log(tab.id, 'unsuspendTab', tab.url);
  if (!gsUtils.isSuspendedTab(tab)) return;

  const dontRestoreScrollPos = await gsStorage.getOption(gsStorage.IGNORE_SCROLL_POS);
  const scrollPosition = dontRestoreScrollPos ? 'top' : gsUtils.getSuspendedScrollPosition(tab.url);
  const originalUrl = gsUtils.getOriginalUrl(tab.url);
  // The state contains the visit recorded at suspension. Read it once here and hand it
  // to the update below, so unsuspend still costs one session read and one write.
  const existingState = await getTabStateForTabId(tab.id).then(
    (state) => state ?? {},
    (error) => {
      gsUtils.warning(tab.id, 'tgs', 'unsuspendTab', 'Failed to read tab state; continuing', error);
      return null;
    },
  );
  const historyVisitTime = getRecordedHistoryVisitTime(existingState)
    ?? (originalUrl ? await getLatestHistoryVisitTime(tab.id, originalUrl) : null);

  // One read and one awaited write for all three properties. Each property used to
  // read-modify-write the same session cell, so the three writes could also race each
  // other (and the page context) on the same tab.
  const statePatch = { [STATE_SCROLL_POS]: scrollPosition };
  if (originalUrl) {
    // Reloading chrome.tabs.update causes a history item for the suspended tab
    // to be made in the tab history. We clean this up on tab updated hook
    statePatch[STATE_HISTORY_URL_TO_REMOVE] = tab.url;
    if (tab.autoDiscardable) {
      statePatch[STATE_SET_AUTODISCARDABLE] = tab.url;
    }
  }
  // A failed session write must not leave the tab suspended: the navigation below is
  // the action the user asked for.
  await tryUpdateTabState(tab.id, statePatch, 'unsuspendTab', existingState ?? undefined);

  if (originalUrl) {
    // NOTE: Temporarily disable autoDiscardable, as there seems to be a bug
    // where discarded (and frozen?) suspended tabs will not unsuspend with
    // chrome.tabs.update if this is set to true. This gets unset again after tab
    // has reloaded via the STATE_SET_AUTODISCARDABLE flag.
    gsUtils.log(tab.id, 'Unsuspending tab via chrome.tabs.update');
    await chrome.tabs.update(tab.id, { url: originalUrl, autoDiscardable: false });
    if (historyVisitTime !== null) {
      await removeHistoryVisitAt(tab.id, historyVisitTime);
    }
    return;
  }

  gsUtils.log(tab.id, 'Failed to execute unsuspend tab.');
}

export function buildSuspensionToggleHotkey() {
  return new Promise((resolve) => {
    let printableHotkey = '';
    chrome.commands.getAll((commands) => {
      const toggleCommand = commands.find((o) => o.name === '1-suspend-tab');
      if (toggleCommand && toggleCommand.shortcut !== '') {
        printableHotkey = gsUtils.formatHotkeyString(toggleCommand.shortcut);
        resolve(printableHotkey);
      }
      else {
        resolve(null);
      }
    });
  });
}

export async function getSuspensionToggleHotkey() {
  let toggle = await gsStorage.getStorageJSON('session', 'gsSuspensionToggleHotkey');
  if (toggle === null) {
    toggle = await buildSuspensionToggleHotkey();
    await gsStorage.saveStorage('session', 'gsSuspensionToggleHotkey', toggle);
  }
  return toggle;
}
