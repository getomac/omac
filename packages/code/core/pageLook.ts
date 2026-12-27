// omac — what a page shows once its scripts ran (#2059, docs/ENVIRONMENTS.md § 10), from the DOM headless Chrome dumped: a page
// that answers 200 may still be Vite's build error or show nothing at all. Pure, beside its command:
//
//   node packages/code/core/pageLook.ts DOM_FILE     prints ok, empty or broken

import fs from 'node:fs';
import { runAsCommand } from '@omac/base/main.ts';

export type PageLook = 'ok' | 'empty' | 'broken';

const SHOWN = /<(img|svg|canvas|video|iframe|input|button|picture|object|embed)\b/i;

export function pageLook(html: string): PageLook {
  if (/<vite-error-overlay\b/i.test(html)) return 'broken';
  const body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|head)\b[\s\S]*?<\/\1\s*>/gi, '');
  if (SHOWN.test(body)) return 'ok';
  return body.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim() ? 'ok' : 'empty';
}

if (runAsCommand(import.meta)) {
  let html = '';
  try {
    html = fs.readFileSync(process.argv[2] ?? '', 'utf-8');
  } catch {}
  process.stdout.write(`${pageLook(html)}\n`);
}
