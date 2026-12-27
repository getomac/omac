// omac — `node tests/seed.ts STATE_DIR`: a test's state written by hand, as the files the bash used to read (tasks.tsv,
// loop.tsv, stack-held…), put into the state dir's omac.db (packages/base/core/put.ts) in one node, then removed: omac.db is the one
// copy of the state (#1378). The tests' tool only: omac itself never reads such a file.

import fs from 'node:fs';
import path from 'node:path';
import { put } from '@omac/base/put.ts';
import { CANONICAL, HEADLESS } from '@omac/base/store.ts';

const domainOf = (name: string): string | null => {
  if (name.endsWith('.tsv')) {
    const domain = name.slice(0, -4);
    return [...CANONICAL, 'anomalies'].includes(domain) || /^next-[A-Za-z0-9_]+$/.test(domain) ? domain : null;
  }
  return name in HEADLESS && name !== 'next' ? name : null;
};

export function seed(dir: string): string[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
  const seeded: string[] = [];
  for (const name of names) {
    const domain = domainOf(name);
    const file = path.join(dir, name);
    if (!domain || !fs.statSync(file).isFile()) continue;
    put(dir, domain, fs.readFileSync(file, 'utf-8'), Date.now() / 1000, 'import');
    fs.rmSync(file);
    seeded.push(domain);
  }
  return seeded;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === import.meta.filename) {
  if (!process.argv[2]) {
    console.error('usage: seed.ts STATE_DIR');
    process.exitCode = 2;
  } else {
    seed(process.argv[2]);
  }
}
