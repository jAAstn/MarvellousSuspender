// @ts-check
import  { gsIndexedDb }           from './gsIndexedDb.js';
import  { gsMascot }              from './gsMascot.js';
import  { gsStorage }             from './gsStorage.js';
import  { gsUtils }               from './gsUtils.js';

export const gsFavicon = (() => {

  /**
   * @typedef { {
   * favIconUrl          : string,
   * isLowContrast       : boolean,
   * normalisedDataUrl   : string,
   * transparentDataUrl  : string,
   * fp?                 : string,
   * fpTransparent?      : string,
   * v?                  : number,
   * } } FavIconMeta
   */

  // Bumped whenever buildFaviconMeta()'s output format/cost characteristics change in a
  // way that makes a previously-cached entry (persisted in IndexedDB, potentially long
  // before this version shipped) worth rebuilding rather than reusing as-is — e.g. the
  // MAX_FAVICON_DIMENSION cap below, the stored fingerprints added in version 3, the
  // low-contrast classification corrected in version 4, or the suspended placeholder's own
  // icon no longer being reused for the original page in version 5.
  // isFaviconMetaValid() treats a missing/older version as invalid, so
  // getFaviconMetaFromCache() falls through to the normal cache-miss path and rebuilds
  // (and re-saves) it with the current logic, self-healing existing profiles over time as
  // suspended tabs are naturally revisited. Version 3 also lets validation compare the
  // fingerprints stored on the row instead of decoding both data URLs on every hit.
  // Version 4 rebuilds rows whose isLowContrast flag was computed by the old
  // dark-pixel-majority rule, which inverted colourful favicons on dark themes.
  // Version 5 rebuilds rows that may have been resolved from a suspended placeholder's
  // own favicon (the icon of the page the tab showed before), which is not this page's.
  const FAVICON_META_VERSION = 5;

  // const GOOGLE_S2_URL = 'https://www.google.com/s2/favicons?domain_url=';
  /** @type { FavIconMeta } */
  const FALLBACK_CHROME_FAVICON_META = {
    favIconUrl          : 'chrome://favicon/size/16@2x/fallbackChromeFaviconMeta',
    isLowContrast       : true,
    normalisedDataUrl   : 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAYklEQVQ4T2NkoBAwIuuPior6j8O8xmXLljVgk8MwYNmyZdgMfcjAwLAAmyFEGfDv3z9FJiamA9gMIcoAkKsiIiIUsBlClAHofkf2JkED0DWDAnrUgOEfBsRkTpzpgBjN6GoA24V1Efr1zoAAAAAASUVORK5CYII=',
    transparentDataUrl  : 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAaUlEQVQ4T2NkoBAwIuuPioqqx2YeExPTwSVLlhzAJodhwLJlyxrRDWVkZPzIyMh4AZshRBnAxsY28ffv3wnYDCHKAJCrEhISBLAZQpQB6H5H9iZBA9A1gwJ61IDhHwbEZE6c6YAYzehqAAmQeBHM42eMAAAAAElFTkSuQmCC',
  };


  /** @type { Record<string, string> } */
  let _defaultFaviconFingerprintById  = {};
  let _defaultChromeFaviconMeta       = FALLBACK_CHROME_FAVICON_META;


  // gsFavicon cannot be initialized in the background because it requires a DOM.  So, we'll init JIT.
  // async function initAsPromised() {
  //   await addFaviconDefaults();
  //   gsUtils.log('gsFavicon', 'init successful');
  // }

  async function getFaviconDefaults() {
    // Generate a list of potential 'default' favicons so we can avoid caching anything that matches these defaults

    _defaultFaviconFingerprintById    = (await gsStorage.getStorageJSON('session', gsStorage.DEFAULT_FAVICON_FINGERPRINTS)) ?? {};
    gsUtils.log( 'gsFavicon', 'Loaded session storage defaults', _defaultFaviconFingerprintById );
    if (Object.keys(_defaultFaviconFingerprintById).length) return;

    const defaultIconUrls = [
      getChromeFavIconUrl('http://chromeDefaultFavicon'),
      getChromeFavIconUrl('chromeDefaultFavicon'),
      // Both mascot variants, not just the one the current setting renders: a suspended
      // tab can still carry the opposite variant after gsLegacyMascot was toggled, and
      // neither should ever be fingerprinted as a real favicon.
      ...gsMascot.resolveBothUrls('img/ic_suspendy_16x16.webp'),
      ...(await Promise.all([
        gsMascot.resolveUrl('img/chromeDefaultFavicon.webp'),
        gsMascot.resolveUrl('img/chromeDefaultFaviconSml.webp'),
        gsMascot.resolveUrl('img/chromeDevDefaultFavicon.webp'),
        gsMascot.resolveUrl('img/chromeDevDefaultFaviconSml.webp'),
      ])),
    ];

    const faviconPromises = [];
    for (let i = 0; i < defaultIconUrls.length; i += 1) {
      faviconPromises.push(resolveDefaultFaviconMeta(defaultIconUrls[i], i));
    }
    await Promise.all(faviconPromises);
    await gsStorage.saveStorage('session', gsStorage.DEFAULT_FAVICON_FINGERPRINTS, _defaultFaviconFingerprintById);
  }

  // Builds one default favicon meta, recording it as the chrome default when it
  // belongs to the first url in the list. Extracted from the former per-url
  // new Promise(async ...) executor so a failure here rejects (and surfaces via
  // the Promise.all in getFaviconDefaults) instead of never settling.
  /**
   * @param   { string }  url
   * @param   { number }  index
   * @returns { Promise<void> }
   */
  async function resolveDefaultFaviconMeta(url, index) {
    const faviconMeta = await addDefaultFaviconMeta(url);
    if (faviconMeta) {
      // gsUtils.log( 'gsFavicon', 'Successfully built default faviconMeta', url, faviconMeta );
    }
    else {
      gsUtils.warning('gsFavicon', 'Failed to build faviconMeta', url);
    }
    // Set the first url as the default favicon
    if (index === 0) {
      _defaultChromeFaviconMeta = faviconMeta ?? FALLBACK_CHROME_FAVICON_META;
    }
  }

  /**
   * @param   { string }  url
   * @returns { Promise< FavIconMeta | undefined > }
   */
  async function addDefaultFaviconMeta(url) {
    // gsUtils.log( 'gsFavicon', '2 addDefaultFaviconMeta' );
    /** @type { FavIconMeta } */
    let faviconMeta;
    try {
      faviconMeta = await gsUtils.executeWithRetries(buildFaviconMetaForCache, [url], 4, 0);
      const url2  = `${url}Transparent`;
      _defaultFaviconFingerprintById[url]   = faviconMeta.fp;
      _defaultFaviconFingerprintById[url2]  = faviconMeta.fpTransparent;
      return faviconMeta;
    }
    catch (error) {
      gsUtils.warning('gsFavicon', error);
    }
  }

  /**
   * @param   { string }  url
   * @returns { string }
   */
  const _faviconBaseUrl = chrome.runtime.getURL('/_favicon/');
  function getChromeFavIconUrl(url) {
    // gsUtils.log( 'gsFavicon', 'getChromeFavIconUrl', url );
    // https://developer.chrome.com/docs/extensions/how-to/ui/favicons
    // chrome-extension://EXTENSION_ID/_favicon/?pageUrl=EXAMPLE_URL&size=FAV_SIZE
    const icon_url = new URL(_faviconBaseUrl);
    icon_url.searchParams.set('pageUrl', url);
    icon_url.searchParams.set('size', '32');
    return icon_url.toString();
  }

  /**
   * @param   { string }  url
   * @param   { string }  tabFavIconUrl
   * @param   { boolean } fCacheOnly
   * @param   { boolean } fRecursion
   * @returns { Promise< FavIconMeta | undefined > }
   */
  async function getFaviconMetaForUrl(url, tabFavIconUrl, fCacheOnly = false, fRecursion = false) {
    gsUtils.log('gsFavicon', 'getFaviconMetaForUrl', url, tabFavIconUrl, fCacheOnly, fRecursion);

    let faviconMeta = await getFaviconMetaFromCache(url);
    if (faviconMeta) {
      gsUtils.log('gsFavicon', 'getFaviconMetaForUrl', 'Found cached favicon', url, faviconMeta);
      return faviconMeta;
    }
    gsUtils.log('gsFavicon', 'getFaviconMetaForUrl', 'No cached favicon', url);

    if (fCacheOnly) {
      return;
    }

    // Else try to build from chrome's favicon cache
    faviconMeta = await buildFaviconMetaFromChrome(url);
    if (faviconMeta) {
      await saveFaviconMetaToCache(url, faviconMeta);
      gsUtils.log('gsFavicon', 'getFaviconMetaForUrl', 'Found favicon from Chrome', url, faviconMeta);
      return faviconMeta;
    }
    gsUtils.log('gsFavicon', 'getFaviconMetaForUrl', 'No favicon in chrome cache', url);

    // Else try to build from tabFavIconUrl
    faviconMeta = await buildFaviconMetaFromTab(tabFavIconUrl);
    if (faviconMeta) {
      gsUtils.log('gsFavicon', 'getFaviconMetaForUrl', 'Built faviconMeta from tabFavIconUrl', faviconMeta);
      return faviconMeta;
    }
    gsUtils.log('gsFavicon', 'getFaviconMetaForUrl', 'No tabFavIconUrl', tabFavIconUrl, url);


    // Else try one more time with the root hostname -- this is needed for YouTube, for example

    const fullUrl = gsUtils.getNewURL(url)?.toString();
    const rootUrl = gsUtils.getRootUrlNew(fullUrl);       // data URI and invalid URLs will return undefined here

    if (!fRecursion && fullUrl && rootUrl && fullUrl != rootUrl) {
      gsUtils.log('gsFavicon', 'Trying root hostname', fullUrl, rootUrl);
      faviconMeta = await getFaviconMetaForUrl(rootUrl, tabFavIconUrl, fCacheOnly, true);
      if (faviconMeta) {
        gsUtils.log('gsFavicon', 'Built faviconMeta from root hostname', faviconMeta);
        await saveFaviconMetaToCache(url, faviconMeta);
        return faviconMeta;
      }
    }

  }

  /**
   * @param   { chrome.tabs.Tab } tab
   * @param   { boolean }         fCacheOnly
   * @returns { Promise< FavIconMeta > }
   */
  async function getFaviconMeta(tab, fCacheOnly = false) {
    gsUtils.log('gsFavicon', 'getFaviconMeta', tab.url, fCacheOnly);

    if (!tab.url || gsUtils.isFileTab(tab)) {
      return _defaultChromeFaviconMeta;
    }

    let originalUrl = tab.url ?? '';
    // A suspended placeholder's favIconUrl is its own rendered icon (<link id="gsFavicon">)
    // or one left over from the page it replaced, never the original page's icon. Feeding it
    // back into the lookup can display (and, through the root-hostname fallback, cache) the
    // icon of the previously shown page under this url. Resolve a suspended tab from the
    // cache and Chrome's favicon store by url only.
    const tabFavIconUrl = gsUtils.isSuspendedTab(tab) ? '' : tab.favIconUrl ?? '';

    // First try to fetch from cache
    if (gsUtils.isSuspendedTab(tab)) {
      originalUrl = gsUtils.getOriginalUrl(tab.url);
    }

    const faviconMeta = await getFaviconMetaForUrl(originalUrl, tabFavIconUrl, fCacheOnly);
    if (faviconMeta) {
      return faviconMeta;
    }

    // Else return the default chrome favicon
    gsUtils.log('gsFavicon', 'Failed to build faviconMeta. Using default icon');
    return _defaultChromeFaviconMeta;
  }

  /**
   * @param { string }  url
   * @returns { Promise< FavIconMeta | undefined > }
   */
  async function buildFaviconMetaFromChrome(url) {
    const chromeFavIconUrl = getChromeFavIconUrl(url);
    gsUtils.log('gsFavicon', 'buildFaviconMetaFromChrome', url, chromeFavIconUrl);
    try {
      const faviconMeta = await buildFaviconMetaForCache(chromeFavIconUrl);
      const isValid     = await isFaviconMetaValid(faviconMeta);
      if (isValid) {
        return faviconMeta;
      }
    }
    catch (error) {
      gsUtils.warning('gsUtils', error);
    }
  }

  /**
   * @param   { string }  favIconUrl
   * @returns { Promise< FavIconMeta | undefined > }
   */
  async function buildFaviconMetaFromTab(favIconUrl) {
    // Reject both mascot variants, not just the currently-rendered one: otherwise a tab
    // left carrying the opposite variant after a gsLegacyMascot toggle gets its stale
    // extension icon converted into a valid data: favicon here, which then reads as
    // "repaired" while the tab still visibly shows the extension icon.
    if (favIconUrl && !gsMascot.resolveBothUrls('img/ic_suspendy_16x16.webp').includes(favIconUrl)) {
      gsUtils.log('gsFavicon', 'buildFaviconMetaFromTab', favIconUrl);
      try {
        const faviconMeta = await buildFaviconMetaForCache(favIconUrl);
        const isValid     = await isFaviconMetaValid(faviconMeta);
        if (isValid) {
          return faviconMeta;
        }
      }
      catch (error) {
        gsUtils.warning('gsUtils', error);
      }
    }
  }

  /**
   * @param { string }  url
   * @returns { Promise< FavIconMeta | undefined > }
   */
  async function getFaviconMetaFromCache(url) {
    const fullUrl   = gsUtils.getRootUrl(url, true, false);
    const faviconMeta = await gsIndexedDb.fetchFaviconMeta(fullUrl);
    // if (!faviconMeta) {
    //   const rootUrl = gsUtils.getRootUrl(url, false, false);
    //   faviconMeta   = await gsIndexedDb.fetchFaviconMeta(rootUrl);
    // }
    const isValid   = await isFaviconMetaValid(faviconMeta);
    if (isValid) {
      return faviconMeta;
    }
  }

  /**
   * @param { string }  url
   * @param { object }  faviconMeta
   */
  async function saveFaviconMetaToCache(url, faviconMeta) {
    const fullUrl = gsUtils.getRootUrl(url, true, false);
    // const rootUrl = gsUtils.getRootUrl(url, false, false);
    if (!faviconMeta?.fp || !faviconMeta?.fpTransparent) {
      gsUtils.warning('gsFavicon', 'Refusing to cache favicon without fingerprints', fullUrl);
      return;
    }
    gsUtils.log('gsFavicon', `Saving favicon cache entry for ${fullUrl}`, faviconMeta);
    await gsIndexedDb.addFaviconMeta(fullUrl, Object.assign({}, faviconMeta));
    // gsUtils.log('gsFavicon', `Saving favicon cache entry for ${rootUrl}`, faviconMeta);
    // await gsIndexedDb.addFaviconMeta(rootUrl, Object.assign({}, faviconMeta));
  }

  /**
   * @param { FavIconMeta }  faviconMeta
   * @returns { Promise< boolean > }
   */
  async function isFaviconMetaValid(faviconMeta) {
    if (
      !faviconMeta ||
      typeof faviconMeta.normalisedDataUrl !== 'string' ||
      !faviconMeta.normalisedDataUrl ||
      typeof faviconMeta.transparentDataUrl !== 'string' ||
      !faviconMeta.transparentDataUrl ||
      faviconMeta.normalisedDataUrl === 'data:,' ||
      faviconMeta.transparentDataUrl === 'data:,' ||
      // A cached entry from before FAVICON_META_VERSION existed (or from an older version
      // of it) may have been built without the MAX_FAVICON_DIMENSION cap in
      // buildFaviconMeta(), or without the fingerprints added in version 3 — treating it
      // as invalid here sends every caller down the normal cache-miss path, which rebuilds
      // (and re-saves) it with the current logic.
      faviconMeta.v !== FAVICON_META_VERSION ||
      typeof faviconMeta.fp !== 'string' ||
      !faviconMeta.fp ||
      typeof faviconMeta.fpTransparent !== 'string' ||
      !faviconMeta.fpTransparent
    ) {
      return false;
    }

    if (!Object.keys(_defaultFaviconFingerprintById).length) {
      await getFaviconDefaults();
    }

    for (const id of Object.keys(_defaultFaviconFingerprintById)) {
      const defaultFaviconFingerprint = _defaultFaviconFingerprintById[id];
      if (
        faviconMeta.fp === defaultFaviconFingerprint ||
        faviconMeta.fpTransparent === defaultFaviconFingerprint
      ) {
        // gsUtils.log('gsFavicon', `FaviconMeta not valid as it matches fingerprint of default favicon ${id}`, faviconMeta);
        return false;
      }
    }
    return true;
  }

  /**
   * @param   { string }  dataUrl
   * @returns { Promise<string> }
   * Turns the img into a 16x16 black and white dataUrl
   */
  function createImageFingerprint(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const fail = (reason) => {
        clearTimeout(timeout);
        reject(reason);
      };
      const timeout = setTimeout(() => {
        fail(`Failed to load fingerprint image for ${dataUrl}`);
      }, 5 * 1000);
      img.onload = async () => {
        clearTimeout(timeout);
        try {
          const canvas  = document.createElement('canvas');
          const context = canvas.getContext('2d');
          const threshold = 80;

          if (!context) {
            fail('Failed to get canvas context');
            return;
          }

          canvas.width = 16;
          canvas.height = 16;
          context.drawImage(img, 0, 0, 16, 16);

          const imageData = context.getImageData(0, 0, 16, 16);
          for (let i = 0; i < imageData.data.length; i += 4) {
            const luma = Math.floor(
              imageData.data[i] * 0.3 +
                imageData.data[i + 1] * 0.59 +
                imageData.data[i + 2] * 0.11
            );
            imageData.data[i] = imageData.data[i + 1] = imageData.data[i + 2] =
              luma > threshold ? 255 : 0;
            imageData.data[i + 3] = 255;
          }
          context.putImageData(imageData, 0, 0);
          resolve(canvas.toDataURL('image/png'));
        }
        catch (error) {
          fail(error);
        }
      };
      img.onerror = () => fail(`Failed to load fingerprint image for ${dataUrl}`);
      img.src = dataUrl;
    });
  }

  /**
   * @param   { string }  url
   * @param   { { withFingerprints?: boolean } } [options]
   * @returns { Promise<FavIconMeta> }
   */
  function buildFaviconMeta(url, { withFingerprints = false } = {}) {
    // gsUtils.log( 'gsFavicon', 'buildFaviconMeta', url );
    const timeout = 5 * 1000;
    return new Promise((resolve, reject) => {
      const overtimeTimer = setTimeout(() => {
        reject(`Failed to load img.src for ${url}`);
      }, timeout);

      const img = new Image();
      // 12-16-2018 ::: @CollinChaffin ::: Anonymous declaration required to prevent terminating cross origin security errors
      // 12-16-2018 ::: @CollinChaffin ::: http://bit.ly/2BolEqx
      // 12-16-2018 ::: @CollinChaffin ::: https://bugs.chromium.org/p/chromium/issues/detail?id=409090#c23
      // 12-16-2018 ::: @CollinChaffin ::: https://bugs.chromium.org/p/chromium/issues/detail?id=718352#c10
      img.crossOrigin = 'Anonymous';

      const buildMetaFromLoadedImage = async () => {
        // faviconMeta.normalisedDataUrl/transparentDataUrl only ever end up as a tab-bar
        // <img>/<link rel="icon"> in suspended.js (setFaviconMeta()) — never rendered above
        // a few dozen px regardless of source resolution. Some sites serve a much larger
        // "favicon" (e.g. a 512×512 apple-touch-icon reused as-is), and this used to size the
        // canvas to the image's native dimensions: getImageData() on that plus two
        // Uint8ClampedArray copies and two toDataURL() PNG encodes below scale with pixel
        // count, not with what's actually displayed. Confirmed via a live OOM crash dump
        // (Crashpad's v8-oom-* annotations) showing ~4GB of V8 external/allocator memory in
        // a single renderer process hosting 49 same-origin suspended.html views — Chrome
        // shares one process per extension origin, so this per-tab cost multiplies across
        // every suspended tab sharing it. Capping the working canvas to a small max
        // dimension (generous for a favicon, tiny next to a full-resolution source image)
        // bounds that cost regardless of how large the source turns out to be.
        const MAX_FAVICON_DIMENSION = 128;
        const scale = Math.min(1, MAX_FAVICON_DIMENSION / Math.max(img.width, img.height));
        const canvas  = document.createElement('canvas');
        canvas.width  = Math.max(1, Math.round(img.width  * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const context = canvas.getContext('2d');

        if (context) {
          context.drawImage(img, 0, 0, canvas.width, canvas.height);

          const imageData = context.getImageData(0, 0, canvas.width, canvas.height);

          const origDataArray = imageData.data;

          let r         = 0;
          let g         = 0;
          let b         = 0;
          let a         = 0;
          let visible   = 0;
          let dark      = 0;
          let colorful  = 0;
          let maxAlpha  = 0;
          // A colourful logo on a dark background is perfectly readable on the dark
          // suspended page; inverting and greyscaling it turns it into the washed-out
          // blob reported for rule34.xxx. Only a mostly dark AND effectively colourless
          // icon is "low contrast" and gets the dark-theme invert filter.
          const COLORFUL_CHROMA = 40;

          for (let x = 0; x < origDataArray.length; x += 4) {
            r = origDataArray[x];
            g = origDataArray[x + 1];
            b = origDataArray[x + 2];
            a = origDataArray[x + 3];

            const localMaxRgb = Math.max(Math.max(r, g), b);
            // Fully transparent pixels take the page background, so they say nothing
            // about the icon's own contrast and must not vote as "dark" (that used to
            // turn every light icon on a transparent background into an inverted one).
            // Low but visible alpha still counts: the tab-strip icon is the same image
            // at alpha 127, and the no-cache fallback reads exactly that url back.
            if (a >= 16) {
              visible++;
              if (localMaxRgb < 128) dark++;
              if (localMaxRgb - Math.min(r, g, b) >= COLORFUL_CHROMA) colorful++;
            }
            maxAlpha = Math.max(a, maxAlpha);
          }

          // safety check to make sure image is not completely transparent
          if (maxAlpha === 0) {
            throw new Error(`Aborting favicon generation as image is completely transparent ${url}`);
          }

          const darkShare     = visible ? dark / visible : 0;
          const colorfulShare = visible ? colorful / visible : 0;
          const isLowContrast = darkShare >= 0.6 && colorfulShare < 0.1;
          const normaliserMultiple = 1 / (maxAlpha / 255);

          for (let x = 3; x < origDataArray.length; x += 4) {
            origDataArray[x] = Math.floor(origDataArray[x] * normaliserMultiple);
          }
          context.putImageData(imageData, 0, 0);
          const normalisedDataUrl = canvas.toDataURL('image/png');

          // The half-alpha url is what suspended.html uses as the tab-strip icon;
          // the dimming is deliberate, so a suspended tab is recognisable at a glance.
          // Do not drop it when touching the contrast classification above.
          for (let x = 3; x < origDataArray.length; x += 4) {
            origDataArray[x] = Math.floor(origDataArray[x] * 0.5);
          }
          context.putImageData(imageData, 0, 0);
          const transparentDataUrl = canvas.toDataURL('image/png');

          /** @type FavIconMeta */
          const faviconMeta = {
            favIconUrl: url,
            isLowContrast,
            normalisedDataUrl,
            transparentDataUrl,
            v: FAVICON_META_VERSION,
          };
          if (!withFingerprints) {
            return faviconMeta;
          }
          const [fp, fpTransparent] = await Promise.all([
            createImageFingerprint(normalisedDataUrl),
            createImageFingerprint(transparentDataUrl),
          ]);
          return { ...faviconMeta, fp, fpTransparent };
        }
        throw new Error('Failed to get canvas context');
      };

      img.onload = async () => {
        clearTimeout(overtimeTimer);
        try {
          resolve(await buildMetaFromLoadedImage());
        }
        catch (error) {
          reject(error);
        }
      };
      img.onerror = () => {
        clearTimeout(overtimeTimer);
        reject(`Failed to load img.src for ${url}`);
      };
      img.src = url;
    });
  }

  /**
   * Builds the metadata that is written to the favicon cache. A cache row needs the two
   * fingerprints, while the raw builder used for favicon passthrough must not pay for them.
   * @param { string } url
   * @returns { Promise<FavIconMeta> }
   */
  async function buildFaviconMetaForCache(url) {
    return buildFaviconMeta(url, { withFingerprints: true });
  }

  return {
    // initAsPromised,
    getFaviconMeta,
    getChromeFavIconUrl,
    // buildFaviconMetaFromChrome,
    saveFaviconMetaToCache,
    isFaviconMetaValid,
    buildFaviconMeta,
    buildFaviconMetaForCache,
  };
})();
