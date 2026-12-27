// omac — a lasting memory saturation of the agents told to the user (#1870): each minute, the agents' pressure of this
// server (read by the Core itself, no shell) and of each worker (its load, `omac worker load`) judged per machine
// (packages/agents/core/agentsPressure.ts); once per episode, an important message of the inbox on the heaviest session's
// task, where its Stop is, and a notification.

import { Cron } from 'croner';
import { readPressure, saturationPass, type Episode, type MachineReading, type PressureReading } from '@omac/agents/agentsPressure.ts';
import { postMessage } from '@omac/conversation/inbox.ts';
import { STATE, db, now, omac } from '@omac/base/state.ts';
import { leaseFor, workerList } from '@omac/workers/workers.ts';

const EPISODES = new Map<string, Episode>();

function readings(): MachineReading[] {
  const here: MachineReading = { machine: '', reading: readPressure(STATE) };
  const workers = workerList(db(), now()).filter((worker) => worker.online)
    .map((worker) => ({ machine: worker.name, reading: ((worker.inventory.load as { pressure?: PressureReading } | undefined)?.pressure) ?? null }));
  return [here, ...workers];
}

export function startSaturationWatch(): Cron {
  return new Cron('30 * * * * *', { protect: true, unref: true }, () => {
    try {
      const pathOf = (machine: string, session: string, path: string) => (machine ? leaseFor(db(), 'agent-stop', [session])?.path ?? '' : path);
      for (const one of saturationPass(EPISODES, readings(), now(), pathOf)) {
        postMessage(db(), { authorKind: 'omac', author: 'omac', path: one.path, title: one.title, body: one.body, important: true }, now(), STATE);
        void omac(['notify', 'OMAC', one.title, '', 'blocked'], { timeout: 30 }).catch(() => undefined);
      }
    } catch (error) {
      console.error(`omac serve: memory saturation: ${error}`);
    }
  });
}
