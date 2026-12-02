import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { gsFavicon } from '../src/js/gsFavicon.js';

// The suspended page inverts a favicon in dark mode only when the meta says it is
// low-contrast (a dark, effectively colourless icon). The old rule counted every dark
// pixel, including transparent ones, so a colourful logo on a dark background (the
// reported rule34.xxx case) was inverted and greyscaled into an unreadable blob.
//
// These cases pin the replacement rule: only visible pixels vote, and an icon with a
// meaningful share of saturated colour is never treated as low-contrast.

const BLACK = [0, 0, 0, 255];
const WHITE = [255, 255, 255, 255];
const DARK_GREY = [60, 60, 60, 255];
const DARK_GREEN = [51, 102, 51, 255];
const TRANSPARENT = [0, 0, 0, 0];

let pixels;
let putImageDataCalls;
let originalImage;
let originalDocument;
let encoded;

function installFakeFaviconDom() {
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage() {},
        getImageData: () => ({ data: new Uint8ClampedArray(pixels) }),
        putImageData: (imageData) => putImageDataCalls.push(Array.from(imageData.data)),
      }),
      toDataURL: () => `data:image/png;base64,encoded-${++encoded}`,
    }),
  };
  globalThis.Image = class {
    constructor() {
      this.width = 4;
      this.height = 4;
    }
    set src(_value) {
      queueMicrotask(() => this.onload());
    }
  };
}

// 16 pixels, the same 4x4 grid the fake image reports, so a list of 16 colours fills it.
function fill(colour, count = 16) {
  return Array.from({ length: count }, () => colour);
}

async function isLowContrast(colours) {
  pixels = colours.flat();
  const meta = await gsFavicon.buildFaviconMeta('data:image/png;base64,source');
  return meta.isLowContrast;
}

beforeAll(() => {
  originalImage = globalThis.Image;
  originalDocument = globalThis.document;
});

afterAll(() => {
  if (originalImage === undefined) delete globalThis.Image;
  else globalThis.Image = originalImage;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
});

beforeEach(() => {
  encoded = 0;
  putImageDataCalls = [];
  installFakeFaviconDom();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('favicon low-contrast classification', () => {
  it('marks a fully black opaque icon as low-contrast', async () => {
    await expect(isLowContrast(fill(BLACK))).resolves.toBe(true);
  });

  it('does not mark a fully white opaque icon as low-contrast', async () => {
    await expect(isLowContrast(fill(WHITE))).resolves.toBe(false);
  });

  it('does not mark a dark but colourful icon as low-contrast', async () => {
    // The rule34.xxx favicon: a dark green square with a black/white 34. The old rule
    // saw a dark-pixel majority and inverted it in dark mode.
    const icon = [
      ...fill(BLACK, 10),
      ...fill(DARK_GREEN, 4),
      ...fill(WHITE, 2),
    ];
    await expect(isLowContrast(icon)).resolves.toBe(false);
  });

  it('does not mark the actual reported rule34.xxx icon as low-contrast', async () => {
    // The exact 16x16 favicon served by rule34.xxx on 02-12-2026, as (r,g,b,a) counts:
    // 103 black, 72 dark green, 36 white, 26 very dark green, 15 light green and 4
    // near-transparent white pixels. 78.5% of the visible pixels are dark, but 44.8% are
    // saturated, so the dark-mode invert filter must stay off.
    const icon = [
      ...Array.from({ length: 103 }, () => BLACK),
      ...Array.from({ length: 72 }, () => [51, 102, 51, 255]),
      ...Array.from({ length: 36 }, () => WHITE),
      ...Array.from({ length: 26 }, () => [0, 51, 0, 255]),
      ...Array.from({ length: 15 }, () => [153, 255, 153, 255]),
      ...Array.from({ length: 4 }, () => [255, 255, 255, 1]),
    ];
    await expect(isLowContrast(icon)).resolves.toBe(false);
  });

  it('marks a dark grey monochrome icon as low-contrast', async () => {
    await expect(isLowContrast(fill(DARK_GREY))).resolves.toBe(true);
  });

  it('ignores transparent pixels when deciding how dark the icon is', async () => {
    const blackGlyphOnTransparent = [...fill(TRANSPARENT, 12), ...fill(BLACK, 4)];
    const whiteGlyphOnTransparent = [...fill(TRANSPARENT, 12), ...fill(WHITE, 4)];

    await expect(isLowContrast(blackGlyphOnTransparent)).resolves.toBe(true);
    await expect(isLowContrast(whiteGlyphOnTransparent)).resolves.toBe(false);
  });

  it.each([
    ['black', [0, 0, 0, 127], true],
    ['colourful', [51, 102, 51, 127], false],
  ])('classifies the half-alpha %s tab-strip icon correctly', async (_name, colour, expected) => {
    // transparentDataUrl is exactly alpha 127; the no-cache fallback can read it back
    // through buildFaviconMetaFromTab(), so it must not be ignored as invisible.
    await expect(isLowContrast(fill(colour))).resolves.toBe(expected);
  });

  it('keeps the half-alpha dimming of the tab-strip icon', async () => {
    // The title-bar icon is opaque; the tab-strip icon is the same image at half alpha,
    // deliberately dimmed to mark a suspended tab. The contrast fix must not touch it.
    pixels = fill(DARK_GREEN).flat();
    const meta = await gsFavicon.buildFaviconMeta('data:image/png;base64,source');
    const maxAlpha = (data) => data.reduce(
      (max, value, index) => (index % 4 === 3 ? Math.max(max, value) : max),
      0,
    );

    expect(meta.isLowContrast).toBe(false);
    expect(putImageDataCalls).toHaveLength(2);
    expect(maxAlpha(putImageDataCalls[0])).toBe(255);
    expect(maxAlpha(putImageDataCalls[1])).toBe(127);
  });

  it('keeps the cache version that forces already-cached rows to be rebuilt', async () => {
    pixels = fill(WHITE).flat();
    const meta = await gsFavicon.buildFaviconMeta('data:image/png;base64,source');
    expect(meta.v).toBe(5);
  });
});
