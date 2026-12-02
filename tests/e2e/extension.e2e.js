import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startFixtureServer } from './lib/server.js';
import { unpackExtension } from './lib/extension.js';
import { launchChrome } from './lib/browser.js';
import { connect } from './lib/cdp.js';
import { waitFor } from './lib/waitFor.js';

// The packaged extension, loaded in a real browser with a throwaway profile. One browser
// for the whole file: every test opens its own tabs and closes them.

// The id the manifest "key" gives the extension, the same as on the Chrome Web Store.
const STORE_ID = 'noogafoofpebimajpfpamcfhoaifemoa';

// How long a forged placeholder is watched after the click. The control right after the
// forged cases goes through the same steps and does navigate, well inside this window.
const INERT_WINDOW = 1500;

let server;
let extension;
let chrome;
let cdp;
let worker;
let manifest;
let base;
let openTabs = [];

const placeholder = (uri, title = 'Fixture') => `${base}suspended.html#ttl=${encodeURIComponent(title)}&pos=0&uri=${uri}`;
const isPlaceholder = (url) => url.startsWith(`${base}suspended.html`);
const historyVisits = (sessionId, url) => cdp.evaluate(
  sessionId,
  `chrome.history.getVisits({ url: ${JSON.stringify(url)} })`,
);

// Every tab a test opens is closed after it, passed or failed: see afterEach.
async function openTab(url, options) {
  const tab = await cdp.openTab(url, options);
  openTabs.push(tab);
  return tab;
}

async function openPage(name = 'page.html') {
  const tab = await openTab(server.url(name));
  await cdp.waitForUrl(tab.targetId, `${name} to load`, (url) => url === server.url(name));
  await waitFor(`${name} to finish loading`, () => cdp.evaluate(tab.sessionId, 'document.readyState === "complete"'));
  return tab;
}

async function setStoredTheme(theme) {
  await cdp.evaluate(worker, `(async () => {
    const { gsSettings = {} } = await chrome.storage.local.get(['gsSettings']);
    await chrome.storage.local.set({ gsSettings: { ...gsSettings, gsTheme: ${JSON.stringify(theme)} } });
  })()`);
}

// The real theme-change path: the options page saves the setting and asks the extension
// to update the open suspended tabs. A bare storage write does not send that message.
async function applyThemeFromOptionsPage(sender, theme) {
  await cdp.evaluate(sender.sessionId, `(async () => {
    const { gsStorage } = await import('/js/gsStorage.js');
    const { gsUtils } = await import('/js/gsUtils.js');
    const settings = await gsStorage.getSettings();
    const oldTheme = settings.gsTheme;
    settings.gsTheme = ${JSON.stringify(theme)};
    await gsStorage.saveSettings(settings);
    gsUtils.performPostSaveUpdates(
      ['gsTheme'],
      { gsTheme: oldTheme },
      { gsTheme: ${JSON.stringify(theme)} },
    );
  })()`);
}

// Runs one case with the explicit dark theme the low-contrast filter is for, then puts
// the profile back however it was.
async function withDarkTheme(run) {
  const original = await cdp.evaluate(worker, `(async () => {
    const result = await chrome.storage.local.get(['gsSettings']);
    return result.gsSettings ?? null;
  })()`);
  await setStoredTheme('dark');
  try {
    await run();
  }
  finally {
    if (original === null) {
      await cdp.evaluate(worker, "chrome.storage.local.remove('gsSettings')");
    }
    else {
      await cdp.evaluate(worker, `chrome.storage.local.set({ gsSettings: ${JSON.stringify(original)} })`);
    }
  }
}

// An extension page, once chrome.* is there for it to use.
async function openExtensionPage(name, options) {
  const tab = await openTab(`${base}${name}`, options);
  await waitFor(`${name} to finish loading`, () => cdp.evaluate(tab.sessionId, `
    document.readyState === 'complete' && location.href.startsWith(${JSON.stringify(base)}) && !!globalThis.chrome?.runtime?.id
  `));
  return tab;
}

// suspended.js attaches the click handlers in initTab(), and before that a click lands on
// nothing. 'visible' alone does not say initTab() has run: localisation also adds it, as a
// fallback, and on a slow machine it gets there first. The url link is set after the
// handlers, so its href does.
const PLACEHOLDER_READY = `
  document.readyState === 'complete' && document.body.classList.contains('visible')
    && !!document.getElementById('suspendedMsg')
    && document.getElementById('gsTopBarUrl').hasAttribute('href')
`;

// Resolves once the page has rendered a frame since it was asked, or after a second if
// the browser is not producing frames for it.
const SETTLED_FRAME = `new Promise((resolve) => {
  setTimeout(resolve, 1000, false);
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
})`;

// How long a page-initiated navigation gets before the page asks for it again. One that
// is going through takes well under a second. On CI, about one run in ten, the only one
// asked never left the page, and the case timed out before its click.
const NAVIGATION_RETRY = 3000;

// Reads the two rendered favicon copies, as the user sees them: the title-bar image is
// opaque (alpha 255), the tab-strip image is deliberately half-transparent (alpha 127).
const FAVICON_PROBE = `(async () => {
  const sample = (src) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let max = 0;
      let hasGreen = false;
      let hasWhite = false;
      for (let i = 0; i < data.length; i += 4) {
        max = Math.max(max, data[i + 3]);
        if (data[i + 3] > 0 && data[i] === 51 && data[i + 1] === 102 && data[i + 2] === 51) hasGreen = true;
        if (data[i + 3] > 0 && data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) hasWhite = true;
      }
      resolve({ max, hasGreen, hasWhite });
    };
    image.onerror = () => reject(new Error('favicon did not load: ' + src));
    image.src = src;
  });
  const title = await sample(document.getElementById('gsTopBarImg').src);
  const tab = await sample(document.getElementById('gsFavicon').href);
  return {
    filter: getComputedStyle(document.getElementById('faviconWrap')).filter,
    titleAlpha: title.max,
    tabAlpha: tab.max,
    titleHasGreen: title.hasGreen,
    titleHasWhite: title.hasWhite,
  };
})()`;

// The green icon the script-favicon fixture swaps in.
const SWAPPED_FAVICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mMwTjP+DwADaAHMsvO7aQAAAABJRU5ErkJggg==';

