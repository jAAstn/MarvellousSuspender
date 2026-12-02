import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { gsFavicon } from '../src/js/gsFavicon.js';
import { gsIndexedDb } from '../src/js/gsIndexedDb.js';
import { gsStorage } from '../src/js/gsStorage.js';
import { gsUtils } from '../src/js/gsUtils.js';

// H1: isFaviconMetaValid() used to decode and re-encode both data URLs on every cache
// hit just to compare them with the default icons. The fingerprints now live in the
// cache row; Image must not be touched on a validation, and a cache build must store
// both fingerprints alongside the version.

const DEFAULT_FINGERPRINTS = {
  'chrome-default': 'data:image/png;base64,default-normalised',
  'chrome-defaultTransparent': 'data:image/png;base64,default-transparent',
};

const image = vi.fn(() => {
  throw new Error('Image must not be constructed while validating a cache entry');
});

let originalImage;
let originalDocument;
let encoded;
let fakeImageConstructions;

function installFakeFaviconDom() {
  const context = {
    drawImage() {},
    getImageData() {
      return { data: new Uint8ClampedArray(16 * 16 * 4).fill(255) };
    },
    putImageData() {},
  };
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => context,
      toDataURL: () => `data:image/png;base64,encoded-${++encoded}`,
    }),
  };
  globalThis.Image = class {
    constructor() {
      fakeImageConstructions += 1;
      this.width = 16;
      this.height = 16;
    }
    set src(_value) {
      queueMicrotask(() => this.onload());
    }
  };
}

beforeAll(async () => {
  await chrome.storage.session.set({
    [gsStorage.DEFAULT_FAVICON_FINGERPRINTS]: DEFAULT_FINGERPRINTS,
  });
  originalImage = globalThis.Image;
  originalDocument = globalThis.document;
  globalThis.Image = image;
});

afterAll(() => {
  if (originalImage === undefined) delete globalThis.Image;
  else globalThis.Image = originalImage;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
});

beforeEach(() => {
  image.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function faviconMeta(overrides = {}) {
  return {
    favIconUrl: 'https://example.com/favicon.ico',
    isLowContrast: false,
    normalisedDataUrl: 'data:image/png;base64,normalised',
    transparentDataUrl: 'data:image/png;base64,transparent',
    v: 5,
    fp: 'data:image/png;base64,page-normalised',
    fpTransparent: 'data:image/png;base64,page-transparent',
    ...overrides,
  };
}

describe('isFaviconMetaValid cached fingerprints', () => {
  it('accepts a current entry by comparing strings, without decoding either data url', async () => {
    await expect(gsFavicon.isFaviconMetaValid(faviconMeta())).resolves.toBe(true);
    expect(image).not.toHaveBeenCalled();
  });

  it.each([
    ['normalised', { fp: DEFAULT_FINGERPRINTS['chrome-default'] }],
    ['transparent', { fpTransparent: DEFAULT_FINGERPRINTS['chrome-default'] }],
    ['second default', { fp: DEFAULT_FINGERPRINTS['chrome-defaultTransparent'] }],
  ])('rejects an entry whose %s fingerprint matches a default', async (_, overrides) => {
    await expect(gsFavicon.isFaviconMetaValid(faviconMeta(overrides))).resolves.toBe(false);
    expect(image).not.toHaveBeenCalled();
  });

  it.each([
    ['missing normalised', { fp: undefined }],
    ['missing transparent', { fpTransparent: undefined }],
    ['empty normalised', { fp: '' }],
    ['empty transparent', { fpTransparent: '' }],
  ])('rejects an entry with a %s fingerprint', async (_, overrides) => {
    await expect(gsFavicon.isFaviconMetaValid(faviconMeta(overrides))).resolves.toBe(false);
    expect(image).not.toHaveBeenCalled();
  });

  it.each([2, 3, 4])('rejects an entry from cache version %i even when it has fingerprints', async (version) => {
    await expect(gsFavicon.isFaviconMetaValid(faviconMeta({ v: version }))).resolves.toBe(false);
    expect(image).not.toHaveBeenCalled();
  });

  it.each([
    ['missing normalised', { normalisedDataUrl: undefined }],
    ['empty normalised', { normalisedDataUrl: '' }],
    ['missing transparent', { transparentDataUrl: undefined }],
    ['empty transparent', { transparentDataUrl: '' }],
  ])('rejects an entry with a %s data url', async (_, overrides) => {
    await expect(gsFavicon.isFaviconMetaValid(faviconMeta(overrides))).resolves.toBe(false);
    expect(image).not.toHaveBeenCalled();
  });
});

describe('saveFaviconMetaToCache guard', () => {
  it.each([
    ['no fingerprints', {}],
    ['only the normalised fingerprint', { fp: 'data:image/png;base64,normalised-fp' }],
    ['only the transparent fingerprint', { fpTransparent: 'data:image/png;base64,transparent-fp' }],
  ])('does not write a row with %s', async (_, overrides) => {
    const add = vi.spyOn(gsIndexedDb, 'addFaviconMeta').mockResolvedValue();

    await gsFavicon.saveFaviconMetaToCache('https://example.com/watch', {
      v: 5,
      normalisedDataUrl: 'data:image/png;base64,normalised',
      transparentDataUrl: 'data:image/png;base64,transparent',
      ...overrides,
    });

    expect(add).not.toHaveBeenCalled();
  });

  it('writes a complete row under the root url', async () => {
    const add = vi.spyOn(gsIndexedDb, 'addFaviconMeta').mockResolvedValue();
    const meta = faviconMeta();

    await gsFavicon.saveFaviconMetaToCache('https://example.com/watch', meta);

    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][0]).toBe('example.com/watch');
    expect(add.mock.calls[0][1]).toMatchObject(meta);
  });
});

