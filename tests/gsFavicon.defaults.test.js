import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The default icons are the reason isFaviconMetaValid() exists: Chrome's fallback icon
// and the extension mascots must never be cached as a page favicon. Building that list
// now has to record the same two fingerprints the cache uses, otherwise a matching page
// row would pass validation after the version bump.

let gsFavicon;
let gsStorage;
let gsMascot;
let originalImage;
let originalDocument;
let encoded;
let saveCall;
let savedFingerprints;

beforeAll(async () => {
  originalImage = globalThis.Image;
  originalDocument = globalThis.document;

  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage() {},
        getImageData() {
          return { data: new Uint8ClampedArray(16 * 16 * 4).fill(255) };
        },
        putImageData() {},
      }),
      toDataURL: () => `data:image/png;base64,encoded-${++encoded}`,
    }),
  };
  globalThis.Image = class {
    constructor() {
      this.width = 16;
      this.height = 16;
    }
    set src(_value) {
      queueMicrotask(() => this.onload());
    }
  };

  vi.resetModules();
  const gsUtils = (await import('../src/js/gsUtils.js')).gsUtils;
  ({ gsStorage } = await import('../src/js/gsStorage.js'));
  ({ gsMascot } = await import('../src/js/gsMascot.js'));

  vi.spyOn(gsUtils, 'log').mockImplementation(() => {});
  vi.spyOn(gsUtils, 'warning').mockImplementation(() => {});
  vi.spyOn(gsStorage, 'getStorageJSON').mockResolvedValue(undefined);
  vi.spyOn(gsStorage, 'saveStorage').mockResolvedValue();
  vi.spyOn(gsMascot, 'resolveBothUrls').mockReturnValue(['mascot.webp', 'mascot-legacy.webp']);
  vi.spyOn(gsMascot, 'resolveUrl').mockImplementation(async (path) => `resolved-${path}`);

  ({ gsFavicon } = await import('../src/js/gsFavicon.js'));
  encoded = 0;

  await gsFavicon.isFaviconMetaValid(faviconMeta());
  saveCall = gsStorage.saveStorage.mock.calls[0];
  savedFingerprints = saveCall[2];
});

afterAll(() => {
  vi.restoreAllMocks();
  if (originalImage === undefined) delete globalThis.Image;
  else globalThis.Image = originalImage;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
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

describe('default favicon fingerprints', () => {
  it('builds and stores both fingerprints for every default icon', async () => {
    expect(saveCall).toBeDefined();
    const [store, key, saved] = saveCall;
    expect(store).toBe('session');
    expect(key).toBe(gsStorage.DEFAULT_FAVICON_FINGERPRINTS);
    expect(Object.keys(saved)).toHaveLength(16);
    expect(Object.values(saved).every((value) => (
      typeof value === 'string' && value.startsWith('data:image/png')
    ))).toBe(true);
  });

  it('rejects a cache entry whose stored fingerprint matches a built default', async () => {
    const defaultFingerprint = Object.values(savedFingerprints)[0];

    await expect(
      gsFavicon.isFaviconMetaValid(faviconMeta({ fp: defaultFingerprint }))
    ).resolves.toBe(false);
  });
});
