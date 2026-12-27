// omac — a file replaced whole (#1844): its new content written beside it under a name of this process alone, then
// renamed over it, so that a reader sees the old file or the new one, never half of it, and two processes writing the
// same file never write the same temporary one. The one copy every module uses.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// MODE: the file's own when it exists, else 0644, as a plain write leaves it; a caller that keeps a secret asks 0600.
export function writeAtomic(file: string, data: string | Buffer, { mode, mkdir = false }: { mode?: number; mkdir?: boolean } = {}) {
  if (mkdir) fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const wanted = mode ?? modeOf(file) ?? 0o644;
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(temporary, data, { mode: 0o600, flag: 'wx' });
    fs.chmodSync(temporary, wanted);
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

function modeOf(file: string): number | null {
  try {
    return fs.statSync(file).mode & 0o777;
  } catch {
    return null;
  }
}
