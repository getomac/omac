import { type ReactNode, useEffect, useState } from 'react';
import { Conversation, type useChat } from './Chat.tsx';
import { AgentSteps, type LiveWork, type Message, type Now, stepGroups } from './conversation/index.ts';
import { entriesOf } from './conversation/entries.ts';
import type { Demo } from './ds/demos.ts';
import { setPending } from './ui.ts';

const AT = Math.floor(Date.now() / 1000) - 600;
const call = (id: string, tool: string, detail: string, from: number, to?: number, more: Partial<Message> = {}): Message => ({ id, role: 'tool', text: tool, detail, time: AT + from, ...(to === undefined ? {} : { ended: AT + to, status: 'ok' as const }), ...more });
const you: Message = { id: 'you', role: 'user', text: '', time: AT };
const TURN = [call('s1', 'Read', 'web/src/Home.tsx', 2, 3, { thought: AT + 2 }), call('s2', 'Grep', 'openTab', 3, 5), call('s3', 'Edit', 'web/src/Home.tsx', 7, 9, { thought: AT + 6 }), call('s4', 'Bash', 'npm test', 9, 14)];
const LONG = Array.from({ length: 22 }, (_, at) => call(`l${at}`, ['Read', 'Grep', 'Edit', 'Bash', 'WebFetch'][at % 5], ['web/src/Todo.tsx', 'shadow-raised', 'web/src/Todo.css', 'git status --short', 'docs.github.com'][at % 5], at * 3, at * 3 + 2));

// The groups of a turn as the conversation draws them, at work (LIVE) or over.
function Steps({ tools, live }: { tools: Message[]; live?: Partial<LiveWork> }) {
  const messages = [you, ...tools];
  const { byEntry, tail } = stepGroups(entriesOf(messages), live ? { now: null, messages, streaming: false, ...live } : null, () => false);
  return <>{[...[...byEntry.values()].flat(), ...(tail ? [tail] : [])].map((group) => <AgentSteps key={group.key} group={group} />)}</>;
}

const now = (kind: string, more: Partial<Now> = {}): Now => ({ kind, since: Date.now() / 1000, age: 0, at: Date.now(), ...more });
const recent = (seconds: number) => ({ time: Date.now() / 1000 - seconds });

const STATES: [string, () => ReactNode][] = [
  ['Under way', () => <Steps tools={[...TURN.slice(0, 2), { ...call('w', 'Edit', 'web/src/Home.tsx', 6), ...recent(2) }]} live={{}} />],
  ['Over', () => <Steps tools={TURN} />],
  ['A long work', () => <Steps tools={LONG} live={{ now: now('thinking') }} />],
  ['A long work, over', () => <Steps tools={LONG} />],
  ['Commands together', () => <Steps tools={[TURN[0], { ...call('p1', 'Bash', 'npm run build', 5), ...recent(12) }, { ...call('p2', 'Bash', 'npm test', 5), ...recent(12) }, { ...call('p3', 'Agent', 'Review the captures', 5), ...recent(41) }]} live={{}} />],
  ['A failure', () => <Steps tools={[TURN[0], call('f', 'Bash', 'npm test', 5, 17, { status: 'failed' })]} live={{ now: now('thinking') }} />],
  ['A failure, over', () => <Steps tools={[TURN[0], call('f', 'Bash', 'npm test', 5, 17, { status: 'failed' }), TURN[3]]} />],
  ['Work in the background', () => <Steps tools={[TURN[3]]} live={{ now: now('waiting') }} />],
];

