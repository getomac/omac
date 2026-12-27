// omac — where a front opens (#1844), the one address the cockpit, the agent's prompt, omac check and the captures all
// use: on the tailnet (SCHEME://HOST:TAILNET-PORT) once tailscale serve serves its port and this machine has a name there,
// else on localhost. The task rows (observe.ts) and the bash (front_url, packages/code/lib/front.sh) both ask it here.
//
// `node frontUrl.ts PORT HOST SERVED`: SERVED as front_served prints it, one "<port> <tailnet port> <scheme>" per line.

import { runAsCommand } from '@omac/base/main.ts';

export type Served = Map<string, { tailnet: string; scheme: string }>;

export const frontUrl = (port: string, urlPath: string, host: string, served: Served): string => {
  const relay = host !== '' ? served.get(port) : undefined;
  return relay ? `${relay.scheme}://${host}:${relay.tailnet}${urlPath}` : `http://localhost:${port}${urlPath}`;
};

// front_served's lines as the map frontUrl reads.
export const servedOf = (lines: string): Served =>
  new Map(lines.split('\n').map((line) => line.trim().split(/\s+/)).filter(([port]) => port).map(([port, tailnet = port, scheme = 'http']) => [port, { tailnet, scheme }]));

if (runAsCommand(import.meta)) {
  const [port = '', host = '', served = ''] = process.argv.slice(2);
  process.stdout.write(frontUrl(port, '', host, servedOf(served)));
}
