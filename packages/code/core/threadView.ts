// omac — a companion's chat when its threads run apart (#1801): its main conversation and, after it, each thread's fork,
// read as one conversation in time order (mergeThreads), and its threads as the cockpit draws them (threadExchanges): each
// fork is one thread, whatever its messages say (a reply needs no quote to stay in it, a notice it got never leaves it).
// Each task shows in one thread alone, the one its news go to (taskSeats, #2073). Pure: the transcripts are read by routes.ts
// and threadsPass.ts.

import { RETURN_FROM, agentOfItem, givenChip, launchedOf, sameThing, threadState, type Agent, type Exchange, type Launched, type Lookup, type ThreadState } from './launched.ts';
import { atWork, threadStanding, threadSuggested, type CompanionThread, type ForkNow, type Suggestion } from './companionThreads.ts';
import { piloted, type Pilots } from './pilotRule.ts';
import type { TaskLaunch } from './taskPilots.ts';

type Message = Record<string, any>;
// A thread and its fork's messages as read from its transcript (those before the fork included: Claude copies them).
export type Fork = { thread: CompanionThread; messages: Message[] };
// A task given to THREAD by hand (#2040, taskPilots.ts), '' to none: by its key, with its title and when.
export type Given = { task: string; title: string; thread: string; at: number };
// A thread of the cockpit: its fork's thread id and, beside its exchange, what its fork does (opening, live, closing,
// resting, closed: companionThreads.ts; closing only while its turn runs), whether it works now (atWork), what the cockpit
// shows of it (SHOWS, threadShows), whether you can close it and whether it is out of the list, closed by hand (threadStanding);
// NAME the one you gave it, if any, TITLE its first line. PASSED (of any thread): the tasks it launched that another drives
// now (#2040), for their cards where it launched them.
type Passed = { passed?: Agent[] };
// When a thread was BORN and its PLACE in your order, 0 the first (threadOrder.ts, #2073).
export type ThreadPlace = { born: number; place: number };
// One of the main conversation: what closes it (mainStanding), absent from a chat that is no companion's.
export type MainExchange = Exchange & Passed & { closable?: boolean; archived?: boolean };
export type ThreadExchange = Exchange & Passed & Partial<ThreadPlace> & { thread: string; title: string; fork: CompanionThread['state']; working: boolean; shows: ThreadShown[]; closable: boolean; archived: boolean; name?: string; suggestion?: string };
// What a thread shows of where it stands: its exchange's state, or its fork's (opening, closing, resting, closed, rested: at
// rest by itself, you can still close it).
export type ThreadShown = ThreadState | 'opening' | 'closing' | 'resting' | 'closed' | 'rested';

// A message older than its fork by more than this is a copy of the main conversation, not the thread's.
const FORK_SLACK_SECONDS = 5;

// The fork's own messages: written after it began, and none the main conversation already has (Claude may copy them).
export function forkOwn(fork: Fork, mainIds: Set<string>): Message[] {
  const since = fork.thread.created_at - FORK_SLACK_SECONDS;
  return fork.messages.filter((message) => !mainIds.has(String(message.id)) && (typeof message.time !== 'number' || message.time >= since));
}

// The main conversation's messages of MERGED (mergeThreads'): those no fork wrote after it began.
export function mainOf(merged: Message[], forks: Fork[]): Message[] {
  const theirs = new Set(forks.flatMap((fork) => forkOwn(fork, new Set()).map((message) => String(message.id))));
  return merged.filter((message) => !theirs.has(String(message.id)));
}

// MAIN and each fork's own messages as one conversation, by time: a message without a time stays after the one before it.
// Each message of a fork says its THREAD (#1992): the chat tells what a thread wrote from what the others and the main
// conversation did.
export function mergeThreads(main: Message[], forks: Fork[]): Message[] {
  const mainIds = new Set(main.map((message) => String(message.id)));
  const own = forks.map((fork) => forkOwn(fork, mainIds).map((message): Message => ({ ...message, thread: fork.thread.id }))).filter((messages) => messages.length);
  if (!own.length) return main;
  const runs = [main, ...own];
  const at = runs.map(() => 0);
  const merged: Message[] = [];
  const timeOf = (run: number) => {
    let index = at[run];
    while (index < runs[run].length && typeof runs[run][index].time !== 'number') index++;
    return index < runs[run].length ? runs[run][index].time as number : Infinity;
  };
  while (runs.some((run, index) => at[index] < run.length)) {
    let next = -1;
    let best = Infinity;
    runs.forEach((run, index) => {
      if (at[index] >= run.length) return;
      const time = typeof run[at[index]].time === 'number' ? run[at[index]].time : timeOf(index);
      if (next < 0 || time < best) {
        next = index;
        best = time;
      }
    });
    merged.push(runs[next][at[next]]);
    at[next] += 1;
  }
  return merged;
}

