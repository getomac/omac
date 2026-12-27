// omac — the link to test a task comes from omac, not from its agent (#1808). An agent that gives an address of this
// machine or of the tailnet (localhost, 127.0.0.1, *.ts.net) in its report gets it replaced by the task's Front, the
// one address omac publishes, when its port is the task's (or the tailnet's, port + 10000); else it is marked as not
// published by omac. A task without a declared front says so, with `omac env detect` to propose one, instead of a link.
// `omac report` (packages/code/lib/proof.sh) runs it on the machine of the task, before report.json is written: the
// card, the push, the commit and the PR all read the same summary.

import fs from 'node:fs';
import { runAsCommand } from '@omac/base/main.ts';

export const TAILNET_OFFSET = 10000;

export type TestFacts = {
  // The task's Front as omac publishes it ('' when it has none yet).
  front: string;
  // The task's front port ('' when it has none).
  port: string;
  // Whether the task's project declares a front (a dev command, an .omac.yml).
  declared: boolean;
  // The pages the report names.
  pages?: string[];
};

export type TestLink = { url: string } | { reason: 'unpublished' | 'undeclared' };

export type TestWords = { unpublished: string; undeclared: string };

const ADDRESS = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|(?:[a-z0-9-]+\.)+ts\.net)(?::(\d{1,5}))?(?:[/?#][^\s<>()[\]"'`]*)?/gi;
const TRAILING = /[.,;:!?]+$/;

const defaultPort = (url: string) => (url.startsWith('https') ? '443' : '80');

function origin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

// The ports an address of the task may use: its own, the tailnet's, and the published Front's.
function taskPorts({ front, port }: TestFacts): Set<string> {
  const ports = new Set<string>();
  if (/^[0-9]+$/.test(port)) ports.add(port).add(String(Number(port) + TAILNET_OFFSET));
  if (front) {
    try {
      const parsed = new URL(front);
      ports.add(parsed.port || defaultPort(front));
    } catch {}
  }
  return ports;
}

// SUMMARY with its addresses as omac publishes them, and the link to test it: the Front (the first address replaced,
// else the Front itself) when the summary gives an address or pages, why there is none otherwise.
export function testLinks(summary: string, facts: TestFacts, words: TestWords): { summary: string; test?: TestLink } {
  const ports = taskPorts(facts);
  const published = origin(facts.front);
  let found = false;
  let first = '';
  const rewritten = summary.replace(ADDRESS, (match: string, port: string | undefined) => {
    found = true;
    const tail = TRAILING.exec(match)?.[0] ?? '';
    const url = tail ? match.slice(0, -tail.length) : match;
    const own = ports.has(port ?? defaultPort(url));
    if (facts.declared && published && own) {
      const rest = url.replace(/^https?:\/\/[^/?#]+/i, '');
      const replaced = rest === '' || rest === '/' ? facts.front : published + rest;
      first ||= replaced;
      return replaced + tail;
    }
    return `${url} (${words.unpublished})${tail}`;
  });
  const shows = found || (facts.pages ?? []).length > 0;
  if (!shows) return { summary };
  if (!facts.declared) return { summary: `${rewritten}\n${words.undeclared}`, test: { reason: 'undeclared' } };
  return { summary: rewritten, test: first || published ? { url: first || facts.front } : { reason: 'unpublished' } };
}

// node packages/code/core/testLink.ts FRONT PORT DECLARED(0|1) UNPUBLISHED UNDECLARED [PAGES…] < SUMMARY: {"summary", "test"?}
// as JSON, the words in the user's language (omac_text report.test_unpublished, report.test_undeclared).
if (runAsCommand(import.meta)) {
  const [front = '', port = '', declared = '1', unpublished = '', undeclared = '', ...pages] = process.argv.slice(2);
  const facts = { front, port, declared: declared !== '0', pages };
  process.stdout.write(`${JSON.stringify(testLinks(fs.readFileSync(0, 'utf-8'), facts, { unpublished, undeclared }))}\n`);
}
