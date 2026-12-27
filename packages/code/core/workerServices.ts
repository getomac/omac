// omac — what omac keeps beside the tasks a worker runs (OMAC_WORKER_SERVICES, packages/code/lib/worker.sh), registered on the worker's
// daemon (packages/workers/core/worker.ts): the relay in front of each task's front (packages/code/core/frontRelay.ts), which the
// cockpit frames with its picker, and the browser of each task's agent, seen live in the cockpit (packages/code/core/browserLink.ts).

import { registerTaskService } from '@omac/workers/worker.ts';
import { BrowserLinks } from './browserLink.ts';
import { RELAYS } from './frontRelay.ts';

registerTaskService({ sync: (ports) => RELAYS.sync(ports), close: () => RELAYS.closeAll() });

const browsers = new BrowserLinks(process.env.OMAC_WORKER_STATE ?? '.');
registerTaskService({ sync: (_ports, tasks, core) => browsers.sync(tasks, core), close: () => browsers.close() });
