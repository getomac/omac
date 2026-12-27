// Previews: the HTML files a task's branch adds or changes, shown in the cockpit with the images
// and styles they link served from the worktree. A frame cannot send the device's token, so each
// task has a key (an HMAC of its path under a secret drawn when the server starts) in the URL:
// it opens the files of that one worktree, read only, and ends with the server.
import { createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SECRET = randomBytes(32);

export const previewKey = (task: string): string => createHmac('sha256', SECRET).update(task).digest('hex').slice(0, 32);

const PAGE = /\.html?$/i;

export function previewList(output: string): string[] {
  const files = new Set<string>();
  for (const line of output.split('\n')) {
    const file = line.trim().replace(/^\.\//, '');
    if (!file || file.startsWith('/') || file.split('/').includes('..') || !PAGE.test(file)) continue;
    files.add(file);
  }
  const isIndex = (file: string) => path.basename(file).toLowerCase() === 'index.html';
  return [...files].sort((a, b) => Number(isIndex(b)) - Number(isIndex(a)) || (a < b ? -1 : a > b ? 1 : 0));
}

export const PREVIEW_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
};

export type PreviewFile = { body: Buffer; kind: string } | 'forbidden' | 'missing';

export function previewFile(worktree: string, relative: string): PreviewFile {
  let decoded: string;
  try {
    decoded = decodeURIComponent(relative);
  } catch {
    return 'forbidden';
  }
  const parts = decoded.split('/');
  if (!decoded || decoded.startsWith('/') || decoded.includes('\0') || decoded.includes('\\')) return 'forbidden';
  if (parts.some((part) => part === '..' || part === '.' || part === '' || part.startsWith('.'))) return 'forbidden';
  const kind = PREVIEW_TYPES[path.extname(decoded).toLowerCase()];
  if (!kind) return 'forbidden';
  try {
    const base = fs.realpathSync(worktree);
    const wanted = path.join(base, ...parts);
    if (!fs.existsSync(wanted)) return 'missing';
    if (fs.realpathSync(wanted) !== wanted || !fs.statSync(wanted).isFile()) return 'forbidden';
    return { body: fs.readFileSync(wanted), kind };
  } catch {
    return 'missing';
  }
}

export const previewPolicy = (): string =>
  "sandbox; default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; media-src 'self' data:; form-action 'none'; base-uri 'none'";
