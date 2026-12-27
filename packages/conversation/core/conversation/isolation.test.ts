import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FOLDERS = [HERE, path.join(HERE, '..', '..', '..', 'cockpit', 'web', 'src', 'conversation')];
const SOURCE = /\.(ts|tsx|css)$/;
const IMPORT = /^\s*(?:(?:import|export)\b[^;'"]*?\bfrom\s*|import\s*)['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|@import\s+['"]([^'"]+)['"]/gm;

const sources = (folder: string): string[] =>
  fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(path.join(folder, entry.name)) : SOURCE.test(entry.name) ? [path.join(folder, entry.name)] : []);

// The conversation modules are made to be copied into another app: nothing they import may come from the rest of OMAC.
test('core/conversation/ and packages/cockpit/web/src/conversation/ import nothing outside their folder but node: and react', () => {
  const outside: string[] = [];
  for (const folder of FOLDERS) {
    for (const file of sources(folder)) {
      for (const match of fs.readFileSync(file, 'utf8').matchAll(IMPORT)) {
        const target = match[1] ?? match[2] ?? match[3];
        if (target.startsWith('node:') || target === 'react') continue;
        if (target.startsWith('.') && !path.relative(folder, path.resolve(path.dirname(file), target)).startsWith('..')) continue;
        outside.push(`${path.relative(path.join(HERE, '..', '..', '..', '..'), file)}: ${target}`);
      }
    }
  }
  assert.deepEqual(outside, []);
});