// Sends the tab of a web page to a placeholder url, the way any page can, and waits for
// the placeholder to be ready for a click.
async function navigateToPlaceholder(tab, url) {
  const page = await cdp.urlOf(tab.targetId);
  await cdp.evaluate(tab.sessionId, SETTLED_FRAME);
  // The page itself asks, and only while it is still the page: once the placeholder has
  // committed, this session evaluates in it, and a navigation the extension's own page
  // started would not be the one a web page can forge.
  const ask = `location.href === ${JSON.stringify(page)} && (window.location.assign(${JSON.stringify(url)}), true)`;
  let attempts = 0;
  let askedAt = 0;
  let seen;
  try {
    await waitFor(`the placeholder to load (target ${tab.targetId})`, async () => {
      seen = await cdp.urlOf(tab.targetId);
      if (seen !== undefined && isPlaceholder(seen)) return true;
      if (Date.now() - askedAt >= NAVIGATION_RETRY) {
        askedAt = Date.now();
        if (await cdp.evaluate(tab.sessionId, ask)) attempts++;
      }
      return false;
    });
  }
  catch (error) {
    throw new Error(`${error.message}; the page asked ${attempts} time(s), the tab was last at ${seen}`, { cause: error });
  }
  const sessionId = await cdp.attach(tab.targetId);
  await waitFor('the placeholder to be ready for a click', () => cdp.evaluate(sessionId, PLACEHOLDER_READY));
  return sessionId;
}

