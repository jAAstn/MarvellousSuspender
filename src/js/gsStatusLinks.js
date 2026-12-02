// @ts-check
// [FORK] Q5: popup status deep links. The popup knows why a tab is not suspended; this
// map names the option row that causes that status, so "Why?" opens the settings page
// at the responsible setting instead of dropping the user at the top of a 29-option page.

// Literal status strings instead of importing gsUtils: this module is also used by
// tests that only need the map, and the popup already imports gsUtils for the constants.
const STATUS_OPTION_ANCHORS = {
  never:          'timeToSuspend',
  pinned:         'dontSuspendPinned',
  audible:        'dontSuspendAudio',
  formInput:      'dontSuspendForms',
  appWindow:      'dontSuspendAppWindows',
  groupedTab:     'dontSuspendGroupedTabs',
  tabGroup:       'neverSuspendGroupsLbl',
  whitelisted:    'whitelist',
  noConnectivity: 'onlineCheck',
};

// A custom 0 rule reaches the same STATUS_NEVER as the global "never" setting; this
// anchor points at the rule editor instead of the global timeout.
const CUSTOM_NEVER_ANCHOR = 'customSuspendTimes';

/**
 * @param {string} status  one of gsUtils.STATUS_*
 * @param {{ customNever?: boolean }} [context]
 * @returns {string | null}  element id on options.html, or null when no setting explains it
 */
export function getOptionAnchorForStatus(status, { customNever = false } = {}) {
  if (status === 'never' && customNever) return CUSTOM_NEVER_ANCHOR;
  return STATUS_OPTION_ANCHORS[status] ?? null;
}

export { STATUS_OPTION_ANCHORS, CUSTOM_NEVER_ANCHOR };
