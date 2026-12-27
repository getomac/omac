import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { type Plugin, build } from 'esbuild';
import { movedOrder, stepOf, under } from '@omac/code/threadOrder.ts';
import { type Chosen, openedThread, shownThread, tasksByThread, threadTasks, threadTree, TREE_SHOWN } from './threadTree.ts';

const requireHere = createRequire(import.meta.url);
// React from this checkout, required by its absolute path: the bundle runs from a temporary directory.
const reactOfCheckout: Plugin = {
  name: 'react-of-checkout',
  setup(builder) {
    builder.onResolve({ filter: /^(react|react-dom|scheduler)(\/.*)?$/ }, (args) => ({ path: requireHere.resolve(args.path), external: true }));
  },
};

const RENDER_BOUND_MS = 5000;

const BROWSER_GLOBALS = `
const stored = new Map();
globalThis.location = new URL('http://localhost/');
globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: (key) => stored.delete(key) };
globalThis.sessionStorage = globalThis.localStorage;
globalThis.window = globalThis;
globalThis.document = { documentElement: { lang: 'en', dataset: {}, style: {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = (query) => ({ matches: query.includes('min-width: 900px'), addEventListener() {}, removeEventListener() {} });
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en', languages: ['en'], userAgent: 'node', platform: 'linux' }, configurable: true });
`;