type Chat = ReturnType<typeof useChat>;
type Played = { chat: Chat; working: boolean };
const PATH = '/omac-demo/turn';
const EARLIER: Message[] = [
  { id: 'e1', role: 'user', text: 'The home page takes long to open. What does it load?', time: AT - 900 },
  call('e2', 'Read', 'web/src/Home.tsx', -890, -888), call('e3', 'Bash', 'npm run build', -888, -870),
  { id: 'e4', role: 'assistant', text: 'Three things before its first line: the tasks, the inbox and the calendar.\n\n- The **tasks** come with the page.\n- The **inbox** is read once it shows.\n- The **calendar** waits for Google, 2 s on a good day.\n\nI would show the page without it, and let it come after.', time: AT - 860 },
  { id: 'e5', role: 'user', text: 'Do it.', time: AT - 800 },
  call('e6', 'Edit', 'web/src/Home.tsx', -790, -780),
  { id: 'e7', role: 'assistant', text: 'Done: the page opens at once, the calendar takes its place when it is there.', time: AT - 770 },
];
const FIRST = 'I look at how the home page opens a task today.';
const SECOND = 'The click leads to the list of agents, not to the task: `openTab` is given the tab alone, and the task it stood on is lost on the way. The list then opens on its first row, which is why it sometimes looks right. I give `openTab` the task too, and the « Agents » link keeps leading to the list. Nothing else calls it with a task, so nothing else changes.';
const BLOCK = [
  'It is done: a click on a task of « At work » opens it, and « Agents » still leads to the list.', '', '## What changed', '',
  '| Where | Before | Now |', '| --- | --- | --- |', '| `Home.tsx` | the tab alone | the tab and its task |', '| `route.ts` | `/agents` | `/agents/412` |', '| `Agents.tsx` | its first row | the row asked for |', '',
  'The link carries the task, so a reload and the back button keep it too:', '', '```ts', "export function openTab(tab: Tab, task?: string) {", '  const path = task ? `/${tab}/${task}` : `/${tab}`;', '  navigate(path);', '}', '```', '',
  '## What I checked', '', '1. A click on each of the three tasks at work, on a wide screen and on a phone.', '2. « Agents » in the left bar: the list, **nothing** picked.', '3. The [back button](https://example.com/back) from a task: the home page, where it was.', '',
  'The tests of the home page and of the routes pass. One thing I left as it is: a task that ends while you look at it stays open, as before.',
].join('\n');

type Event = [at: number, step: (played: Played, seconds: number) => Played];
const add = (...messages: Message[]) => (played: Played): Played => ({ ...played, chat: { ...played.chat, messages: [...played.chat.messages, ...messages] } });
const doing = (next: Partial<Now> & { kind: string } | null) => (played: Played, seconds: number): Played => ({ ...played, chat: { ...played.chat, now: next && now(next.kind, { since: seconds, ...next }) } });
const ends = (id: string, status: 'ok' | 'failed' = 'ok') => (played: Played, seconds: number): Played => ({ ...played, chat: { ...played.chat, messages: played.chat.messages.map((message) => (message.id === id ? { ...message, ended: seconds, status } : message)) } });
const both = (...steps: Event[1][]): Event[1] => (played, seconds) => steps.reduce((state, step) => step(state, seconds), played);
const tool = (id: string, name: string, detail: string, thoughtBefore = 0): Event[1] => (played, seconds) => add({ id, role: 'tool', text: name, detail, time: seconds, ...(thoughtBefore ? { thought: seconds - thoughtBefore } : {}) })(played);
const says = (id: string, text: string): Event[1] => (played, seconds) => add({ id, role: 'assistant', text, time: seconds })(played);
const block = (id: string, text: string): Event[1] => (played, seconds) => {
  const next = says(id, text)(played, seconds);
  return { ...next, chat: { ...next.chat, arrived: { id, at: performance.now() } } };
};

