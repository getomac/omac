// omac — why an install failed, read from its log on the machine that ran it (#2059, docs/ENVIRONMENTS.md § 10): a private
// registry that refused the packages (401 or 403) by the messages of pnpm, npm, yarn and bun, else nothing more than a failed
// install. Only the registry's host, the status and the package's name come out, never a line of the log: pnpm prints its
// authorization settings after a 401, and a URL may carry a login.
//
//   node packages/code/core/installFailure.ts LOG     prints {reason, registry?, status?, package?} as JSON

import fs from 'node:fs';
import { runAsCommand } from '@omac/base/main.ts';

export type InstallFailure = { reason: 'registry_refused'; registry: string; status: 401 | 403; package?: string } | { reason: 'install_failed' };

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const URL_IN = /https?:\/\/[^\s"'<>\\]+/;
const NAME = /^(@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/i;
const STATUS = /\b(401|403)\b/;
const NPM_CODE = /^npm (?:ERR!|error) code E(401|403)\b/m;
const REFUSED = /ERR_PNPM_FETCH_40[13]|^npm (?:ERR!|error) |Request failed|Invalid authentication|Response Code|\b40[13]\b/;

// The package a registry's URL names: @scope/name or @scope%2fname, after a /download/ (GitHub Packages) or not.
function packageOf(url: URL): string | undefined {
  let parts: string[];
  try {
    parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);
  } catch {
    return undefined;
  }
  if (parts[0] === 'download') parts = parts.slice(1);
  const scope = parts.findIndex((part) => part.startsWith('@'));
  const name = scope >= 0 ? parts.slice(scope, scope + 2).join('/') : parts[0] ?? '';
  return NAME.test(name) && name.length <= 214 ? name : undefined;
}

function refusedAt(line: string, status: string): InstallFailure | null {
  const found = URL_IN.exec(line)?.[0].replace(/[:.,;)]+$/, '');
  if (!found) return null;
  let url: URL;
  try {
    url = new URL(found);
  } catch {
    return null;
  }
  const name = packageOf(url);
  return { reason: 'registry_refused', registry: url.host, status: Number(status) as 401 | 403, ...(name ? { package: name } : {}) };
}

export function installFailure(log: string): InstallFailure {
  const text = log.replace(ANSI, '');
  const code = NPM_CODE.exec(text)?.[1];
  for (const line of text.split('\n')) {
    if (!REFUSED.test(line)) continue;
    const outside = line.replace(URL_IN, ' ');
    const status = STATUS.exec(outside)?.[1] ?? /ERR_PNPM_FETCH_(401|403)/.exec(line)?.[1] ?? (/^npm (?:ERR!|error) /.test(line) ? code : undefined) ?? (/Invalid authentication/.test(line) ? '401' : undefined);
    const refused = status ? refusedAt(line, status) : null;
    if (refused) return refused;
  }
  return { reason: 'install_failed' };
}

if (runAsCommand(import.meta)) {
  let log = '';
  try {
    log = fs.readFileSync(process.argv[2] ?? '', 'utf-8');
  } catch {}
  process.stdout.write(`${JSON.stringify(installFailure(log))}\n`);
}