// The message you just sent, still being sent, then confirmed by the Core as a thread's root (#1795).
const RENDER = `
import { parentPort } from 'node:worker_threads';
import { createElement, useContext } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { renameThread, withNames } from ${JSON.stringify(join(import.meta.dirname, 'Launched.tsx'))};
import { inboxRows, useThreadView, CloseThread, PendingThread, Thread, ThreadInbox, listScroll, inboxSending } from ${JSON.stringify(join(import.meta.dirname, 'Threads.tsx'))};
import { Conversation, ShellSend } from '@omac/cockpit/web/Chat.tsx';
import { setPending, ui } from '@omac/cockpit/web/ui.ts';
import { sendChat } from ${JSON.stringify(join(import.meta.dirname, 'chatSend.ts'))};
import { ThreadMenu, ThreadPill } from ${JSON.stringify(join(import.meta.dirname, 'ThreadBar.tsx'))};
import { ProjectHomeView } from ${JSON.stringify(join(import.meta.dirname, 'ProjectHome.tsx'))};
import { ArtifactCard } from '@omac/cockpit/web/Artifacts.tsx';
import { toasts } from '@omac/cockpit/web/api.ts';
import { moveThread, orderOf as inOrderKeys, places, withPlaces } from ${JSON.stringify(join(import.meta.dirname, 'threadMove.ts'))};
import { threadsBorn } from ${JSON.stringify(join(import.meta.dirname, 'threadReads.ts'))};
import { giveTask, moves, withMoves } from ${JSON.stringify(join(import.meta.dirname, 'giveTask.ts'))};
const text = 'Deploy the shop';
const pending = renderToStaticMarkup(createElement(PendingThread, { message: { role: 'user', text, state: 'sending' } }));
const confirmed = renderToStaticMarkup(createElement(Thread, { root: { id: 'u1', role: 'user', text, time: 1800000000 }, exchange: undefined, selected: false, busy: false, project: 'shop', ahead: { count: 0, last: null }, toggle: () => {}, body: null }));
const lost = renderToStaticMarkup(createElement(PendingThread, { message: { role: 'user', text, state: 'lost' }, actions: createElement('button', null, 'Resend') }));
const ex = (state, line = '') => ({ items: [], replies: 1, waits: 0, last: 0, agents: [], spans: [], state, back: null, line });
const rows = inboxRows({ a: ex('back', 'done'), b: ex('waits'), c: ex('back') }, [
  { id: 'a', role: 'user', text: 'old', time: 10 }, { id: 'b', role: 'user', text: 'asks', time: 20 }, { id: 'c', role: 'user', text: 'new', time: 30 }, { id: 'x', role: 'user', text: '> asks\\n\\nloose', time: 40 },
], true).map((row) => [row.id, row.group, row.tone]);
const sent = inboxRows({ a: ex('back') }, [{ id: 'a', role: 'user', text: 'old', time: 10 }, { id: 'n', role: 'user', text: 'just sent', time: 20 }], false).map((row) => [row.id, row.group, String(!!row.fresh)]);
const plain = inboxRows({ a: ex('back', 'It is live** : \`omac\` is up') }, [{ id: 'a', role: 'user', text: 'old', time: 10 }], false).map((row) => row.line);
const scrolls = [listScroll(null, 12, false), listScroll(12, 13, false), listScroll(12, 13, true), listScroll(13, 12, false)];
// Your order (#2073): a, then b, c born since; then what happens in them.
const inOrderOf = (fields) => inboxRows({ a: { ...ex('back'), thread: 'ta', born: 10, place: 0, title: 'First' }, b: { ...ex('back'), thread: 'tb', born: 20, place: 1, title: 'Second' }, c: { ...ex('back'), thread: 'tc', born: 30, title: 'Third' }, ...fields }, [
  { id: 'a', role: 'user', text: 'First\\nand more', time: 10 }, { id: 'b', role: 'user', text: 'Second', time: 20 },
], false).map((row) => [row.id, row.text, row.group]);
const ordered = { calm: inOrderOf({}), moved: inOrderOf({ b: { ...ex('waits'), last: 900, thread: 'tb', born: 20, place: 1, title: 'Second' } }) };
// Its first message no longer read, another one found in its place.
// Your last message, in a thread apart, quoting nothing (a messaging app's): no thread of its own.
const within = inboxRows({ z: { ...ex('back'), thread: 'tz', born: 5, title: 'One' } }, [{ id: 'z', role: 'user', text: 'One', time: 5, thread: 'tz' }, { id: 'y', role: 'user', text: 'And then?', time: 500, thread: 'tz' }], false).map((row) => row.id);
const slid = inboxRows({ z: { ...ex('back'), thread: 'tz', born: 5, title: 'The first words' } }, [{ id: 'z', role: 'user', text: 'A later message', time: 500, thread: 'tz' }], false).map((row) => row.text);
const sendingIds = inboxSending([{ id: 'r', role: 'user', text: '> a root\\n\\nmy reply', state: 'sending' }, { id: 'n', role: 'user', text: 'new thread', state: 'sending' }, { id: 'l', role: 'user', text: 'lost', state: 'lost' }]).map((message) => message.id);
const named = inboxRows({ a: { ...ex('back'), name: 'Pied de page' }, k: { ...ex('waits'), name: 'Point du jour' } }, [{ id: 'a', role: 'user', text: 'Fix the footer', time: 5 }, { id: 'k', role: 'user', text: 'Your brief', time: 9 }], false, { is: (m) => m.text.includes('Your brief'), text: 'Brief' }).map((row) => row.text);
const start = (id, time) => ({ id, role: 'user', text: '## Role: x\\n\\nYour brief is in your system prompt.', time });
const mineToo = { id: 'o', role: 'user', text: 'older', time: 5 };
const briefRows = (exchanges, messages, busy = false) => inboxRows(exchanges, messages, busy, { is: (m) => m.text.includes('Your brief'), text: 'Brief · shop' }).map((row) => [row.id, row.text, row.tone]);
const briefed = {
  alone: briefRows({ o: ex('back'), k: ex('live') }, [mineToo, start('k', 9)], true),
  unread: briefRows({ o: ex('back') }, [mineToo, start('k', 9)]),
  replied: briefRows({ k: ex('back'), n: ex('back') }, [start('k', 9), { id: 'r', role: 'user', text: '> Role: x\\n\\nHello there', time: 10 }, start('n', 20)]),
  launched: briefRows({ k: { ...ex('back'), items: [{ kind: 'task', open: {} }] } }, [start('k', 9)]),
  waits: briefRows({ k: ex('waits') }, [start('k', 9)]).map((row) => row[1]),
};
const card = createElement(ArtifactCard, { tool: { role: 'tool', text: 'mcp__omac__artifact', artifact: 'Mockup', result: 'artifact Mockup v2 (id 7)' } });
const homeData = {
  name: 'shop', root: '/w/shop', companion: { path: '/w/shop', state: 'available', status: 'ready' }, chat: card, composer: null, section: '', apart: [], onSection() {}, now: 0, lang: 'en',
  decisions: { proposals: [], points: [] }, proposals: { useProposals: () => ({ proposals: [] }) }, tasks: [], watches: [], repos: [], routines: [], activity: [], artifacts: { list: [], author: () => '' }, files: {},
};
const home = renderToStaticMarkup(createElement(ProjectHomeView, { data: homeData }));
function ThreadPanelHere() {
  return createElement(Thread, { path: '/w/shop', root: { id: 'a', role: 'user', text: 'one', time: 10 }, exchange: undefined, selected: true, busy: false, project: 'shop', ahead: { count: 0, last: null }, toggle() {}, body: 'the conversation' });
}
const apart = (fork, closable, state = 'back', shows = [state]) => ({ ...ex(state), thread: 't', fork, closable, shows });
const said = [{ id: 'a', role: 'user', text: 'one', time: 10 }];
const closing = Object.fromEntries(Object.entries({ main: { ...ex('back'), closable: true }, kept: ex('back'), live: apart('live', true), off: apart('live', false), closing: apart('closing', false, 'live', ['closing']), resting: apart('resting', false, 'back', ['resting']), closed: apart('closed', false, 'back', ['closed']), rested: apart('closed', true, 'back', ['rested']), waits: apart('closed', false, 'waits') }).map(([name, exchange]) => [name, [
  renderToStaticMarkup(createElement(ThreadInbox, { path: '/w/shop', exchanges: { a: exchange }, messages: said, pending: [], busy: false, selected: null, onOpen() {} })),
  renderToStaticMarkup([createElement(ThreadPill, { key: 'pill', exchange, busy: false }), createElement(CloseThread, { key: 'close', path: '/w/shop', id: 'a', exchange, className: 'thb-close', item: true })]),
]]));
const bar = (view, exchange) => renderToStaticMarkup(createElement(ProjectHomeView, { view, data: { ...homeData, chat: createElement(ThreadPanelHere), thread: { open: true, id: 'a', title: 'one', close() {}, exchange, messages: 4, openedAt: 10, tasks: [] } } }));
const launched = (state) => ({ kind: 'task', key: 'task:/w/shop#7', label: 'Seven', state, at: 10, open: { path: '/w/shop/7' } });
const bars = { none: bar('tasks', apart('live', true)), chat: bar('chat', { ...apart('live', true, 'live', ['live', 'waits']), items: [launched('working')] }), tasks: bar('tasks', { ...apart('live', true), items: [launched('working')] }), over: bar('chat', { ...apart('live', true), items: [launched('merged')] }) };
const mine = [['a', 'kept'], ['b', 'put away'], ['c', 'asks'], ['d', 'newest, put away'], ['e', 'put away too']].map(([id, text], index) => ({ id, role: 'user', text, time: 10 + index }));
const ended = { a: apart('closed', true), b: { ...apart('closed', false), archived: true }, c: { ...apart('closed', false, 'waits'), archived: false }, d: { ...apart('resting', false), archived: true }, e: { ...ex('back'), closable: false, archived: true } };
const archived = { rows: inboxRows(ended, mine, false).map((row) => [row.id, row.group, String(!!row.archived)]), list: renderToStaticMarkup(createElement(ThreadInbox, { path: '/w/shop', exchanges: ended, messages: mine, pending: [], busy: false, selected: null, onOpen() {} })) };
const asked = ['one', 'two', 'card', 'over'].map((id, index) => ({ id, role: 'user', text: 'Ask ' + id, time: 100 + index * 10, thread: 't-' + id }));
const answers = [{ id: 'a-over', role: 'assistant', text: 'All done', time: 131, thread: 't-over' }, { id: 'main', role: 'assistant', text: 'Morning', time: 200 }];
const fork = (id, state, shows) => ({ ...ex(state), spans: [[id, id === 'over' ? 'a-over' : id]], thread: 't-' + id, fork: 'live', closable: true, working: shows[0] === 'live', shows });
const forks = { one: fork('one', 'live', ['live']), two: fork('two', 'live', ['live']), card: fork('card', 'waits', ['live', 'waits']), over: fork('over', 'answered', ['answered']) };
const since = 150, at = Date.now();
const live = { working: ['t-one', 't-two', 't-card'], now: { 't-one': { kind: 'tool', tool: 'Read', detail: 'footer.css', since, age: 1, at }, 't-two': { kind: 'text', text: 'Dear readers', since, age: 1, at }, 't-card': { kind: 'thinking', since, age: 1, at } } };
const none = { working: [], now: {} };
function Chat({ open, threads: at, main = false, pending = [] }) {
  const threads = useThreadView({ path: '/w/shop', project: 'shop', exchanges: forks, busy: main, standing: open });
  if (pending.length) setPending('/w/shop', pending);
  return createElement(Conversation, { path: '/w/shop', chat: { messages: [...asked, ...answers], source: '', loaded: true, error: '', now: null, threads: at, status: { value: main ? 'working' : 'done', at: 0 }, suggestion: null, reports: 0, starting: false, model: '' }, lang: 'en', working: main, starting: false, threads });
}
const chat = (props) => renderToStaticMarkup(createElement(Chat, props));
const work = {
  rows: inboxRows(forks, asked, false).map((row) => [row.id, row.group, row.word, row.also?.word ?? '']),
  ...Object.fromEntries(['one', 'two', 'card', 'over'].map((open) => [open, chat({ open, threads: live })])),
  ended: chat({ open: 'one', threads: none }), main: chat({ open: 'one', threads: none, main: true }),
  sent: chat({ open: 'over', threads: none, pending: [{ id: 'p', role: 'user', text: '> Ask over\\n\\nmore', time: 210, state: 'opening' }] }),
};
// Two threads whose first messages start the same, or are the same: a reply in the first (SENT, still pending, or READ, the
// transcript has it and the threads were not read again) and an old one that only quotes its thread.
function Placed({ texts, message, read, apart }) {
  const roots = texts.map((text, index) => ({ id: 'r' + index, role: 'user', text, time: 100 + index * 10, ...(apart && { thread: 't' + index }) }));
  const exchanges = Object.fromEntries(roots.map((root, index) => [root.id, { ...ex('answered'), spans: [[root.id, root.id]], ...(apart && { thread: 't' + index }) }]));
  const threads = useThreadView({ path: '/w/two', project: 'shop', exchanges, busy: false });
  setPending('/w/two', read ? [] : [message]);
  const chat = { messages: read ? [...roots, message] : roots, source: '', loaded: true, error: '', now: null, threads: none, status: { value: 'done', at: 0 }, suggestion: null, reports: 0, starting: false, model: '' };
  return createElement(Conversation, { path: '/w/two', chat, lang: 'en', working: false, starting: false, threads: { ...threads, thread: ({ root, ahead }) => root.id + ':' + ahead.count + ' ' } });
}
const placed = (texts, fields, read, apart = true) => (renderToStaticMarkup(createElement(Placed, { texts, read, apart, message: { id: 'p', role: 'user', text: '> Oui\\n\\nvas-y', time: 200, ...(read ? {} : { state: 'sent' }), ...fields } })).match(/r[0-9]:[0-9]/g) ?? []).join(' ');
const two = ['Oui', 'Oui pour le devis'], same = ['Oui', 'Oui'];
const replied = {
  sent: [two, same].map((texts) => placed(texts, { thread: 't0' }, false)), read: [two, same].map((texts) => placed(texts, { thread: 't0' }, true)),
  old: [placed(['Oui', 'Non'], {}, true), placed(['Oui', 'Non'], {}, true, false)],
};
// What a thread's conversation sends itself, a demo's « Keep this one » as the output of a command.
const fromBody = [];
function Keeps() { const send = useContext(ShellSend); void send('I keep Orbit'); return null; }
renderToStaticMarkup(createElement(ShellSend.Provider, { value: async (...sent) => { fromBody.push(['main', ...sent]); return true; } },
  createElement(Thread, { path: '/w/shop', root: said[0], exchange: apart('live', true), selected: true, busy: false, project: 'shop', ahead: { count: 0, last: null }, toggle() {}, body: createElement(Keeps), onSend: async (...sent) => { fromBody.push(sent); return true; } })));
const ends = [{ id: 'a', role: 'user', text: 'kept', time: 10 }, { id: 'b', role: 'user', text: 'put away', time: 20 }];
const lastClosed = inboxRows({ a: ex('back'), b: { ...apart('closed', false), archived: true } }, ends, true).map((row) => [row.id, row.group, row.tone]);
const bodies = [];
globalThis.fetch = async (url, init) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify({ ok: true, output: 'opening' }), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
const chatTask = { path: '/w/sent', stage: 'working', agent: 'site-orch' };
void Promise.all([sendChat(chatTask, '> Oui\\n\\nvas-y', 't0'), sendChat(chatTask, '> Oui\\n\\nvas-y', 't1'), sendChat(chatTask, 'Hello')]).then(() => {
const posted = { bodies: bodies.map(({ verb, thread }) => [verb, thread ?? null]), pending: ui.get().pending['/w/sent'].map((message) => [message.thread ?? null, message.state]) };
return Promise.all([['ok', true], ['refused', false]].map(async ([thread, ok]) => {
  const shownName = () => withNames({ a: { ...ex('back'), name: 'Old', thread } }).a.name;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok, output: 'no' }), { status: ok ? 200 : 409, headers: { 'Content-Type': 'application/json' } });
  const saving = renameThread('/w/shop', thread, 'New');
  const during = shownName();
  await saving;
  return [during, shownName()];
})).then(async (renames) => {
const task = { root: '/r', path: '/w/12', issue: '12', title: 'Fonts' };
const chip = { kind: 'task', key: 'task:/r#12', task: '/r#12', label: 'Fonts', open: { path: '/w/12' }, state: 'working' };
const board = { a: { ...ex('live'), thread: 'ta', items: [chip] }, b: { ...ex('back'), thread: 'tb', items: [] } };
const holders = () => Object.entries(withMoves(board)).filter(([, one]) => one.items.length).map(([id]) => id).join();
const gives = [];
for (const [ok, to] of [[false, { id: 'b', thread: 'tb', name: 'B' }], [true, { id: 'b', thread: 'tb', name: 'B' }], [true, 'none'], [true, 'new']]) {
  const opened = [];
  const asked = [];
  globalThis.fetch = async (url, init) => { asked.push(JSON.parse(init.body)); return new Response(JSON.stringify({ ok, output: 'no', given: 7, thread: 'tn', ...(to === 'new' ? { head: 'given-7' } : {}) }), { status: ok ? 200 : 409, headers: { 'Content-Type': 'application/json' } }); };
  const giving = giveTask({ path: '/w/shop', exchanges: board, shown: 'a', open: (id) => opened.push(id) }, task, to);
  const during = holders();
  await giving;
  const { text, bad, action, also } = toasts.get().list[0];
  gives.push({ during, after: holders(), asked: asked[0].thread, opened: opened.join(), said: [text, bad, action?.label ?? '', also?.label ?? ''] });
  moves.forget(moves.saved());
}
  const line = { a: { ...ex('back'), thread: 'ta', born: 1, place: 0 }, b: { ...ex('back'), thread: 'tb', born: 2, place: 1 }, c: { ...ex('back'), born: 3, place: 2 } };
  const shownOrder = () => inOrderKeys(withPlaces(line)).join();
  const moving = [];
  for (const ok of [true, false]) {
    const sentMoves = [];
    globalThis.fetch = async (url, init) => { sentMoves.push(JSON.parse(init.body)); return new Response(JSON.stringify({ ok, output: 'no' }), { status: ok ? 200 : 409, headers: { 'Content-Type': 'application/json' } }); };
    const both = Promise.all([moveThread('/w/shop', 'c', 'ta'), moveThread('/w/shop', 'tb', 'c')]);
    const during = shownOrder();
    await both;
    moving.push({ during, after: shownOrder(), sent: sentMoves.map(({ thread, before }) => thread + '>' + before).join(), bad: toasts.get().list[0].bad });
    places.forget(places.saved());
  }
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, output: 'opening', thread: 'tnew' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  await sendChat({ ...chatTask, path: '/w/born' }, 'Another subject');
  const bornThread = threadsBorn.get().by['/w/born'];
parentPort.postMessage({ within, ordered, slid, moving, bornThread, fromBody, gives, renames, bars, replied, lastClosed, posted, work, archived, closing, home, briefed, named, sendingIds, scrolls, pending, confirmed, lost, rows, sent, plain });
});
});
`;

