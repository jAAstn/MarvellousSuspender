import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (path) => join(repoRoot, 'src', path);

// The suspended page and the mascot map referred to .webp files that were
// never committed (dc154cf6), while both variants still shipped as ~200-290 KiB
// SVG wrappers around a base64 PNG. These checks pin the file layout the code
// now expects: two raster sources, present in both the current and legacy
// folders, each small enough to be a real optimisation.
const WEBP_ASSETS = [
  'img/snoozy_tab.webp',
  'img/snoozy_tab_awake.webp',
  'img/legacy/snoozy_tab.webp',
  'img/legacy/snoozy_tab_awake.webp',
];

describe('mascot assets: suspended-page images are committed WebP files', () => {
  it.each(WEBP_ASSETS)('%s exists and is a plausible 360x360 WebP', (path) => {
    expect(existsSync(src(path))).toBe(true);
    const { size } = statSync(src(path));
    // A missing or accidentally empty placeholder would be far below this; the
    // old SVG wrappers were 200 KiB and 283 KiB, so this also catches a revert
    // to an embedded bitmap.
    expect(size).toBeGreaterThan(10_000);
    expect(size).toBeLessThan(100_000);
    const head = readFileSync(src(path)).subarray(0, 12);
    expect(head.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(head.subarray(8, 12).toString('ascii')).toBe('WEBP');
  });

  it('keeps the byte-identical legacy copies instead of a second asset set', () => {
    for (const name of ['snoozy_tab.webp', 'snoozy_tab_awake.webp']) {
      expect(readFileSync(src(`img/${name}`))).toEqual(
        readFileSync(src(`img/legacy/${name}`)),
      );
    }
  });

  it('no longer ships the SVG wrappers', () => {
    for (const name of [
      'img/snoozy_tab.svg',
      'img/snoozy_tab_awake.svg',
      'img/legacy/snoozy_tab.svg',
      'img/legacy/snoozy_tab_awake.svg',
    ]) {
      expect(existsSync(src(name))).toBe(false);
    }
  });

  it('suspended.html and suspended.js reference only the WebP source', () => {
    const html = readFileSync(src('suspended.html'), 'utf8');
    const js = readFileSync(src('js/suspended.js'), 'utf8');
    expect(html).toContain('img/snoozy_tab.webp');
    expect(js).toContain('img/snoozy_tab_awake.webp');
    expect(html).not.toMatch(/snoozy_tab[^"']*\.svg/);
    expect(js).not.toMatch(/snoozy_tab[^"']*\.svg/);
  });

  it('gsMascot maps both legacy variants to the WebP files', () => {
    const mascot = readFileSync(src('js/gsMascot.js'), 'utf8');
    expect(mascot).toContain("'img/snoozy_tab.webp'                : 'img/legacy/snoozy_tab.webp'");
    expect(mascot).toContain("'img/snoozy_tab_awake.webp'          : 'img/legacy/snoozy_tab_awake.webp'");
    expect(mascot).not.toMatch(/snoozy_tab[^"']*\.svg/);
  });
});
