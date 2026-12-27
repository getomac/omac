// omac — what a tool card may show of an agent's tool call (#1058): its arguments and the start and end of its
// result, bounded, and never a secret. Masked: the values of the worktree's .env files, the known token shapes
// (the ones of packages/code/lib/anomaly.sh's redact_secrets), NAME=value and "name": "value" for a name that says secret, the
// value of a --secret-like flag, and the whole result of a command or file naming an .env file.

import fs from 'node:fs';
import path from 'node:path';

export const MASK = '••••';
const MIN_SECRET_LENGTH = 8;
const ENV_FILE = /^\.env(\.[A-Za-z0-9_-]+)?$/;
const ENV_TEMPLATE = /\.(example|sample|dist|template)$/;
const ENV_NAMED = /(?:^|[\s/'"=])(\.env(?:\.[A-Za-z0-9_-]+)*)(?=$|[\s'"`;|&)])/g;
const SECRET_WORD = '(?:api[_-]?key|key|token|secret|pass(?:w(?:o?r)?d)?)';
const TOKENS = [/github_pat_[A-Za-z0-9_]+/g, /sk-(?:ant-)?[A-Za-z0-9_-]{16,}/g, /(?:A3T[A-Z0-9]|AKIA|ASIA)[A-Z0-9]{16}/g, /gh[pousr]_[A-Za-z0-9]+/g];
const BEARER = /Bearer +[^\s"\\,]+/g;
const JSON_NAMED = new RegExp(`("[^"]*${SECRET_WORD}[^"]*"\\s*:\\s*)"[^"]*"`, 'gi');
const FLAG_NAMED = new RegExp(`(--?[A-Za-z-]*${SECRET_WORD}[A-Za-z-]*)(\\s+|=)[^-\\s"\\\\][^\\s"\\\\]*`, 'gi');
const ENV_NAMED_VALUE = new RegExp(`(^|[^A-Za-z0-9_])([A-Za-z0-9_.-]*${SECRET_WORD}[A-Za-z0-9_.-]*)=[^\\s"\\\\,&]+`, 'gi');

function unquoted(value: string) {
  const trimmed = value.trim();
  const quote = trimmed[0];
  if ((quote === '"' || quote === "'") && trimmed.endsWith(quote) && trimmed.length > 1) return trimmed.slice(1, -1);
  return trimmed.replace(/\s+#.*$/, '');
}

// The values of the .env files at the top of a folder (not the templates), long enough to be a secret.
export function envValues(root: string): string[] {
  const values = new Set<string>();
  let names: string[] = [];
  try {
    names = fs.readdirSync(root).filter((name) => ENV_FILE.test(name) && !ENV_TEMPLATE.test(name));
  } catch {}
  for (const name of names) {
    let text = '';
    try {
      text = fs.readFileSync(path.join(root, name), 'utf8');
    } catch {}
    for (const line of text.split('\n')) {
      const found = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=(.*)$/.exec(line);
      const value = found ? unquoted(found[1]) : '';
      if (value.length >= MIN_SECRET_LENGTH) values.add(value);
    }
  }
  return [...values].sort((a, b) => b.length - a.length);
}

export function maskSecrets(text: string, values: string[] = []): string {
  let masked = text;
  for (const value of values) if (masked.includes(value)) masked = masked.split(value).join(MASK);
  for (const token of TOKENS) masked = masked.replace(token, MASK);
  return masked
    .replace(JSON_NAMED, `$1"${MASK}"`)
    .replace(FLAG_NAMED, `$1$2${MASK}`)
    .replace(ENV_NAMED_VALUE, `$1$2=${MASK}`)
    .replace(BEARER, `Bearer ${MASK}`);
}

// A command or file that names an .env file: what it printed is never shown.
export const namesEnvFile = (detail: string) => [...detail.matchAll(ENV_NAMED)].some((found) => !ENV_TEMPLATE.test(found[1]));

const ARGS_STRING = 600;
const ARGS_TOTAL = 4000;
const RESULT_HEAD = 800;
const RESULT_TAIL = 1600;
const RESULT_PRECUT = 4000;

function bounded(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > ARGS_STRING ? `${value.slice(0, ARGS_STRING)}…` : value;
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 40).map((each) => bounded(each, depth + 1));
  return Object.fromEntries(Object.entries(value).slice(0, 40).map(([key, each]) => [key, bounded(each, depth + 1)]));
}

// A tool call's arguments as one bounded, masked text: its JSON when it has one, else its text.
export function argsText(input: unknown, values: string[]): string {
  let args = input;
  if (typeof input === 'string') {
    try {
      args = JSON.parse(input);
    } catch {}
  }
  if (args === undefined || args === null || args === '') return '';
  const text = typeof args === 'string' ? args : JSON.stringify(bounded(args));
  const cut = text.length > ARGS_TOTAL ? `${text.slice(0, ARGS_TOTAL)}…` : text;
  return maskSecrets(cut, values);
}

// The start and the end of a result, masked before they are cut so that no cut leaves a piece of a secret.
export function resultExcerpt(output: string, values: string[]): string {
  const short = output.length > RESULT_PRECUT * 2 ? `${output.slice(0, RESULT_PRECUT)}\n[…]\n${output.slice(-RESULT_PRECUT)}` : output;
  const masked = maskSecrets(short, values).trim();
  if (masked.length <= RESULT_HEAD + RESULT_TAIL) return masked;
  return `${masked.slice(0, RESULT_HEAD)}\n[…]\n${masked.slice(-RESULT_TAIL)}`;
}