// The runs of IDS (in any order) as spans of the merged conversation ORDER: first and last id of each run of neighbours.
function spansIn(ids: Set<string>, order: Message[]): [string, string][] {
  const spans: [string, string][] = [];
  let open: [string, string] | null = null;
  for (const message of order) {
    const id = String(message.id);
    if (ids.has(id)) {
      if (open) open[1] = id;
      else spans.push((open = [id, id]));
    } else open = null;
  }
  return spans;
}

// A notice in a fork stays in its thread: read as one of its messages, not as omac's (launchedOf would leave it, and the
// companion's turn on it, out of every thread). A companion's answer (« From the companion of … ») keeps its role: it
// is the return of the agent the thread told. The line of the task that opened the thread (OPENS, #2040) opens it as a message
// of yours does.
const inThread = (messages: Message[]) => messages.map((message) => (message.opens ? { ...message, role: 'user' } : message.role === 'omac' && !RETURN_FROM.test(String(message.text ?? '')) ? { ...message, role: 'notice' } : message));

// One thread of a fork's own messages: every exchange launchedOf finds in it joined into the first, under its first
// message of the user.
function forkExchange(own: Message[], lookup: Lookup): { head: string; exchange: Exchange } | null {
  const found = launchedOf(inThread(own), lookup);
  const heads = Object.keys(found);
  if (!heads.length) return null;
  const head = heads[0];
  const exchange: Exchange = { ...found[head], items: [], agents: [], spans: [], replies: 0, waits: false, last: null };
  for (const key of heads) {
    const one = found[key];
    for (const item of one.items) {
      const known = exchange.items.findIndex((other) => other.key === item.key);
      if (known >= 0) exchange.items[known] = sameThing(exchange.items[known], item);
      else exchange.items.push(item);
    }
    for (const agent of one.agents) {
      const known = exchange.agents.findIndex((other) => other.key === agent.key);
      if (known >= 0) exchange.agents[known] = agent;
      else exchange.agents.push(agent);
    }
    exchange.replies += one.replies + (key === head ? 0 : 1);
    exchange.waits ||= one.waits;
    exchange.last = Math.max(exchange.last ?? 0, one.last ?? 0) || null;
    if (one.line) exchange.line = one.line;
  }
  return { head, exchange };
}

// A launch as kept (taskPilots.ts), or read in a conversation: THREAD '' for the companion's main conversation.
export type Launch = Pick<TaskLaunch, 'task' | 'thread' | 'at'>;

// The tasks launched in MAIN and in each of FORKS, as their messages still say it (a long conversation is read without its
// first ones: launchesRead keeps them).
export function launchesIn(main: Message[], forks: Fork[], lookup: Lookup): Launch[] {
  const mainIds = new Set(main.map((message) => String(message.id)));
  const of = (items: Launched[], thread: string) => items.flatMap((item) => (item.kind === 'task' && item.task && item.at !== null ? [{ task: item.task, thread, at: item.at }] : []));
  return [
    ...of(Object.values(launchedOf(main, lookup)).flatMap((exchange) => exchange.items), ''),
    ...forks.flatMap((fork) => of(forkExchange(forkOwn(fork, mainIds), lookup)?.exchange.items ?? [], fork.thread.id)),
  ];
}

// The one thread of each task (#2073), by its seat (a fork's thread id, else the id of the message that opened it): the one
// you gave it to, else the one it was launched in as kept, else the first that says it launched it.
type Seated = { seat: string; apart: boolean; exchange: Exchange };
function taskSeats(threads: Seated[], launches: Launch[], given: Given[]): Pilots {
  const kept = new Map(launches.map((one) => [one.task, one.thread]));
  const first = new Map<string, number>();
  const seats: Pilots = {};
  for (const { seat, apart, exchange } of threads) {
    for (const { kind, task, at } of exchange.items) {
      if (kind !== 'task' || !task || (kept.has(task) && (kept.get(task) || apart)) || (first.has(task) && (at ?? 0) >= first.get(task)!)) continue;
      first.set(task, at ?? 0);
      seats[task] = seat;
    }
  }
  for (const [task, thread] of kept) if (thread || seats[task] === undefined) seats[task] = thread;
  for (const { task, thread } of given) seats[task] = thread;
  return seats;
}

