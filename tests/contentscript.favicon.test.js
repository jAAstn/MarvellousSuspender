import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

// contentscript.js is injected as a classic script, not a module, so its favicon probe
// cannot be imported directly. It is run here in a small context with just the globals it
// touches, then its requestInfo listener answers the payload the suspension flow reads.

const SOURCE = readFileSync(new URL('../src/js/contentscript.js', import.meta.url), 'utf8');

function link(href, rel = ['icon'], media = '') {
  return {
    href,
    media,
    relList: { contains: (token) => rel.includes(token) },
  };
}

async function requestInfo(links, {
  includeFavicon = true,
  fetchResult = 'ok',
  fetchedDataUrl = 'data:image/png;base64,CONVERTED',
  blobSize = 64,
  streamChunks,
  duringFetch,
} = {}) {
  const listeners = [];
  const fetchCalls = [];

  class FakeFileReader {
    readAsDataURL(blob) {
      setTimeout(() => {
        this.result = blob.dataUrl;
        this.onload();
      }, 0);
    }
  }

  const context = {
    chrome: {
      runtime: {
        onMessage: { addListener: (fn) => listeners.push(fn) },
        connect: () => ({ disconnect() {} }),
        sendMessage() {},
      },
    },
    document: {
      documentElement: { scrollTop: 0 },
      body: { scrollTop: 0 },
      querySelectorAll: () => links,
    },
    fetch: (href, options) => {
      fetchCalls.push({ href, options });
      if (duringFetch) duringFetch(context);
      if (fetchResult === 'error') return Promise.reject(new Error('network error'));
      if (fetchResult === 'not-ok') return Promise.resolve({ ok: false });
      if (fetchResult === 'empty') {
        return Promise.resolve({ ok: true, blob: async () => ({ size: 0 }) });
      }
      if (streamChunks) {
        let index = 0;
        return Promise.resolve({
          ok: true,
          headers: { get: (name) => (name === 'content-type' ? 'image/png' : null) },
          body: {
            getReader: () => ({
              read: async () => {
                if (index >= streamChunks.length) return { done: true };
                return { done: false, value: streamChunks[index++] };
              },
              cancel: async () => {},
            }),
          },
        });
      }
      return Promise.resolve({
        ok: true,
        blob: async () => ({ size: blobSize, dataUrl: fetchedDataUrl }),
      });
    },
    AbortController,
    FileReader: FakeFileReader,
    window: {
      addEventListener() {},
      matchMedia: (query) => ({ matches: !query.includes('dark') }),
    },
    setTimeout,
    clearTimeout,
    console,
  };
  vm.createContext(context);
  vm.runInContext(SOURCE, context);

  // waitForRuntimeReady() resolves before init() registers the listener.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(listeners).toHaveLength(1);

  const response = await new Promise((resolve) => {
    listeners[0]({ action: 'requestInfo', includeFavicon }, {}, resolve);
  });
  return { response, fetchCalls };
}

