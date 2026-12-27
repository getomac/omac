// Whether a task's front answers, and whether a page of the cockpit may show it in a frame: asked by the Browser tab
// (packages/code/web/src/SitePage.tsx) while the front starts, and before it is framed. The server asks, being on the machine that
// runs the front; a browser cannot read why a frame stayed blank.

export type FrontProbe = { reachable: boolean; frameable: boolean };

const PROBE_MS = 4000;

// A front that says DENY or SAMEORIGIN (the cockpit is never its origin), or names in frame-ancestors who may frame it
// without a wildcard, is not shown in a frame.
export function frameable(headers: Headers): boolean {
  const options = (headers.get('x-frame-options') ?? '').trim().toLowerCase();
  if (options === 'deny' || options === 'sameorigin') return false;
  const ancestors = (headers.get('content-security-policy') ?? '')
    .split(';')
    .map((directive) => directive.trim().toLowerCase())
    .find((directive) => directive.startsWith('frame-ancestors'));
  if (!ancestors) return true;
  return ancestors.split(/\s+/).slice(1).includes('*');
}

// A certificate the server does not trust (a front's own self-signed one) still means the front answers.
const untrusted = (error: unknown) => /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(String((error as { cause?: { code?: string } })?.cause?.code ?? ''));

// Whether listeners.tsv (`pid<TAB>port<TAB>command<TAB>cwd`, state_ports) already holds a listener started in the
// checkout at PATH: the task's row takes its port, and its front, from that list, which the `ports` worker reads every
// five minutes. A front that answers while the list lacks it has it read again at once (packages/cockpit/core/api.ts, /api/front).
export function listed(listeners: string, checkout: string): boolean {
  return listeners.split('\n').some((line) => {
    const cwd = line.split('\t')[3];
    return !!cwd && `${cwd}/`.startsWith(`${checkout}/`);
  });
}

export async function probeFront(url: string, fetcher: typeof fetch = fetch): Promise<FrontProbe> {
  try {
    const answer = await fetcher(url, { redirect: 'follow', signal: AbortSignal.timeout(PROBE_MS) });
    await answer.body?.cancel();
    return { reachable: true, frameable: frameable(answer.headers) };
  } catch (error) {
    return untrusted(error) ? { reachable: true, frameable: true } : { reachable: false, frameable: false };
  }
}
