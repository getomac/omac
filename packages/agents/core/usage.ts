// omac — the usage of the AI subscriptions, as `omac usage` reads them: kept in
// omac.db, read again every minute and when the page asks for a refresh, and
// published when it changed. The collectors' files stay what the bash reads.

import { BUS } from '@omac/base/bus.ts';
import { transaction } from '@omac/base/db.ts';
import { db, now, usage } from '@omac/base/state.ts';

const EVERY_MS = 60000;

type Usage = { agents: Record<string, any>[]; collector: boolean; audit: Record<string, any>[]; error?: string };

function stored(): Usage | null {
  const status = db().prepare('SELECT collector, error, audit FROM usage_status').get() as { collector: number; error: string; audit: string } | undefined;
  if (!status) return null;
  const rows = db().prepare('SELECT record FROM usage_agents ORDER BY position').all() as { record: string }[];
  const answer: Usage = { agents: rows.map((row) => JSON.parse(row.record)), collector: Boolean(status.collector), audit: JSON.parse(status.audit) };
  if (status.error) answer.error = status.error;
  return answer;
}

function store(answer: Usage) {
  const insert = db().prepare('INSERT OR REPLACE INTO usage_agents (id, position, record) VALUES (?, ?, ?)');
  transaction(db(), () => {
    db().exec('DELETE FROM usage_agents');
    answer.agents.forEach((agent, position) => insert.run(String(agent.id), position, JSON.stringify(agent)));
    db().prepare('INSERT OR REPLACE INTO usage_status (only_row, collector, error, audit, read_at) VALUES (1, ?, ?, ?, ?)').run(answer.collector ? 1 : 0, answer.error ?? '', JSON.stringify(answer.audit), now());
  });
}

class UsageCache {
  private reading: Promise<Usage> | null = null;

  async current(): Promise<Usage> {
    return stored() ?? (await this.refresh());
  }

  refresh(collect = false): Promise<Usage> {
    if (this.reading && !collect) return this.reading;
    const run = (this.reading ?? Promise.resolve()).catch(() => {}).then(() => this.read(collect));
    this.reading = run;
    const settled = () => {
      if (this.reading === run) this.reading = null;
    };
    run.then(settled, settled);
    return run;
  }

  private async read(collect: boolean): Promise<Usage> {
    const before = JSON.stringify(stored());
    const read = await (collect ? usage('--refresh') : usage());
    const answer: Usage = { agents: Array.isArray(read.agents) ? read.agents : [], collector: Boolean(read.collector), audit: Array.isArray(read.audit) ? read.audit : [] };
    if (read.error) answer.error = String(read.error);
    store(answer);
    if (JSON.stringify(stored()) !== before) BUS.publish({ event: 'usage', data: answer });
    return answer;
  }

  start() {
    this.refresh().catch((error) => console.error(`omac serve: ${error}`));
    setInterval(() => this.refresh().catch((error) => console.error(`omac serve: ${error}`)), EVERY_MS).unref();
  }
}

export const USAGE = new UsageCache();
