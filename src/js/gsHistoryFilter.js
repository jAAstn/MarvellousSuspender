// @ts-check
// [FORK] Q2: history filter. A session's header only shows its name and date, but the
// snapshot already holds every tab title and URL in memory, so the index can cover them
// without a per-session IndexedDB read.

/**
 * @param {{ name?: string, date?: string, windows?: Array<{ tabs?: Array<object> }> }} session
 * @param {(tab: object) => string} resolveTabUrl  turns a suspended URL back into its original
 * @returns {string}
 */
export function buildSessionSearchText(session, resolveTabUrl = (tab) => String(tab?.url ?? '')) {
  if (!session) return '';
  const parts = [];
  if (session.name) parts.push(session.name);
  if (session.date) parts.push(session.date);

  for (const window of session.windows ?? []) {
    for (const tab of window.tabs ?? []) {
      if (!tab) continue;
      if (tab.title) parts.push(tab.title);
      if (tab.url) {
        parts.push(tab.url);
        const originalUrl = resolveTabUrl(tab);
        if (originalUrl && originalUrl !== tab.url) parts.push(originalUrl);
      }
    }
  }
  return parts.join(' ');
}
