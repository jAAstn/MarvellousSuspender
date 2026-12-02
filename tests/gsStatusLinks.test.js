import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STATUS_OPTION_ANCHORS,
  CUSTOM_NEVER_ANCHOR,
  getOptionAnchorForStatus,
} from '../src/js/gsStatusLinks.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const optionsHtml = readFileSync(join(repoRoot, 'src', 'options.html'), 'utf8');

describe('gsStatusLinks', () => {
  it('maps each explainable status to its setting', () => {
    expect(getOptionAnchorForStatus('pinned')).toBe('dontSuspendPinned');
    expect(getOptionAnchorForStatus('audible')).toBe('dontSuspendAudio');
    expect(getOptionAnchorForStatus('formInput')).toBe('dontSuspendForms');
    expect(getOptionAnchorForStatus('appWindow')).toBe('dontSuspendAppWindows');
    expect(getOptionAnchorForStatus('groupedTab')).toBe('dontSuspendGroupedTabs');
    expect(getOptionAnchorForStatus('tabGroup')).toBe('neverSuspendGroupsLbl');
    expect(getOptionAnchorForStatus('whitelisted')).toBe('whitelist');
    expect(getOptionAnchorForStatus('noConnectivity')).toBe('onlineCheck');
  });

  it('points never at the timeout, or at the rule editor for a custom 0 rule', () => {
    expect(getOptionAnchorForStatus('never')).toBe('timeToSuspend');
    expect(getOptionAnchorForStatus('never', { customNever: true })).toBe(CUSTOM_NEVER_ANCHOR);
  });

  it('has no link for states without a responsible option', () => {
    for (const status of ['normal', 'active', 'suspended', 'special', 'blockedFile', 'unknown']) {
      expect(getOptionAnchorForStatus(status)).toBeNull();
    }
  });

  it('every mapped anchor exists in options.html', () => {
    const anchors = new Set([
      ...Object.values(STATUS_OPTION_ANCHORS),
      CUSTOM_NEVER_ANCHOR,
    ]);
    for (const anchor of anchors) {
      expect(optionsHtml).toMatch(new RegExp(`id="${anchor}"`));
    }
  });
});
