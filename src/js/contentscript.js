
(function() {
  'use strict';

  let isFormListenerInitialised = false;
  let isReceivingFormInput = false;
  let isIgnoreForms = false;
  let tempWhitelist = false;

  function formInputListener(event) {
    if (!isReceivingFormInput && !tempWhitelist) {
      if (event.keyCode >= 48 && event.keyCode <= 90 && event.target.tagName) {
        if (
          event.target.tagName.toUpperCase() === 'INPUT' ||
          event.target.tagName.toUpperCase() === 'TEXTAREA' ||
          event.target.tagName.toUpperCase() === 'FORM' ||
          event.target.isContentEditable === true ||
          event.target.type === 'application/pdf'
        ) {
          isReceivingFormInput = true;
          if (!isBackgroundConnectable()) {
            return false;
          }
          chrome.runtime.sendMessage(buildReportTabStatePayload());
        }
      }
    }
  }

  function initFormInputListener() {
    if (isFormListenerInitialised) {
      return;
    }
    window.addEventListener('keydown', formInputListener);
    isFormListenerInitialised = true;
  }

  function init() {
    //listen for background events

    chrome.runtime.onMessage.addListener(( request, sender, sendResponse ) => {
      if (request.hasOwnProperty('action')) {
        if (request.action === 'requestInfo') {
          // The suspension flow asks for the current favicon; ordinary tab checks do not.
          // An http(s) icon has to be loaded and re-encoded first, so only that request
          // answers asynchronously and keeps the message channel open (return true).
          if (request.includeFavicon !== true) {
            sendResponse(buildReportTabStatePayload());
            return false;
          }
          respondWithFavicon(sendResponse).catch((e) => {
            // The tab is going away or the message channel is closed; nothing to send.
            // eslint-disable-next-line no-console
            console.error(e);
          });
          return true;
        }
      }

      if (request.hasOwnProperty('scrollPos')) {
        // 'top' is an explicit "force scroll to 0" signal, distinct from '' / '0' which mean
        // "no saved position, leave the page wherever navigation put it" (e.g. a #fragment
        // in the URL scrolling to its anchor) — without the distinction, disabling scroll
        // restore couldn't actually override that native anchor scroll.
        if (request.scrollPos === 'top') {
          document.body.scrollTop = 0;
          document.documentElement.scrollTop = 0;
        }
        else if (request.scrollPos !== '' && request.scrollPos !== '0') {
          document.body.scrollTop = request.scrollPos;
          document.documentElement.scrollTop = request.scrollPos;
        }
      }

      if (request.hasOwnProperty('ignoreForms')) {
        isIgnoreForms = request.ignoreForms;
        if (isIgnoreForms) {
          initFormInputListener();
        }
        isReceivingFormInput = isReceivingFormInput && isIgnoreForms;
      }

      if (request.hasOwnProperty('tempWhitelist')) {
        if (isReceivingFormInput && !request.tempWhitelist) {
          isReceivingFormInput = false;
        }
        tempWhitelist = request.tempWhitelist;
      }

      sendResponse(buildReportTabStatePayload());
      return false;
    });
  }

  function waitForRuntimeReady(retries) {
    retries = retries ?? 0;
    return new Promise((resolve) => resolve(chrome.runtime)).then((chromeRuntime) => {
      if (chromeRuntime) {
        return undefined;
      }
      if (retries > 3) {
        throw new Error('Failed waiting for chrome.runtime');
      }
      retries += 1;
      return new Promise((resolve) => setTimeout(resolve, 500)).then(() =>
        waitForRuntimeReady(retries)
      );
    });
  }

  function isBackgroundConnectable() {
    try {
      const port = chrome.runtime.connect();
      if (port) {
        port.disconnect();
        return true;
      }
      return false;
    }
    catch (e) {
      return false;
    }
  }

  // Keep in sync with gsFaviconHash.js: only data: icons under this length are carried
  // in the suspended url. Filtering here as well keeps a huge page-supplied data: url out
  // of the message channel on the suspension path.
  const MAX_PASSTHROUGH_FAVICON_LENGTH = 16384;
  // base64 grows to 4/3 of the raw bytes; 12,000 leaves room for the data: prefix under the
  // 16 KB hash cap, so an oversized icon is stopped before its body is read into memory.
  const MAX_FAVICON_BYTES = 12000;
  // An http(s) icon has to be read by the page's own renderer to get its bytes; the
  // suspended page cannot fetch it (cross-origin CORS) and Chrome's favicon cache can
  // still be a moment behind a script that just replaced the icon.
  const FAVICON_CAPTURE_TIMEOUT_MS  = 1500;

  // The favicon a script has just installed is in the DOM before chrome.tabs.Tab reflects
  // it. Reading the last icon link (rather than trusting tab.favIconUrl) is what lets the
  // suspension flow use the icon the page is actually showing, including one that is not
  // in Chrome's favicon cache under this url. Later links win: a script that replaces the
  // icon normally appends or moves its link to the end. A light/dark media pair is the
  // exception: the link that does not apply to the current page must not win.
  function iconLinkMatchesMedia(link) {
    if (!link.media) return true;
    try {
      return window.matchMedia(link.media).matches;
    }
    catch (e) {
      // A media query that cannot be evaluated is not a reason to drop the icon link.
      return true;
    }
  }

  function getCurrentFaviconHref() {
    let currentIconHref;
    try {
      const links = document.querySelectorAll('link[rel]');
      for (const link of links) {
        if (link.relList?.contains('icon') && iconLinkMatchesMedia(link)) {
          currentIconHref = link.href;
        }
      }
    }
    catch (e) {
      // An inaccessible document or a detached <link> is not a reason to fail the report.
    }
    return typeof currentIconHref === 'string' ? currentIconHref : undefined;
  }

  // A Blob read as base64 keeps the icon's own bytes. Drawing it through a canvas in the
  // content script's isolated world taints the canvas even for a same-origin image, which
  // is why the icon is fetched instead.
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
      reader.onerror = () => reject(
        reader.error instanceof Error ? reader.error : new Error('Failed to read favicon blob'),
      );
      reader.readAsDataURL(blob);
    });
  }

  // Reads the icon body with a byte cap, so a page cannot declare a huge resource as its
  // favicon and make a suspension read all of it (Content-Length is checked first when the
  // server sends one; chunked responses are stopped at the cap).
  async function readFaviconBlob(response) {
    const contentLength = Number(response.headers?.get?.('content-length') ?? NaN);
    if (Number.isFinite(contentLength) && contentLength > MAX_FAVICON_BYTES) {
      return undefined;
    }
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_FAVICON_BYTES) {
            try { await reader.cancel(); }
            catch (e) { /* the stream is already closed */ }
            return undefined;
          }
          chunks.push(value);
        }
      }
      catch (e) {
        return undefined;
      }
      if (!total) return undefined;
      return new Blob(chunks, { type: response.headers?.get?.('content-type') ?? '' });
    }
    const blob = await response.blob();
    return blob.size && blob.size <= MAX_FAVICON_BYTES ? blob : undefined;
  }

  // Fetches an http(s) icon with the page's own origin/credentials and returns it as the
  // data url the suspended url can carry. A cross-origin icon without CORS headers, a
  // failed request or an icon over the hash cap still reports pageHasFavicon, so the
  // suspension flow lets Chrome resolve the page's own icon instead of reusing whatever
  // stale icon tab.favIconUrl happens to hold.
  async function fetchFaviconDataUrl(href) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FAVICON_CAPTURE_TIMEOUT_MS);
    try {
      const response = await fetch(href, { signal: controller.signal });
      if (!response.ok) return;
      const blob = await readFaviconBlob(response);
      if (!blob) return;
      const dataUrl = await blobToDataUrl(blob);
      // Servers that do not know .ico often send it as application/octet-stream;
      // the suspended page's <img> still sniffs the bytes.
      const isImageDataUrl = typeof dataUrl === 'string' && (
        dataUrl.startsWith('data:image/') ||
        dataUrl.startsWith('data:application/octet-stream')
      );
      if (isImageDataUrl && dataUrl.length < MAX_PASSTHROUGH_FAVICON_LENGTH) {
        return dataUrl;
      }
    }
    catch (e) {
      // Network/CORS failure or the abort above: Chrome's favicon store is the fallback.
    }
    finally {
      clearTimeout(timer);
    }
  }

  // Turns the page's current icon into the data url the suspended url can carry. data:
  // icons are used as they are; an http(s) icon (the common
  // <link rel="icon" href="/favicon.ico">) is fetched and base64-encoded here. A failed
  // fetch still reports pageHasFavicon, so the suspension flow does not fall back to a
  // stale tab.favIconUrl.
  async function getCurrentFaviconForReport() {
    const href = getCurrentFaviconHref();
    if (!href) {
      return { pageHasFavicon: false };
    }
    if (href.startsWith('data:')) {
      return {
        pageHasFavicon: true,
        favIconUrl: href.length < MAX_PASSTHROUGH_FAVICON_LENGTH ? href : undefined,
      };
    }
    // blob: is same-origin to the page and fetchable, so a script that installs an object
    // URL as the icon can be carried too.
    if (!/^(https?|blob):/i.test(href)) {
      return { pageHasFavicon: true };
    }
    return {
      pageHasFavicon: true,
      favIconUrl: await fetchFaviconDataUrl(href),
    };
  }

  async function respondWithFavicon(sendResponse) {
    let favicon = { pageHasFavicon: false };
    try {
      favicon = await getCurrentFaviconForReport();
    }
    catch (e) {
      // The icon capture is best effort; the tab state below still has to be answered.
    }
    // Build the state after the capture, not before it: the icon fetch can take up to
    // 1.5 s, and the user may have started typing or scrolling in that time. The whole
    // answer must describe the page at the moment the suspension is about to act on it.
    const payload = buildReportTabStatePayload();
    if (favicon.favIconUrl) payload.favIconUrl = favicon.favIconUrl;
    payload.pageHasFavicon = favicon.pageHasFavicon;
    sendResponse(payload);
  }

  function buildReportTabStatePayload() {
    return {
      action: 'reportTabState',
      status:
        isIgnoreForms && isReceivingFormInput
          ? 'formInput'
          : tempWhitelist
            ? 'tempWhitelist'
            : 'normal',
      scrollPos:
        (document.documentElement ?? document.body)?.scrollTop ?? 0,
    };
  }

  waitForRuntimeReady()
    .then(init)
    .catch((e) => {
      // eslint-disable-next-line no-console
      console.error(e);
      setTimeout(() => {
        init();
      }, 200);
    });
})();
