// @ts-check
// [FORK] K4: the history page's migration panel builds `new URL(tab.url || '')` for every
// open tab. A tab without a URL (or with a malformed one) throws a TypeError, which
// leaves an unhandled rejection and an empty migrate list. This module collects the
// foreign suspender tabs without ever throwing; history.js only presents the result.

/**
 * @typedef {{ name: string, count: number }} ForeignSuspenderEntry
 */

/**
 * @param {Array<{ url?: string }>} tabs
 * @param {{ knownExtensions?: Record<string, string>, ownExtensionId?: string }} [options]
 * @returns {Record<string, ForeignSuspenderEntry>}
 */
export function collectForeignSuspenders(tabs, { knownExtensions = {}, ownExtensionId = '' } = {}) {
  const found = {};
  const ownId = (ownExtensionId ?? '').toLowerCase();

  for (const tab of tabs || []) {
    const rawUrl = tab?.url;
    if (typeof rawUrl !== 'string' || rawUrl === '') {
      continue;
    }

    let url;
    try {
      url = new URL(rawUrl);
    }
    catch {
      continue;
    }

    if (!/extension:$/i.test(url.protocol)) {
      continue;
    }
    if (!/\/(suspend(ed)?|park)\.html$/i.test(url.pathname)) {
      continue;
    }

    const host = url.host.toLowerCase();
    if (!host || host === ownId) {
      continue;
    }

    found[host] ??= { name: knownExtensions[host] ?? host, count: 0 };
    found[host].count += 1;
  }

  return found;
}
