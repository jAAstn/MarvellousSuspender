// @ts-check
// ─────────────────────────────────────────────────────────────────────────────
// [FORK] gsCustomSuspend — persönliche Erweiterungen dieses Forks.
//
// Alles, was nicht aus dem Upstream (gioxx/MarvellousSuspender) stammt, lebt
// hier in einem eigenen Modul. Die Upstream-Dateien enthalten nur minimale
// Ein-Zeilen-Hooks, die mit "[FORK]" markiert sind — `grep -rn "\[FORK\]" src`
// listet nach einem Upstream-Merge alle Stellen, die geprüft werden müssen.
// Siehe docs/PERSOENLICHE_AENDERUNGEN.md und docs/UPSTREAM_UPDATE.md.
//
// Enthalten:
//   1. Custom Auto-Suspend Times  — Pro-URL-Override des globalen Timeouts
//   2. Favicon-Durchreichung       — data:-Favicons überleben den Suspend
//   3. History-Cleanup             — suspended.html-Platzhalter aus dem Verlauf
//   4. ZeroRAM-Migration           — Query-String-Format → TMS-Hash-Format
//   5. Tab-Health-Fix              — discardete Gruppen-Tabs sind kein „Tab Groups bug“
// ─────────────────────────────────────────────────────────────────────────────
import  { gsStorage }             from './gsStorage.js';
import  { gsUtils }               from './gsUtils.js';

