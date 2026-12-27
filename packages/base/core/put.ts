// omac — `node packages/base/core/put.ts DOMAIN STATE_DIR` (#544): the rows of one of the state's tables
// (CANONICAL, and the files of HEADLESS and anomalies, packages/base/core/store.ts) as the bash builds them (tasks, task-facts,
// queue and checkouts are computed by the Core itself: packages/code/core/observe.ts),
// a TSV table on stdin, go into omac.db in one transaction: the one copy, which the bash reads with sqlite3
// (state_rows, packages/code/lib/state.sh). Run by state_put when the rows changed, and by the tests to set a state; it opens
// omac.db itself, so it works whether omac serve runs or not.
// Exit 2 for a domain that is not one, 1 when it failed.

import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from './db.ts';
import { CANONICAL, HEADLESS, applyRows, family, isPutDomain, parseRawTable, type Collect } from './store.ts';
import { runAsCommand } from './main.ts';

// COLLECT: the sequence the rows were collected under (beginCollect) and the projects whose collection was
// incomplete. Returns whether the rows were taken: an older collection than one already applied is refused.
export function put(dir: string, domain: string, text: string, at: number, reason = 'watch', collect: Collect = {}): { stale: boolean } {
  const db = openDatabase(path.join(dir, 'omac.db'));
  try {
    const columns = HEADLESS[family(domain)];
    const table = columns ? columns.join('\t') + '\n' + text : text;
    const header = table.split('\n')[0];
    return { stale: applyRows(db, domain, parseRawTable(table), at, reason, process.env.OMAC_ACTION_ID || null, { ...collect, header }).stale };
  } finally {
    db.close();
  }
}

if (runAsCommand(import.meta)) {
  const [domain, dir] = process.argv.slice(2);
  if (!domain || !isPutDomain(domain) || !dir) {
    console.error(`usage: put.ts ${[...CANONICAL, ...Object.keys(HEADLESS).filter((name) => name !== 'next'), 'next-LABEL', 'anomalies'].join('|')} STATE_DIR < ROWS.tsv`);
    process.exitCode = 2;
  } else {
    put(dir, domain, fs.readFileSync(0, 'utf-8'), Date.now() / 1000);
  }
}
