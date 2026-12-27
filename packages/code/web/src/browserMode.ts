// What the Browser tab of a task (#2081) decides, apart from its drawing (BrowserTab.tsx): the user is on their own page of
// the site, or follows the agent on its own. Which one shows, what leaves the agent's page, where each address leads on the
// other side, and what the pill says of the agent.
import { openableHere } from '@omac/cockpit/web/model.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import type { BrowserState } from '@omac/code/browserWire.ts';
import { LOCAL, type FrameState } from './browserInput.ts';

export type Mode = 'page' | 'follow';

// The task's site as each side opens it: `url` published by omac, `frame` in the cockpit, both '' without one, and `port`
// on its own machine, where the agent opens it.
export type Site = { url: string; frame: string; port: string };

const parsed = (address: string): URL | null => {
  try {
    return new URL(address);
  } catch {
    return null;
  }
};

// The path of ADDRESS on the task's site, null for another site, another port or no page.
export function pathOn(address: string, site: Site): string | null {
  const page = parsed(address);
  if (!page || !/^https?:$/.test(page.protocol)) return null;
  const here = [site.url, site.frame].some((one) => one && parsed(one)?.origin === page.origin);
  if (!here && !(LOCAL.test(address) && site.port && page.port === site.port)) return null;
  return page.pathname + page.search + page.hash;
}

export const inFrame = (path: string, site: Site): string => (parsed(site.frame)?.origin ?? '') + path;

// An address as the bar says it, the same on both sides for the same page.
export function saidAddress(address: string, site: Site): string {
  const path = pathOn(address, site);
  if (path !== null && site.port) return `localhost:${site.port}${path}`;
  return address.replace(/^https?:\/\//, '');
}

// An address as the user can open it from where they are: the site's by the address omac published, another in https as it
// is, nothing for the rest. LOCALLY: the agent runs on the machine this screen is on.
export function addressHere(address: string, site: Site, { here, locally }: { here: boolean; locally: boolean }): string {
  const path = pathOn(address, site);
  if (path !== null && site.url && openableHere(site.url, here)) return new URL(site.url).origin + path;
  if (LOCAL.test(address)) return locally ? address : '';
  return /^https:/.test(address) ? address : '';
}

// The pages of a task's site to test: the site itself, then the ones its agent named, each once.
export function sitePages(task: Task): string[] {
  const { origin } = new URL(task.front);
  const pageUrl = (page: string) => (/^https?:\/\//.test(page) ? page : origin + (page.startsWith('/') ? '' : '/') + page);
  return [task.front, ...(task.pages ? task.pages.split(',') : []).map(pageUrl)].filter((url, index, all) => all.indexOf(url) === index);
}

// Where the agent is, in a few letters: a path of the site, else the host; '' without a page.
export function agentPlace(address: string, site: Site): string {
  const path = pathOn(address, site);
  if (path !== null) return path.replace(/[?#].*$/, '');
  const page = parsed(address);
  return page && /^https?:$/.test(page.protocol) ? page.host : '';
}

// Without a site there is no page of the user: the agent's is the only one.
export const modeShown = (asked: Mode, { hasSite, hasBrowser }: { hasSite: boolean; hasBrowser: boolean }): Mode =>
  (!hasBrowser ? 'page' : hasSite ? asked : 'follow');

// A click or a scroll over the agent's page brings the user back to theirs: never while they have the hand or wait for it,
// nor over a page nobody hears from.
export const gestureLeaves = (shown: FrameState, hasSite: boolean): boolean => hasSite && !['mine', 'asked', 'cut', 'offline'].includes(shown);

export type Left = { go: string; elsewhere: boolean };

// Where the user's page goes when they leave the agent's by a gesture: to the same address, `go` in the frame, '' when it is
// there already (what they typed stays) or when it is not on their site (`elsewhere`). MINE is their page's address. CLOSED:
// a browser that is closed has kept its address without what follows ?.
export function leftAt(agent: string, mine: string, site: Site, closed = false): Left {
  const path = pathOn(agent, site);
  if (path === null) return { go: '', elsewhere: agentPlace(agent, site) !== '' };
  const at = pathOn(mine, site);
  const same = at !== null && (closed ? at.replace(/[?#].*$/, '') === path.replace(/[?#].*$/, '') : at === path);
  return { go: same ? '' : inFrame(path, site), elsewhere: false };
}

export const AFTER_PRESS_MS = 300;
export const AFTER_WHEEL_MS = 200;

// The gesture that leaves goes to neither page: what covers them stays until it is over, the button released and its click
// passed, the wheel and its inertia at rest. DONE is called once, then.
export class LeavingGesture {
  private pressed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private done: () => void;

  constructor(done: () => void) {
    this.done = done;
  }

  press() {
    this.pressed = true;
    this.stop();
  }

  release() {
    this.pressed = false;
    this.wait(AFTER_PRESS_MS);
  }

  wheel() {
    if (!this.pressed) this.wait(AFTER_WHEEL_MS);
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private wait(ms: number) {
    this.stop();
    this.timer = setTimeout(this.done, ms);
  }
}

// What the pill says of the agent (`says`, with `where` it is) and what a click on it does ('' : nothing to see).
export type Pill = { says: 'none' | 'on' | 'site' | 'calls' | 'asleep' | 'closed' | 'following' | 'last' | 'mine'; where: string; does: 'follow' | 'see' | 'quit' | ''; busy: boolean };

export function pillOf(state: BrowserState | null, { mode, hasSite, stopped = false, calls = false, working = false, mine = false, site }: { mode: Mode; hasSite: boolean; stopped?: boolean; calls?: boolean; working?: boolean; mine?: boolean; site: Site }): Pill {
  const where = state ? agentPlace(state.url, site) : '';
  const closed = state?.live === 'closed';
  const pill = (says: Pill['says'], does: Pill['does'], busy = false): Pill => ({ says, where, does, busy });
  if (!state) return pill('none', '');
  if (mode === 'follow') return mine ? pill('mine', '') : pill(closed ? 'last' : 'following', hasSite ? 'quit' : '');
  if (closed) return pill(state.asleep ? 'asleep' : 'closed', 'see');
  if (calls) return pill('calls', 'follow');
  if (stopped && pathOn(state.url, site) !== null) return pill('site', 'follow');
  return where ? pill('on', 'follow', working && !state.cut) : pill('none', 'follow');
}