describe('buildFaviconMeta cache fingerprints', () => {
  beforeEach(() => {
    encoded = 0;
    fakeImageConstructions = 0;
    installFakeFaviconDom();
  });

  afterEach(() => {
    globalThis.Image = image;
    globalThis.document = originalDocument;
  });

  it('stores both fingerprints when the caller builds an entry for the cache', async () => {
    const meta = await gsFavicon.buildFaviconMetaForCache('data:image/png;base64,source');

    expect(meta.v).toBe(5);
    expect(meta.fp).toBe('data:image/png;base64,encoded-3');
    expect(meta.fpTransparent).toBe('data:image/png;base64,encoded-4');
    expect(encoded).toBe(4);
    expect(fakeImageConstructions).toBe(3);
  });

  it('keeps raw builds free of fingerprints when the caller does not cache them', async () => {
    const meta = await gsFavicon.buildFaviconMeta('data:image/png;base64,source');

    expect(meta.v).toBe(5);
    expect(meta).not.toHaveProperty('fp');
    expect(meta).not.toHaveProperty('fpTransparent');
    expect(fakeImageConstructions).toBe(1);
  });

  it('rejects instead of hanging when a fingerprint image cannot be decoded', async () => {
    let images = 0;
    globalThis.Image = class {
      constructor() {
        this.width = 16;
        this.height = 16;
      }
      set src(_value) {
        images += 1;
        queueMicrotask(() => (images === 1 ? this.onload() : this.onerror()));
      }
    };

    await expect(
      gsFavicon.buildFaviconMetaForCache('data:image/png;base64,source')
    ).rejects.toContain('Failed to load fingerprint image');
  });

  it('rejects instead of hanging when the fingerprint canvas throws', async () => {
    let reads = 0;
    const context = {
      drawImage() {},
      getImageData() {
        reads += 1;
        if (reads > 1) throw new Error('canvas read failed');
        return { data: new Uint8ClampedArray(16 * 16 * 4).fill(255) };
      },
      putImageData() {},
    };
    globalThis.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => context,
        toDataURL: () => `data:image/png;base64,encoded-${++encoded}`,
      }),
    };

    await expect(
      gsFavicon.buildFaviconMetaForCache('data:image/png;base64,source')
    ).rejects.toThrow('canvas read failed');
  });

  it('rejects after five seconds when a fingerprint image never loads', async () => {
    let images = 0;
    globalThis.Image = class {
      constructor() {
        this.width = 16;
        this.height = 16;
      }
      set src(_value) {
        images += 1;
        if (images === 1) queueMicrotask(() => this.onload());
      }
    };
    vi.useFakeTimers();
    try {
      const promise = gsFavicon.buildFaviconMetaForCache('data:image/png;base64,source');
      const assertion = expect(promise).rejects.toContain('Failed to load fingerprint image');

      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(5000);
      await assertion;
    }
    finally {
      vi.useRealTimers();
    }
  });

  it('rejects immediately when the source image cannot be decoded', async () => {
    globalThis.Image = class {
      set src(_value) {
        queueMicrotask(() => this.onerror());
      }
    };

    await expect(gsFavicon.buildFaviconMeta('data:image/png;base64,source')).rejects.toContain(
      'Failed to load img.src'
    );
  });

  it('rejects instead of hanging when the source canvas throws', async () => {
    const context = {
      drawImage() {},
      getImageData() {
        throw new Error('source canvas failed');
      },
      putImageData() {},
    };
    globalThis.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => context,
        toDataURL: () => 'data:image/png;base64,encoded',
      }),
    };

    await expect(
      gsFavicon.buildFaviconMeta('data:image/png;base64,source')
    ).rejects.toThrow('source canvas failed');
  });

  it('saves fingerprints on a cache miss and serves the next hit without Image', async () => {
    let saved;
    const fetchSpy = vi.spyOn(gsIndexedDb, 'fetchFaviconMeta').mockImplementation(async () => saved ?? null);
    const addSpy = vi.spyOn(gsIndexedDb, 'addFaviconMeta').mockImplementation(async (url, meta) => {
      saved = { ...meta, url };
    });
    const tab = { url: 'https://example.com/watch', favIconUrl: '' };

    const first = await gsFavicon.getFaviconMeta(tab);

    expect(first.v).toBe(5);
    expect(first.fp).toBeTruthy();
    expect(first.fpTransparent).toBeTruthy();
    expect(saved).toMatchObject({ v: 5, fp: first.fp, fpTransparent: first.fpTransparent });
    expect(fakeImageConstructions).toBe(3);
    expect(addSpy).toHaveBeenCalledTimes(1);

    const second = await gsFavicon.getFaviconMeta(tab);

    expect(second.normalisedDataUrl).toBe(first.normalisedDataUrl);
    expect(fakeImageConstructions).toBe(3);
    expect(addSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('getFaviconMeta for a suspended placeholder', () => {
  it('resolves the original page without reusing the placeholder icon', async () => {
    // A suspended page's tab.favIconUrl is its own rendered icon (or one left over from
    // the page this tab showed before), never the original page's icon. Using it made a
    // re-initialised placeholder display, and through the root-hostname fallback cache,
    // the icon of the previously shown page under the original url.
    const placeholderIcon = 'data:image/png;base64,PLACEHOLDER';
    const loadedSources = [];
    globalThis.Image = class {
      constructor() {
        this.width = 16;
        this.height = 16;
        this.naturalWidth = 16;
        this.naturalHeight = 16;
      }
      set src(value) {
        loadedSources.push(value);
        queueMicrotask(() => this.onerror());
      }
    };
    vi.spyOn(gsIndexedDb, 'fetchFaviconMeta').mockResolvedValue(null);

    const suspendedUrl = gsUtils.generateSuspendedUrl('https://example.com/watch?x=1', 'Example', 0);
    const meta = await gsFavicon.getFaviconMeta({ url: suspendedUrl, favIconUrl: placeholderIcon });

    expect(loadedSources).not.toContain(placeholderIcon);
    expect(meta.favIconUrl).toBe('chrome://favicon/size/16@2x/fallbackChromeFaviconMeta');
  });
});