// EXCHANGE with the tasks of its SEAT, its agents with them, in the order they were launched: the same when it holds those
// it says it launched. TASKOF: one its messages do not say.
function driving(exchange: Exchange, seat: string, seats: Pilots, taskOf: (task: string) => Launched | null, lookup: Lookup): Exchange & Passed {
  const held = piloted(seat, exchange.items, seats, taskOf);
  if (held === exchange.items) return exchange;
  const items = [...held].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  const gone = new Set(exchange.items.filter((item) => !items.includes(item)).map((item) => item.key));
  const come = items.filter((item) => !exchange.items.includes(item)).flatMap((item) => agentOfItem(item, lookup) ?? []);
  const passed = exchange.agents.filter((agent) => gone.has(agent.key));
  const agents = [...exchange.agents.filter((agent) => !gone.has(agent.key)), ...come];
  return { ...exchange, items, agents, waits: items.some((item) => item.waits), ...(passed.length ? { passed } : {}) };
}

// Where a thread's fork stands, for the cockpit: closed with a message waiting, it opens again; closed by hand, it waits for
// its turn to end while BUSY, else it already rests (its rest message is what waits for it then, never yours).
function forkShown(thread: CompanionThread, busy: boolean, queued: Set<string>): CompanionThread['state'] {
  if (thread.state === 'closed' && queued.has(thread.id)) return 'opening';
  if (thread.state === 'closing' && !busy) return 'resting';
  return thread.state;
}

// Whether something in a thread waits on you: a card, a question, an agent that failed since your last message in it.
function waitsOnYou(exchange: Exchange, own: Message[]): boolean {
  const said = Math.max(0, ...own.filter((message) => message.role === 'user' && typeof message.time === 'number').map((message) => message.time as number));
  return exchange.waits || exchange.agents.some((agent) => agent.state === 'waiting' || (agent.state === 'failed' && (agent.ended === null || agent.ended >= said)));
}

// The threads of a companion's main conversation: those CLOSED by hand (threadPlaces.ts), and whether it is BUSY in it.
export type MainNow = { closed: Map<string, number>; busy: boolean };
// The rule of threadStanding (companionThreads.ts) for one of them, ENDED when you closed it: out of the list until something
// waits on you, you write in it or the companion says something new in it (OWN, its messages). It has no session to stop,
// so it cannot be closed while something works or waits in it (HELD: the companion answers it now); a failure you saw does
// not hold it.
function mainStanding(exchange: Exchange, own: Message[], ended: number | undefined, held: boolean): { closable: boolean; archived: boolean } {
  const asks = exchange.waits || exchange.agents.some((agent) => agent.state === 'waiting');
  const since = (time: unknown) => typeof time === 'number' && ended !== undefined && time > ended;
  const news = own.some((message) => (message.role === 'user' || (message.role === 'agent' && !!String(message.text ?? '').trim())) && since(message.time))
    || exchange.agents.some((agent) => agent.state === 'failed' && since(agent.ended ?? agent.at));
  const archived = ended !== undefined && !asks && !news;
  return { archived, closable: !archived && !asks && !held && !exchange.agents.some((agent) => agent.state === 'working') };
}

// What a thread shows of where it stands, in order: the work under way first, then what waits on you, both when it does
// both (a card asked in the middle of its turn, #1992). Closing by hand comes before all: you just asked it.
function threadShows(state: ThreadState, fork: CompanionThread['state'], working: boolean, closable: boolean): ThreadShown[] {
  if (fork === 'closing' || fork === 'resting') return [fork];
  const asks: ThreadShown[] = state === 'failed' || state === 'waits' ? [state] : [];
  if (state === 'live') return ['live'];
  if (fork === 'opening') return ['opening', ...asks];
  if (working) return ['live', ...asks];
  if (asks.length) return asks;
  if (fork === 'closed') return [closable ? 'rested' : 'closed'];
  return [state];
}