// Resolves with every url the tab was seen at during the window.
async function urlsDuring(tab, duration) {
  const seen = new Set();
  const end = Date.now() + duration;
  while (Date.now() < end) {
    seen.add(await cdp.urlOf(tab.targetId));
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return [...seen];
}

beforeAll(async () => {
  server = await startFixtureServer();
  extension = await unpackExtension();
  manifest = JSON.parse(await readFile(join(extension.dir, 'manifest.json'), 'utf8'));
  chrome = await launchChrome({ extensionDir: extension.dir });
  cdp = await connect(chrome.port);

  // The worker's target shows up before its script has run, and a session attached that
  // early has no chrome.* yet: keep looking until one answers with the extension's id.
  const id = await waitFor('the extension service worker to be running', async () => {
    const target = (await cdp.targets())
      .find(({ type, url }) => type === 'service_worker' && url.endsWith('/js/background.js'));
    if (!target) return undefined;
    const sessionId = await cdp.attach(target.targetId);
    const runtimeId = await cdp.evaluate(sessionId, 'globalThis.chrome?.runtime?.id').catch(() => undefined);
    // a session that did not answer would still report the worker's exceptions, twice
    if (runtimeId) worker = sessionId;
    else await cdp.detach(sessionId);
    return runtimeId;
  }, { timeout: 30000 });
  base = `chrome-extension://${id}/`;
});

afterEach(async () => {
  const tabs = openTabs;
  openTabs = [];
  await Promise.allSettled(tabs.map((tab) => cdp.closeTab(tab)));
});

afterAll(async () => {
  // each one on its own: a close that fails must not keep the others from running
  const closed = await Promise.allSettled([
    (async () => {
      await cdp?.close();
      await chrome?.close();
    })(),
    extension?.remove(),
    server?.close(),
  ]);
  const failed = closed.filter(({ status }) => status === 'rejected').map(({ reason }) => reason);
  if (failed.length) throw new AggregateError(failed, 'Could not clean up after the run');
});

describe('the package', () => {
  it('installs under the store id', () => {
    expect(base).toBe(`chrome-extension://${STORE_ID}/`);
  });

  it('runs the version and the content security policy it was packaged with', async () => {
    const running = await cdp.evaluate(worker, 'chrome.runtime.getManifest()');
    expect(running.version).toBe(manifest.version);
    expect(running.content_security_policy.extension_pages).toBe(manifest.content_security_policy.extension_pages);
    expect(running.content_security_policy.extension_pages).toMatch(/(^|;)\s*frame-ancestors 'none'\s*(;|$)/);
  });

  it('opens the options page on first install', async () => {
    const page = await waitFor('the first-install page', async () => (await cdp.targets())
      .find(({ type, url }) => type === 'page' && url.startsWith(`${base}options.html`)));
    expect(page.url).toContain('firstTime');
  });

  it('renders the options page', async () => {
    const tab = await openTab(`${base}options.html`);
    const controls = await waitFor('the options to render', () => cdp.evaluate(tab.sessionId, `
      document.readyState === 'complete' && document.querySelectorAll('input, select').length
    `));
    expect(controls).toBeGreaterThan(5);
  });
});

describe('the context menu', () => {
  // Asking for an id that exists fails with a duplicate-id error: that is how presence is
  // read. 'present', 'absent', or the error when create() failed for any other reason.
  const presenceOf = (id) => cdp.evaluate(worker, `new Promise((resolve) => {
    chrome.contextMenus.create({ id: ${JSON.stringify(id)}, title: 'probe', contexts: ['page'] }, () => {
      const error = chrome.runtime.lastError?.message;
      if (!error) chrome.contextMenus.remove(${JSON.stringify(id)}, () => resolve('absent'));
      else resolve(/duplicate id/i.test(error) ? 'present' : error);
    });
  })`);

  it('is built to the end, once', async () => {
    await waitFor('the rebuild to be recorded as done', () => cdp.evaluate(worker, `
      chrome.storage.session.get('gsContextMenuRebuildDone').then((stored) => stored.gsContextMenuRebuildDone === true)
    `));
    expect(await presenceOf('open_link_in_suspended_tab')).toBe('present');
    expect(await presenceOf('open_session_history')).toBe('present');
    expect(await presenceOf('tms_e2e_no_such_item')).toBe('absent');
  });
});

describe('suspending and unsuspending', () => {
  it('suspends the active tab and brings it back on a click', async () => {
    const tab = await openPage();
    // the popup's own message, sent from an extension page opened behind the fixture
    // page, which stays the active tab of the window
    const sender = await openExtensionPage('about.html', { background: true });
    await cdp.activate(tab);
    await cdp.evaluate(sender.sessionId, 'chrome.runtime.sendMessage({ action: "suspendOne" }).then(() => true)');

    const suspended = await cdp.waitForUrl(tab.targetId, 'the tab to be suspended', isPlaceholder);
    expect(suspended).toContain(`uri=${server.url('page.html')}`);

    const sessionId = await cdp.attach(tab.targetId);
    await waitFor('the placeholder to be ready for a click', () => cdp.evaluate(sessionId, PLACEHOLDER_READY));
    expect(await cdp.evaluate(sessionId, 'document.getElementById("gsTopBarUrl").textContent')).toContain('127.0.0.1');

    await cdp.activate(tab);
    await cdp.click(sessionId, '#suspendedMsg');
    await cdp.waitForUrl(tab.targetId, 'the tab to be unsuspended', (url) => url === server.url('page.html'));

  });

  it.each([
    ['colorful-favicon.html', 'none'],
    ['black-favicon.html', 'invert(1)'],
  ])('keeps the tab-strip icon dimmed and applies the dark-mode filter only when appropriate (%s)', async (fixture, expectedFilter) => {
    // The user-visible requirement: a suspended tab keeps its half-transparent tab-strip
    // icon at a glance. The dark-theme low-contrast filter belongs to the title-bar copy
    // only, and must spare a colourful icon (the reported rule34.xxx case).
    await withDarkTheme(async () => {
      const tab = await openPage(fixture);
      const sender = await openExtensionPage('about.html', { background: true });
      await cdp.activate(tab);
      await cdp.evaluate(sender.sessionId, 'chrome.runtime.sendMessage({ action: "suspendOne" }).then(() => true)');

      const suspended = await cdp.waitForUrl(tab.targetId, `${fixture} to be suspended`, isPlaceholder);
      // The content script's current data favicon is what the placeholder must use,
      // rather than relying on Chrome's favicon cache for this fixture URL.
      expect(suspended).toContain('favicon=');

      const sessionId = await cdp.attach(tab.targetId);
      await waitFor('the placeholder to be ready', () => cdp.evaluate(sessionId, PLACEHOLDER_READY));
      const result = await cdp.evaluate(sessionId, FAVICON_PROBE);

      expect(result.filter).toContain(expectedFilter);
      // Opaque title-bar copy, deliberately half-transparent tab-strip copy.
      expect(result.titleAlpha).toBe(255);
      expect(result.tabAlpha).toBe(127);
    });
  });

  it('reads an http(s) favicon from the page itself into the suspended url', async () => {
    // The reported rule34.xxx case: <link rel="icon" href="/favicon.ico"> with no data:
    // icon. The content script must read the page's own icon instead of passing along
    // whatever icon tab.favIconUrl still holds from the page shown before.
    await withDarkTheme(async () => {
      const tab = await openPage('http-favicon.html');
      const sender = await openExtensionPage('about.html', { background: true });
      await cdp.activate(tab);
      await cdp.evaluate(sender.sessionId, 'chrome.runtime.sendMessage({ action: "suspendOne" }).then(() => true)');

      const suspended = await cdp.waitForUrl(tab.targetId, 'http-favicon.html to be suspended', isPlaceholder);
      const favicon = suspended.match(/[&]favicon=([^&]*)/);
      expect(favicon).toBeTruthy();
      expect(decodeURIComponent(favicon[1])).toMatch(/^data:image\/png;base64,/);

      const sessionId = await cdp.attach(tab.targetId);
      await waitFor('the placeholder to be ready', () => cdp.evaluate(sessionId, PLACEHOLDER_READY));
      const result = await cdp.evaluate(sessionId, FAVICON_PROBE);

      expect(result.filter).toContain('none');
      expect(result.titleAlpha).toBe(255);
      expect(result.tabAlpha).toBe(127);
      // The fixture icon, not the default fallback (green corner and white centre).
      expect(result.titleHasGreen).toBe(true);
      expect(result.titleHasWhite).toBe(true);
    });
  });

  it('uses an http(s) favicon a page script swapped in at suspension time', async () => {
    await withDarkTheme(async () => {
      const tab = await openPage('script-http-favicon.html');
      await waitFor('the page script to swap the favicon', () => cdp.evaluate(
        tab.sessionId,
        'document.documentElement.dataset.favicon === \'swapped-http\'',
      ));
      const sender = await openExtensionPage('about.html', { background: true });
      await cdp.activate(tab);
      await cdp.evaluate(sender.sessionId, 'chrome.runtime.sendMessage({ action: "suspendOne" }).then(() => true)');

      const suspended = await cdp.waitForUrl(tab.targetId, 'the script http fixture to be suspended', isPlaceholder);
      const favicon = suspended.match(/[&]favicon=([^&]*)/);
      expect(favicon).toBeTruthy();
      expect(decodeURIComponent(favicon[1])).toMatch(/^data:image\/png;base64,/);

      const sessionId = await cdp.attach(tab.targetId);
      await waitFor('the placeholder to be ready', () => cdp.evaluate(sessionId, PLACEHOLDER_READY));
      const result = await cdp.evaluate(sessionId, FAVICON_PROBE);
      expect(result.filter).toContain('none');
      expect(result.titleAlpha).toBe(255);
      expect(result.tabAlpha).toBe(127);
      // The http fixture icon, not the black icon the script replaced.
      expect(result.titleHasGreen).toBe(true);
      expect(result.titleHasWhite).toBe(true);
    });
  });

  it('uses the favicon a page script swapped in at suspension time', async () => {
    await withDarkTheme(async () => {
      const tab = await openPage('script-favicon.html');
      await waitFor('the page script to swap the favicon', () => cdp.evaluate(
        tab.sessionId,
        'document.documentElement.dataset.favicon === \'swapped\'',
      ));
      const sender = await openExtensionPage('about.html', { background: true });
      await cdp.activate(tab);
      await cdp.evaluate(sender.sessionId, 'chrome.runtime.sendMessage({ action: "suspendOne" }).then(() => true)');

      const suspended = await cdp.waitForUrl(tab.targetId, 'the script fixture to be suspended', isPlaceholder);
      const favicon = suspended.match(/[&]favicon=([^&]*)/);
      expect(favicon).toBeTruthy();
      expect(decodeURIComponent(favicon[1])).toBe(SWAPPED_FAVICON);

      const sessionId = await cdp.attach(tab.targetId);
      await waitFor('the placeholder to be ready', () => cdp.evaluate(sessionId, PLACEHOLDER_READY));
      const result = await cdp.evaluate(sessionId, FAVICON_PROBE);
      expect(result.filter).toContain('none');
      expect(result.titleAlpha).toBe(255);
      expect(result.tabAlpha).toBe(127);
    });
  });

  it('keeps the colourful favicon unfiltered across a theme change even when the cache disagrees', async () => {
    // The page must keep the contrast flag of the icon it actually displays. If a theme
    // update re-derives it from the cache, a stale black row can invert the colourful
    // icon on screen — the same bug, reachable by changing the theme while suspended.
    await withDarkTheme(async () => {
      const pageUrl = server.url('colorful-favicon.html?theme-switch');
      const tab = await openPage('colorful-favicon.html?theme-switch');
      const sender = await openExtensionPage('about.html', { background: true });
      await cdp.activate(tab);
      await cdp.evaluate(sender.sessionId, 'chrome.runtime.sendMessage({ action: "suspendOne" }).then(() => true)');

      const suspended = await cdp.waitForUrl(tab.targetId, 'the theme-switch fixture to be suspended', isPlaceholder);
      expect(suspended).toContain('favicon=');

      const sessionId = await cdp.attach(tab.targetId);
      await waitFor('the placeholder to be ready', () => cdp.evaluate(sessionId, PLACEHOLDER_READY));
      const before = await cdp.evaluate(sessionId, FAVICON_PROBE);
      expect(before.filter).toContain('none');
      expect(before.tabAlpha).toBe(127);

      // Seed the cache for this unique url with a black icon, as a stale Chrome/cache row
      // would look after a script had replaced the page favicon.
      const seeded = await cdp.evaluate(sender.sessionId, `(async () => {
        const { gsFavicon } = await import('/js/gsFavicon.js');
        const { gsIndexedDb } = await import('/js/gsIndexedDb.js');
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 16;
        const context = canvas.getContext('2d');
        context.fillStyle = '#000000';
        context.fillRect(0, 0, 16, 16);
        const meta = await gsFavicon.buildFaviconMetaForCache(canvas.toDataURL('image/png'));
        await gsIndexedDb.addFaviconMeta(${JSON.stringify(pageUrl)}, meta);
        return meta.isLowContrast;
      })()`);
      expect(seeded).toBe(true);

      await applyThemeFromOptionsPage(sender, 'light');
      await waitFor('the light theme to apply', () => cdp.evaluate(sessionId, '!document.body.classList.contains(\'dark\')'));
      await applyThemeFromOptionsPage(sender, 'dark');
      await waitFor('the dark theme to apply again', () => cdp.evaluate(sessionId, 'document.body.classList.contains(\'dark\')'));

      const after = await cdp.evaluate(sessionId, FAVICON_PROBE);
      expect(after.filter).toContain('none');
      expect(after.titleAlpha).toBe(255);
      expect(after.tabAlpha).toBe(127);
    });
  });

  it('unsuspends on reload and proves the placeholder visit existed', async () => {
    const pageUrl = server.url('other.html');
    const page = await openPage('other.html');
    const sender = await openExtensionPage('about.html', { background: true });
    const [tab] = await cdp.evaluate(sender.sessionId, `chrome.tabs.query({ url: ${JSON.stringify(pageUrl)} })`);
    if (!tab) throw new Error('The reload fixture tab was not found');

    const initialVisits = await waitFor('the reload fixture history visit', async () => {
      const visits = await historyVisits(sender.sessionId, pageUrl);
      return visits.length ? visits : undefined;
    });
    const initialVisit = initialVisits.reduce((latest, visit) => (
      !latest || visit.visitTime > latest.visitTime ? visit : latest
    ), null);

    // This fork removes the placeholder right after suspension. Watch onVisited, then
    // query getVisits from that callback: a non-empty result proves the entry was
    // queryable before the cleanup, not just that an event fired.
    await cdp.evaluate(sender.sessionId, `(() => {
      globalThis.__e2ePlaceholderVisits = [];
      chrome.history.onVisited.addListener(async (item) => {
        if (item.url && item.url.startsWith(${JSON.stringify(`${base}suspended.html`)})) {
          const visits = await chrome.history.getVisits({ url: item.url });
          globalThis.__e2ePlaceholderVisits.push({ url: item.url, visits });
        }
      });
      return true;
    })()`);

    await cdp.activate(page);
    await cdp.evaluate(sender.sessionId, 'chrome.runtime.sendMessage({ action: "suspendOne" }).then(() => true)');
    const suspended = await cdp.waitForUrl(page.targetId, 'the reload fixture to suspend', isPlaceholder);

    const placeholderVisits = await waitFor('the placeholder visit to be recorded', async () => {
      const visits = await cdp.evaluate(sender.sessionId, 'globalThis.__e2ePlaceholderVisits');
      return visits.find(({ url, visits: entries }) => url === suspended && entries.length)
        ? visits
        : undefined;
    });
    const placeholderEntry = placeholderVisits.find(({ url }) => url === suspended);
    expect(placeholderEntry.visits).not.toHaveLength(0);

    const placeholderSession = await cdp.attach(page.targetId);
    await waitFor('the reload placeholder to be ready', () => cdp.evaluate(placeholderSession, PLACEHOLDER_READY));
    await cdp.activate(page);
    // A reload of the placeholder is what triggers unsuspend: suspended.js writes the
    // unloaded url in its beforeunload handler, and initialiseSuspendedTab compares it
    // with the tab url once the page loads again. That handler is async and Chrome does
    // not guarantee it finishes before the page is torn down, so fire it here and wait
    // for its state write. The reload below is then deterministic, and still exercises
    // the real initialiseSuspendedTab -> unsuspendTab path.
    await cdp.evaluate(placeholderSession, 'dispatchEvent(new Event("beforeunload"))');
    await waitFor('the reload-to-unsuspend state to be persisted', () => cdp.evaluate(
      sender.sessionId,
      `chrome.storage.session.get('gsTab${tab.id}').then((state) => (
        state['gsTab${tab.id}'] && state['gsTab${tab.id}'].unloadedUrl === ${JSON.stringify(suspended)}
          ? true
          : undefined
      ))`,
    ));
    await cdp.send('Page.reload', {}, placeholderSession);

    await cdp.waitForUrl(page.targetId, 'the reloaded placeholder to unsuspend', (url) => url === pageUrl);
    const restoredSession = await cdp.attach(page.targetId);
    await waitFor('the reloaded page to finish loading', () => cdp.evaluate(
      restoredSession,
      'document.readyState === "complete"',
    ));

    const originalAfter = await waitFor('the reload path to clean the old original visit', async () => {
      const visits = await historyVisits(sender.sessionId, pageUrl);
      return visits.length === initialVisits.length
        && !visits.some(({ visitId }) => visitId === initialVisit.visitId)
        ? visits
        : undefined;
    });
    expect(originalAfter).toHaveLength(initialVisits.length);

    const placeholderAfter = await waitFor('the reload path to remove the placeholder visit', async () => {
      const visits = await historyVisits(sender.sessionId, suspended);
      return visits.length === 0 ? visits : undefined;
    });
    expect(placeholderAfter).toHaveLength(0);
  });

  it('restores scroll and autoDiscardable and cleans up both history entries', async () => {
    const pageUrl = server.url('tall.html');
    const page = await openPage('tall.html');
    const sender = await openExtensionPage('about.html', { background: true });
    const [tab] = await cdp.evaluate(sender.sessionId, `chrome.tabs.query({ url: ${JSON.stringify(pageUrl)} })`);
    if (!tab) throw new Error('The tall fixture tab was not found');

    const initialVisits = await waitFor('the tall page history visit', async () => {
      const visits = await historyVisits(sender.sessionId, pageUrl);
      return visits.length ? visits : undefined;
    });
    const initialVisit = initialVisits.reduce((latest, visit) => (
      !latest || visit.visitTime > latest.visitTime ? visit : latest
    ), null);

    await cdp.evaluate(page.sessionId, 'window.scrollTo(0, 1000); true');
    await waitFor('the tall page to scroll to 1000', () => cdp.evaluate(
      page.sessionId,
      'Math.abs(window.scrollY - 1000) <= 2 ? window.scrollY : undefined',
    ));
    await waitFor('the content script scroll position', () => cdp.evaluate(
      sender.sessionId,
      `chrome.tabs.sendMessage(${tab.id}, { action: 'requestInfo' }).then((info) => (
        info && Math.abs(Number(info.scrollPos) - 1000) <= 2 ? info : undefined
      ))`,
    ));

    await cdp.activate(page);
    await cdp.evaluate(sender.sessionId, 'chrome.runtime.sendMessage({ action: "suspendOne" }).then(() => true)');
    const suspended = await cdp.waitForUrl(
      page.targetId,
      'the tall tab to suspend',
      (url) => url.startsWith(`${base}suspended.html`),
    );
    expect(suspended).toContain('pos=1000');

    const suspendedTab = await cdp.evaluate(sender.sessionId, `chrome.tabs.get(${tab.id})`);
    expect(suspendedTab.autoDiscardable).toBe(true);

    // A second tab on the same url must not become the visit that gets removed: the
    // suspension records the first tab's visit time before this one exists.
    const secondPage = await openPage('tall.html');
    const secondVisit = await waitFor('the second tall page history visit', async () => {
      const visits = await historyVisits(sender.sessionId, pageUrl);
      const latest = visits.reduce((newest, visit) => (
        !newest || visit.visitTime > newest.visitTime ? visit : newest
      ), null);
      return latest && latest.visitId !== initialVisit.visitId ? latest : undefined;
    });
    expect(secondPage.targetId).not.toBe(page.targetId);

    await cdp.evaluate(sender.sessionId, `(() => {
      globalThis.__e2eAutoDiscardableChanges = [];
      chrome.tabs.onUpdated.addListener((id, changeInfo) => {
        if (id === ${tab.id} && changeInfo.autoDiscardable !== undefined) {
          globalThis.__e2eAutoDiscardableChanges.push(changeInfo.autoDiscardable);
        }
      });
      return true;
    })()`);

    const placeholderSession = await cdp.attach(page.targetId);
    await waitFor('the tall placeholder to be ready', () => cdp.evaluate(placeholderSession, PLACEHOLDER_READY));
    await cdp.activate(page);
    await cdp.click(placeholderSession, '#suspendedMsg');
    await cdp.waitForUrl(page.targetId, 'the tall tab to unsuspend', (url) => url === pageUrl);

    const restoredSession = await cdp.attach(page.targetId);
    await waitFor('the tall page to finish restoring', () => cdp.evaluate(
      restoredSession,
      'document.readyState === "complete"',
    ));
    expect(await waitFor('the restored scroll position', () => cdp.evaluate(
      restoredSession,
      'Math.abs(window.scrollY - 1000) <= 2 ? window.scrollY : undefined',
    ))).toBe(1000);

    const restoredTab = await waitFor('autoDiscardable to return', () => cdp.evaluate(
      sender.sessionId,
      `chrome.tabs.get(${tab.id}).then((current) => (current.autoDiscardable ? current : undefined))`,
    ));
    expect(restoredTab.autoDiscardable).toBe(true);
    const autoDiscardableChanges = await cdp.evaluate(
      sender.sessionId,
      'globalThis.__e2eAutoDiscardableChanges',
    );
    expect(autoDiscardableChanges).toContain(false);
    expect(autoDiscardableChanges).toContain(true);

    const history = await waitFor('both history entries to be cleaned up', async () => {
      const [originalVisits, suspendedVisits] = await Promise.all([
        historyVisits(sender.sessionId, pageUrl),
        historyVisits(sender.sessionId, suspended),
      ]);
      const oldVisitStillThere = originalVisits.some(
        ({ visitId }) => visitId === initialVisit.visitId,
      );
      const secondVisitStillThere = originalVisits.some(
        ({ visitId }) => visitId === secondVisit.visitId,
      );
      // With the old and second-tab visits accounted for, the one remaining id is a
      // visit created by the unsuspend. Do not compare visitTime: Chrome's ordering is
      // not what this test is about, and it can record more than one new visit.
      const newVisit = originalVisits.find(({ visitId }) => (
        visitId !== initialVisit.visitId && visitId !== secondVisit.visitId
      ));
      return !oldVisitStillThere && secondVisitStillThere && newVisit
        && suspendedVisits.length === 0
        ? { original: originalVisits, newVisit, suspended: suspendedVisits }
        : undefined;
    });
    // Chrome can record more than one visit for one unsuspend. Requiring a single new
    // visit made this test flaky; the old visit gone and the second tab's visit intact
    // are the invariants that matter for cleanup.
    expect(history.original.length).toBeGreaterThanOrEqual(initialVisits.length + 1);
    expect(history.newVisit).toBeDefined();
    // The placeholder is deleted right after suspension, so this asserts the final state;
    // the deleteUrl call itself is covered by tgs.unsuspendedTabState.
    expect(history.suspended).toHaveLength(0);
  });
});

describe('the popup', () => {
  // The status line has a link only for some states; the click handler for that state
  // belongs on that link and on nothing else on the page.
  it('attaches the status action to the status link only', async () => {
    const tab = await openPage();
    const sender = await openExtensionPage('about.html', { background: true });
    await cdp.activate(tab);
    await cdp.evaluate(sender.sessionId, 'chrome.runtime.sendMessage({ action: "suspendOne" }).then(() => true)');
    await cdp.waitForUrl(tab.targetId, 'the tab to be suspended', isPlaceholder);
    const sessionId = await cdp.attach(tab.targetId);
    await waitFor('the placeholder to be ready', () => cdp.evaluate(sessionId, PLACEHOLDER_READY));

    // opened behind the suspended tab, which stays the highlighted one; showPopupContents
    // writes the version once setStatus has attached the status handler
    await cdp.activate(tab);
    const popup = await openExtensionPage('popup.html', { background: true });
    await waitFor('the popup to show the status', () => cdp.evaluate(popup.sessionId, `
      document.getElementById('brandVersion').textContent.startsWith('v')
        && document.getElementById('statusDetail').textContent
    `));
    expect(await cdp.evaluate(popup.sessionId, 'document.querySelectorAll("#statusDetail a").length')).toBe(0);

    // the suspended state has no status link: the backup reminder's Dismiss must not
    // carry the suspended state's action, which would unsuspend the tab
    await cdp.evaluate(popup.sessionId, 'document.getElementById("backupNudgeDismiss").click(), true');
    const seen = await urlsDuring(tab, INERT_WINDOW);
    expect(seen).toHaveLength(1);
    expect(isPlaceholder(seen[0])).toBe(true);
  });

  it('attaches the status action to the status link when the state has one', async () => {
    const tab = await openPage();
    await cdp.activate(tab);
    const popup = await openExtensionPage('popup.html', { background: true });
    await waitFor('the popup to show the status', () => cdp.evaluate(popup.sessionId, `
      document.getElementById('brandVersion').textContent.startsWith('v')
        && document.querySelectorAll('#statusDetail a').length === 1
    `));

    const clickListeners = async (selector) => {
      const { result } = await cdp.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` }, popup.sessionId);
      const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId }, popup.sessionId);
      return listeners.filter(({ type }) => type === 'click').length;
    };
    expect(await clickListeners('#statusDetail a')).toBe(1);
  });

  it('marks a custom zero rule on the never status line', async () => {
    const tab = await openPage();
    await cdp.activate(tab);
    const original = await cdp.evaluate(worker, `(async () => {
      const result = await chrome.storage.local.get(['gsSettings']);
      return result.gsSettings ?? null;
    })()`);
    const settings = typeof original === 'string' ? JSON.parse(original) : (original ?? {});
    await cdp.evaluate(worker, `chrome.storage.local.set({ gsSettings: ${JSON.stringify({
      ...settings,
      gsTimeToSuspend: '30',
      gsCustomSuspendTimes: 'page.html : 0',
    })} })`);
    try {
      const popup = await openExtensionPage('popup.html', { background: true });
      // The E2E profile runs with its own UI language; ask the page for the marker
      // instead of assuming the English " (custom)".
      const marker = await cdp.evaluate(popup.sessionId, "chrome.i18n.getMessage('js_popup_suspend_time_custom')");
      expect(marker).not.toBe('');
      await waitFor('the popup to show the custom never marker', () => cdp.evaluate(popup.sessionId, `
        document.getElementById('statusDetail').textContent.includes(${JSON.stringify(marker)})
      `));
      expect(await cdp.evaluate(popup.sessionId, 'document.getElementById("statusDetail").textContent'))
        .toContain(marker);
    }
    finally {
      if (original === null) {
        await cdp.evaluate(worker, "chrome.storage.local.remove('gsSettings')");
      }
      else {
        await cdp.evaluate(worker, `chrome.storage.local.set({ gsSettings: ${JSON.stringify(original)} })`);
      }
    }
  });
});

describe('a placeholder url forged by a web page', () => {
  it.each([
    ['chrome:', 'chrome://settings/'],
    ['chrome:', 'chrome://extensions/'],
    ['data:', 'data:text/html,<h1>forged</h1>'],
    ['javascript:', 'javascript:alert(1)'],
    ['about:', 'about:blank'],
    ['view-source:', 'view-source:https://example.com/'],
    ['chrome-extension:', 'options.html'],
  ])('stays where it is on a click when it points at a %s url (%s)', async (scheme, uri) => {
    const target = scheme === 'chrome-extension:' ? `${base}${uri}` : uri;
    const tab = await openPage();
    const sessionId = await navigateToPlaceholder(tab, placeholder(target, 'Forged'));

    await cdp.activate(tab);
    await cdp.click(sessionId, '#suspendedMsg');

    const seen = await urlsDuring(tab, INERT_WINDOW);
    expect(seen).toHaveLength(1);
    expect(isPlaceholder(seen[0])).toBe(true);
  });

  it('unsuspends on a click when it points at an http url, through the same steps', async () => {
    const tab = await openPage();
    const sessionId = await navigateToPlaceholder(tab, placeholder(server.url('other.html'), 'Control'));

    await cdp.activate(tab);
    await cdp.click(sessionId, '#suspendedMsg');

    await cdp.waitForUrl(tab.targetId, 'the control to be unsuspended', (url) => url === server.url('other.html'), { timeout: INERT_WINDOW });
  });

  it('cannot be framed by a web page', async () => {
    const tab = await openPage();
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, tab.sessionId);
    const framesBefore = (await cdp.targets()).filter(({ type }) => type === 'iframe').map(({ targetId }) => targetId);

    await cdp.evaluate(tab.sessionId, `(() => {
      const frame = document.createElement('iframe');
      frame.src = ${JSON.stringify(placeholder(server.url('other.html'), 'Framed'))};
      document.body.appendChild(frame);
      return true;
    })()`);

    // the frame's target keeps the url that was asked for; what it loaded is what counts
    const frame = await waitFor('the frame to be there', async () => (await cdp.targets())
      .find(({ type, targetId }) => type === 'iframe' && !framesBefore.includes(targetId)));
    const frameSession = await cdp.attach(frame.targetId);
    const loaded = await waitFor('the frame to settle', () => cdp.evaluate(frameSession, `
      document.readyState === 'complete' && { href: location.href, placeholder: !!document.getElementById('suspendedMsg') }
    `));
    expect(loaded.href).toBe('chrome-error://chromewebdata/');
    expect(loaded.placeholder).toBe(false);
  });
});

describe('text from outside the extension', () => {
  it('shows the original url as text', async () => {
    const original = 'https://example.com/<b id=probe>shown</b><a id=probelink href=https:example.org>x</a>';
    const tab = await openPage();
    const sessionId = await navigateToPlaceholder(tab, `${base}suspended.html#ttl=Url&pos=0&url=${encodeURIComponent(original)}`);

    const shown = await cdp.evaluate(sessionId, `(() => {
      const el = document.getElementById('gsTopBarUrl');
      return { text: el.textContent, elements: el.children.length, probes: document.querySelectorAll('#probe, #probelink').length };
    })()`);
    expect(shown).toEqual({ text: 'example.com/<b id=probe>shown</b><a id=probelink href=https:example.org>x</a>', elements: 0, probes: 0 });
  });

  it.each([
    ['Fish &amp; Chips'],
    ['A <b id=probe>title</b>'],
  ])('shows the page title as text (%s)', async (title) => {
    const tab = await openPage();
    const sessionId = await navigateToPlaceholder(tab, placeholder(server.url('other.html'), title));

    const shown = await cdp.evaluate(sessionId, `(() => ({
      tabTitle: document.title.split(' \u00b7 ')[0],
      topBar: document.getElementById('gsTopBarTitle').textContent,
      elements: document.getElementById('gsTopBarTitle').children.length,
    }))()`);
    expect(shown).toEqual({ tabTitle: title, topBar: title, elements: 0 });
  });

  // The value of data-i18n is what localiseHtml renders once the __MSG_key__ in it is
  // replaced: a localised string goes through the same steps.
  it('renders a localised string as text, except the few tags it allows', async () => {
    const tab = await openExtensionPage('about.html');
    const rendered = await cdp.evaluate(tab.sessionId, `(async () => {
      const { gsUtils } = await import('./js/gsUtils.js');
      const parent = document.createElement('div');
      const el = document.createElement('span');
      el.setAttribute('data-i18n', 'see <a id="probelink" href="https://example.org">here</a> or <strong class="x">this</strong>\\nnext');
      parent.appendChild(el);
      gsUtils.localiseHtml(parent);
      return { html: el.innerHTML, links: el.querySelectorAll('a').length };
    })()`);
    expect(rendered).toEqual({
      html: 'see &lt;a id="probelink" href="https://example.org"&gt;here&lt;/a&gt; or <strong>this</strong><br>next',
      links: 0,
    });
  });

  it('builds a localised string from elements and text nodes', async () => {
    const tab = await openExtensionPage('about.html');
    const rendered = await cdp.evaluate(tab.sessionId, `(async () => {
      const { gsUtils } = await import('./js/gsUtils.js');
      const el = document.createElement('p');
      el.textContent = 'replaced';
      gsUtils.setLocalisedContent(el, 'a <i>b</i><br><form><input></form> <em>c <b>d</b></em>');
      return el.innerHTML;
    })()`);
    expect(rendered).toBe('a <i>b</i><br>&lt;form&gt;&lt;input&gt;&lt;/form&gt; <em>c <b>d</b></em>');
  });
});

describe('text from sessions and tabs', () => {
  it('shows a saved session name as text', async () => {
    const name = '<b id=probe>Saved</b> &amp; kept';
    const setup = await openExtensionPage('about.html', { background: true });
    await cdp.evaluate(setup.sessionId, `import('./js/gsIndexedDb.js').then(({ gsIndexedDb }) => gsIndexedDb.addToSavedSessions({
      sessionId: '_e2eSavedName', name: ${JSON.stringify(name)}, date: new Date().toISOString(),
      windows: [{ id: 1, tabs: [{ id: 1, url: 'https://example.com/', title: 'Example' }] }],
    })).then(() => true)`);

    const tab = await openExtensionPage('history.html');
    const shown = await waitFor('the saved session to be listed', () => cdp.evaluate(tab.sessionId, `(() => {
      const el = [...document.querySelectorAll('#historySessions .sessionLink')].find((link) => link.textContent.includes('Saved'));
      return el && { text: el.textContent, small: el.querySelectorAll('small').length, elements: el.children.length, probes: document.querySelectorAll('#probe').length };
    })()`));
    expect(shown.text.startsWith(`${name}\u00A0 (`)).toBe(true);
    expect(shown).toMatchObject({ small: 1, elements: 1, probes: 0 });
  });

  it('shows a tab group title as text on the debug page', async () => {
    const title = '<b id=probe>Group</b>';
    const page = await openPage();
    const setup = await openExtensionPage('about.html', { background: true });
    await cdp.evaluate(setup.sessionId, `(async () => {
      const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(server.url('page.html'))} });
      const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
      await chrome.tabGroups.update(groupId, { title: ${JSON.stringify(title)} });
      return true;
    })()`);

    const tab = await openExtensionPage('debug.html');
    const shown = await waitFor('the grouped tab to be listed', () => cdp.evaluate(tab.sessionId, `(() => {
      const group = [...document.querySelectorAll('#gsProfilerBody .group')].find((el) => el.textContent.includes('Group'));
      return group && { text: group.textContent, elements: group.children.length, probes: document.querySelectorAll('#probe').length };
    })()`), { timeout: 15000 });
    expect(shown).toEqual({ text: title, elements: 0, probes: 0 });
    await cdp.evaluate(setup.sessionId, `chrome.tabs.query({ url: ${JSON.stringify(server.url('page.html'))} }).then((tabs) => chrome.tabs.ungroup(tabs.map(({ id }) => id))).then(() => true)`);
    expect(page).toBeTruthy();
  });
});

describe('the stores that keep one row per url', () => {
  // Run inside an extension page, against the module the package ships and the browser's
  // own IndexedDB: when a transaction commits, and what an abort rolls back, is the
  // browser's to say. Each case writes under urls of its own.
  const STORES_IN_PAGE = `
    const { gsIndexedDb } = await import('/js/gsIndexedDb.js');
    const db = await gsIndexedDb.getDb();
    const stores = {
      previews: {
        name: gsIndexedDb.DB_PREVIEWS,
        field: 'img',
        write: (url, value) => gsIndexedDb.addPreviewImage(url, value),
        read: (url) => gsIndexedDb.fetchPreviewImage(url),
      },
      tabInfo: {
        name: gsIndexedDb.DB_SUSPENDED_TABINFO,
        field: 'title',
        write: (url, value) => gsIndexedDb.addSuspendedTabInfo({ url, title: value }),
        read: (url) => gsIndexedDb.fetchTabInfo(url),
      },
      faviconMeta: {
        name: gsIndexedDb.DB_FAVICON_META,
        field: 'favIconUrl',
        write: (url, value) => gsIndexedDb.addFaviconMeta(url, { favIconUrl: value }),
        read: (url) => gsIndexedDb.fetchFaviconMeta(url),
      },
    };
    const { name, field, write } = stores[key];
    // a row as an earlier version left it, written past the module
    const seed = (url, value) => db.add(name, { url, [field]: value });
    // what is stored for the url, oldest first
    const stored = async (url) => (await db.getAllFromIndex(name, 'url', url)).map((row) => row[field]);
    // what the extension is given when it asks for the url
    const read = async (url) => (await stores[key].read(url))?.[field] ?? null;
  `;
  const STORES = ['previews', 'tabInfo', 'faviconMeta'];

  let urls = 0;
  const newUrl = () => `https://stores.e2e.invalid/${urls += 1}`;

  async function inStore(key, body) {
    const page = await openExtensionPage('about.html');
    return cdp.evaluate(page.sessionId, `(async () => {
      const key = ${JSON.stringify(key)};
      const { url, other } = ${JSON.stringify({ url: newUrl(), other: newUrl() })};
      ${STORES_IN_PAGE}
      ${body}
    })()`);
  }

  it.each(STORES)('keep a single row in %s, the last one, when a url is written ten times at once', async (key) => {
    const result = await inStore(key, `
      await seed(other, 'other');
      await Promise.all(Array.from({ length: 10 }, (_, n) => write(url, 'write ' + n)));
      return { stored: await stored(url), read: await read(url), other: await stored(other) };
    `);
    expect(result).toEqual({ stored: ['write 9'], read: 'write 9', other: ['other'] });
  });

  it.each(STORES)('read the newest of the duplicates left in %s, which the next write removes', async (key) => {
    const result = await inStore(key, `
      await seed(url, 'older');
      await seed(url, 'newer');
      await seed(other, 'other');
      const readBefore = await read(url);
      await write(url, 'fresh');
      return { readBefore, stored: await stored(url), read: await read(url), other: await stored(other) };
    `);
    expect(result).toEqual({ readBefore: 'newer', stored: ['fresh'], read: 'fresh', other: ['other'] });
  });

  // A function cannot be cloned, so add() throws where it is called, and that by itself
  // does not abort the transaction the deletes were issued in.
  it.each(STORES)('keep the row in %s when the one replacing it cannot be stored', async (key) => {
    const result = await inStore(key, `
      await write(url, 'kept');
      await write(url, () => {});
      return { stored: await stored(url), read: await read(url) };
    `);
    expect(result).toEqual({ stored: ['kept'], read: 'kept' });
  });

  // The root-hostname fallback of gsFavicon saves, for the page url, the row it read for
  // the root url (#549). That row carries the store's own id; written again with it, the
  // add() collides with the root url's row and the page url never gets a row of its own.
  it('store a favicon meta row read back for one url under another one', async () => {
    const result = await inStore('faviconMeta', `
      await write(url, 'root');
      const row = await gsIndexedDb.fetchFaviconMeta(url);
      await gsIndexedDb.addFaviconMeta(other, Object.assign({}, row));
      return { id: typeof row.id, stored: await stored(other), read: await read(other), root: await stored(url) };
    `);
    expect(result).toEqual({ id: 'number', stored: ['root'], read: 'root', root: ['root'] });
  });

  it('cache the favicon found through the root hostname under the page url too', async () => {
    const page = await openExtensionPage('about.html');
    const result = await cdp.evaluate(page.sessionId, `(async () => {
      const { gsIndexedDb } = await import('/js/gsIndexedDb.js');
      const { gsFavicon } = await import('/js/gsFavicon.js');
      const { gsUtils } = await import('/js/gsUtils.js');
      const db = await gsIndexedDb.getDb();
      // a favicon no default icon matches: white left half, black right half
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, 8, 16);
      context.fillStyle = '#000000';
      context.fillRect(8, 0, 8, 16);
      const meta = await gsFavicon.buildFaviconMetaForCache(canvas.toDataURL('image/png'));
      const valid = await gsFavicon.isFaviconMetaValid(meta);

      // Chrome has no favicon for this host and the tab gives none, so the lookup for
      // the page falls back to the root url, which is cached.
      const pageUrl = 'https://favicon-fallback.e2e.invalid/watch?v=549';
      const rootKey = gsUtils.getRootUrl(gsUtils.getRootUrlNew(pageUrl), true, false);
      const pageKey = gsUtils.getRootUrl(pageUrl, true, false);
      await gsIndexedDb.addFaviconMeta(rootKey, Object.assign({}, meta));

      const [rootRow] = await db.getAllFromIndex(gsIndexedDb.DB_FAVICON_META, 'url', rootKey);
      const served = await gsFavicon.getFaviconMeta({ url: pageUrl });
      const rows = async (key) => (await db.getAllFromIndex(gsIndexedDb.DB_FAVICON_META, 'url', key))
        .map((row) => row.normalisedDataUrl === meta.normalisedDataUrl);
      return {
        valid,
        distinctKeys: rootKey !== pageKey,
        served: served.normalisedDataUrl === meta.normalisedDataUrl,
        // served from the root url's row, not from Chrome's own favicon for the page
        fromRoot: served.id === rootRow.id,
        page: await rows(pageKey),
        root: await rows(rootKey),
      };
    })()`);
    expect(result).toEqual({ valid: true, distinctKeys: true, served: true, fromRoot: true, page: [true], root: [true] });
  });

  // A query for no url at all matches every row: of the three writers, the one for
  // previews is the one that does not check its url before it gets here.
  it.each([
    ['undefined', 'undefined'],
    ['null', 'null'],
  ])('keep every preview when one is written or read for an url that is %s', async (_, missing) => {
    const result = await inStore('previews', `
      await write(url, 'one');
      await write(other, 'another');
      await write(${missing}, 'no url');
      return { stored: await stored(url), other: await stored(other), read: await read(${missing}) };
    `);
    expect(result).toEqual({ stored: ['one'], other: ['another'], read: null });
  });
});

// Uncaught exceptions the extension is known to throw today. Each entry is a defect waiting
// for its own fix: remove it here in the change that fixes it.
const KNOWN_EXCEPTIONS = [
  // Suspending a tab unqueues its pending tab check, whose promise is awaited, without a
  // catch, by the onActivated and onUpdated listeners in background.js.
  /Queued tab job cancelled externally/,
];

describe('the whole run', () => {
  it('cannot reach any host but the fixture server', async () => {
    const reach = (sessionId, url) => cdp.evaluate(sessionId, `
      fetch(${JSON.stringify(url)}, { mode: 'no-cors' }).then(() => 'reached', () => 'failed')
    `);
    // the news feed, which the extension's own policy lets the worker connect to
    expect(await reach(worker, 'https://kb.marvellouscode.works/blog/rss.xml')).toBe('failed');

    const tab = await openPage();
    expect(await reach(tab.sessionId, 'https://example.com/')).toBe('failed');
    expect(await reach(tab.sessionId, server.url('other.html'))).toBe('reached');
  });

  it('threw nothing new in the service worker or in the pages it touched', () => {
    const unexpected = cdp.exceptions().filter((thrown) => !KNOWN_EXCEPTIONS.some((known) => known.test(thrown)));
    expect(unexpected).toEqual([]);
  });
});
