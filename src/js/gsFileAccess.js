// @ts-check
// The "can this extension touch file:// tabs?" state used to live in gsSession.js.
// gsUtils.isBlockedFileTab() is synchronous and needs the cached answer, but importing
// gsSession from gsUtils pulled tgs.js (and the whole suspend manager graph) into every
// suspended tab document. The state is independent of sessions, so it lives here now;
// gsSession delegates to this module and keeps its public API unchanged.
//
// The flags are per-context module state: every extension page that imports either
// module gets its own instance, and only background.js's instance runs
// gsSession.initAsPromised(). tgs.calculateTabStatus() is also called directly from
// popup.js/debug.js, so their own instances need the state resolved too (#514). The
// promise is kicked off once at module load rather than only from initAsPromised().

let fileUrlsAccessAllowed = false;
let fileHostPermissionGranted = false;
const FILE_HOST_ORIGIN = 'file:///*';

async function refreshFileUrlsAccessAllowed() {
  await new Promise((resolve) => {
    chrome.extension.isAllowedFileSchemeAccess((isAllowedAccess) => {
      fileUrlsAccessAllowed = isAllowedAccess;
      resolve(null);
    });
  });
}

async function refreshFileHostPermissionGranted() {
  fileHostPermissionGranted = await chrome.permissions.contains({ origins: [FILE_HOST_ORIGIN] });
}

async function initFileUrlsState() {
  await refreshFileUrlsAccessAllowed();
  await refreshFileHostPermissionGranted();
  chrome.permissions.onAdded.addListener(refreshFileHostPermissionGranted);
  chrome.permissions.onRemoved.addListener(refreshFileHostPermissionGranted);
}

const ready = initFileUrlsState();

function isFileUrlsAccessAllowed() {
  return fileUrlsAccessAllowed;
}

// Whether file:// tabs are actually suspendable right now: both the browser-level
// "Allow access to file URLs" toggle and the file:///* host permission grant are
// required (#514 - having only the toggle on is not enough).
function isFileUrlsUsable() {
  return fileUrlsAccessAllowed && fileHostPermissionGranted;
}

// Await this before a call that gates on isFileUrlsUsable/isFileUrlsAccessAllowed: it
// both makes sure this context's own copy of the two flags has resolved at least once
// and re-checks the toggle live every call. Unlike fileHostPermissionGranted, which
// chrome.permissions' onAdded/onRemoved keep fresh, there is no change event for the
// "Allow access to file URLs" toggle - a long-lived context would otherwise keep reading
// a stale snapshot from module load for its entire lifetime (#514).
function ensureFileUrlsStateReady() {
  return ready.then(() => Promise.all([
    refreshFileUrlsAccessAllowed(),
    refreshFileHostPermissionGranted(),
  ]));
}

export const gsFileAccess = {
  ready,
  isFileUrlsAccessAllowed,
  isFileUrlsUsable,
  ensureFileUrlsStateReady,
};