describe('contentscript current favicon', () => {
  it('reports a data: favicon that the page currently has in its DOM', async () => {
    const dataFavicon = 'data:image/png;base64,AAAA';
    const { response, fetchCalls } = await requestInfo([link(dataFavicon)]);
    expect(response.favIconUrl).toBe(dataFavicon);
    expect(response.pageHasFavicon).toBe(true);
    expect(fetchCalls).toHaveLength(0);
  });

  it('reports the last icon link, not an older one a script has replaced', async () => {
    const oldIcon = 'data:image/png;base64,OLD';
    const newIcon = 'data:image/png;base64,NEW';
    const { response } = await requestInfo([link(oldIcon), link(newIcon)]);
    expect(response.favIconUrl).toBe(newIcon);
  });

  it('ignores a light/dark icon link whose media does not match the page', async () => {
    const { response, fetchCalls } = await requestInfo([
      link('https://example.com/light.ico', ['icon'], '(prefers-color-scheme: light)'),
      link('https://example.com/dark.ico', ['icon'], '(prefers-color-scheme: dark)'),
    ]);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].href).toBe('https://example.com/light.ico');
  });

  it('answers with the scroll position from after the icon fetch, not before it', async () => {
    const { response } = await requestInfo(
      [link('https://example.com/favicon.ico')],
      { duringFetch: (context) => { context.document.documentElement.scrollTop = 420; } },
    );
    expect(response.scrollPos).toBe(420);
  });

  it('fetches an http(s) icon and reports it as a data url', async () => {
    // rule34.xxx's <link rel="shortcut icon" href="/favicon.ico">: the tab property can
    // still hold the previously shown page's data icon, so the page's own icon has to be
    // read here rather than relying on tab.favIconUrl.
    const href = 'https://rule34.xxx/favicon.ico';
    const { response, fetchCalls } = await requestInfo([link(href)]);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].href).toBe(href);
    expect(response.pageHasFavicon).toBe(true);
    expect(response.favIconUrl).toBe('data:image/png;base64,CONVERTED');
  });

  it('fetches a blob: icon a page script installed', async () => {
    const href = 'blob:https://example.com/9c7f';
    const { response, fetchCalls } = await requestInfo([link(href)]);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].href).toBe(href);
    expect(response.favIconUrl).toBe('data:image/png;base64,CONVERTED');
  });

  it('stops reading a chunked icon at the byte cap', async () => {
    const { response } = await requestInfo(
      [link('https://example.com/huge.png')],
      { streamChunks: [new Uint8Array(8000), new Uint8Array(8000)] },
    );
    expect(response.pageHasFavicon).toBe(true);
    expect(response.favIconUrl).toBeUndefined();
  });

  it('does not let an older data: icon mask a newer http(s) icon', async () => {
    const { response, fetchCalls } = await requestInfo([
      link('data:image/png;base64,OLD'),
      link('https://example.com/new-favicon.ico'),
    ]);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].href).toBe('https://example.com/new-favicon.ico');
    expect(response.favIconUrl).toBe('data:image/png;base64,CONVERTED');
  });

  it('reports the page icon without a data url when the http(s) request fails', async () => {
    const { response } = await requestInfo(
      [link('https://cdn.example.com/icon.png')],
      { fetchResult: 'error' },
    );
    expect(response.pageHasFavicon).toBe(true);
    expect(response.favIconUrl).toBeUndefined();
  });

  it('reports the page icon without a data url when the response is not ok', async () => {
    const { response } = await requestInfo(
      [link('https://example.com/missing.ico')],
      { fetchResult: 'not-ok' },
    );
    expect(response.pageHasFavicon).toBe(true);
    expect(response.favIconUrl).toBeUndefined();
  });

  it('reports the page icon without a data url when the response is empty', async () => {
    const { response } = await requestInfo(
      [link('https://example.com/empty.ico')],
      { fetchResult: 'empty' },
    );
    expect(response.pageHasFavicon).toBe(true);
    expect(response.favIconUrl).toBeUndefined();
  });

  it('accepts an octet-stream icon whose bytes are an image', async () => {
    const { response } = await requestInfo(
      [link('https://example.com/favicon.ico')],
      { fetchedDataUrl: 'data:application/octet-stream;base64,AAAA' },
    );
    expect(response.favIconUrl).toBe('data:application/octet-stream;base64,AAAA');
  });

  it('stops reading an http(s) icon over the byte cap before converting it', async () => {
    const { response, fetchCalls } = await requestInfo(
      [link('https://example.com/large.png')],
      { blobSize: 20000 },
    );
    expect(fetchCalls).toHaveLength(1);
    expect(response.pageHasFavicon).toBe(true);
    expect(response.favIconUrl).toBeUndefined();
  });

  it('drops a converted icon that is still too large for the suspended url', async () => {
    const tooLarge = `data:image/png;base64,${'A'.repeat(16384)}`;
    const { response } = await requestInfo(
      [link('https://example.com/large.png')],
      { fetchedDataUrl: tooLarge },
    );
    expect(response.pageHasFavicon).toBe(true);
    expect(response.favIconUrl).toBeUndefined();
  });

  it('ignores apple-touch-icon links, which are not the tab favicon', async () => {
    const { response } = await requestInfo([link('data:image/png;base64,TOUCH', ['apple-touch-icon'])]);
    expect(response.favIconUrl).toBeUndefined();
    expect(response.pageHasFavicon).toBe(false);
  });

  it('reports no icon at all for a page without an icon link', async () => {
    const { response } = await requestInfo([]);
    expect(response.favIconUrl).toBeUndefined();
    expect(response.pageHasFavicon).toBe(false);
  });

  it('does not send a data: icon that is too large for the suspended url', async () => {
    const tooLarge = `data:image/png;base64,${'A'.repeat(16384)}`;
    const { response } = await requestInfo([link(tooLarge)]);
    expect(response.favIconUrl).toBeUndefined();
    expect(response.pageHasFavicon).toBe(true);
  });

  it('does not send the favicon when the caller did not ask for it', async () => {
    const { response, fetchCalls } = await requestInfo(
      [link('https://example.com/favicon.ico')],
      { includeFavicon: false },
    );
    expect(response.favIconUrl).toBeUndefined();
    expect(response.pageHasFavicon).toBeUndefined();
    expect(fetchCalls).toHaveLength(0);
  });
});