// A turn as the stream tells it: words live, work, words that come as one piece and are read before they are written out, work, then an answer in one
// block; with GOES_ON, a step comes while that answer is written.
function events(path: string, goesOn: boolean, thread: string, start: number): Event[] {
  const text = (at: number, piece: string): Event => [at, doing({ kind: 'text', text: piece, since: start + 1.4 })];
  return [
    [600, (played) => {
      setPending(path, [{ ...(thread ? { thread } : {}), id: 'sent', role: 'user', text: 'A click on a task « At work » should open that task.', time: Date.now() / 1000, state: 'sent' }]);
      return played;
    }],
    [1000, (played, seconds) => {
      setPending(path, []);
      return both(add({ id: 'u', role: 'user', text: 'A click on a task « At work » should open that task.', time: seconds }), doing({ kind: 'thinking' }))({ ...played, working: true }, seconds);
    }],
    text(1400, FIRST.slice(0, 12)), text(1600, FIRST.slice(0, 30)), text(1800, FIRST),
    [2300, both(says('a1', FIRST), doing({ kind: 'thinking' }))],
    [3800, doing({ kind: 'tool', tool: 'Read', detail: '' })],
    [4000, both(tool('t1', 'Read', 'web/src/Home.tsx', 0.2), doing({ kind: 'tool', tool: 'Read', detail: 'web/src/Home.tsx' }))],
    [5300, ends('t1')], [5400, both(tool('t2', 'Grep', 'openTab'), doing({ kind: 'tool', tool: 'Grep', detail: 'openTab' }))],
    [7000, ends('t2')], [7200, (played, seconds) => doing({ kind: 'text', text: SECOND, since: seconds })(played, seconds)],
    [7400, both(says('a2', SECOND), doing({ kind: 'thinking' }))],
    [8800, both(tool('t3', 'Edit', 'web/src/Home.tsx', 0.1), doing({ kind: 'tool', tool: 'Edit', detail: 'web/src/Home.tsx' }))],
    [10200, ends('t3')], [10300, both(tool('t4', 'Bash', 'npm test'), tool('t5', 'Bash', 'npm run build'), doing({ kind: 'tool', tool: 'Bash', detail: 'npm test' }))],
    [11600, ends('t5')], [12400, ends('t4')], [12500, both(tool('t6', 'Read', 'web/src/route.ts'), doing({ kind: 'tool', tool: 'Read', detail: 'web/src/route.ts' }))],
    [13300, ends('t6')], [13400, doing({ kind: 'thinking' })],
    ...(goesOn
      ? [[14600, both(block('a3', BLOCK), doing(null))], [15100, both(tool('t7', 'Bash', 'git status --short'), doing({ kind: 'tool', tool: 'Bash', detail: 'git status --short' }))], [17500, ends('t7')], [17600, (played: Played) => ({ chat: { ...played.chat, now: null }, working: false })]] as Event[]
      : [[14600, (played: Played, seconds: number) => ({ ...both(block('a3', BLOCK), doing(null))(played, seconds), working: false })]] as Event[]),
  ];
}
const LASTS_MS = 23000;
const rest = (): Played => ({ chat: { messages: EARLIER, source: 'demo', loaded: true, error: '', now: null, status: null, suggestion: null, reports: 0, starting: false, model: '' }, working: false });

/** The turn played on PATH's chat, again and again; ROUND changes as it starts over. THREAD: in that thread apart of it. */
export function usePlayedTurn(path: string, goesOn = false, thread = ''): Played & { round: number } {
  const [round, setRound] = useState(0);
  const [played, setPlayed] = useState(rest);
  useEffect(() => {
    setPlayed(rest());
    const timers = events(path, goesOn, thread, Date.now() / 1000).map(([at, step]) => setTimeout(() => setPlayed((known) => step(known, Date.now() / 1000)), at));
    timers.push(setTimeout(() => setRound((count) => count + 1), LASTS_MS));
    return () => {
      timers.forEach(clearTimeout);
      setPending(path, []);
    };
  }, [round]);
  if (!thread) return { ...played, round };
  const { chat, working } = played;
  return { chat: { ...chat, messages: chat.messages.map((message) => ({ ...message, thread })), now: null, threads: { working: working ? [thread] : [], now: { [thread]: chat.now } } }, working: false, round };
}

function PlayedTurn({ goesOn = false }: { goesOn?: boolean }) {
  const { chat, working, round } = usePlayedTurn(PATH, goesOn);
  return (
    <div style={{ maxWidth: 760, height: 560, display: 'flex', flexDirection: 'column' }}>
      <Conversation key={round} path={PATH} chat={chat} lang="en" working={working} starting={false} decisionsAside onSend={() => Promise.resolve(true)} />
    </div>
  );
}

export const agentStepsDemos: Demo[] = [
  {
    id: 'agent-steps', title: "Agent's steps", note: "What an agent does, in its conversation where it happens (docs/mockups/loader-etapes.html): a line per call in the first person, the one under way with the matrix of its family and a light through its words, those over a dot of their colour, paler, and how long. Once it speaks or stops they fold in one line, a dot each, their count and their time; a click opens them. A long work shows four, the others counted above; a failure keeps its cross.",
    render: () => (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 'var(--space-24)', alignItems: 'start' }}>
        {STATES.map(([title, Drawn]) => <div key={title} data-state={title}><p style={{ margin: '0 0 var(--space-8)', color: 'var(--dim)', fontSize: 12 }}>{title}</p><Drawn /></div>)}
      </div>
    ),
  },
  { id: 'agent-turn', title: 'A turn, as it comes', note: 'A turn played again and again: your message stays at the bottom, the steps come under it, the conversation glides to them; words live, then as one piece read before it is written out, then a long answer in one block with a table and some code. Scroll up and it lets go at once.', render: () => <PlayedTurn /> },
  { id: 'agent-turn-goes-on', title: 'A step while an answer is written', note: 'The same turn, the agent going on while its block is still being written: the step comes under it, the text ends where it is.', render: () => <PlayedTurn goesOn /> },
];
