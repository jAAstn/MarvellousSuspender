// @ts-check
// [FORK] Q4: options search. Pure helpers, so the matching rules can be tested without
// a DOM and the options page only has to toggle classes.

/**
 * Lower-cases, strips diacritics and collapses whitespace, so "Automatisch
 * suspendieren" and "automatisch  suspendieren" compare equal.
 * @param {unknown} value
 * @returns {string}
 */
export function normaliseOptionSearchText(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Every whitespace-separated term in `query` has to appear in `rowText`, so
 * "pin tab" finds the pinned-tab option without requiring that exact phrase.
 * An empty query matches everything.
 * @param {string} rowText
 * @param {string} query
 * @returns {boolean}
 */
export function optionRowMatches(rowText, query) {
  const haystack = normaliseOptionSearchText(rowText);
  const terms = normaliseOptionSearchText(query).split(' ').filter(Boolean);
  if (terms.length === 0) return true;
  return terms.every((term) => haystack.includes(term));
}
