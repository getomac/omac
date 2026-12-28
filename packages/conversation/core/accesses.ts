// omac — what the accounts connected in omac give an agent (#1915), for its brief (prompts/agent-accesses.md, rendered by
// orchestrator_brief): the services omac acts on for the project (its own credential first, else the common one), each
// with its account, never a secret, and what `propose` does there. Without it, a companion answered « I have no access »
// before trying. The shell calls `node packages/conversation/core/accesses.ts STATE_DIR ROOT`.

import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '@omac/base/db.ts';
import { runAsCommand } from '@omac/base/main.ts';
import { credentialFor, type CredentialType } from './credentials.ts';
import { connectorOf } from './sources.ts';

const SERVICES: [CredentialType, string, string][] = [
  ['google', 'Gmail and Google Calendar', '`propose` mail (a Gmail draft, never sent) and event; the triage reads the mails'],
  ['asana', 'Asana', '`propose` asana (create, update or complete a task)'],
  ['slack', 'Slack', '`propose` slack (a message or a reply)'],
];

// Gmail and the calendar read through Claude's own connectors (#2130), without a Google account of omac's.
function claudeLines(db: DatabaseSync, root: string): string[] {
  const lines: [string, string, string][] = [['gmail', 'Gmail', '`propose` mail (a Gmail draft, never sent); the triage reads the mails'], ['calendar', 'Google Calendar', '`propose` event']];
  return lines.flatMap(([source, service, does]) => {
    const connector = connectorOf(db, root, source);
    if (!connector) return [];
    const account = connector.account ? ` (${connector.account})` : '';
    return [`- ${service}, through your own claude.ai connector${account}${connector.cause !== 'claude_refused' ? `: ${does}` : ': no access any more, the user reconnects it in Settings › Accounts'}`];
  });
}

// One line per service connected for ROOT, or one that says none is.
export function accessLines(db: DatabaseSync, root: string): string {
  const lines = SERVICES.flatMap(([type, service, does]) => {
    const found = credentialFor(db, root, type);
    if (!found && type === 'google') return claudeLines(db, root);
    if (!found) return [];
    const account = found.account ? ` (${found.account})` : '';
    const state = found.status === 'expired' ? ': expired, the user reconnects it in Settings › Accounts' : `: ${does}`;
    return [`- ${service}${account}${state}`];
  });
  return lines.length ? lines.join('\n') : '- none: omac acts on no Gmail, Calendar, Asana nor Slack for this project (the user connects one in Settings › Accounts)';
}

if (runAsCommand(import.meta)) {
  const [stateDir, root = ''] = process.argv.slice(2);
  if (!stateDir) {
    console.error('usage: accesses.ts STATE_DIR [ROOT]');
    process.exitCode = 2;
  } else {
    const db = openDatabase(path.join(stateDir, 'omac.db'));
    try {
      console.log(accessLines(db, root));
    } finally {
      db.close();
    }
  }
}
