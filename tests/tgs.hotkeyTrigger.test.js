import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createChromeStub } from './setup/chrome-stub.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(repoRoot, 'src', 'js', 'tgs.js'), 'utf8');

let originalChrome;
let tgs;

beforeEach(async () => {
  originalChrome = globalThis.chrome;
  vi.resetModules();
  globalThis.chrome = createChromeStub();
  ({ tgs } = await import('../src/js/tgs.js'));
});

afterEach(() => {
  vi.restoreAllMocks();
  globalThis.chrome = originalChrome;
});

describe('tgs hotkey trigger flag', () => {
  it('still records a visit to chrome://extensions/shortcuts in session storage', async () => {
    tgs.checkForTriggerUrls({}, 'chrome://extensions/shortcuts/');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(await chrome.storage.session.get('gsTriggerHotkeyUpdate'))
      .toEqual({ gsTriggerHotkeyUpdate: true });
  });

  // H7: the flag used to be read from session storage on every single tab switch, only
  // to be false almost every time. It is hydrated once per worker now.
  it('reads the flag once at module load and checks module state on focus changes', () => {
    const reads = source.match(/getStorageJSON\('session', 'gsTriggerHotkeyUpdate'\)/g) ?? [];
    expect(reads).toHaveLength(1);
    expect(source).toContain('if (_triggerHotkeyUpdate) {');
    expect(source).toContain('await ensureTriggerHotkeyUpdateReady();');
  });
});
