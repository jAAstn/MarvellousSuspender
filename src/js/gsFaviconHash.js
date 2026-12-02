// @ts-check
// The suspended URL carries a data:-favicon in its hash. These helpers used to live in
// gsCustomSuspend.js, but gsUtils.generateSuspendedUrl() was its only caller from the
// page side, and that import pulled all of gsCustomSuspend into every suspended tab.
// Keeping the pure encoding logic in its own module removes that edge.

export const FAVICON_HASH_KEY = 'favicon';
// Obergrenze, damit die Suspended-URL nicht unbegrenzt wächst (Session-Speicher,
// Backups, chrome.tabs.update). http(s)-Favicons werden ohnehin von gsFavicon über den
// Chrome-Cache neu aufgelöst - nur data:-URLs gehen sonst verloren.
const FAVICON_MAX_LENGTH = 16384;

/**
 * @param   {string | undefined} favIconUrl
 * @returns {boolean}
 */
export function isPassthroughFavicon(favIconUrl) {
  return typeof favIconUrl === 'string'
    && favIconUrl.startsWith('data:')
    && favIconUrl.length < FAVICON_MAX_LENGTH;
}

/**
 * Liefert den Hash-Parameter (inkl. führendem `&`) oder '' - muss VOR `uri=`
 * eingefügt werden, da gsUtils.getHashVariable alles nach `uri=` als URI liest.
 *
 * @param   {string | undefined} favIconUrl
 * @returns {string}
 */
export function buildFaviconHashParam(favIconUrl) {
  if (!isPassthroughFavicon(favIconUrl)) {
    return '';
  }
  return `&${FAVICON_HASH_KEY}=${encodeURIComponent(/** @type {string} */ (favIconUrl))}`;
}
