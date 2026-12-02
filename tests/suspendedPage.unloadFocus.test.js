import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(repoRoot, 'src', 'js', 'suspended.js'), 'utf8');

// K5: beforeunload must land its state write before the page is torn down. It used to
// await isCurrentFocusedTab(), which performs two chrome.storage.session reads in that
// exact handler; under a multi-tab reload that was enough to lose unsuspends.
describe('suspended page beforeunload focus check', () => {
  it('uses the synchronously maintained visibility flag', () => {
    expect(source).toContain('let _tabIsVisible = !document.hidden;');
    expect(source).toContain("addEventListener('visibilitychange'");
    expect(source).toContain('if (_reloadUnsuspendBackground || _tabIsVisible) {');
  });

  it('does not await a storage read inside the unload handler', () => {
    const handlerStart = source.indexOf("addEventListener('beforeunload'");
    expect(handlerStart).toBeGreaterThan(-1);
    const handler = source.slice(handlerStart, handlerStart + 900);
    expect(handler).not.toContain('isCurrentFocusedTab');
    // Exactly the one state write the handler exists for, no extra storage hops.
    expect(handler.match(/await tgs\.setTabStatePropForTabId\(/g) ?? []).toHaveLength(1);
  });
});
