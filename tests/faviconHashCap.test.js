import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// contentscript.js is injected as a classic script and cannot import gsFaviconHash.js, so
// it keeps its own copy of the 16 KB passthrough limit. This guard fails if the two ever
// drift apart, which would either drop an icon the hash could carry or let an oversized
// data url cross the message channel.
const HASH = readFileSync(new URL('../src/js/gsFaviconHash.js', import.meta.url), 'utf8');
const CONTENT = readFileSync(new URL('../src/js/contentscript.js', import.meta.url), 'utf8');

function numberConstant(source, name) {
  const match = source.match(new RegExp(`const ${name} = (\\d+);`));
  if (!match) throw new Error(`${name} not found`);
  return Number(match[1]);
}

describe('favicon hash size cap', () => {
  it('uses the same limit in the content script and in the hash helper', () => {
    expect(numberConstant(CONTENT, 'MAX_PASSTHROUGH_FAVICON_LENGTH')).toBe(
      numberConstant(HASH, 'FAVICON_MAX_LENGTH'),
    );
  });
});