// The threads of a companion whose threads run apart, by the id of the message that opened each, for MERGED (mergeThreads'
// conversation): those of its main conversation (before its threads ran apart, as launchedOf finds them), then one per
// fork with what it launched, its spans in MERGED, its state and its fork's. NOW(thread): what its fork does, null when it
// does not run; QUEUED: the threads a message waits for, whose fork closed is opening again; APART: whether the project's
// threads run apart now, else none can be closed by hand; GIVEN: the tasks you gave a thread; LAUNCHES: where the others were
// launched, as kept (taskSeats); MAINNOW: what closes those of the main conversation, null for a chat that is no companion's;
// PREDICTED(thread): the reply its fork's bridge last predicted (threadSuggested).
export function threadExchanges(main: Message[], forks: Fork[], merged: Message[], lookup: Lookup, now: (thread: CompanionThread) => ForkNow | null, queued: Set<string> = new Set(), apart = true, given: Given[] = [], launches: Launch[] = [], mainNow: MainNow | null = null, predicted: (thread: CompanionThread) => Suggestion | null = () => null): Record<string, MainExchange | ThreadExchange> {
  const mainIds = new Set(main.map((message) => String(message.id)));
  const inMain = Object.entries(launchedOf(main, lookup));
  const threads = forks.flatMap((fork) => {
    const own = forkOwn(fork, mainIds);
    const found = forkExchange(own, lookup);
    return found ? [{ fork, own, ...found }] : [];
  });
  const seats = taskSeats([
    ...inMain.map(([seat, exchange]) => ({ seat, apart: false, exchange })),
    ...threads.map(({ fork, exchange }) => ({ seat: fork.thread.id, apart: true, exchange })),
  ], launches, given);
  const taskOf = (task: string): Launched | null => {
    const one = given.find((other) => other.task === task) ?? launches.find((other) => other.task === task);
    return one ? givenChip(lookup, task, 'title' in one ? String(one.title) : '', one.at) : null;
  };
  const placeOf = new Map(main.map((message, index) => [String(message.id), index]));
  // The one the companion answers now, when it works: the last it was in.
  const lastIn = (exchange: Exchange) => placeOf.get(exchange.spans.at(-1)?.[1] ?? '') ?? -1;
  const answered = inMain.reduce<[string, Exchange] | null>((best, one) => (best && lastIn(best[1]) > lastIn(one[1]) ? best : one), null)?.[0];
  const exchanges: Record<string, MainExchange | ThreadExchange> = Object.fromEntries(inMain.map(([id, exchange]) => {
    const driven = driving(exchange, id, seats, taskOf, lookup);
    const shown = driven === exchange ? exchange : { ...driven, ...threadState(driven) };
    if (!mainNow) return [id, shown];
    const own = exchange.spans.flatMap(([from, to]) => main.slice(placeOf.get(from), placeOf.get(to)! + 1));
    return [id, { ...shown, ...mainStanding(driven, own, mainNow.closed.get(id), mainNow.busy && id === answered) }];
  }));
  for (const { fork, own, head, exchange: said } of threads) {
    const exchange = driving(said, fork.thread.id, seats, taskOf, lookup);
    const ids = new Set(own.slice(own.findIndex((message) => String(message.id) === head)).map((message) => String(message.id)));
    const doing = now(fork.thread);
    const busy = doing?.status === 'working';
    const working = atWork(fork.thread, doing, queued.has(fork.thread.id));
    const state = threadState(exchange);
    const shown = forkShown(fork.thread, busy, queued);
    const asks = fork.thread.state === 'live' && doing?.status === 'blocked';
    const standing = threadStanding(fork.thread, own, { busy, waits: asks || waitsOnYou(exchange, own) });
    const suggestion = working ? '' : threadSuggested(fork.thread, own, predicted(fork.thread));
    const closable = apart && shown !== 'opening' && standing.closable;
    exchanges[head] = {
      ...exchange, ...state, ...(working && state.state !== 'waits' && state.state !== 'failed' ? { state: 'live' as const } : {}),
      spans: spansIn(ids, merged), thread: fork.thread.id, title: fork.thread.title, working,
      fork: shown, shows: threadShows(state.state, shown, working, closable), closable, archived: standing.archived,
      ...(fork.thread.name ? { name: fork.thread.name } : {}),
      ...(suggestion ? { suggestion } : {}),
    };
  }
  return exchanges;
}
