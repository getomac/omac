// omac — whether a Core script runs as the command (`node core/x.ts`, maybe through a symlink)
// rather than imported: import.meta.main only exists from Node 24.2 (#602).

import fs from 'node:fs';

export function runAsCommand(meta: ImportMeta): boolean {
  try {
    return meta.filename === fs.realpathSync(process.argv[1] ?? '');
  } catch {
    return false;
  }
}
