import  { gsChangelog }           from './gsChangelog.js';
import  { gsChrome }              from './gsChrome.js';
import  { gsCustomSuspend }       from './gsCustomSuspend.js'; // [FORK]
import  { gsMascot }              from './gsMascot.js';
import  { gsNewsFeed }            from './gsNewsFeed.js';
import  { optionRowMatches }      from './gsOptionsSearch.js'; // [FORK]
import  { gsPrecapture }          from './gsPrecapture.js';
import  { gsStorage }             from './gsStorage.js';
import  { gsUtils }               from './gsUtils.js';
import  { tgs }                   from './tgs.js';

(() => {

  // the pill colours style.css gives a span.group.chrome rule
  const TAB_GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

  const elementPrefMap = {
    preview: gsStorage.SCREEN_CAPTURE,
    forceScreenCapture: gsStorage.SCREEN_CAPTURE_FORCE,
    screenCaptureMethod: gsStorage.SCREEN_CAPTURE_METHOD,
    screenCapturePrecapture: gsStorage.SCREEN_CAPTURE_PRECAPTURE,
    suspendInPlaceOfDiscard: gsStorage.SUSPEND_IN_PLACE_OF_DISCARD,
    onlineCheck: gsStorage.IGNORE_WHEN_OFFLINE,
    unsuspendOnFocus: gsStorage.UNSUSPEND_ON_FOCUS,
    reloadUnsuspendBackground: gsStorage.RELOAD_UNSUSPEND_BACKGROUND,
    claimByDefault: gsStorage.CLAIM_BY_DEFAULT,
    discardAfterSuspend: gsStorage.DISCARD_AFTER_SUSPEND,
    appendUrlToTitle:    gsStorage.APPEND_URL_TO_TITLE,
    addYouTubeTimestamp: gsStorage.ADD_YOUTUBE_TIMESTAMP,
    dontSuspendPinned: gsStorage.IGNORE_PINNED,
    dontSuspendAppWindows: gsStorage.IGNORE_APP_WINDOWS,
    dontSuspendGroupedTabs: gsStorage.IGNORE_GROUPED_TABS,
    dontSuspendForms: gsStorage.IGNORE_FORMS,
    dontSuspendAudio: gsStorage.IGNORE_AUDIO,
    dontSuspendActiveTabs: gsStorage.IGNORE_ACTIVE_TABS,
    dontRestoreScrollPos: gsStorage.IGNORE_SCROLL_POS,
    ignoreCache: gsStorage.IGNORE_CACHE,
    addContextMenu: gsStorage.ADD_CONTEXT,
    syncSettings: gsStorage.SYNC_SETTINGS,
    timeToSuspend: gsStorage.SUSPEND_TIME,
    theme: gsStorage.THEME,
    legacyMascot: gsStorage.LEGACY_MASCOT,
    language: gsStorage.LANGUAGE,
    whitelist: gsStorage.WHITELIST,
    alwaysSuspendList: gsStorage.ALWAYS_SUSPEND_LIST,
    customSuspendTimes: gsStorage.CUSTOM_SUSPEND_TIMES, // [FORK] intentionally not run through cleanupWhitelist (order = priority)
    newsFeedEnabled: gsStorage.NEWS_FEED_ENABLED,
    startupTabChecks: gsStorage.STARTUP_TAB_CHECKS,
  };


  // groups are added from the context menu; this list is for reviewing and removing (#133)
  async function renderNeverSuspendGroups() {
    const listEl        = document.getElementById('neverSuspendGroupsList');
    const emptyEl       = document.getElementById('neverSuspendGroupsEmpty');
    const storedList    = gsUtils.cleanupTabGroupList(
      await gsStorage.getOption(gsStorage.NEVER_SUSPEND_GROUPS),
    );
    const groupKeys     = storedList ? storedList.split('\n') : [];
    // A key is a name and a colour, not a group, so a rename leaves entries matching nothing:
    // "matches 0 open groups" is what tells the user a line is safe to remove. Resolved as the
    // service worker matches a tab, so an entry still doing its job does not read as stale.
    const openGroups     = await chrome.tabGroups.query({});
    const openGroupKeys  = await Promise.all(openGroups.map(async (group) => {
      try {
        return gsUtils.resolveTabGroupKey(group, await tgs.getLastTabGroupKey(group.id));
      }
      catch (e) {
        // the count is a hint, and losing it beats the list failing to render
        gsUtils.warning('options', 'renderNeverSuspendGroups', 'could not read the tab group key cache', e);
        return gsUtils.getTabGroupKey(group);
      }
    }));
    const matchesFor = (key) => openGroupKeys.filter((openKey) => openKey === key).length;

    listEl.innerHTML = '';
    emptyEl.classList.toggle('reallyHidden', groupKeys.length > 0);

    for (const groupKey of groupKeys) {
      const group = gsUtils.parseTabGroupKey(groupKey);
      if (!group) {
        // cleanupTabGroupList() above already drops these; belt and braces
        continue;
      }

      const li    = document.createElement('li');
      // the same theme-aware pill the session history uses; an unknown stored colour falls
      // back to grey rather than becoming an arbitrary class name
      const color = TAB_GROUP_COLORS.includes(group.color) ? group.color : 'grey';
      const title = document.createElement('span');
      title.className = `tabGroupTitle group chrome ${color}`;
      // textContent, never innerHTML: a tab group title is free text the user typed.
      title.textContent = group.title;
      li.appendChild(title);

      const matches = document.createElement('span');
      matches.className = 'tabGroupMatches';
      matches.textContent = gsUtils.getMessage(
        'js_options_never_suspend_groups_open_count', [String(matchesFor(groupKey))],
      );
      li.appendChild(matches);

      const removeEl = document.createElement('a');
      removeEl.href = '#neverSuspendGroupsLbl';
      removeEl.textContent = gsUtils.getMessage('html_options_never_suspend_groups_remove');
      removeEl.addEventListener('click', async (event) => {
        event.preventDefault();
        // the worker owns the list, so removing also re-arms the timers of the tabs still in it
        await chrome.runtime.sendMessage({ action: 'removeNeverSuspendGroup', groupKey });
        await renderNeverSuspendGroups();
      });
      li.appendChild(removeEl);

      listEl.appendChild(li);
    }

    await renderNeverSuspendGroupPicker(groupKeys, openGroups); // [FORK]
  }

  // [FORK] Select + "Add" for open, named groups that are not on the list yet. The worker owns
  // the list (same path as the context menu), so adding also re-arms/unsuspends as needed.
  async function renderNeverSuspendGroupPicker(listedKeys, openGroups) {
    const pickerEl = document.getElementById('neverSuspendGroupsPicker');
    const selectEl = document.getElementById('neverSuspendGroupsSelect');
    const addEl    = document.getElementById('neverSuspendGroupsAddBtn');
    if (!pickerEl || !selectEl || !addEl) {
      return;
    }

    // Live key only (named groups), same rule as the context menu's "name the group before
    // exempting it". One option per distinct key: two groups sharing name+colour are one entry.
    const candidates = new Map();
    for (const group of openGroups) {
      const key = gsUtils.getTabGroupKey(group);
      if (key && !listedKeys.includes(key) && !candidates.has(key)) {
        candidates.set(key, group);
      }
    }

    selectEl.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = gsUtils.getMessage(candidates.size
      ? 'html_options_never_suspend_groups_add_placeholder'
      : 'html_options_never_suspend_groups_add_none');
    selectEl.appendChild(placeholder);
    for (const [key, group] of candidates) {
      const opt = document.createElement('option');
      opt.value = key;
      // textContent: the title is free text typed by the user
      opt.textContent = `${group.title} (${group.color})`;
      selectEl.appendChild(opt);
    }
    const empty = candidates.size === 0;
    selectEl.disabled = empty;
    addEl.classList.toggle('disabled', empty);
    addEl.setAttribute('aria-disabled', String(empty));

    addEl.onclick = async (event) => {
      event.preventDefault();
      const groupKey = selectEl.value;
      if (!groupKey) {
        return;
      }
      await chrome.runtime.sendMessage({ action: 'addNeverSuspendGroup', groupKey });
      await renderNeverSuspendGroups();
    };
  }

  function selectComboBox(element, key) {
    for (let i = 0; i < element.children.length; i += 1) {
      const child = element.children[i];
      if (child.value === key) {
        child.selected = 'true';
        break;
      }
    }
  }

  // populate settings from synced storage
  function initSettings() {
    gsStorage.getSettings().then((settings) => {

      const optionEls = document.getElementsByClassName('option');
      for (let i = 0; i < optionEls.length; i++) {
        const element = optionEls[i];
        const pref = elementPrefMap[element.id];
        populateOption(element, settings[pref]);
      }

      addClickHandlers();
      renderNeverSuspendGroups();

      setScreenCaptureOptionsVisibility(settings[gsStorage.SCREEN_CAPTURE] !== '0');
      setAutoSuspendOptionsVisibility(parseFloat(settings[gsStorage.SUSPEND_TIME]) > 0);
      renderCustomSuspendTimesFeedback(settings[gsStorage.CUSTOM_SUSPEND_TIMES]);
      setSyncNoteVisibility(!settings[gsStorage.SYNC_SETTINGS]);
      setStartupTabChecksWarningVisibility(settings[gsStorage.STARTUP_TAB_CHECKS]);

      const searchParams = new URL(location.href).searchParams;
      const isFirstTime = searchParams.has('firstTime');
      if (isFirstTime) {
        document
          .querySelector('.welcome-message')
          .classList.remove('reallyHidden');
        document.querySelector('#options-heading').classList.add('reallyHidden');
      }

      maybeShowChangelogModal(isFirstTime);
    });
  }

  // Shows the current version's changelog once per version, in a dismissible modal.
  // Skipped on a brand-new install (nothing to announce yet).
  async function maybeShowChangelogModal(isFirstTime) {
    const curVersion = chrome.runtime.getManifest().version;
    if (isFirstTime) {
      gsStorage.setLastSeenChangelogVersion(curVersion);
      return;
    }

    const lastSeenVersion = await gsStorage.fetchLastSeenChangelogVersion();
    if (lastSeenVersion === curVersion) return;

    const modal = document.getElementById('changelogModal');
    const title = document.getElementById('changelogModalTitle');
    const body  = document.getElementById('changelogModalBody');

    const found = await gsChangelog.renderVersionChangelog(body, curVersion);
    gsStorage.setLastSeenChangelogVersion(curVersion);
    if (!found) return;

    title.textContent = chrome.i18n.getMessage('html_options_changelog_modal_title', [curVersion]);
    modal.classList.remove('hidden');

    document.getElementById('changelogModalClose').onclick = () => {
      modal.classList.add('hidden');
    };
    modal.addEventListener('click', (event) => {
      if (event.target.id === 'changelogModal') {
        modal.classList.add('hidden');
      }
    });
  }

  function addClickHandlers() {
    document.getElementById('preview').addEventListener('change', function() {
      if (this.value === '1' || this.value === '2') {
        chrome.permissions.request({
          origins: [
            'http://*/*',
            'https://*/*',
            // 'file://*/*',
          ],
        }, (granted) => {
          if (chrome.runtime.lastError) {
            gsUtils.warning('addClickHandlers', chrome.runtime.lastError);
          }
          if (!granted) {
            const select = document.getElementById('preview');
            select.value = '0';
            select.dispatchEvent(new Event('change'));
          }
        });
      }
    });

  }

  function populateOption(element, value) {
    if (element.tagName === 'INPUT' && element.getAttribute('type') === 'checkbox') {
      element.checked = value;
    }
    else if (element.tagName === 'INPUT' && element.getAttribute('type') === 'radio') {
      element.checked = (element.value === value);
    }
    else if (element.tagName === 'SELECT') {
      selectComboBox(element, value);
    }
    else if (element.tagName === 'TEXTAREA') {
      element.value = value;
    }
    else if (elementPrefMap[element.id] === gsStorage.STARTUP_TAB_CHECKS) {
      // Bounded (#548): the field shows, and getOptionValue() saves, what the service worker
      // will use, so an out-of-range or empty entry is corrected in place.
      element.value = String(gsStorage.normalizeStartupTabChecks(value));
    }
  }

  function getOptionValue(element) {
    if (element.tagName === 'INPUT' && element.getAttribute('type') === 'checkbox') {
      return element.checked;
    }
    if (element.tagName === 'INPUT' && element.getAttribute('type') === 'radio') {
      return element.value;
    }
    if (element.tagName === 'SELECT') {
      return element.children[element.selectedIndex].value;
    }
    if (element.tagName === 'TEXTAREA') {
      return element.value;
    }
    if (elementPrefMap[element.id] === gsStorage.STARTUP_TAB_CHECKS) {
      return gsStorage.normalizeStartupTabChecks(element.value);
    }
  }

  function setScreenCaptureOptionsVisibility(visible) {
    document.getElementById('screenCaptureMethodContainer').classList.toggle('hidden', !visible);
    setPrecaptureVisibility();
    document.getElementById('forceScreenCaptureContainer').classList.toggle('hidden', !visible);
  }

  function setPrecaptureVisibility() {
    const usesNative = document.getElementById('preview').value !== '0' &&
      document.getElementById('screenCaptureMethod').value !== 'renderer';
    document.getElementById('screenCapturePrecaptureContainer').classList.toggle('hidden', !usesNative);
  }

  // The warning is about raising the value, so it shows only above the default.
  function setStartupTabChecksWarningVisibility(value) {
    const raised = gsStorage.normalizeStartupTabChecks(value) > gsStorage.STARTUP_TAB_CHECKS_DEFAULT;
    document.getElementById('startupTabChecksWarning').classList.toggle('hidden', !raised);
  }

  function setSyncNoteVisibility(visible) {
    document.getElementById('syncNote').classList.toggle('hidden', !visible);
  }

  // [FORK] Q4: filter the settings rows by their visible text, tooltip text and
  // element ids. Rows already hidden by another option stay hidden when the query is
  // cleared; .searchHidden is a separate class so the two states can't clobber each other.
  function setupOptionsSearch() {
    const inputEl    = document.getElementById('optionsSearch');
    const statusEl   = document.getElementById('optionsSearchStatus');
    const emptyEl    = document.getElementById('optionsSearchEmpty');
    if (!inputEl || !statusEl || !emptyEl) return;

    inputEl.placeholder = gsUtils.getMessage('html_options_search_placeholder');
    inputEl.setAttribute('aria-label', gsUtils.getMessage('html_options_search_placeholder'));

    const rows = Array.from(document.querySelectorAll('.sub-section .formRow'));
    const sections = Array.from(document.querySelectorAll('.sub-section[id]'));
    const rowSearchText = new Map(rows.map((row) => {
      const ids = Array.from(row.querySelectorAll('[id]')).map((el) => el.id).join(' ');
      const tooltips = Array.from(row.querySelectorAll('[data-i18n-tooltip]'))
        .map((el) => el.getAttribute('data-i18n-tooltip'))
        .join(' ');
      return [row, `${row.textContent} ${ids} ${tooltips}`];
    }));

    const applyFilter = () => {
      const query = inputEl.value;
      const hasQuery = query.trim() !== '';
      let visibleCount = 0;

      for (const row of rows) {
        const matches = optionRowMatches(rowSearchText.get(row), query);
        row.classList.toggle('searchHidden', !matches);
        if (matches) visibleCount += 1;
      }

      for (const section of sections) {
        const hasVisibleRow = Array.from(section.querySelectorAll('.formRow'))
          .some((row) => !row.classList.contains('searchHidden'));
        section.classList.toggle('searchHidden', hasQuery && !hasVisibleRow);
      }

      emptyEl.classList.toggle('reallyHidden', !(hasQuery && visibleCount === 0));
      statusEl.textContent = hasQuery
        ? gsUtils.getMessage('html_options_search_result_count', [String(visibleCount)])
        : '';
    };

    inputEl.addEventListener('input', gsUtils.debounce(applyFilter, 120));
    inputEl.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && inputEl.value) {
        inputEl.value = '';
        applyFilter();
      }
    });
    applyFilter();
  }

  // [FORK] Q5: a popup status link opens options.html#<element id>. Highlight the row
  // that owns the setting (rather than the input only), so a one-line row is findable
  // after the browser's own hash scroll.
  function highlightOptionFromHash() {
    const rawHash = window.location.hash.slice(1);
    if (!rawHash) return;
    let target = null;
    try {
      target = document.getElementById(decodeURIComponent(rawHash));
    } catch {
      target = document.getElementById(rawHash);
    }
    if (!target) return;
    const row = target.closest('.formRow') || target.closest('.sub-section');
    if (!row) return;
    row.classList.add('optionHighlight');
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (/^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(target.tagName)) {
      target.focus({ preventScroll: true });
    }
    setTimeout(() => row.classList.remove('optionHighlight'), 3000);
  }

  function setAutoSuspendOptionsVisibility(visible) {
    Array.prototype.forEach.call(
      document.getElementsByClassName('autoSuspendOption'),
      (el) => el.classList.toggle('hidden', !visible),
    );
  }

  // [FORK] Q1: custom-times lines were parsed silently, so a typo simply stopped a
  // rule from applying with no hint in the UI. The note under the textarea reports
  // how many lines the parser ignored; the test dialog lists them with their reason.
  function customTimesInvalidReason(reason) {
    switch (reason) {
      case 'no-separator': return gsUtils.getMessage('html_options_custom_times_invalid_no_separator');
      case 'empty-pattern': return gsUtils.getMessage('html_options_custom_times_invalid_empty_pattern');
      default: return gsUtils.getMessage('html_options_custom_times_invalid_minutes');
    }
  }

  function formatCustomTimesMinutes(minutes) {
    if (minutes === 0) return gsUtils.getMessage('js_options_custom_times_never');
    const value = Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1);
    return gsUtils.getMessage('js_options_custom_times_minutes', [value]);
  }

  function renderCustomSuspendTimesFeedback(raw) {
    const { invalidLines } = gsCustomSuspend.parseCustomSuspendTimesDetailed(raw);
    const noteEl = document.getElementById('customSuspendTimesNote');
    const noteTextEl = document.getElementById('customSuspendTimesNoteText');
    if (!noteEl || !noteTextEl) return invalidLines;
    if (invalidLines.length === 0) {
      noteEl.classList.add('hidden');
      noteTextEl.textContent = '';
      noteEl.removeAttribute('title');
      return invalidLines;
    }
    noteTextEl.textContent = gsUtils.getMessage(
      'html_options_custom_times_invalid_lines',
      [String(invalidLines.length)],
    );
    noteEl.title = invalidLines
      .map((entry) => gsUtils.getMessage(
        'html_options_custom_times_invalid_line',
        [String(entry.lineNo), customTimesInvalidReason(entry.reason)],
      ))
      .join('\n');
    noteEl.classList.remove('hidden');
    return invalidLines;
  }

  async function showCustomSuspendTimesTest() {
    const textarea = document.getElementById('customSuspendTimes');
    const { rules, invalidLines } = gsCustomSuspend.parseCustomSuspendTimesDetailed(textarea.value);
    renderCustomSuspendTimesFeedback(textarea.value);

    const listEl  = document.getElementById('customSuspendTimesModalList');
    const emptyEl = document.getElementById('customSuspendTimesModalEmpty');
    const modalEl = document.getElementById('customSuspendTimesModal');
    listEl.replaceChildren();

    for (const entry of invalidLines) {
      const li = document.createElement('li');
      li.className = 'lesserText';
      li.textContent = gsUtils.getMessage(
        'html_options_custom_times_invalid_line',
        [String(entry.lineNo), customTimesInvalidReason(entry.reason)],
      );
      listEl.appendChild(li);
    }

    const tabs = await gsChrome.tabsQuery();
    let matchCount = 0;
    for (const tab of tabs) {
      if (gsUtils.isSpecialTab(tab)) continue;
      const url = gsUtils.isSuspendedTab(tab) ? gsUtils.getOriginalUrl(tab.url) : tab.url;
      if (!url) continue;
      const rule = gsCustomSuspend.getCustomSuspendRuleForUrl(rules, url);
      if (!rule) continue;

      matchCount += 1;
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = '#';
      const label = url.length > 55 ? `${url.substring(0, 52)}...` : url;
      link.textContent = `${gsUtils.getMessage('js_options_custom_times_match', [
        rule.pattern,
        formatCustomTimesMinutes(rule.minutes),
      ])} · ${label}`;
      link.addEventListener('click', async (event) => {
        event.preventDefault();
        modalEl.classList.add('hidden');
        await gsChrome.tabsUpdate(tab.id, { active: true });
        await gsChrome.windowsUpdate(tab.windowId, { focused: true });
      });
      li.appendChild(link);
      listEl.appendChild(li);
    }

    emptyEl.classList.toggle('hidden', matchCount > 0 || invalidLines.length > 0);
    modalEl.classList.remove('hidden');
  }

  function handleChange(element) {
    return async () => {
      const pref = elementPrefMap[element.id];

      // add specific screen element listeners
      if (pref === gsStorage.SCREEN_CAPTURE) {
        setScreenCaptureOptionsVisibility(getOptionValue(element) !== '0');
      }
      else if (pref === gsStorage.SCREEN_CAPTURE_METHOD) {
        setPrecaptureVisibility();
      }
      else if (pref === gsStorage.SCREEN_CAPTURE_PRECAPTURE) {
        // permissions.request has to run inside the click's user gesture, so before any other await
        if (element.checked) {
          element.checked = await chrome.permissions.request(gsPrecapture.ALL_URLS).catch(() => false);
        }
        else {
          // Persist the setting as off directly, rather than leaving it to the normal
          // end-of-handler save below: gsPrecapture.js's own chrome.storage.onChanged listener
          // is what actually clears the store and revokes the permission (reaching every
          // context and every trigger, not just this click), and it reacts to this write.
          await gsStorage.setOptionAndSync(pref, false);
          showSavedFeedback(element);
        }
      }
      else if (pref === gsStorage.SUSPEND_TIME) {
        const interval = getOptionValue(element);
        setAutoSuspendOptionsVisibility(interval > 0);
      }
      else if (pref === gsStorage.STARTUP_TAB_CHECKS) {
        setStartupTabChecksWarningVisibility(getOptionValue(element));
      }
      else if (pref === gsStorage.CUSTOM_SUSPEND_TIMES) {
        renderCustomSuspendTimesFeedback(getOptionValue(element));
      }
      else if (pref === gsStorage.SYNC_SETTINGS) {
        // we only really want to show this on load. not on toggle
        if (getOptionValue(element)) {
          setSyncNoteVisibility(false);
        }
      }
      else if (pref === gsStorage.THEME) {
        // window.location.reload();
        // Instead of reloading the page, just update the CSS directly
        gsUtils.setPageTheme(window, getOptionValue(element));
      }

      const [oldValue, newValue] = await saveChange(element);
      if (oldValue !== newValue) {
        const prefKey = elementPrefMap[element.id];
        if (prefKey === gsStorage.LEGACY_MASCOT) {
          await gsMascot.applyToDocument(document);
        }
        gsUtils.performPostSaveUpdates(
          [prefKey],
          { [prefKey]: oldValue },
          { [prefKey]: newValue },
        );
        if (prefKey !== gsStorage.LANGUAGE) {
          showSavedFeedback(element);
        }
        if (prefKey === gsStorage.NEWS_FEED_ENABLED) {
          await gsNewsFeed.syncAlarm();
        }
      }

      if (pref === gsStorage.LANGUAGE) {
        window.location.reload();
      }
    };
  }

  const _savedTimers = new Map();

  function showSavedFeedback(element) {
    const row = element.closest('.formRow');
    if (!row) return;
    const span = row.querySelector('.optionSavedFeedback');
    if (!span) return;
    span.textContent = gsUtils.getMessage('js_backup_option_saved');
    span.classList.add('visible');
    clearTimeout(_savedTimers.get(row));
    _savedTimers.set(row, setTimeout(() => span.classList.remove('visible'), 2000));
  }

  function injectSavedFeedbackSpans() {
    document.querySelectorAll('.formRow').forEach(row => {
      if (row.querySelector('.option') && !row.querySelector('.optionSavedFeedback')) {
        const span = document.createElement('span');
        span.className = 'optionSavedFeedback';
        span.setAttribute('aria-live', 'polite');
        row.appendChild(span);
      }
    });
  }

  async function saveChange(element) {
    const pref = elementPrefMap[element.id];
    let newValue = getOptionValue(element);
    const oldValue = await gsStorage.getOption(pref);

    // clean up list-type options before saving (cleanupWhitelist is a generic
    // dedupe/sort/trim of a newline-separated list, not whitelist-specific)
    if (pref === gsStorage.WHITELIST || pref === gsStorage.ALWAYS_SUSPEND_LIST) {
      newValue = gsUtils.cleanupWhitelist(newValue);
    }

    if (pref === gsStorage.STARTUP_TAB_CHECKS) {
      element.value = String(newValue);
    }

    // save option
    if (oldValue !== newValue) {
      await gsStorage.setOptionAndSync(elementPrefMap[element.id], newValue);
    }

    return [oldValue, newValue];
  }


  function messageRequestListener(request, sender, sendResponse) {
    // Declared synchronous (not async) so this decline is a real, immediate `false`
    // return rather than a resolved Promise: an async function's `return false` is
    // still a Promise, and Chrome/Firefox treat a returned Promise as this listener's
    // eventual response, letting its trivial resolved value race the service worker's
    // real, slower response for actions like 'checkTabResponsiveness'.
    // These are meant only for the service worker, delivered here too because Chrome
    // broadcasts any chrome.runtime.sendMessage() with no tabId to every extension page.
    if (gsUtils.INTERNAL_MESSAGE_ACTIONS.has(request.action)) return false;

    gsUtils.log('options', 'messageRequestListener', request.action, request, sender);

    switch (request.action) {

      // { action: 'initSettings', tab: focusedTab }
      case 'initSettings': {
        initSettings();
        // This function is synchronous, so no longer returns a Promise Chrome could use
        // as the response (that's the whole point of the sync-decline fix above) —
        // sendResponse() must be called explicitly here, or a sender awaiting a response
        // (e.g. tgs.js's handleNewStationaryTabFocus() awaiting 'initSettings' before
        // resetting the previous tab's suspend timer) would hang until the message
        // channel itself eventually tears down.
        sendResponse();
        return true;
      }

      default: {
        // NOTE: All messages sent to chrome.runtime will be delivered here too. A real
        // `false` decline (not a response) matters here too: another extension page's
        // own action (e.g. debug.js's 'repairFavicons', handled only in background.js)
        // must be free to have its real, slower response win, not get shadowed by this
        // page unconditionally answering with `undefined` for an action it doesn't own.
        gsUtils.log('options', 'messageRequestListener', `Ignoring unhandled message: ${request.action}`);
        return false;
      }

    }
  }


  gsUtils.documentReadyAndLocalisedAsPromised(window).then(() => {
    chrome.runtime.onMessage.addListener(messageRequestListener);
    gsUtils.initSelectArrows(document);
    injectSavedFeedbackSpans();
    initSettings();
    setupOptionsSearch();
    highlightOptionFromHash();
    window.addEventListener('hashchange', highlightOptionFromHash);

    const optionEls = document.getElementsByClassName('option');

    // add change listeners for all 'option' elements
    for (let i = 0; i < optionEls.length; i++) {
      const element = optionEls[i];
      if (element.tagName === 'TEXTAREA') {
        element.addEventListener(
          'input',
          gsUtils.debounce(handleChange(element), 200),
          false,
        );
      }
      else {
        element.onchange = handleChange(element);
      }
    }

    // Back-to-top button
    const backToTopBtn = document.getElementById('backToTop');
    backToTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // Active section tracking for in-page nav
    const navSections = Array.from(document.querySelectorAll('.sub-section[id]'));
    const navLinks    = Array.from(document.querySelectorAll('.pageInlineNav a[href^="#"]'));
    let navClickLock  = null;
    navLinks.forEach(link => {
      link.addEventListener('click', () => {
        clearTimeout(navClickLock);
        navLinks.forEach(l => l.classList.remove('active'));
        link.classList.add('active');
        navClickLock = setTimeout(() => { navClickLock = null; }, 1000);
      });
    });
    function updateActiveNavLink() {
      if (navClickLock) return;
      const scrollPos = window.scrollY + 120;
      let activeId    = navSections[0]?.id;
      for (const section of navSections) {
        if (section.offsetTop <= scrollPos) activeId = section.id;
      }
      navLinks.forEach(link => link.classList.toggle('active', link.getAttribute('href') === `#${activeId}`));
    }
    // One coalesced scroll handler for both the button and the nav: reading offsetTop for
    // every section inside a raw scroll listener forces a layout on each scroll event.
    let scrollTicking = false;
    window.addEventListener('scroll', () => {
      if (scrollTicking) return;
      scrollTicking = true;
      requestAnimationFrame(() => {
        backToTopBtn.classList.toggle('visible', window.scrollY > 200);
        updateActiveNavLink();
        scrollTicking = false;
      });
    }, { passive: true });
    updateActiveNavLink();

    document.getElementById('testWhitelistBtn').onclick = async (event) => {
      event.preventDefault();
      const tabs     = await gsChrome.tabsQuery();
      const matches  = [];
      for (const tab of tabs) {
        const url    = gsUtils.isSuspendedTab(tab) ? gsUtils.getOriginalUrl(tab.url) : tab.url;
        if (!(gsUtils.isSpecialTab(tab)) && (await gsUtils.checkWhiteList(url))) {
          const label = url.length > 55 ? `${url.substring(0, 52)}...` : url;
          matches.push({ tabId: tab.id, windowId: tab.windowId, label });
        }
      }

      const modal    = document.getElementById('whitelistTestModal');
      const listEl   = document.getElementById('whitelistTestModalList');
      const emptyEl  = document.getElementById('whitelistTestModalEmpty');
      listEl.innerHTML = '';

      if (matches.length === 0) {
        emptyEl.classList.remove('hidden');
      } else {
        emptyEl.classList.add('hidden');
        for (const match of matches) {
          const li = document.createElement('li');
          const a  = document.createElement('a');
          a.href        = '#';
          a.textContent = match.label;
          a.addEventListener('click', async (clickEvent) => {
            clickEvent.preventDefault();
            modal.classList.add('hidden');
            await gsChrome.tabsUpdate(match.tabId, { active: true });
            await gsChrome.windowsUpdate(match.windowId, { focused: true });
          });
          li.appendChild(a);
          listEl.appendChild(li);
        }
      }

      modal.classList.remove('hidden');
    };

    document.getElementById('whitelistTestModalClose').onclick = () => {
      document.getElementById('whitelistTestModal').classList.add('hidden');
    };

    document.getElementById('whitelistTestModal').addEventListener('click', (event) => {
      if (event.target.id === 'whitelistTestModal') {
        event.target.classList.add('hidden');
      }
    });

    document.getElementById('unsuspendWhitelistedBtn').onclick = async (event) => {
      event.preventDefault();
      await chrome.runtime.sendMessage({ action: 'unsuspendWhitelisted' });
    };

    document.getElementById('alwaysSuspendTestModalClose').onclick = () => {
      document.getElementById('alwaysSuspendTestModal').classList.add('hidden');
    };

    document.getElementById('alwaysSuspendTestModal').addEventListener('click', (event) => {
      if (event.target.id === 'alwaysSuspendTestModal') {
        event.target.classList.add('hidden');
      }
    });

    // [FORK] Q1: dry-run the custom-times rules against the open tabs
    document.getElementById('testCustomSuspendTimesBtn').onclick = async (event) => {
      event.preventDefault();
      await showCustomSuspendTimesTest();
    };

    document.getElementById('customSuspendTimesModalClose').onclick = () => {
      document.getElementById('customSuspendTimesModal').classList.add('hidden');
    };

    document.getElementById('customSuspendTimesModal').addEventListener('click', (event) => {
      if (event.target.id === 'customSuspendTimesModal') {
        event.target.classList.add('hidden');
      }
    });

    // hide incompatible sidebar items if in incognito mode
    if (chrome.extension.inIncognitoContext) {
      Array.prototype.forEach.call(
        document.getElementsByClassName('noIncognito'),
        (el) => {
          el.style.display = 'none';
        },
      );
      window.alert(gsUtils.getMessage('js_options_incognito_warning'));
    }
  });

})();
