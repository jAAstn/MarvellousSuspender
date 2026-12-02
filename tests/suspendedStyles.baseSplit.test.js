import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (path) => readFileSync(join(repoRoot, 'src', path), 'utf8');

// I3: every suspended tab loaded style.css (49 KB, rules for options, history, popup
// and debug pages included) just to get the reset, body typography and .visible.
// Those live in base.css now; the suspended page loads base.css + suspended.css only.
// style.css keeps importing base.css for every other page, so nothing loses the
// shared foundation.
describe('suspended page stylesheets', () => {
  it('loads base.css and suspended.css, not style.css', () => {
    const html = readSrc('suspended.html');
    expect(html).toContain("href='css/base.css'");
    expect(html).toContain("href='css/suspended.css'");
    expect(html).not.toContain("href='css/style.css'");
  });

  it('defines the reset, body base and visibility utilities in base.css', () => {
    const base = readSrc('css/base.css');
    expect(base).toMatch(/html,\s*body\s*\{/);
    expect(base).toContain('font-family: var(--font-sans);');
    expect(base).toContain('.visible {');
    expect(base).toContain('.reallyHidden {');
    expect(base).toContain("@import url('tokens.css');");
  });

  it('keeps style.css as the shared entry point for every other page', () => {
    const style = readSrc('css/style.css');
    expect(style.startsWith("@import url('base.css');")).toBe(true);
    // The page-specific rules stayed behind, so the shared import is not a copy.
    expect(style).toContain('.formRow {');
    expect(style).not.toContain('html,\r\nbody {');
  });

  it('does not import tokens.css twice on the suspended page', () => {
    expect(readSrc('css/base.css')).toContain("@import url('tokens.css');");
    expect(readSrc('css/suspended.css')).not.toContain('@import url(');
  });

  it('is a fraction of the old payload', () => {
    const base = readSrc('css/base.css');
    const suspended = readSrc('css/suspended.css');
    const style = readSrc('css/style.css');
    // The suspended page used to load the 49 KB style.css. Even after the split,
    // style.css is still by far the largest file in the folder.
    expect(style.length).toBeGreaterThan(40_000);
    expect(base.length + suspended.length).toBeLessThan(style.length);
  });
});
