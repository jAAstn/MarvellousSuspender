import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The suspended page carried an update banner whose CSS kept it display:none and whose
// only code path (setUpdateBanner) was commented out. It still fetched
// img/suspendy-guy.webp into every suspended tab document. This guards the removal.

const read = (path) => readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), 'utf8');

describe('suspended page: dead update banner', () => {
  it('has no banner markup and no reference to its image', () => {
    const html = read('suspended.html');
    expect(html).not.toContain('tmsUpdateAvailable');
    expect(html).not.toContain('gotoUpdatePage');
    expect(html).not.toContain('suspendy-guy.webp');
  });

  it('has no dead banner code left in its script', () => {
    const script = read('js/suspended.js');
    expect(script).not.toContain('setUpdateBanner');
    expect(script).not.toContain('setGoToUpdateHandler');
    expect(script).not.toContain('tmsUpdateAvailable');
    expect(script).not.toContain('gotoUpdatePage');
  });

  it('has no styles for the removed banner', () => {
    expect(read('css/style.css')).not.toContain('tmsUpdateAvailable');
    expect(read('css/suspended.css')).not.toContain('tmsUpdateAvailable');
  });
});
