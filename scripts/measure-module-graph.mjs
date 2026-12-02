#!/usr/bin/env node
/* eslint-disable no-console -- CLI report */
// [FORK] I5 measurement harness. Resolves the static ES-module graph reachable from an
// entry file and reports module count and source bytes. This is the number the
// performance audit quotes for "what a suspended tab document loads"; run it before and
// after a decoupling change instead of estimating.
//
// Usage:
//   node scripts/measure-module-graph.mjs [entry] [--json]
// Default entry: src/js/suspended.js

import { readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;

function resolveImport(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null; // bare specifier: not part of src/js
  return resolve(dirname(fromFile), specifier);
}

export function measureModuleGraph(entryFile) {
  const seen = new Map(); // absolute path -> bytes
  const stack = [resolve(entryFile)];

  while (stack.length > 0) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    let source;
    try {
      source = readFileSync(file, 'utf8');
    }
    catch {
      continue;
    }
    seen.set(file, statSync(file).size);

    IMPORT_RE.lastIndex = 0;
    let match;
    while ((match = IMPORT_RE.exec(source)) !== null) {
      const imported = resolveImport(file, match[1]);
      if (imported && !seen.has(imported)) stack.push(imported);
    }
  }

  const modules = [...seen.entries()]
    .map(([file, bytes]) => ({ file: relative(process.cwd(), file).replaceAll('\\', '/'), bytes }))
    .sort((a, b) => b.bytes - a.bytes);

  return {
    entry: relative(process.cwd(), resolve(entryFile)).replaceAll('\\', '/'),
    count: modules.length,
    bytes: modules.reduce((sum, module) => sum + module.bytes, 0),
    modules,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const entry = args.find((arg) => !arg.startsWith('--')) ?? 'src/js/suspended.js';
  const result = measureModuleGraph(entry);

  if (json) {
    console.log(JSON.stringify(result, null, 2));
  }
  else {
    console.log(`entry: ${result.entry}`);
    console.log(`modules: ${result.count}`);
    console.log(`bytes: ${result.bytes} (${(result.bytes / 1024).toFixed(1)} KiB)`);
    console.log('');
    for (const module of result.modules) {
      console.log(`${String(module.bytes).padStart(7)}  ${module.file}`);
    }
  }
}