export const gsCustomSuspend = (() => {

  // ── 1. Custom Auto-Suspend Times ──────────────────────────────────────────

  /**
   * @typedef  {Object} CustomSuspendRule
   * @property {string} pattern   Regex (/…/), Wildcard (*), oder Substring
   * @property {number} minutes   0 = nie suspendieren
   */

  /**
   * @typedef  {Object} SuspendTimeInfo
   * @property {number}  minutes   Effektive Minuten (0 = nie)
   * @property {boolean} isCustom  true, wenn eine Custom-Regel gegriffen hat
   */

  /**
   * Parst die Textliste aus den Optionen und meldet zusätzlich, welche Zeilen
   * verworfen wurden und warum. Die reine Parser-Funktion bleibt die einzige
   * Quelle der Regeln; `parseCustomSuspendTimes()` ist nur ihr Regel-Ergebnis.
   *
   * @param   {string | undefined | null} raw
   * @returns {{ rules: CustomSuspendRule[], invalidLines: { lineNo: number, line: string, reason: string }[] }}
   */
  function parseCustomSuspendTimesDetailed(raw) {
    /** @type {CustomSuspendRule[]} */
    const rules = [];
    /** @type {{ lineNo: number, line: string, reason: string }[]} */
    const invalidLines = [];
    if (!raw || typeof raw !== 'string') {
      return { rules, invalidLines };
    }
    const lines = raw.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) {
        continue;
      }
      // Am *letzten* Doppelpunkt trennen, damit `https://…:30` funktioniert.
      const sep = line.lastIndexOf(':');
      if (sep <= 0) {
        invalidLines.push({ lineNo: index + 1, line, reason: sep < 0 ? 'no-separator' : 'empty-pattern' });
        continue;
      }
      const pattern    = line.substring(0, sep).trim();
      const minutesRaw = line.substring(sep + 1).trim().replace(',', '.');
      const minutes    = parseFloat(minutesRaw);
      if (!pattern) {
        invalidLines.push({ lineNo: index + 1, line, reason: 'empty-pattern' });
        continue;
      }
      if (minutesRaw === '' || isNaN(minutes) || minutes < 0) {
        invalidLines.push({ lineNo: index + 1, line, reason: 'invalid-minutes' });
        continue;
      }
      rules.push({ pattern, minutes });
    }
    return { rules, invalidLines };
  }

  /**
   * Parst die Textliste aus den Optionen. Eine Regel pro Zeile im Format
   * `PATTERN : MINUTES`. Komma als Dezimaltrenner erlaubt. Zeilen, die mit
   * `#` oder `//` beginnen, sind Kommentare. Ungültige Zeilen werden ignoriert.
   * Die Reihenfolge bleibt erhalten (erster Treffer gewinnt).
   *
   * @param   {string | undefined | null} raw
   * @returns {CustomSuspendRule[]}
   */
  function parseCustomSuspendTimes(raw) {
    return parseCustomSuspendTimesDetailed(raw).rules;
  }

  /**
   * Prüft ein einzelnes Pattern gegen eine URL.
   * Reihenfolge: Regex (/…/) → Wildcard (*) → Substring.
   * Regex und Substring laufen über gsUtils.testForMatch (gleiche Semantik wie
   * Whitelist / Always-Suspend-Liste), Wildcard ist eine Fork-Ergänzung.
   *
   * @param   {string} pattern
   * @param   {string} url
   * @returns {boolean}
   */
  function testPattern(pattern, url) {
    if (!pattern || !url) {
      return false;
    }
    const isRegex = pattern.length > 2 && pattern.startsWith('/') && pattern.endsWith('/');
    if (!isRegex && pattern.includes('*')) {
      const escaped = pattern
        .split('*')
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*');
      try {
        return new RegExp(escaped).test(url);
      }
      catch {
        return false;
      }
    }
    return gsUtils.testForMatch(pattern, url);
  }

  /**
   * Liefert die erste passende Regel (nicht nur ihre Minuten), damit die
   * Options-Seite im Testdialog zeigen kann, *welche* Zeile gegriffen hat.
   *
   * @param   {CustomSuspendRule[]} rules
   * @param   {string | undefined}  url
   * @returns {CustomSuspendRule | null}
   */
  function getCustomSuspendRuleForUrl(rules, url) {
    if (!url || !rules.length) {
      return null;
    }
    for (const rule of rules) {
      if (testPattern(rule.pattern, url)) {
        return rule;
      }
    }
    return null;
  }

  /**
   * @param   {CustomSuspendRule[]} rules
   * @param   {string | undefined}  url
   * @returns {number | null}  Minuten der ersten passenden Regel oder null
   */
  function getCustomSuspendMinutesForUrl(rules, url) {
    const rule = getCustomSuspendRuleForUrl(rules, url);
    return rule ? rule.minutes : null;
  }

  // Memo: gsStorage.getOption() liest bei jedem Aufruf aus chrome.storage.local
  // (kein Cache im Upstream), das Parsen sparen wir uns aber, solange sich der
  // Rohtext nicht ändert.
  /** @type {string | null} */
  let _memoRaw   = null;
  /** @type {CustomSuspendRule[]} */
  let _memoRules = [];

  /**
   * @param   {string | undefined | null} raw
   * @returns {CustomSuspendRule[]}
   */
  function rulesFromRaw(raw) {
    const key = raw ?? '';
    if (key !== _memoRaw) {
      _memoRaw   = key;
      _memoRules = parseCustomSuspendTimes(key);
    }
    return _memoRules;
  }

  /**
   * @returns {Promise<CustomSuspendRule[]>}
   */
  async function getCustomSuspendRules() {
    return rulesFromRaw(await gsStorage.getOption(gsStorage.CUSTOM_SUSPEND_TIMES));
  }

  /**
   * Zentrale Auflösung: nimmt das bereits vom Upstream berechnete globale
   * Timeout und ersetzt es durch eine Custom-Regel, falls eine greift.
   *
   * @param   {string | undefined}  url
   * @param   {string | number}     globalSuspendTime  Wert aus SUSPEND_TIME
   * @returns {Promise<SuspendTimeInfo>}
   */
  async function resolveSuspendTime(url, globalSuspendTime) {
    const global = parseFloat(String(globalSuspendTime));
    const fallback = { minutes: isNaN(global) ? 0 : global, isCustom: false };
    // Hot path (calculateTabStatus, timer resets): ohne Regeln nichts parsen.
    const raw = await gsStorage.getOption(gsStorage.CUSTOM_SUSPEND_TIMES);
    if (!raw) {
      return fallback;
    }
    const custom = getCustomSuspendMinutesForUrl(rulesFromRaw(raw), url);
    return custom !== null ? { minutes: custom, isCustom: true } : fallback;
  }

  /**
   * Eine Custom-Regel `0` ist der einzige Fall, in dem „nie“ aus einer Regel
   * statt aus der globalen Einstellung kommt. Das Popup nutzt das für `(custom)`.
   *
   * @param   {SuspendTimeInfo | null} info
   * @returns {boolean}
   */
  function isCustomNever(info) {
    return Boolean(info && info.isCustom && info.minutes === 0);
  }

  /**
   * Formatiert die Popup-Zeile „Will suspend after …“. Leer, wenn 0/ungültig.
   *
   * @param   {SuspendTimeInfo | null} info
   * @returns {string}  reiner Text (kein HTML)
   */
  function formatSuspendTimeDetail(info) {
    if (!info || !(info.minutes > 0)) {
      return '';
    }
    let text;
    if (info.minutes < 60) {
      const mins = Number.isInteger(info.minutes) ? String(info.minutes) : info.minutes.toFixed(1);
      text = gsUtils.getMessage('js_popup_suspend_time_minutes', [mins]);
    }
    else {
      const hours = info.minutes / 60;
      const h = Number.isInteger(hours) ? String(hours) : hours.toFixed(1).replace(/\.0$/, '');
      text = gsUtils.getMessage('js_popup_suspend_time_hours', [h]);
    }
    if (info.isCustom) {
      text += gsUtils.getMessage('js_popup_suspend_time_custom');
    }
    return text;
  }

  // ── 1b. Global auto-suspend pause (Q3) ────────────────────────────────────

  // Session storage, not local: a pause is meant to end with the browser session.
  // The timestamp is the source of truth; the alarm only clears it early and re-arms
  // the per-tab timers when it expires.
  const AUTO_SUSPEND_PAUSED_UNTIL_KEY = 'gsAutoSuspendPausedUntil';
  const AUTO_SUSPEND_PAUSE_ALARM_NAME = 'tms-auto-suspend-pause-end';

  // Q3 reads this on every calculateTabStatus()/timer reset, so keep it in module state
  // and refresh it from storage changes (pause/resume in another context, or the end
  // alarm) instead of paying a session read on every focus change. `undefined` means
  // "not loaded yet".
  let _pausedUntilCache;
  let _pausedUntilRead = null;
  let _pausedUntilVersion = 0;

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'session' && changes[AUTO_SUSPEND_PAUSED_UNTIL_KEY]) {
        _pausedUntilVersion++;
        _pausedUntilCache = Number(changes[AUTO_SUSPEND_PAUSED_UNTIL_KEY].newValue) || 0;
      }
    });
  }

  async function readPausedUntil() {
    if (_pausedUntilCache !== undefined) {
      return _pausedUntilCache;
    }
    if (!_pausedUntilRead) {
      const version = _pausedUntilVersion;
      _pausedUntilRead = gsStorage.getStorageJSON('session', AUTO_SUSPEND_PAUSED_UNTIL_KEY)
        .then((raw) => {
          // A pause/resume that landed while this read was in flight owns the newer
          // value; never let the older storage snapshot overwrite it.
          if (_pausedUntilVersion === version && _pausedUntilCache === undefined) {
            _pausedUntilCache = Number(raw) || 0;
          }
          return _pausedUntilCache;
        })
        .finally(() => {
          _pausedUntilRead = null;
        });
    }
    return _pausedUntilRead;
  }

  /**
   * @returns {Promise<number>}  epoch ms, or 0 when not paused
   */
  async function getAutoSuspendPausedUntil() {
    const until = await readPausedUntil();
    if (until <= Date.now()) {
      // Do not write 0 here: another context may have started a new pause between the
      // read and this point, and an expired timestamp is already "not paused".
      return 0;
    }
    return until;
  }

  /**
   * @returns {Promise<boolean>}
   */
  async function isAutoSuspendPaused() {
    return (await getAutoSuspendPausedUntil()) > Date.now();
  }

  /**
   * @param   {number} minutes
   * @returns {Promise<number>}  the epoch ms the pause ends at
   */
  async function pauseAutoSuspend(minutes) {
    const until = Date.now() + Math.max(1, minutes || 0) * 60 * 1000;
    await gsStorage.saveStorage('session', AUTO_SUSPEND_PAUSED_UNTIL_KEY, until);
    _pausedUntilVersion++;
    _pausedUntilCache = until;
    await chrome.alarms.create(AUTO_SUSPEND_PAUSE_ALARM_NAME, { when: until });
    return until;
  }

  async function resumeAutoSuspend() {
    await gsStorage.saveStorage('session', AUTO_SUSPEND_PAUSED_UNTIL_KEY, 0);
    _pausedUntilVersion++;
    _pausedUntilCache = 0;
    await chrome.alarms.clear(AUTO_SUSPEND_PAUSE_ALARM_NAME);
  }

  // ── 2. Favicon-Durchreichung ──────────────────────────────────────────────

  const FAVICON_HASH_KEY   = 'favicon';
  // Obergrenze, damit die Suspended-URL nicht unbegrenzt wächst (Session-
  // Speicher, Backups, chrome.tabs.update). http(s)-Favicons werden ohnehin
  // von gsFavicon über den Chrome-Cache neu aufgelöst — nur data:-URLs gehen
  // sonst verloren.
  const FAVICON_MAX_LENGTH = 16384;

  /**
   * @param   {string | undefined} favIconUrl
   * @returns {boolean}
   */
  function isPassthroughFavicon(favIconUrl) {
    return typeof favIconUrl === 'string'
      && favIconUrl.startsWith('data:')
      && favIconUrl.length < FAVICON_MAX_LENGTH;
  }

  /**
   * Liefert den Hash-Parameter (inkl. führendem `&`) oder '' — muss VOR `uri=`
   * eingefügt werden, da gsUtils.getHashVariable alles nach `uri=` als URI liest.
   *
   * @param   {string | undefined} favIconUrl
   * @returns {string}
   */
  function buildFaviconHashParam(favIconUrl) {
    if (!isPassthroughFavicon(favIconUrl)) {
      return '';
    }
    return `&${FAVICON_HASH_KEY}=${encodeURIComponent(/** @type {string} */ (favIconUrl))}`;
  }

  /**
   * @param   {string} suspendedUrl
   * @returns {string | undefined}  decodierte data:-URL oder undefined
   */
  function getFaviconFromSuspendedUrl(suspendedUrl) {
    const raw = gsUtils.getHashVariable(FAVICON_HASH_KEY, suspendedUrl);
    if (!raw) {
      return undefined;
    }
    const decoded = gsUtils.decodeString(raw);
    return isPassthroughFavicon(decoded) ? decoded : undefined;
  }

  // ── 3. History-Cleanup für Suspended-Platzhalter ──────────────────────────

  /**
   * chrome.tabs.update auf suspended.html erzeugt pro Suspend einen Verlaufs-
   * eintrag. Upstream räumt erst beim Unsuspend auf; wir löschen sofort nach
   * dem Suspend und erneut bei status==='complete' (Retry, falls der Eintrag
   * beim ersten Versuch noch nicht existierte). deleteUrl auf eine nicht
   * vorhandene URL ist ein No-op.
   *
   * @param {string | undefined} suspendedUrl
   */
  function removeTabHistoryForSuspendedTab(suspendedUrl) {
    if (!suspendedUrl) {
      return;
    }
    chrome.history.deleteUrl({ url: suspendedUrl }).catch((error) => {
      gsUtils.warning('gsCustomSuspend', 'removeTabHistoryForSuspendedTab', error);
    });
  }

  // ── 4. ZeroRAM-Migration ──────────────────────────────────────────────────

  const ZERORAM_EXTENSION_ID   = 'pciejkjdekpfadcjaincgoamekjljcfc';
  const ZERORAM_EXTENSION_NAME = 'ZeroRAM Suspender';

  /**
   * ZeroRAM (yhchiu/ZeroRAM-Suspender) speichert den Zustand im Query-String
   * statt im Hash: `suspended.html?uri=<enc>&ttl=<enc>[&favicon=<enc>]`.
   * Gibt eine fertige TMS-Suspended-URL zurück oder null, wenn das Format
   * nicht passt (dann greift der normale Host-Swap des Upstreams).
   *
   * @param   {URL} url
   * @returns {string | null}
   */
  function convertForeignSuspendedUrl(url) {
    if (!url.searchParams.has('uri')) {
      return null;
    }
    const originalUrl = url.searchParams.get('uri') ?? '';
    if (!/^(https?|file|ftp):/i.test(originalUrl)) {
      return null;
    }
    const title   = url.searchParams.get('ttl') ?? originalUrl;
    const favicon = url.searchParams.get('favicon') ?? undefined;
    return gsUtils.generateSuspendedUrl(originalUrl, title, '0', favicon);
  }

  // ── 5. Tab Health: False-Positive „Tab Groups bug“ ────────────────────────

  // crbug.com/522338670 (gruppierte suspendierte Tabs werden nach Neustart zu
  // chrome://newtab) ist laut Upstream-CHANGELOG ab Chrome 150 nativ gefixt.
  const CHROME_TAB_GROUPS_BUG_FIXED_VERSION = 150;

  /**
   * health.js wertet jeden Tab „gruppiert + suspendiert + discarded“ als Tab-Groups-Bug.
   * Mit aktivierter Option „built-in memory-saving when suspending“ (DISCARD_AFTER_SUSPEND)
   * discarded TMS diese Tabs aber absichtlich → jeder gesunde Gruppen-Tab wäre „broken“,
   * und „Repair“ (Tab schließen + neu anlegen) liefe ins Leere. Ebenso ist der Pfad ab
   * Chrome 150 gegenstandslos. Der Brave-Pfad (chrome://newtab) bleibt unberührt.
   *
   * @returns {Promise<boolean>}  true → discarded Gruppen-Tabs NICHT als broken zählen
   */
  async function shouldIgnoreDiscardedGroupedTabs() {
    if (await gsStorage.getOption(gsStorage.DISCARD_AFTER_SUSPEND)) {
      return true;
    }
    // getChromeVersion() liefert number | false; `false >= 150` ist false.
    return gsUtils.getChromeVersion() >= CHROME_TAB_GROUPS_BUG_FIXED_VERSION;
  }

  return {
    // 1
    parseCustomSuspendTimes,
    parseCustomSuspendTimesDetailed,
    testPattern,
    getCustomSuspendRuleForUrl,
    getCustomSuspendMinutesForUrl,
    getCustomSuspendRules,
    resolveSuspendTime,
    isCustomNever,
    formatSuspendTimeDetail,
    AUTO_SUSPEND_PAUSED_UNTIL_KEY,
    AUTO_SUSPEND_PAUSE_ALARM_NAME,
    getAutoSuspendPausedUntil,
    isAutoSuspendPaused,
    pauseAutoSuspend,
    resumeAutoSuspend,
    // 2
    buildFaviconHashParam,
    getFaviconFromSuspendedUrl,
    // 3
    removeTabHistoryForSuspendedTab,
    // 4
    ZERORAM_EXTENSION_ID,
    ZERORAM_EXTENSION_NAME,
    convertForeignSuspendedUrl,
    // 5
    shouldIgnoreDiscardedGroupedTabs,
  };
})();
