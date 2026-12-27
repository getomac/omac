// omac — the minute sampler of the consumption history (#1033): the Core itself reads the machine
// (packages/base/core/healthRoute.ts, no shell process), writes the sample to omac.db and, on the hour, sums up the
// old ones and purges (packages/base/core/healthHistory.ts). A reading that fails skips that minute, never the server.

import { Cron } from 'croner';
import { historyOf, purge, recordSample, rollup, sampleOf, type History } from './healthHistory.ts';
import { currentHealth } from './healthRoute.ts';
import { db, omac } from './state.ts';

export async function sampleNow(at = Date.now() / 1000) {
  const sample = sampleOf(await currentHealth(), at);
  recordSample(db(), sample);
  if (Math.floor(at / 60) % 60 === 0) {
    rollup(db(), at);
    purge(db(), at);
  }
}

export function startHealthHistory(): Cron {
  return new Cron('0 * * * * *', { protect: true, unref: true }, () => {
    sampleNow().catch((error) => console.error(`omac serve: health history: ${error}`));
  });
}

// This server's limit of agents (OMAC_MAX_AGENTS, #1203), 0 for none, read from config.sh each time.
export async function maxAgents(): Promise<number> {
  const { code, out } = await omac(['config', 'list', 'OMAC_MAX_AGENTS'], { timeout: 30, data: true });
  const value = code === 0 ? Number(out.split('\n').map((line) => line.split('\t'))[0]?.[1]) : 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export async function currentHistory(): Promise<History> {
  return historyOf(db(), Date.now() / 1000, await maxAgents());
}