async function rendered(): Promise<{ plain: string[]; within: string[]; ordered: Record<'calm' | 'moved', string[][]>; slid: string[]; moving: { during: string; after: string; sent: string; bad: boolean }[]; bornThread: string; fromBody: string[][]; gives: { during: string; after: string; asked: string; opened: string; said: unknown[] }[]; renames: string[][]; bars: Record<'none' | 'chat' | 'tasks' | 'over', string>; replied: Record<'sent' | 'read' | 'old', string[]>; lastClosed: string[][]; posted: { bodies: unknown[][]; pending: unknown[][] }; work: { rows: string[][] } & Record<'one' | 'two' | 'card' | 'over' | 'ended' | 'main' | 'sent', string>; archived: { rows: string[][]; list: string }; closing: Record<string, [string, string]>; home: string; briefed: Record<string, unknown[]>; named: string[]; sendingIds: string[]; scrolls: (string | null)[]; pending: string; confirmed: string; lost: string; rows: string[][]; sent: string[][] }> {
  const dir = mkdtempSync(join(tmpdir(), 'omac-thread-pending-'));
  try {
    const out = join(dir, 'render.cjs');
    await build({
      stdin: { contents: RENDER, resolveDir: import.meta.dirname, loader: 'tsx' },
      bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: out, logLevel: 'silent',
      loader: { '.css': 'empty' }, plugins: [reactOfCheckout], banner: { js: BROWSER_GLOBALS },
    });
    const worker = new Worker(out);
    try {
      return await new Promise((resolve, reject) => {
        const bound = setTimeout(() => reject(new Error(`the thread did not render within ${RENDER_BOUND_MS} ms`)), RENDER_BOUND_MS);
        worker.once('message', (html) => { clearTimeout(bound); resolve(html); });
        worker.once('error', (error) => { clearTimeout(bound); reject(error); });
      });
    } finally {
      await worker.terminate();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The classes of the elements, in order, and how deep: the shape the eye reads, whatever the words.
const shape = (html: string) => {
  const out: string[] = [];
  let depth = 0;
  for (const [, closing, tag, attrs] of html.matchAll(/<(\/?)(\w+)([^>]*)>/g)) {
    if (closing) { depth -= 1; continue; }
    const name = /class="([^"]*)"/.exec(attrs)?.[1].split(' ').find((one) => /^th-(root|when|q)$/.test(one) || one === 'th');
    if (name) out.push(`${depth}:${name}`);
    if (!['br', 'img', 'input'].includes(tag)) depth += 1;
  }
  return out;
};

test('a message you send that opens a thread is drawn as that thread\'s root from the start: nothing moves once confirmed (#1795)', async () => {
  const { pending, confirmed, lost } = await rendered();
  assert.deepEqual(shape(pending), shape(confirmed));
  assert.deepEqual(shape(pending), ['0:th', '1:th-root', '2:th-when', '2:th-q']);
  assert.match(pending, /<span class="th-q">Deploy the shop<\/span>/);
  assert.match(confirmed, /<span class="th-q">Deploy the shop<\/span>/);
  assert.match(lost, /th-pend-acts[^>]*><button>Resend<\/button>/, 'a lost message keeps its actions');
  assert.doesNotMatch(pending, /th-pend-acts/, 'a message being sent has none');
});

test('the threads list: the last born first, the newest at work while the companion works, loose messages left out', async () => {
  const { rows } = await rendered();
  assert.deepEqual(rows, [['c', 'live', 'accent'], ['b', 'you', 'warn'], ['a', 'done', 'quiet']]);
});

test('the threads list says a thread\'s last line in plain words, without its Markdown marks', async () => {
  assert.deepEqual((await rendered()).plain, ['It is live : omac is up']);
});

test('a task given shows under its thread at once, back with the reason when it is refused; a message sees it or takes it back (#2040)', async () => {
  const [refused, moved, out, born] = (await rendered()).gives;
  assert.deepEqual([refused.during, refused.after, refused.said], ['b', 'a', ['give.failed_why', true, '', '']]);
  assert.deepEqual([moved.during, moved.after, moved.asked, moved.opened], ['b', 'b', 'tb', '']);
  assert.deepEqual(moved.said, ['give.done', false, 'give.undo', 'give.see']);
  assert.deepEqual([out.during, out.asked, out.said[3]], ['', '', '']);
  assert.deepEqual([born.during, born.asked, born.opened, born.said[3]], ['a', 'new', 'tn', ''], 'a new thread opens; the task goes to it once it is read');
});

test('a thread you named shows that name, its first message or its brief no more (#2034)', async () => {
  assert.deepEqual((await rendered()).named, ['Point du jour', 'Pied de page']);
});

test('a name you give shows at once, and the old one is back when it is refused (#2034)', async () => {
  assert.deepEqual((await rendered()).renames, [['New', 'New'], ['New', 'Old']]);
});

test('the threads list keeps your last message in its place while its thread is not read yet: nothing jumps', async () => {
  const { sent } = await rendered();
  assert.deepEqual(sent, [['n', 'live', 'true'], ['a', 'done', 'false']]);
});

test('the threads list goes back to its top for a message sent, at once with less motion asked, and stays where it is on its first drawing and when rows go', async () => {
  const { scrolls } = await rendered();
  assert.deepEqual(scrolls, [null, 'smooth', 'auto', null]);
});

test('the threads list keeps no place for a reply sent in a thread: it opens none, nothing moves on the left', async () => {
  const { sendingIds } = await rendered();
  assert.deepEqual(sendingIds, ['n']);
});

test('the threads list leaves a brief out until you write in it, or it launched something or waits on you', async () => {
  const { briefed } = await rendered();
  assert.deepEqual(briefed, {
    alone: [['o', 'older', 'good']], unread: [['o', 'older', 'good']], replied: [['k', 'Hello there', 'good']],
    launched: [['k', 'Brief · shop', 'good']], waits: ['Brief · shop'],
  });
});

test('an artifact the companion wrote opens from its card in the project\'s home: the card is not a dead, faded button', async () => {
  const { home } = await rendered();
  const [card] = /<button[^>]*class="artifact-card"[^>]*>/.exec(home) ?? [''];
  assert.ok(card, 'the card is in the chat');
  assert.doesNotMatch(card, /disabled/);
});

test('« Close thread » is on each thread the Core says can be closed, the main conversation\'s too, in the list and its menu, never on the others; its state then says where the close is (#1977)', async () => {
  const { closing } = await rendered();
  const offered = Object.fromEntries(Object.entries(closing).map(([name, [list, panel]]) => [name, [/<button[^>]*thi-end/.test(list), /<button[^>]*thb-close/.test(panel)]]));
  assert.deepEqual(offered, { main: [true, true], kept: [false, false], live: [true, true], off: [false, false], closing: [false, false], resting: [false, false], closed: [false, false], rested: [true, true], waits: [false, false] });
  for (const [name, word] of [['closing', 'thread.closing_after_turn'], ['resting', 'thread.closing'], ['closed', 'thread.closed'], ['rested', 'thread.rested']]) {
    for (const html of closing[name]) assert.ok(html.includes(`>${word}<`), `${name}: ${word} in ${html}`);
  }
});

test('a thread closed by hand is out of the list, under the line of the closed ones; one that waits on you stays in it (#1986)', async () => {
  const { archived } = await rendered();
  assert.deepEqual(archived.rows, [['e', 'done', 'true'], ['d', 'done', 'true'], ['c', 'you', 'false'], ['b', 'done', 'true'], ['a', 'done', 'false']]);
  assert.match(archived.list, />kept</);
  assert.match(archived.list, />asks<[\s\S]*thi-ended-line/, 'the closed ones under the others');
  assert.doesNotMatch(archived.list, /put away/, 'folded until you ask for them');
  assert.match(archived.list, /<button[^>]*thi-ended-line[^>]*aria-expanded="false"[\s\S]*?thread\.see_closed/);
});

test('each thread apart shows its own work, the main conversation at rest, and the main conversation\'s never in a thread (#1992)', async () => {
  const { work } = await rendered();
  assert.deepEqual(work.rows.slice(1), [['card', 'you', 'thread.live', 'thread.waits'], ['two', 'live', 'thread.live', ''], ['one', 'live', 'thread.live', '']]);
  assert.deepEqual(work.rows[0].slice(0, 2), ['over', 'done']);
  const inThread = (html: string) => /<div class="thp-b">(.*?)<\/aside>/s.exec(html)?.[1] ?? '';
  const works = (html: string) => (html.match(/data-step="(?:running|passing)"/g) ?? []).length;
  assert.deepEqual(Object.fromEntries((['one', 'two', 'card', 'over', 'ended', 'main', 'sent'] as const).map((name) => [name, works(work[name])])), { one: 1, two: 0, card: 1, over: 0, ended: 0, main: 1, sent: 1 }, 'one step under way, in the thread open; none while it writes');
  assert.match(inThread(work.one), /chat\.step\.read/);
  assert.match(inThread(work.card), /chat\.step\.think/);
  assert.match(work.two, /bubble streaming/);
  assert.equal(works(inThread(work.main)), 0, "the main conversation's stays out of the thread");
  assert.equal(works(inThread(work.sent)), 1, 'your message just sent, its fork starting');
});

test('a reply shows in the thread it was sent in, sent as read, whatever the first messages of the others; an old one in the thread it quotes (#2001)', async () => {
  const { replied } = await rendered();
  assert.deepEqual(replied, { sent: ['r0:1 r1:0', 'r0:1 r1:0'], read: ['r0:1 r1:0', 'r0:1 r1:0'], old: ['r0:1 r1:0', 'r0:1 r1:0'] });
});

test('the cockpit sends the thread a reply was written in, the same words in two threads at once too (#2001)', async () => {
  const { posted } = await rendered();
  assert.deepEqual(posted, { bodies: [['feedback', 't0'], ['feedback', 't1'], ['feedback', null]], pending: [['t0', 'opening'], ['t1', 'opening'], [null, 'opening']] });
});

test('the last thread is the last one not closed by hand, in the list as on the page beside it (#2001)', async () => {
  const { lastClosed } = await rendered();
  assert.deepEqual(lastClosed, [['b', 'done', 'rest'], ['a', 'live', 'accent']]);
});

test("the panel's threads, in the order given: one open, at work, waiting or just moved is never hidden (#2010, #2073)", () => {
  const row = (id: string, group: 'you' | 'live' | 'done' = 'done', archived = false) => ({ id, group, archived });
  const quiet = Array.from({ length: TREE_SHOWN + 2 }, (_, at) => row(`q${at}`));
  const rows = [row('shut', 'done', true), ...quiet, row('old'), row('works', 'live'), row('gone', 'done', true), row('waits', 'you')];
  const ids = (...args: [string | null, boolean?, Record<string, unknown>?, (string | null)?]) => threadTree(rows, ...args).rows.map(({ id }) => id);
  const first = quiet.slice(0, TREE_SHOWN).map(({ id }) => id);
  const tree = threadTree(rows, 'old');
  assert.deepEqual(tree.rows.map(({ id }) => id), [...first, 'old', 'works', 'waits']);
  assert.equal(tree.more, 2);
  assert.deepEqual(tree.closed.map(({ id }) => id), ['shut', 'gone']);
  assert.equal(threadTree(rows, null, true).more, 0);
  assert.deepEqual(ids(null), [...first, 'works', 'waits']);
  assert.deepEqual(ids(null, false, { old: [{}] }), [...first, 'old', 'works', 'waits'], 'an old thread with a task under way, at its place');
  assert.deepEqual(ids(null, false, {}, 'old'), [...first, 'old', 'works', 'waits'], 'the one just moved');
});

test('neither activity nor a question moves a thread, a new one comes on top; its title is the one omac kept (#2073)', async () => {
  const { ordered, slid, within } = await rendered();
  assert.deepEqual(within, ['z']);
  assert.deepEqual(ordered.calm, [['c', 'Third', 'done'], ['a', 'First', 'done'], ['b', 'Second', 'done']], 'c, whose message the chat has not read, keeps its line');
  assert.deepEqual(ordered.moved, [['c', 'Third', 'done'], ['a', 'First', 'done'], ['b', 'Second', 'you']]);
  assert.deepEqual(slid, ['The first words']);
});

test('a thread moved shows in its place at once, back when it is refused; the moves go one after the other (#2073)', async () => {
  const [moved, refused] = (await rendered()).moving;
  assert.deepEqual([moved.during, moved.after, moved.sent], ['tb,c,ta', 'tb,c,ta', 'c>ta,tb>c']);
  assert.deepEqual([refused.during, refused.after, refused.bad], ['tb,c,ta', 'ta,tb,c', true]);
});

test('a thread goes above another, last, or past the next one of the list, the closed ones left where they are (#2073)', () => {
  const order = ['a', 'shut', 'b', 'c'];
  assert.deepEqual([movedOrder(order, 'c', 'a'), movedOrder(order, 'a', ''), movedOrder(order, 'a', 'a'), movedOrder(order, 'a', 'x'), movedOrder(order, 'x', 'a')], [['c', 'a', 'shut', 'b'], ['shut', 'b', 'c', 'a'], order, null, null]);
  assert.deepEqual([under(order, 'a'), under(order, 'c')], ['shut', '']);
  const step = (thread: string, by: -1 | 1) => stepOf(order, ['a', 'b', 'c'], thread, by);
  assert.deepEqual([step('a', -1), step('b', -1), step('b', 1), step('a', 1), step('c', 1), step('shut', 1)], [null, 'a', '', 'c', null, null]);
});

test("the panel's tasks: each once, under the thread that holds it, whatever moved last; the others, a free session and a closed thread's apart (#2029, #2073)", () => {
  const task = (path: string, issue = path) => ({ task: { path: `/w/${path}`, root: '/r', issue } });
  const launched = (...opens: object[]) => ({ items: opens.map((open) => ({ kind: 'task', open })) });
  const rows = [{ id: 'old', text: 'Old' }, { id: 'new', text: 'New' }, { id: 'shut', text: 'Shut', archived: true }];
  const exchanges = {
    old: launched({ path: '/w/1' }, { path: '/w/2' }), new: launched({ root: '/r', issue: 5 }, { root: '/other', issue: 6 }),
    shut: { items: [...launched({ path: '/w/3' }).items, { kind: 'watch', open: { path: '/w/4' } }] }, unlisted: launched({ path: '/w/6' }),
  };
  const { under: held, apart } = tasksByThread([task('1'), task('2'), task('3'), task('4'), task('5'), task('6'), task('free', '-')], rows, exchanges);
  const paths = (states: { task: { path: string } }[]) => states.map((state) => state.task.path);
  assert.deepEqual(Object.fromEntries(Object.entries(held).map(([id, states]) => [id, paths(states)])), { old: ['/w/1', '/w/2'], new: ['/w/5'] });
  assert.deepEqual(apart.map(({ state, from }) => [state.task.path, from]), [['/w/3', 'Shut'], ['/w/4', undefined], ['/w/6', undefined], ['/w/free', undefined]]);
  assert.deepEqual(tasksByThread([task('1')], [], {}), { under: {}, apart: [{ state: task('1'), from: undefined }] }, 'no thread read, or no companion');
});

test('the thread your message opened is the one the Core says, never one born at the same time (#2073)', async () => {
  assert.equal((await rendered()).bornThread, 'tnew');
  const messages = [{ id: 'before', text: 'Mine' }, { id: 'mine', text: 'Mine\nand more' }, { id: 'other', text: 'Theirs' }, { id: 'handed', text: 'Mine' }];
  const [known, text] = [new Set(['before']), 'Mine'];
  const apart = { before: { thread: 't0' }, mine: { thread: 't1' }, other: { thread: 't2' } };
  assert.equal(openedThread(apart, messages, known, { thread: 't1', text }), 'mine');
  assert.equal(openedThread(apart, messages, known, { thread: 't3', text }), null, 'not read yet');
  const one = { before: {}, mine: {}, other: {}, handed: { asked: {} } };
  assert.equal(openedThread(one, messages, known, { text }), 'mine', 'in one conversation, by its first line');
  assert.equal(openedThread({ before: {}, mine: { archived: true } }, messages, known, { text }), null);
});

test('the page stays on the thread it shows: only you change it, whatever comes, closes or is not read for now (#2073)', () => {
  const chosen = (key: string, at = 100): Chosen => ({ key, at });
  const read = (threads: string[], fields = {}) => ({ asked: 200, threads, partial: false, ...fields });
  const base = { asked: null, shown: null, last: null, latest: 'new' };
  const messages = [{ id: 'later', thread: 'ta' }];
  const at = (exchanges: Parameters<typeof shownThread>[0], answer: Parameters<typeof shownThread>[2], choice: object) => shownThread(exchanges, messages, answer, { ...base, ...choice });
  const threads = { a: { thread: 'ta' }, new: { thread: 'tn' }, m: {} };
  const here = (id: string | null) => ({ id, waits: false });
  const waits = { id: null, waits: true };
  assert.deepEqual(at(threads, read(['ta', 'tn']), { shown: chosen('ta') }), here('a'), 'a newer one came');
  assert.deepEqual(at({ ...threads, a: { thread: 'ta', archived: true } }, read(['ta', 'tn']), { shown: chosen('ta'), last: chosen('ta', 0) }), here('a'), 'closed under your eyes');
  assert.deepEqual(at({ ...threads, a: { thread: 'ta', archived: true } }, read(['ta', 'tn']), { last: chosen('ta', 0) }), here('new'), 'closed since, back on the project');
  assert.deepEqual(at(threads, read(['ta', 'tn']), { last: chosen('ta', 0) }), here('a'), 'found again after a reload');
  assert.deepEqual([at(threads, read(['ta']), { asked: chosen('ta') }), at(threads, read(['ta']), { asked: chosen('a') }), at(threads, read(['ta']), { asked: chosen('later') }), at(threads, read(['ta']), { asked: chosen('m') })], [here('a'), here('a'), here('a'), here('m')], 'its id, or an old link by a message');
  const without = { new: { thread: 'tn' } };
  for (const [answer, why] of [[read(['ta', 'tn']), 'known, not read for now'], [read(['tn'], { partial: true }), 'read in part'], [null, 'nothing read'], [read(['tn'], { asked: 50 }), 'asked before it was chosen']] as const) {
    assert.deepEqual(at(without, answer, { shown: chosen('ta') }), waits, why);
    assert.deepEqual(at(without, answer, { asked: chosen('ta') }), waits, why);
  }
  assert.deepEqual([at(without, read(['tn']), { asked: chosen('ta'), shown: chosen('ta') }), at(without, read(['tn']), { last: chosen('ta', 0) })], [here('new'), here('new')], 'gone: a gift taken back, an id omac does not know');
  assert.deepEqual(at(without, read(['tn']), { asked: chosen('gone'), shown: chosen('tn') }), here('new'), 'the one shown before it');
});

test("a thread's Tasks view: what waits on you and what failed first, then the work, then the PRs ready with their merge card; those over apart, and nothing but tasks counts (#2033)", () => {
  const task = (issue: number, state: string) => ({ kind: 'task', state, issue, open: { path: `/shop/${issue}` } });
  const items = [
    task(1, 'ready'), task(2, 'working'), task(3, 'merged'), task(4, 'waiting'), task(5, 'failed'), task(6, 'waiting'), task(7, 'working'), task(8, 'ended'), task(9, 'working'),
    { kind: 'card', state: 'pending', issue: 0, open: {} }, { kind: 'watch', state: 'active', issue: 0, open: { path: '/shop/2' } },
  ];
  const row = (issue: number, fields = {}) => ({ path: `/shop/${issue}`, root: '/shop', ...fields });
  const tasks = [row(1, { pr: '90' }), row(2), row(4, { wait_kind: 'question' }), row(6, { pr: '91', wait_kind: 'merge' }), row(7), row(9, { pr: '92' })];
  const merge = (id: number, pr: string, project: string, state = 'pending') => ({ id, kind: 'merge', state, fields: { pr, project } });
  const { open, over } = threadTasks(items, tasks, [{ path: '/shop/7', id: 'plan' }], [merge(1, '91', '/blog'), merge(2, '91', '/shop', 'refused'), merge(3, '91', '/shop'), merge(4, '92', '/shop')]);
  assert.deepEqual(open.map(({ item, place, point, merge: card }) => [item.issue, place, point?.id ?? card?.id ?? '']), [
    [4, 'you', ''], [5, 'you', ''], [7, 'you', 'plan'], [2, 'live', ''], [1, 'ready', ''], [6, 'ready', 3], [9, 'ready', 4],
  ]);
  assert.deepEqual(over.map(({ item }) => item.issue), [8, 3], 'the last launched first');
  assert.deepEqual(threadTasks(items.slice(9), tasks, [], []), { open: [], over: [] }, 'no task: no switch');
});

test("a thread's one bar switches it to its tasks, its conversation still laid out and out of reach under them; without a task there is no switch, and all over it gives no number (#2033)", async () => {
  const { bars } = await rendered();
  const said = (html: string) => ({ switch: /(?<=role="radiogroup"[^>]*>)[\s\S]*?<\/div>/.exec(html)?.[0].replace(/<[^>]+>/g, ' ').trim().split(/\s+/) ?? [], cards: /class="tkv"/.test(html), hidden: /thp-s"[^>]*inert/.test(html), kept: html.includes('the conversation') });
  assert.deepEqual(said(bars.none), { switch: [], cards: false, hidden: false, kept: true });
  assert.deepEqual(said(bars.chat), { switch: ['thread.view_chat', 'thread.view_tasks', '1'], cards: false, hidden: false, kept: true });
  assert.deepEqual(said(bars.tasks), { switch: ['thread.view_chat', 'thread.view_tasks', '1'], cards: true, hidden: true, kept: true });
  assert.deepEqual(said(bars.over).switch, ['thread.view_chat', 'thread.view_tasks']);
  assert.equal(bars.chat.match(/thb-pill/g)?.length, 1, 'one state');
  assert.match(bars.chat, /thb-pill" title="thread\.live · thread\.waits"/, 'the rest of it in its title');
});

test("a choice kept in a demo of a thread answers in that thread, it does not open another", async () => {
  const { fromBody } = await rendered();
  assert.deepEqual(fromBody, [['> one\n\nI keep Orbit', 't']]);
});
