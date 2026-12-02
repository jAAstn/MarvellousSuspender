import  { gsBackup }              from './gsBackup.js';
import  { gsSession }             from './gsSession.js';
import  { getOptionAnchorForStatus } from './gsStatusLinks.js'; // [FORK]
import  { gsStorage }             from './gsStorage.js';
import  { gsUtils }               from './gsUtils.js';
import  { tgs }                   from './tgs.js';
import  { gsCustomSuspend }       from './gsCustomSuspend.js'; // [FORK]

(function() {
  'use strict';

  var globalActionElListener;

  var getTabStatus = (retriesRemaining, callback) => {
    tgs.getActiveTabStatus(async (status) => {
      if (
        status !== gsUtils.STATUS_UNKNOWN &&
        status !== gsUtils.STATUS_LOADING
      ) {
        callback(status);
      }
      else if (retriesRemaining === 0) {
        callback(status);
      }
      else {
        var timeout = 1000;
        if (!(await gsSession.isInitialising())) {
          retriesRemaining--;
          timeout = 200;
        }
        setTimeout(function() {
          getTabStatus(retriesRemaining, callback);
        }, timeout);
      }
    });
  };

  function getTabStatusAsPromise(retries, allowTransientStates) {
    return new Promise(function(resolve) {
      getTabStatus(retries, function(status) {
        if (
          !allowTransientStates &&
          (status === gsUtils.STATUS_UNKNOWN ||
            status === gsUtils.STATUS_LOADING)
        ) {
          status = 'error';
        }
        resolve(status);
      });
    });
  }

  function getSelectedTabsAsPromise() {
    return new Promise(function(resolve) {
      chrome.tabs.query(
        { highlighted: true, lastFocusedWindow: true },
        function(tabs) {
          resolve(tabs);
        }
      );
    });
  }

  function setSuspendCurrentVisibility(tabStatus) {
    var suspendOneVisible = ![
        gsUtils.STATUS_SUSPENDED,
        gsUtils.STATUS_SPECIAL,
        gsUtils.STATUS_BLOCKED_FILE,
        gsUtils.STATUS_UNKNOWN,
      ].includes(tabStatus),
      whitelistVisible = ![
        gsUtils.STATUS_WHITELISTED,
        gsUtils.STATUS_SPECIAL,
        gsUtils.STATUS_BLOCKED_FILE,
        gsUtils.STATUS_UNKNOWN,
      ].includes(tabStatus),
      unsuspendVisible = false; //[gsUtils.STATUS_SUSPENDED].includes(tabStatus);

    if (suspendOneVisible) {
      document.getElementById('suspendOne').style.display = 'block';
    } else {
      document.getElementById('suspendOne').style.display = 'none';
    }

    if (whitelistVisible) {
      document.getElementById('whitelistPage').style.display = 'block';
      document.getElementById('whitelistDomain').style.display = 'block';
    } else {
      document.getElementById('whitelistPage').style.display = 'none';
      document.getElementById('whitelistDomain').style.display = 'none';
    }

    if (suspendOneVisible || whitelistVisible) {
      document.getElementById('optsCurrent').style.display = 'block';
    } else {
      document.getElementById('optsCurrent').style.display = 'none';
    }

    if (unsuspendVisible) {
      document.getElementById('unsuspendOne').style.display = 'block';
    } else {
      document.getElementById('unsuspendOne').style.display = 'none';
    }
  }

  function setSuspendSelectedVisibility(selectedTabs) {
    if (selectedTabs && selectedTabs.length > 1) {
      document.getElementById('optsSelected').style.display = 'block';
    } else {
      document.getElementById('optsSelected').style.display = 'none';
    }
  }

  // [FORK] second status line: "Will suspend after X min/h (custom)" for the active tab.
  // Only shown while a timer can actually run (normal/active status). A custom rule of 0
  // yields NEVER, so that state gets the " (custom)" suffix on the normal status line.
  // Returns the line to show plus whether the never state came from a custom 0 rule,
  // which decides whether the "Why?" link points at the timeout or the rule editor.
  async function getSuspendTimeDetail(status) {
    const empty = { detail: '', customNever: false, paused: false };
    if (
      status !== gsUtils.STATUS_NORMAL &&
      status !== gsUtils.STATUS_ACTIVE &&
      status !== gsUtils.STATUS_NEVER
    ) {
      return empty;
    }
    const tab = await new Promise((resolve) => tgs.getCurrentlyActiveTab(resolve));
    if (!tab || !tab.url) {
      return empty;
    }
    const globalTime = String((await gsStorage.getOption(gsStorage.SUSPEND_TIME)) ?? '');
    const info       = await gsCustomSuspend.resolveSuspendTime(tab.url, globalTime);
    if (status === gsUtils.STATUS_NEVER) {
      const pausedUntil = await gsCustomSuspend.getAutoSuspendPausedUntil();
      if (pausedUntil) {
        return {
          detail: gsUtils.getMessage('js_popup_auto_suspend_paused_until', [formatPauseTime(pausedUntil)]),
          customNever: false,
          paused: true,
        };
      }
      const customNever = gsCustomSuspend.isCustomNever(info);
      return {
        detail: customNever ? gsUtils.getMessage('js_popup_suspend_time_custom') : '',
        customNever,
        paused: false,
      };
    }
    return { detail: gsCustomSuspend.formatSuspendTimeDetail(info), customNever: false, paused: false };
  }

  async function setStatus(status) {
    setSuspendCurrentVisibility(status);

    var statusDetail = '';
    var statusLink = '';
    //  statusIconClass = '';

    // Update status icon and text
    if (status === gsUtils.STATUS_NORMAL || status === gsUtils.STATUS_ACTIVE) {
      statusDetail = gsUtils.getMessage('js_popup_normal');
      statusLink   = gsUtils.getMessage('js_popup_normal_pause');
      //    statusIconClass = 'fa fa-clock-o';
    } else if (status === gsUtils.STATUS_SUSPENDED) {
      // statusDetail =
      //   gsUtils.getMessage('js_popup_suspended') +
      //   " <a href='#'>" +
      //   gsUtils.getMessage('js_popup_suspended_pause') +
      //   '</a>';
      statusDetail = gsUtils.getMessage('js_popup_suspended');
      //    statusIconClass = 'fa fa-pause';
    } else if (status === gsUtils.STATUS_NEVER) {
      statusDetail = gsUtils.getMessage('js_popup_never');
      //    statusIconClass = 'fa fa-ban';
    } else if (status === gsUtils.STATUS_SPECIAL) {
      statusDetail = gsUtils.getMessage('js_popup_special');
      //    statusIconClass = 'fa fa-remove';
    } else if (status === gsUtils.STATUS_WHITELISTED) {
      statusDetail = gsUtils.getMessage('js_popup_whitelisted');
      statusLink   = gsUtils.getMessage('js_popup_whitelisted_remove');
      //    statusIconClass = 'fa fa-check';
    } else if (status === gsUtils.STATUS_AUDIBLE) {
      statusDetail = gsUtils.getMessage('js_popup_audible');
      //    statusIconClass = 'fa fa-volume-up';
    } else if (status === gsUtils.STATUS_FORMINPUT) {
      statusDetail = gsUtils.getMessage('js_popup_form_input');
      statusLink   = gsUtils.getMessage('js_popup_form_input_unpause');
      //    statusIconClass = 'fa fa-edit';
    } else if (status === gsUtils.STATUS_PINNED) {
      statusDetail = gsUtils.getMessage('js_popup_pinned'); //  statusIconClass = 'fa fa-thumb-tack';
    } else if (status === gsUtils.STATUS_APP_WINDOW) {
      statusDetail = gsUtils.getMessage('js_popup_app_window');
    } else if (status === gsUtils.STATUS_GROUPED_TAB) {
      statusDetail = gsUtils.getMessage('js_popup_grouped_tab');
    } else if (status === gsUtils.STATUS_TAB_GROUP) {
      statusDetail = gsUtils.getMessage('js_popup_tab_group');
    } else if (status === gsUtils.STATUS_TEMPWHITELIST) {
      statusDetail = gsUtils.getMessage('js_popup_temp_whitelist');
      statusLink   = gsUtils.getMessage('js_popup_temp_whitelist_unpause');
      //    statusIconClass = 'fa fa-pause';
    } else if (status === gsUtils.STATUS_NOCONNECTIVITY) {
      statusDetail = gsUtils.getMessage('js_popup_no_connectivity');
      //    statusIconClass = 'fa fa-plane';
    } else if (status === gsUtils.STATUS_BLOCKED_FILE) {
      statusDetail = gsUtils.getMessage('js_popup_blockedFile');
      statusLink   = gsUtils.getMessage('js_popup_blockedFile_enable');
      //    statusIconClass = 'fa fa-exclamation-triangle';
    } else if (
      status === gsUtils.STATUS_LOADING ||
      status === gsUtils.STATUS_UNKNOWN
    ) {
      if (await gsSession.isInitialising()) {
        statusDetail = gsUtils.getMessage('js_popup_initialising');
      } else {
        statusDetail = gsUtils.getMessage('js_popup_unknown');
      }
      //    statusIconClass = 'fa fa-circle-o-notch';
    } else if (status === 'error') {
      statusDetail = gsUtils.getMessage('js_popup_error');
      //    statusIconClass = 'fa fa-exclamation-triangle';
    } else {
      gsUtils.warning('popup', 'Could not process tab status of: ' + status);
    }
    const suspendTimeInfo = await getSuspendTimeDetail(status); // [FORK] plain text
    const suspendTimeDetail = suspendTimeInfo.detail;
    const statusDetailEl = document.getElementById('statusDetail');
    gsUtils.setLocalisedContent(statusDetailEl, statusDetail);
    if (suspendTimeDetail) {
      if (status === gsUtils.STATUS_NEVER) {
        // Appended to "Automatic tab suspension disabled." on the same line.
        statusDetailEl.append(suspendTimeDetail);
      }
      else {
        const detailEl = document.createElement('span');
        detailEl.className = 'statusTimeDetail';
        detailEl.textContent = suspendTimeDetail;
        statusDetailEl.append(document.createElement('br'), detailEl);
      }
    }
    let statusLinkEl = null;
    if (statusLink) {
      statusLinkEl = document.createElement('a');
      statusLinkEl.setAttribute('href', '#');
      gsUtils.setLocalisedContent(statusLinkEl, statusLink);
      statusDetailEl.append(' ', statusLinkEl);
    }

    // [FORK] Q5: jump to the setting responsible for this status. A global pause has
    // its own control in this popup, so it does not get a settings link.
    const whyAnchor = suspendTimeInfo.paused
      ? null
      : getOptionAnchorForStatus(status, {
        customNever: suspendTimeInfo.customNever,
      });
    if (whyAnchor) {
      const whyEl = document.createElement('a');
      whyEl.className = 'statusWhyLink';
      whyEl.setAttribute('href', '#');
      whyEl.textContent = `(${gsUtils.getMessage('js_popup_why_link')})`;
      whyEl.addEventListener('click', (event) => {
        event.preventDefault();
        chrome.tabs.create({
          url: `${chrome.runtime.getURL('options.html')}#${whyAnchor}`,
        });
        window.close();
      });
      statusDetailEl.append(' ', whyEl);
    }

    //  document.getElementById('statusIcon').className = statusIconClass;
    // if (status === gsUtils.STATUS_UNKNOWN || status === gsUtils.STATUS_LOADING) {
    //     document.getElementById('statusIcon').classList.add('fa-spin');
    // }

    document.getElementById('header').classList.remove('willSuspend');
    if (status === gsUtils.STATUS_NORMAL || status === gsUtils.STATUS_ACTIVE) {
      document.getElementById('header').classList.add('willSuspend');
    }
    if (status === gsUtils.STATUS_BLOCKED_FILE) {
      document.getElementById('header').classList.add('blockedFile');
    }

    // Update action handler: on the status link, when this state has one
    var actionEl = statusLinkEl;
    if (actionEl) {
      var tgsHandlerFunc;
      if (
        status === gsUtils.STATUS_NORMAL ||
        status === gsUtils.STATUS_ACTIVE
      ) {
        tgsHandlerFunc = tgs.requestToggleTempWhitelistStateOfHighlightedTab;
      } else if (status === gsUtils.STATUS_SUSPENDED) {
        tgsHandlerFunc = tgs.requestToggleTempWhitelistStateOfHighlightedTab;
      } else if (status === gsUtils.STATUS_WHITELISTED) {
        tgsHandlerFunc = tgs.unwhitelistHighlightedTab;
      } else if (
        status === gsUtils.STATUS_FORMINPUT ||
        status === gsUtils.STATUS_TEMPWHITELIST
      ) {
        tgsHandlerFunc = tgs.requestToggleTempWhitelistStateOfHighlightedTab;
      } else if (status === gsUtils.STATUS_BLOCKED_FILE) {
        tgsHandlerFunc = tgs.promptForFilePermissions;
      }

      if (globalActionElListener) {
        actionEl.removeEventListener('click', globalActionElListener);
      }
      if (tgsHandlerFunc) {
        globalActionElListener = (event) => {
          tgsHandlerFunc(async (newTabStatus) => {
            await setStatus(newTabStatus);
          });
          // window.close();
        };
        actionEl.addEventListener('click', globalActionElListener);
      }
    }
  }

  function applyBackupCooldownUI(remainingMs) {
    const backupNowEl    = document.getElementById('backupNow');
    const backupNowLabel = document.getElementById('backupNowLabel');
    if (!backupNowEl || !backupNowLabel) return;

    const originalLabel = backupNowLabel.textContent;
    backupNowEl.classList.add('disabled');
    const until = Date.now() + remainingMs;
    const tick = () => {
      const secs = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      if (secs > 0) {
        backupNowLabel.textContent = gsUtils.getMessage('js_backup_cooldown', [String(secs)]);
        setTimeout(tick, 1000);
      } else {
        backupNowLabel.textContent = originalLabel;
        backupNowEl.classList.remove('disabled');
      }
    };
    tick();
  }

  function formatPauseTime(until) {
    return new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function renderAutoSuspendPause(pausedUntil) {
    const toggleEl = document.getElementById('autoSuspendPauseToggle');
    if (!toggleEl) return;
    toggleEl.textContent = pausedUntil
      ? gsUtils.getMessage('js_popup_resume_auto_suspend', [formatPauseTime(pausedUntil)])
      : gsUtils.getMessage('js_popup_pause_auto_suspend');
    toggleEl.classList.toggle('paused', Boolean(pausedUntil));
  }

  async function showPopupContents() {
    document.getElementById('brandVersion').textContent =
      'v' + chrome.runtime.getManifest().version;
    const [theme, backupEnabled, backupDest, errorFlag, pausedUntil] = await Promise.all([
      gsStorage.getOption(gsStorage.THEME),
      gsStorage.getOption(gsStorage.AUTO_BACKUP_ENABLED),
      gsStorage.getOption(gsStorage.AUTO_BACKUP_DESTINATION),
      chrome.storage.local.get(['tmsBackupDriveError', 'tmsBackupDownloadsError']),
      gsCustomSuspend.getAutoSuspendPausedUntil(),
    ]);
    renderAutoSuspendPause(pausedUntil);
    if (theme === 'dark') {
      document.body.classList.add('dark');
    }
    if (backupEnabled) {
      const labelKey = backupDest === 'drive'
        ? 'html_popup_backup_now_cloud'
        : 'html_popup_backup_now_local';
      const backupNowLabel = document.getElementById('backupNowLabel');
      backupNowLabel.textContent = gsUtils.getMessage(labelKey);
      document.getElementById('optsBackup').classList.remove('hidden');

      const cooldownMs = await gsBackup.getManualBackupCooldownRemainingMs();
      if (cooldownMs > 0) {
        applyBackupCooldownUI(cooldownMs);
      }
    }
    if (errorFlag.tmsBackupDriveError || errorFlag.tmsBackupDownloadsError) {
      const banner = document.getElementById('backupErrorBanner');
      banner.querySelector('span').textContent = gsUtils.getMessage(
        errorFlag.tmsBackupDriveError ? 'html_popup_backup_drive_error' : 'html_popup_backup_downloads_error',
      );
      banner.classList.remove('hidden');
      banner.addEventListener('click', () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('backup.html') });
        window.close();
      });
      if (errorFlag.tmsBackupDriveError) await chrome.storage.local.remove('tmsBackupDriveError');
      if (errorFlag.tmsBackupDownloadsError) await chrome.storage.local.remove('tmsBackupDownloadsError');
      await gsBackup.syncBackupNudgeBadge();
    } else if (await gsBackup.shouldShowBackupNudge()) {
      const banner = document.getElementById('backupNudgeBanner');
      banner.classList.remove('hidden');
      banner.addEventListener('click', () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('backup.html') });
        window.close();
      });
      document.getElementById('backupNudgeDismiss').addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        await gsBackup.dismissBackupNudge();
        banner.classList.add('hidden');
      });
    }
  }

  function addClickListener(message) {
    const elem = document.getElementById(message);
    if (elem) {
      elem.addEventListener('click', async (event) => {
        await chrome.runtime.sendMessage({ action: message });
        if (message.match(/^whitelist/i)) {
          await setStatus(gsUtils.STATUS_WHITELISTED);
        }
        window.close();
      });
    }
  }

  function addClickHandlers() {
    addClickListener('suspendOne');
    addClickListener('unsuspendOne');
    addClickListener('suspendAll');
    addClickListener('unsuspendAll');
    addClickListener('unsuspendWhitelisted');
    addClickListener('suspendSelected');
    addClickListener('unsuspendSelected');
    addClickListener('whitelistDomain');
    addClickListener('whitelistPage');
    addClickListener('sessionManagerLink');
    addClickListener('settingsLink');

    const pauseToggleEl = document.getElementById('autoSuspendPauseToggle');
    if (pauseToggleEl) {
      pauseToggleEl.addEventListener('click', async (event) => {
        event.preventDefault();
        const pausedUntil = await gsCustomSuspend.getAutoSuspendPausedUntil();
        await chrome.runtime.sendMessage({
          action: 'setAutoSuspendPause',
          minutes: pausedUntil ? 0 : 60,
        });
        window.close();
      });
    }

    const backupNowEl = document.getElementById('backupNow');
    if (backupNowEl) {
      backupNowEl.addEventListener('click', async () => {
        if (backupNowEl.classList.contains('disabled')) return;
        await chrome.runtime.sendMessage({ action: 'backupNow' });
        window.close();
      });
    }
  }

  Promise.all([
    gsUtils.documentReadyAndLocalisedAsPromised(window),
    getTabStatusAsPromise(0, true),
    getSelectedTabsAsPromise(),
  ]).then(async ([domLoadedEvent, initialTabStatus, selectedTabs]) => {
    setSuspendSelectedVisibility(selectedTabs);
    await setStatus(initialTabStatus);
    showPopupContents();
    addClickHandlers();

    if (
      initialTabStatus === gsUtils.STATUS_UNKNOWN ||
      initialTabStatus === gsUtils.STATUS_LOADING
    ) {
      getTabStatusAsPromise(50, false).then(async (finalTabStatus) => {
        await setStatus(finalTabStatus);
      });
    }
  });

})();
