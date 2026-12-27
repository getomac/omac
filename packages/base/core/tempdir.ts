import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const made = new Set<string>();

process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

export function tempDir(prefix: string, root: string = os.tmpdir()): string {
  const dir = fs.mkdtempSync(path.join(root, prefix));
  made.add(dir);
  return dir;
}
