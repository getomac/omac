import { type ComponentProps, useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePlayedTurn } from '@omac/cockpit/web/AgentSteps.demo.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { Conversation, type useChat } from '@omac/cockpit/web/Chat.tsx';
import type { Message } from '@omac/cockpit/web/conversation/index.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { language } from '@omac/cockpit/web/i18n.ts';
import { queryClient, queryKeys } from '@omac/cockpit/web/query.ts';
import { subagents } from '@omac/cockpit/web/subagents.ts';
import { DEMO_AT, demoTask } from '@omac/cockpit/web/ds/sample.ts';
import { taskState } from '@omac/cockpit/web/taskState.ts';
import { setPending, ui } from '@omac/cockpit/web/ui.ts';
import type { Step, Trail } from '@omac/cockpit/web/trail.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import type { Agent, Exchange, Exchanges } from './Launched.tsx';
import { type OpenedThread, Thread, ThreadInbox, inboxRows, useThreadView } from './Threads.tsx';
import { ThreadMenu, ThreadPill } from './ThreadBar.tsx';
import { ThreadTree, ThreadTreeSkeleton } from './ThreadTree.tsx';

// The day of the mockup (docs/mockups/cockpit-redesign.html, the project « Atelier »), drawn by the real threads: the
// morning's message out of every thread, an exploration back (folded), a draft waiting on you (folded), a request sent to
// Acme Docs's companion at work (open), its steps from its trail. The exchanges are what GET /api/launched would answer.
const NOW = Math.floor(Date.now() / 1000);
const DAY = NOW - (NOW % 86400) - 3600;
const at = (hour: number, minute: number) => DAY + hour * 3600 + minute * 60;
const ROOT = '/omac-demo/atelier';
const CHAT = `${ROOT}/companion`;
const DOCS = '/omac-demo/docs';

const tool = (id: string, text: string, time: number, fields: Partial<Message> = {}): Message => ({ id, role: 'tool', text, time, ended: time + 2, status: 'ok', ...fields });

const MESSAGES: Message[] = [
  { id: 'm0', role: 'assistant', text: "Bonjour. Cette nuit : deux mails d'Atelier, le tableau Asana a bougé, et le rapport hebdo est prêt dans `files/reports/`.", time: at(7, 2) },
  { id: 'u1', role: 'user', text: 'Lance une exploration sur les points relais de la boutique : quels transporteurs, quel coût, quel délai.', time: at(8, 40) },
  { id: 'a1', role: 'assistant', text: "Je lance un agent d'exploration, en lecture seule : il compare Mondial Relay, Relais Colis et Colissimo pour les colis de la boutique.", time: at(8, 40) + 20 },
  tool('t1', 'Agent', at(8, 40) + 25, { detail: 'Exploration · points relais', spawn: 'call-1', spawnType: 'explore', result: 'This agent\'s report was delivered to you as a message from "e1".' }),
  { id: 'h1', role: 'handback', detail: 'e1', text: '**Mondial Relay** couvre 94 % des commandes à 4,10 € en moyenne, en 3 à 5 jours. Relais Colis coûte 0,60 € de plus ; Colissimo est plus rapide mais à 5,30 €.', time: at(9, 31) },
  { id: 'a2', role: 'assistant', text: "Je n'ouvre pas de carte : tu choisis depuis le rapport, et je lance la tâche du transporteur retenu.", time: at(9, 31) + 30 },
  { id: 'u2', role: 'user', text: 'Prépare la réponse à Camille sur le devis révisé.', time: at(9, 12) },
  tool('t2a', 'mcp__claude_ai_Gmail__search_threads', at(9, 12) + 5, { detail: 'Camille devis' }),
  tool('t2b', 'mcp__claude_ai_Google_Drive__fetch', at(9, 12) + 8, { detail: 'Devis v2' }),
  tool('t2c', 'mcp__claude_ai_Asana__get_task', at(9, 12) + 15, { detail: 'Lot 1' }),
  tool('t2d', 'mcp__omac__propose', at(9, 12) + 15, { detail: 'mail', result: 'proposal 7: a card waits' }),
  { id: 'a3', role: 'assistant', text: 'Brouillon prêt : il confirme la recette en deux semaines et sort le blog du lot 1. Il attend ton feu vert.', time: at(9, 12) + 20 },
  { id: 'u3', role: 'user', text: "Transmets la demande SEO de Basile au compagnon d'Acme Docs : sa feuille Google, les meta, et le noindex des 4 pages.", time: at(10, 2) },
  tool('t3a', 'mcp__omac__decisions', at(10, 2) + 4, { detail: 'proposition 294' }),
  tool('t3b', 'mcp__claude_ai_Asana__get_task', at(10, 2) + 9, { detail: 'SEO Acme Docs' }),
  tool('t3c', 'mcp__claude_ai_Google_Drive__search', at(10, 2) + 14, { detail: 'feuille Basile' }),
  tool('t3d', 'mcp__claude_ai_Google_Drive__fetch', at(10, 2) + 20, { detail: 'onglet Basile' }),
  tool('t3e', 'mcp__claude_ai_Asana__add_comment', at(10, 2) + 28, { detail: 'SEO Acme Docs' }),
  tool('t3f', 'mcp__omac__companion_tell', at(10, 2) + 39, { detail: 'Acme Docs' }),
  { id: 'a4', role: 'assistant', text: "Transmis au compagnon d'Acme Docs avec quatre consignes : la feuille de Basile comme seule source, meta title et description de chaque URL, noindex des 4 pages sans toucher à celles « sans intervention », puis une réponse à Basile proposée sur une carte.", time: at(10, 2) + 41 },
].sort((a, b) => (a.time ?? 0) - (b.time ?? 0) || 0);

const agent = (fields: Partial<Agent> & Pick<Agent, 'kind' | 'key' | 'name' | 'state'>): Agent => ({ metier: '', at: null, ended: null, back: null, open: {}, ...fields });
const thread = (fields: Partial<Exchange>): Exchange => ({ items: [], replies: 1, waits: false, last: null, agents: [], spans: [], state: 'answered', back: null, line: '', ...fields });

const EXCHANGES: Exchanges = {
  u1: thread({
    replies: 2, state: 'back', back: at(9, 31), line: '3 options chiffrées, Mondial Relay en tête',
    spans: [['u1', 't1'], ['h1', 'a2']],
    agents: [agent({ kind: 'subagent', key: 'subagent:call-1', name: 'Exploration · points relais', metier: 'explore', call: 'call-1', at: at(8, 40), state: 'done', ended: at(9, 31), back: { at: at(9, 31), text: MESSAGES.find((one) => one.id === 'h1')!.text }, from: 't1' })],
  }),
  u2: thread({
    state: 'waits', waits: true, line: 'Brouillon prêt : recette en deux semaines, le blog sort du lot 1', spans: [['u2', 'a3']],
    items: [{ kind: 'card', key: 'card:7', label: 'Re: devis révisé', service: 'gmail', state: 'pending', tone: 'warn', waits: true, at: at(9, 12), open: { proposal: 7 }, from: 't2d' }],
  }),
  u3: thread({
    replies: 1, state: 'live', line: 'Noindex des 4 pages', spans: [['u3', 'a4']],
    agents: [agent({ kind: 'companion', key: 'companion:Acme Docs:t3f', name: 'Acme Docs', metier: 'seo', project: 'Acme Docs', path: DOCS, at: NOW - 734, state: 'working', open: { path: DOCS }, from: 't3f' })],
  }),
};

const step = (id: string, short: string, status: Step['status'], count = '', started: number | null = null): Step => ({ id, short, text: short, ...(count ? { count } : {}), status, started, ended: null, message: null, facts: [] });
const DOCS_TRAIL: Trail = {
  derived: false,
  steps: [step('1', 'Lire la feuille de Basile', 'done', '40 URL'), step('2', 'Meta title et description', 'done', '36 / 40'), step('3', 'Noindex des 4 pages', 'now', '2 / 4', at(10, 2) + 600), step('4', 'Proposer la réponse à Basile sur une carte', 'todo')],
  command: { text: 'wp-staging.py set-noindex /offres/archives', started: NOW - 8, ended: null },
  delivery: { state: 'todo', wait: '', reason: '', tests: null, pr: '', pushed: false, ci: { state: 'none', checks: '' } },
};
const DOCS_ROW = { path: DOCS, root: DOCS, project: 'Acme Docs', stage: 'toi', orchestrator: '1', agent: 'docs', pane: 'docs', agent_status: 'working', head: '-', asks: '-' } as unknown as Task;

// The companion's own row: the thread open has its field.
const CHAT_ROW = { path: CHAT, root: ROOT, project: 'Atelier', stage: 'toi', orchestrator: '1', agent: 'atelier', pane: 'atelier', agent_status: 'done', head: '-', asks: '-' } as unknown as Task;

const chatOf = (messages: Message[]) => ({ messages, source: 'demo', loaded: true, error: '', now: null, status: null, suggestion: null, reports: 0, starting: false } as unknown as ReturnType<typeof useChat>);

// The live state the cards read (the other companion's row, its trail, a sub-agent at work), laid in the stores the
// cockpit fills from the Core.
function useLiveState(extra: { subagent?: boolean } = {}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const tasks = domains.get().tasks;
    if (!tasks.some((one) => one.path === DOCS)) domains.set({ tasks: [...tasks, DOCS_ROW, CHAT_ROW] });
    if (!domains.get().userName) domains.set({ userName: 'Marie' });
    queryClient.setQueryData([...queryKeys.activity(DOCS), ['-', 'working', 'toi', '-'].join('|')], { trail: DOCS_TRAIL });
    if (extra.subagent) subagents.set({ agents: { [CHAT]: [{ id: 'e2', type: 'explore', description: 'Exploration · tarifs Colissimo', call: 'call-2', finished: false, started: NOW - 734, updated: NOW - 8, step: 'Grep « poids » dans checkout/shipping.ts' }] } });
    setReady(true);
  }, [extra.subagent]);
  return ready;
}

// A reply sent from the panel waits in its thread as it would until the transcript has it (the demo never delivers it).
const sendDemo = async (text: string) => {
  setPending(CHAT, [...(ui.get().pending[CHAT] ?? []), { id: `pending-${Date.now()}`, role: 'user', text, time: Date.now() / 1000, state: 'sent' }]);
  return true;
};

function ThreadsChat({ messages = MESSAGES, exchanges = EXCHANGES, busy = false, subagent = false, panel, opened, stays, live }: { messages?: Message[]; exchanges?: Exchanges; busy?: boolean; subagent?: boolean; panel?: HTMLElement | null; opened?: OpenedThread; stays?: boolean; live?: ReturnType<typeof useChat>['threads'] }) {
  const ready = useLiveState({ subagent });
  const threads = useThreadView({ path: CHAT, project: 'Atelier', exchanges: ready ? exchanges : null, busy, panel, opened, stays, onSend: sendDemo });
  return <Conversation path={CHAT} chat={{ ...chatOf(messages), threads: live }} lang={language()} working={false} starting={false} decisionsAside threads={threads} onSend={sendDemo} onCancelHeld={(held) => setPending(CHAT, (ui.get().pending[CHAT] ?? []).filter((one) => one.id !== held.id))} />;
}

/** The mockup's chat, for the project's home page demo (ProjectHome.demo.tsx), its threads opening in PANEL. */
// Its threads as the home page lists them (ThreadInbox), the companion's bar above.
export const AtelierInbox = () => <ThreadInbox path={CHAT} exchanges={EXCHANGES} messages={MESSAGES} pending={[]} busy={false} selected={null} onOpen={() => {}} />;
// GAVE: the tasks given by hand in it (#2040), a line in each thread one came to or left, its pilot's two lines after it.
export type DemoGave = { id: string; thread: string; said: 'given' | 'moved' | 'out'; number: string; title: string; to?: string; born?: boolean };
const NO_GAVE: DemoGave[] = [];
function withGave(exchanges: Exchanges, gave: DemoGave[]): { messages: Message[]; exchanges: Exchanges } {
  const messages = [...MESSAGES];
  const held = { ...exchanges };
  for (const [at, { id, thread: head, born, ...pilot }] of gave.entries()) {
    const time = NOW - 30 + at;
    const note = { id, role: 'note', text: pilot.title, time, pilot } as Message;
    const answer: Message[] = pilot.said === 'given' ? [{ id: `${id}-back`, role: 'assistant', text: `${pilot.number || 'Cette session'} avance, rien ne t'attend.\nJe relis sa PR dès qu'elle sort, puis je te propose la fusion.`, time }] : [];
    messages.push(note, ...answer);
    const span: [string, string] = [id, answer.length ? `${id}-back` : id];
    held[head] = born ? thread({ state: 'live', last: NOW, thread: head, title: pilot.title, spans: [span] }) : { ...held[head], last: NOW, spans: [...held[head].spans, span] };
  }
  return { messages, exchanges: held };
}
export function AtelierThreads({ panel, opened, gave = NO_GAVE }: { panel?: HTMLElement | null; opened?: OpenedThread; gave?: DemoGave[] }) {
  const shown = useMemo(() => withGave(EXCHANGES, gave), [gave]);
  return <ThreadsChat messages={shown.messages} exchanges={shown.exchanges} panel={panel} opened={opened} stays={!!opened} />;
}
// NAMES: those given to its threads, by their id (#2034).
const atelierNamed = (names: Record<string, string> = {}): Exchanges => Object.fromEntries(Object.entries(EXCHANGES).map(([id, one]) => [id, { ...one, thread: one.thread ?? id, ...(names[id] ? { name: names[id] } : {}) }]));
// ORDER: the threads as moved (#2073), none until one was: the last born first.
const atelierPlaced = (exchanges: Exchanges, order?: string[]): Exchanges => (order ? Object.fromEntries(Object.entries(exchanges).map(([id, one]) => [id, order.includes(id) ? { ...one, place: order.indexOf(id) } : one])) : exchanges);
export const atelierOrder = (gave?: DemoGave[], order?: string[]) => {
  const { messages, exchanges } = withGave(atelierPlaced(atelierNamed(), order), gave ?? NO_GAVE);
  return inboxRows(exchanges, messages, false).map((row) => row.id);
};
// The same threads as the tree of its panel, wide (#2010).
export const AtelierTree = ({ names, order, gave = NO_GAVE, selected, onOpen, under, openTask, onTask }: { names?: Record<string, string>; order?: string[]; gave?: DemoGave[]; selected: string | null; onOpen: (id: string) => void } & Pick<ComponentProps<typeof ThreadTree>, 'under' | 'openTask' | 'onTask'>) => <ThreadTree path={CHAT} {...withGave(atelierPlaced(atelierNamed(names), order), gave)} pending={[]} busy={false} selected={selected} now={NOW} onOpen={onOpen} under={under && Object.fromEntries(Object.entries(under).map(([id, states]) => [id, states.map((state) => ({ ...state, task: { ...state.task, since: String(Number(state.task.since) + NOW - DEMO_AT) } }))]))} openTask={openTask} onTask={onTask} />;
export const atelierExchange = (id: string) => EXCHANGES[id];
export const ATELIER_THREADS = Object.keys(EXCHANGES);
export const atelierTitle = (id: string, names?: Record<string, string>) => inboxRows(atelierNamed(names), MESSAGES, false).find((row) => row.id === id)?.text;

// The chat beside its right column, the panel's place over it (as ProjectHome lays them), the thread OPEN opened.
function WithPanel({ open, children }: { open?: string; children: (panel: HTMLElement | null) => ReactNode }) {
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!open || !panel) return;
    const timer = setTimeout(() => document.querySelector<HTMLButtonElement>(`[data-th="${open}"] .th-root`)?.click(), 50);
    return () => clearTimeout(timer);
  }, [open, panel]);
  return (
    <div style={{ position: 'relative', height: 900, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 440px', border: '1px solid var(--line)', borderRadius: 'var(--radius-card)', overflow: 'hidden', background: 'var(--pane)' }}>
      <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, borderRight: '1px solid var(--line)' }}>{children(panel)}</div>
      <div ref={setPanel} style={{ display: 'contents' }} />
      <div />
    </div>
  );
}

// The other states: a sub-agent at work (the command it runs, ticking), an agent failed, a thread back and open, a thread
// with no answer yet.
const STATES: Message[] = [
  { id: 's1', role: 'user', text: 'Compare les tarifs Colissimo sur les 90 derniers jours.', time: NOW - 900 },
  tool('s1t', 'Agent', NOW - 880, { detail: 'Exploration · tarifs Colissimo', spawn: 'call-2', spawnType: 'explore', ended: undefined, result: undefined }),
  { id: 's2', role: 'user', text: "Lance la tâche de l'export des commandes en CSV.", time: NOW - 3 * 3600 },
  tool('s2t', 'mcp__omac__start', NOW - 3 * 3600 + 20, { detail: 'shop #44' }),
  { id: 's2a', role: 'assistant', text: "Lancée : #44, l'export des commandes en CSV.", time: NOW - 3 * 3600 + 30 },
  { id: 's2n', role: 'omac', text: '[omac] What moved in your tasks:\n- #44 opened PR #53 “Export des commandes en CSV”, CI pass', time: NOW - 2400 },
  { id: 's2b', role: 'assistant', text: 'PR #53 ouverte pour #44 : CI verte, 12 tests. Je la relis et je te dis si elle peut partir.', time: NOW - 2380 },
  { id: 's3', role: 'user', text: 'Vérifie les poids des colis dans le checkout.', time: NOW - 5 * 3600 },
  tool('s3t', 'Agent', NOW - 5 * 3600 + 10, { detail: 'Lecture · poids du checkout', spawn: 'call-3', spawnType: 'explore', status: 'failed', ended: NOW - 5 * 3600 + 70, result: 'API Error: 529 overloaded' }),
  { id: 's3a', role: 'assistant', text: "L'agent a échoué (API surchargée) : je le relance dans un moment.", time: NOW - 5 * 3600 + 80 },
  { id: 's4', role: 'user', text: 'Et la page contact multilingue, elle en est où ?', time: NOW - 60 },
].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
const STATE_EXCHANGES: Exchanges = {
  s3: thread({ state: 'failed', line: "L'agent a échoué (API surchargée) : je le relance dans un moment.", spans: [['s3', 's3a']], agents: [agent({ kind: 'subagent', key: 'subagent:call-3', name: 'Lecture · poids du checkout', metier: 'explore', call: 'call-3', at: NOW - 5 * 3600 + 10, state: 'failed', ended: NOW - 5 * 3600 + 70, back: { at: NOW - 5 * 3600 + 70, text: 'API Error: 529 overloaded' }, from: 's3t' })] }),
  s2: thread({ replies: 2, state: 'back', back: NOW - 1800, line: 'PR #53 ouverte pour #44 : CI verte, 12 tests. Je la relis et je te dis si elle peut partir.', spans: [['s2', 's2a'], ['s2n', 's2b']], agents: [agent({ kind: 'task', key: 'task:/omac-demo/shop#44', name: 'Export des commandes en CSV', metier: '#44', project: 'shop', at: NOW - 3 * 3600 + 20, state: 'done', back: { at: NOW - 1800, text: "Export CSV des commandes dans l'admin : filtres par date et statut, 12 tests verts, PR #53 fusionnée." }, from: 's2t' })] }),
  s1: thread({ replies: 0, state: 'live', line: '', spans: [['s1', 's1t']], agents: [agent({ kind: 'subagent', key: 'subagent:call-2', name: 'Exploration · tarifs Colissimo', metier: 'explore', call: 'call-2', at: NOW - 880, state: 'working', from: 's1t' })] }),
  s4: thread({ replies: 0, state: 'empty', spans: [['s4', 's4']] }),
};

// Two messages of yours whose threads run apart: one starting, one waiting for a place.
const PENDING_APART: Message[] = [
  { id: 'p-opening', role: 'user', text: 'Prépare le devis de la boutique Lumen.', time: NOW - 3, state: 'opening' },
  { id: 'p-full', role: 'user', text: 'Relis la page Tarifs avant sa mise en ligne.', time: NOW - 2, state: 'full' },
];

// Messages you just sent that will open threads (#1795), beside one the Core confirmed: the same bubble, the same place;
// only the line above says where each stands (being sent, held, not delivered with its actions).
const PENDING_SENT: Message[] = [
  { id: 'p-sending', role: 'user', text: 'Relance le rapport hebdo avec les chiffres de novembre.', time: NOW - 5, state: 'sending' },
  { id: 'p-held', role: 'user', text: 'Ajoute Camille en copie du prochain envoi.', time: NOW - 4, state: 'held' },
  { id: 'p-lost', role: 'user', text: 'Archive les brouillons de la semaine dernière.', time: NOW - 3, state: 'lost', detail: 'the agent is not running' },
];
function PendingThreads() {
  useState(() => setPending(CHAT, PENDING_SENT));
  useEffect(() => () => setPending(CHAT, []), []);
  return <ThreadsChat messages={STATES.filter((one) => one.id === 's4')} exchanges={{ s4: STATE_EXCHANGES.s4 }} />;
}

// A companion whose threads run apart (#1801): each thread its own session, two at work at once, one at rest (its session
// closed, back at your next message), one opening again on the reply you just sent it.
const APART: Message[] = [
  { id: 'f3', role: 'user', text: 'Fais le point sur les devis signés en novembre.', time: NOW - 3 * 3600 },
  { id: 'f3a', role: 'assistant', text: 'Trois devis signés en novembre : Atelier (lot 2), Acme Docs (SEO) et la boutique (refonte du panier). Rien ne bloque.', time: NOW - 3 * 3600 + 40 },
  { id: 'f4', role: 'user', text: 'Prépare la relance du devis de Camille.', time: NOW - 2 * 3600 },
  { id: 'f4a', role: 'assistant', text: 'Relance prête : elle rappelle la recette en deux semaines. Je la garde tant que tu ne dis rien.', time: NOW - 2 * 3600 + 30 },
  { id: 'f1', role: 'user', text: 'Corrige le pied de page sur mobile : les liens passent sous le bouton du chat.', time: NOW - 1500 },
  tool('f1t', 'mcp__omac__start', NOW - 1480, { detail: 'atelier #61' }),
  { id: 'f1a', role: 'assistant', text: 'Lancée : #61, le pied de page sur mobile.', time: NOW - 1470 },
  { id: 'f2', role: 'user', text: 'Rédige la newsletter de décembre à partir des trois articles du blog.', time: NOW - 300 },
  tool('f2t', 'mcp__claude_ai_Google_Drive__search', NOW - 290, { detail: 'articles décembre' }),
].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
const APART_EXCHANGES: Exchanges = {
  f1: thread({ state: 'live', shows: ['live'], thread: 'a', fork: 'live', closable: true, line: 'Lancée : #61, le pied de page sur mobile.', spans: [['f1', 'f1a']], agents: [agent({ kind: 'task', key: 'task:/omac-demo/atelier#61', name: 'Pied de page sur mobile', metier: '#61', project: 'Atelier', at: NOW - 1480, state: 'working', from: 'f1t' })] }),
  f2: thread({ replies: 0, state: 'live', shows: ['live'], thread: 'b', fork: 'live', closable: true, working: true, spans: [['f2', 'f2t']] }),
  f3: thread({ state: 'answered', shows: ['rested'], thread: 'c', fork: 'closed', closable: true, line: 'Trois devis signés en novembre : rien ne bloque.', spans: [['f3', 'f3a']] }),
  f4: thread({ state: 'live', shows: ['opening'], working: true, thread: 'd', fork: 'opening', line: 'Relance prête : elle rappelle la recette en deux semaines.', spans: [['f4', 'f4a']] }),
};

// The companion at work in its threads apart (#1992), its main conversation at rest: one runs a command, one writes its
// answer, one asked a card in the middle of its turn, one is over.
const WORKING: Message[] = ([
  { id: 'w4', role: 'user', text: 'Combien de commandes la semaine dernière ?', time: NOW - 3600, thread: 'w4' },
  { id: 'w4a', role: 'assistant', text: '38 commandes, 6 de plus que la semaine d’avant.', time: NOW - 3580, thread: 'w4' },
  { id: 'w3', role: 'user', text: 'Prépare la relance du devis de Camille.', time: NOW - 400, thread: 'w3' },
  { id: 'w3a', role: 'assistant', text: 'La relance est prête, sur une carte à valider. Je vérifie encore le montant du lot 2 dans le devis signé.', time: NOW - 350, thread: 'w3' },
  { id: 'w2', role: 'user', text: 'Rédige la newsletter de décembre à partir des trois articles du blog.', time: NOW - 90, thread: 'w2' },
  { id: 'w1', role: 'user', text: 'Corrige le pied de page sur mobile : les liens passent sous le bouton du chat.', time: NOW - 60, thread: 'w1' },
  { id: 'w1a', role: 'assistant', text: 'Je reproduis le défaut à 390 px, puis je corrige.', time: NOW - 50, thread: 'w1' },
] satisfies Message[]).sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
const WORKING_EXCHANGES: Exchanges = {
  w1: thread({ state: 'live', shows: ['live'], working: true, thread: 'w1', fork: 'live', closable: true, line: 'Je reproduis le défaut à 390 px, puis je corrige.', spans: [['w1', 'w1a']] }),
  w2: thread({ replies: 0, state: 'live', shows: ['live'], working: true, thread: 'w2', fork: 'live', closable: true, line: '', spans: [['w2', 'w2']] }),
  w3: thread({ state: 'waits', waits: true, shows: ['live', 'waits'], working: true, thread: 'w3', fork: 'live', closable: true, line: 'La relance est prête, sur une carte à valider.', spans: [['w3', 'w3a']] }),
  w4: thread({ state: 'answered', shows: ['answered'], thread: 'w4', fork: 'live', closable: true, line: '38 commandes, 6 de plus que la semaine d’avant.', spans: [['w4', 'w4a']] }),
};
const WORKING_NOW = {
  working: ['w1', 'w2', 'w3'],
  now: {
    w1: { kind: 'tool', tool: 'Read', detail: 'footer.css', since: NOW - 12, age: 12, at: Date.now() - 12_000 },
    w2: { kind: 'text', text: 'Décembre à l’atelier : trois nouveautés à lire avant les fêtes, dont la collection d’hiver et les horaires des', since: NOW - 4, age: 4, at: Date.now() - 4000 },
    w3: { kind: 'thinking', since: NOW - 21, age: 21, at: Date.now() - 21_000 },
  },
};
// The home page's two places in its own container, the list beside the thread OPEN; on a phone, the thread first.
function WorkingThread({ open }: { open: string }) {
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const threads = useThreadView({ path: CHAT, project: 'Atelier', exchanges: WORKING_EXCHANGES, busy: false, panel, onSend: sendDemo, standing: open });
  const phone = matchMedia('(max-width: 700px)').matches;
  return (
    <div className={HOME} style={{ ...homeSized, display: 'flex', flexDirection: phone ? 'column-reverse' : 'row' }}>
      <div style={{ flex: '1 1 0', minWidth: 0, minHeight: phone ? 320 : 420, display: 'flex', flexDirection: 'column' }}><ThreadInbox path={CHAT} exchanges={WORKING_EXCHANGES} messages={WORKING} pending={[]} busy={false} selected={open} onOpen={() => {}} /></div>
      <div className="home-thread" style={{ ...(phone ? { position: 'relative', flex: '0 0 300px', borderBottom: '1px solid var(--line)' } : { flex: '1 1 0', minWidth: 0, borderLeft: '1px solid var(--line)' }) }} ref={setPanel} />
      <div hidden>{panel ? <Conversation path={CHAT} chat={{ ...chatOf(WORKING), threads: WORKING_NOW }} lang={language()} working={false} starting={false} decisionsAside threads={threads} onSend={sendDemo} /> : null}</div>
    </div>
  );
}

// Requests other companions handed (#1877): one from a card of OMA suite's incoming triage (its lead-in past, the request
// long and folded in the panel), one told by Acme Docs's companion and answered; your own message between them.
const REQUEST_TEXT = "Work for Atelier, handed to you by the companion of OMA suite, accepted by the user:\n\nBilan Ads de novembre pour la boutique : dépenses, conversions et coût par vente par campagne, comparés à octobre.\n\n- Lire le compte Google Ads de la boutique (novembre et octobre).\n- Croiser les ventes avec les commandes WooCommerce du mois.\n- Signaler les campagnes au coût par vente au-dessus de 25 €.\n- Proposer deux pistes d'économie chiffrées.\n\nSource: https://oma-suite.slack.com/archives/C07ADS/p1734431000\n\nDo it with your access and the account's claude.ai connectors (Drive, Slack, Gmail…). Then answer the person on the source through your own cards (`propose`, a Slack reply or a mail): never send anything yourself.";
const ASKED: Message[] = [
  { id: 'q1', role: 'omac', text: 'From the companion of Acme Docs:\n\nPeux-tu me donner le lien de la feuille des meta de la boutique ?', time: NOW - 4 * 3600 },
  { id: 'q1a', role: 'assistant', text: "C'est l'onglet « Meta » de la feuille SEO d'Atelier : je l'ai renvoyée au compagnon d'Acme Docs.", time: NOW - 4 * 3600 + 30 },
  { id: 'q2u', role: 'user', text: 'Le devis de Camille est parti ?', time: NOW - 3 * 3600 },
  { id: 'q2a', role: 'assistant', text: 'Oui, envoyé ce matin à 9 h 40.', time: NOW - 3 * 3600 + 20 },
  { id: 'q3', role: 'omac', text: `Request from the companion of OMA suite:\n\n${REQUEST_TEXT}`, time: NOW - 1200 },
  { id: 'q3a', role: 'assistant', text: 'Je prends le bilan Ads de novembre : je lance un agent sur le compte Google Ads et les commandes du mois.', time: NOW - 1180 },
  tool('q3t', 'Agent', NOW - 1170, { detail: 'Bilan Ads · novembre', spawn: 'call-9', spawnType: 'general-purpose', ended: undefined, result: undefined }),
].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
const ASKED_EXCHANGES: Exchanges = {
  q1: thread({ line: "C'est l'onglet « Meta » de la feuille SEO d'Atelier : je l'ai renvoyée au compagnon d'Acme Docs.", spans: [['q1', 'q1a']], asked: { project: 'Acme Docs', line: 'Peux-tu me donner le lien de la feuille des meta de la boutique ?', text: 'Peux-tu me donner le lien de la feuille des meta de la boutique ?' } }),
  q2u: thread({ line: 'Oui, envoyé ce matin à 9 h 40.', spans: [['q2u', 'q2a']] }),
  q3: thread({ state: 'live', line: 'Je prends le bilan Ads de novembre : je lance un agent sur le compte Google Ads et les commandes du mois.', spans: [['q3', 'q3t']], asked: { project: 'OMA suite', line: 'Bilan Ads de novembre pour la boutique : dépenses, conversions et coût par vente par campagne, comparés à octobre.', text: REQUEST_TEXT }, agents: [agent({ kind: 'subagent', key: 'subagent:call-9', name: 'Bilan Ads · novembre', metier: 'general-purpose', call: 'call-9', at: NOW - 1170, state: 'working', from: 'q3t' })] }),
};

// Closing a thread by hand (#1977): one at work you can close, one that closes after its turn, one closing now, one
// at rest by itself, one closed whose card still waits on you, two closed and out of the list (#1986).
const CLOSING: Message[] = [
  { id: 'c6', role: 'user', text: 'Trouve les liens cassés du blog.', time: NOW - 4 * 86400 },
  { id: 'c6a', role: 'assistant', text: 'Quatre liens cassés, tous vers l’ancien catalogue : corrigés.', time: NOW - 4 * 86400 + 60 },
  { id: 'c7', role: 'user', text: 'Combien de commandes la semaine dernière ?', time: NOW - 4 * 3600 },
  { id: 'c7a', role: 'assistant', text: '38 commandes, 6 de plus que la semaine d’avant.', time: NOW - 4 * 3600 + 20 },
  { id: 'c4', role: 'user', text: 'Fais le point sur les devis signés en novembre.', time: NOW - 3 * 3600 },
  { id: 'c4a', role: 'assistant', text: 'Trois devis signés en novembre : Atelier (lot 2), Acme Docs (SEO) et la boutique (refonte du panier). Rien ne bloque.', time: NOW - 3 * 3600 + 40 },
  { id: 'c5', role: 'user', text: 'Prépare la relance du devis de Camille.', time: NOW - 2 * 3600 },
  { id: 'c5a', role: 'assistant', text: 'Relance prête : elle rappelle la recette en deux semaines. Elle attend ton feu vert.', time: NOW - 2 * 3600 + 30 },
  { id: 'c3', role: 'user', text: 'Compare les tarifs Colissimo sur les 90 derniers jours.', time: NOW - 5400 },
  { id: 'c3a', role: 'assistant', text: 'Colissimo a pris 3,2 % en 90 jours, surtout sous 1 kg. Mondial Relay reste moins cher sur tous les poids.', time: NOW - 5340 },
  { id: 'c2', role: 'user', text: 'Rédige la newsletter de décembre à partir des trois articles du blog.', time: NOW - 1500 },
  { id: 'c2a', role: 'assistant', text: "Je lis les trois articles, puis j'écris la newsletter.", time: NOW - 1480 },
  { id: 'c1', role: 'user', text: 'Liste les pages du site sans meta description.', time: NOW - 600 },
  { id: 'c1a', role: 'assistant', text: 'Sept pages, dont Tarifs et Contact. Je peux en proposer une pour chacune.', time: NOW - 560 },
];
const CLOSING_EXCHANGES: Exchanges = {
  c1: thread({ state: 'back', shows: ['back'], back: NOW - 560, thread: 'c1', fork: 'live', closable: true, line: 'Sept pages, dont Tarifs et Contact.' }),
  c2: thread({ state: 'live', shows: ['closing'], thread: 'c2', fork: 'closing', working: true, line: "Je lis les trois articles, puis j'écris la newsletter." }),
  c3: thread({ state: 'answered', shows: ['resting'], thread: 'c3', fork: 'resting', line: 'Colissimo a pris 3,2 % en 90 jours, surtout sous 1 kg.' }),
  c4: thread({ state: 'answered', shows: ['rested'], thread: 'c4', fork: 'closed', closable: true, line: 'Trois devis signés en novembre : rien ne bloque.' }),
  c6: thread({ state: 'answered', shows: ['closed'], thread: 'c6', fork: 'closed', archived: true, line: 'Quatre liens cassés, tous vers l’ancien catalogue : corrigés.' }),
  c7: thread({ state: 'answered', shows: ['closed'], thread: 'c7', fork: 'closed', archived: true, line: '38 commandes, 6 de plus que la semaine d’avant.' }),
  c5: thread({ state: 'waits', shows: ['waits'], waits: true, thread: 'c5', fork: 'closed', line: 'Relance prête : elle attend ton feu vert.' }),
};
// The home page's own container, so that its phone sizes apply here too.
const HOME = `project-home${matchMedia('(max-width: 899px)').matches ? ' narrow' : ''}`;
const homeSized = { position: 'relative', border: '1px solid var(--line)', borderRadius: 'var(--radius-card)', overflow: 'hidden', background: 'var(--pane)' } as const;
// The list as threads leave it and come back: the button closes the latest thread of the list, then puts all back.
const LEAVE_ORDER = ['c1', 'c3', 'c4'];
function LeavingList() {
  const [left, setLeft] = useState(0);
  const exchanges = Object.fromEntries(Object.entries(CLOSING_EXCHANGES).map(([id, exchange]) => {
    const gone = LEAVE_ORDER.indexOf(id) >= 0 && LEAVE_ORDER.indexOf(id) < left;
    return [id, { ...exchange, archived: gone, ...(exchange.archived ? { closable: true } : {}), ...(gone ? { fork: 'closed' as const, closable: false } : {}) }];
  }));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-12)', alignItems: 'flex-start' }}>
      <Button onClick={() => setLeft(left < LEAVE_ORDER.length ? left + 1 : 0)}>{left < LEAVE_ORDER.length ? 'Close the latest thread' : 'Put them back'}</Button>
      <div className={HOME} style={{ ...homeSized, width: '100%', height: 480, display: 'flex', flexDirection: 'column' }}><ThreadInbox path={CHAT} exchanges={exchanges} messages={CLOSING} pending={[]} busy={false} selected={null} onOpen={() => {}} /></div>
    </div>
  );
}
function ClosingPanel({ id }: { id: string }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [root, answer] = [CLOSING.find((one) => one.id === id)!, CLOSING.find((one) => one.id === `${id}a`)!];
  return (
    <div className={HOME} style={{ ...homeSized, height: 260, display: 'flex', flexDirection: 'column' }}>
      <header className="view-bar home-bar threaded"><h1>{root.text}</h1><span className="home-bar-fill" /><div className="thb-tools"><ThreadPill exchange={CLOSING_EXCHANGES[id]} busy={false} /><ThreadMenu path={CHAT} id={id} exchange={CLOSING_EXCHANGES[id]} messages={2} openedAt={root.time} /></div></header>
      <div className="home-thread" style={{ position: 'relative', flex: 1 }} ref={setHost} />
      <div hidden>{host ? <Thread path={CHAT} root={root} exchange={CLOSING_EXCHANGES[id]} selected busy={false} project="Atelier" ahead={{ count: 0, last: null }} toggle={() => {}} panel={host}
        lead={<div className="j-row you"><div className="bubble">{root.text}</div></div>} body={<div className="th-it"><div className="th-c"><p>{answer.text}</p></div></div>} /> : null}</div>
    </div>
  );
}

// Ten threads of every kind, one never cut from the list, those closed under them.
const MANY: Message[] = [...WORKING, ...APART, ...Array.from({ length: 6 }, (_, at): Message => ({ id: `m${at}`, role: 'user', text: `Le point du ${at + 1} décembre, avec tout ce qui a bougé dans les dépôts`, time: NOW - (at + 2) * 86400 }))];
const MANY_EXCHANGES: Exchanges = { ...WORKING_EXCHANGES, ...APART_EXCHANGES, ...Object.fromEntries(Array.from({ length: 6 }, (_, at) => [`m${at}`, thread({ state: 'answered', last: NOW - (at + 2) * 86400, thread: `m${at}`, fork: 'closed', closable: at < 5, archived: at === 5, spans: [[`m${at}`, `m${at}`]] })])) };
const treeTask = (issue: string, stage: string, fields: Record<string, string>) => taskState(demoTask({ root: ROOT, path: `${ROOT}/${issue}`, issue, stage, ...fields }));
const TREE_TASKS = {
  w2: [
    treeTask('61', 'toi', { title: 'Payer avec une carte enregistrée', agent_status: 'blocked', waits_on_you: '1', wait_kind: 'question', bot: 'waiting', lane: 'waiting', since: String(NOW - 720) }),
    treeTask('58', 'working', { title: 'Page contact multilingue', agent_status: 'working', bot: 'working', lane: 'running', since: String(NOW - 3 * 3600) }),
  ],
  m3: [treeTask('44', 'merge', { title: 'Export des commandes en CSV', agent_status: 'done', pr: '53', ci: 'pass', waits_on_you: '1', wait_kind: 'merge', bot: 'available', lane: 'review', since: String(NOW - 5 * 3600) })],
};
function TreeStates() {
  const [task, setTask] = useState('');
  const [selected, setSelected] = useState<string | null>('w2');
  const column = { width: 247, padding: 'var(--space-8)', background: 'var(--pane)', borderRadius: 'var(--radius-card)', boxShadow: 'var(--outline-card)' };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 'var(--space-16)' }}>
      <div style={column}><ThreadTree path={CHAT} exchanges={MANY_EXCHANGES} messages={MANY} pending={PENDING_SENT.slice(0, 1)} busy={false} selected={task ? null : selected} now={NOW} onOpen={(id) => { setTask(''); setSelected(id); }} under={TREE_TASKS} openTask={task} onTask={(one) => setTask(one.path)} /></div>
      <div style={column}><ThreadTreeSkeleton /></div>
      <div style={column}><ThreadTree path={CHAT} exchanges={{}} messages={[]} pending={[]} busy={false} selected={null} now={NOW} onOpen={setSelected} /></div>
    </div>
  );
}

// A turn played in a thread of its own session, in the panel.
const PLAYED = '/omac-demo/turn-in-a-thread';
function PlayedThread() {
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const { chat, round } = usePlayedTurn(PLAYED, true, 'turn');
  const exchanges = useMemo(() => ({ e1: { ...WORKING_EXCHANGES.w1, thread: 'turn', spans: [['e1', 'e1']] as [string, string][] } }), []);
  const threads = useThreadView({ path: PLAYED, project: 'Atelier', exchanges, busy: false, panel, onSend: sendDemo, standing: 'e1' });
  return (
    <div className={HOME} style={{ ...homeSized, maxWidth: 760, display: 'flex', flexDirection: 'row' }}>
      <div className="home-thread" style={{ flex: '1 1 0', minWidth: 0, height: 560, position: 'relative' }} ref={setPanel} />
      <div hidden>{panel ? <Conversation key={round} path={PLAYED} chat={chat} lang={language()} working={false} starting={false} decisionsAside threads={threads} onSend={sendDemo} /> : null}</div>
    </div>
  );
}

export const threadsDemos: Demo[] = [
  {
    id: 'threads-tree', title: 'Threads in the project\'s panel',
    note: 'Wide (#2010), the threads are a tree in the project\'s panel: a line each, its state\'s dot (blue at work, orange when it waits on you, both at once when it does both, a ring once at rest), its first message cut to one line, how long since it moved; the state in words in its title. Those that wait on you first, then the last to move; eight, then « N more », but one open, at work, waiting or with a task under way is never among the hidden. Under a thread, its tasks under way, tied to it by a line (#2029): the dot of their state (accent at work, green its PR ready, citron when it waits on you, red failed), their number, their title and how long they have run. « Close » comes over the age on hover or focus; the closed ones unfold at the end. Beside it, while they load, and with none yet.',
    render: () => <TreeStates />,
  },
  {
    id: 'threads-closing', title: 'Closing a thread by hand',
    note: "On a companion whose threads run apart (#1977), « Close thread » on a thread that runs, in the list and in the menu ⋯ of the page's bar (#2033): its session writes its notebook section, then stops and frees its memory, without waiting for its idle time. At work, it ends its turn first and says so (« Closes after its turn »), then « Closing… », then it leaves the list (#1986) for « See the closed threads », the folded line above it; no confirmation, since a message in the thread opens it again and brings it back. A thread that rests by itself stays listed, « At rest » (a hollow dot), and can be closed too. Closed while a card still waits on you, the thread stays under « For you » until you answer.",
    render: () => (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 'var(--space-16)' }}>
        <div className={HOME} style={{ ...homeSized, gridColumn: '1 / -1' }}><ThreadInbox path={CHAT} exchanges={CLOSING_EXCHANGES} messages={CLOSING} pending={[]} busy={false} selected="c1" onOpen={() => {}} /></div>
        {['c1', 'c2', 'c3', 'c4', 'c5'].map((id) => <ClosingPanel key={id} id={id} />)}
      </div>
    ),
  },
  ...([
    ['w1', 'A thread at work', "The thread open shows what its own session does (#1992), from the send on until its turn ends, the main conversation at rest. Its steps are in the thread, under what it said."],
    ['w2', 'Two threads at work', 'Each its own line and its own text as it is written; the list shows both under way.'],
    ['w3', 'A thread at work with a card waiting', 'It says both, in its head and in the list: the work under way, and that it waits on you; it is listed under « For you ».'],
    ['w4', 'A thread whose turn is over', 'No line; the answer has its actions back, the others go on.'],
  ] as const).map(([open, title, note]): Demo => ({ id: `threads-work-${open}`, title, note, render: () => <WorkingThread open={open} /> })),
  { id: 'threads-turn', title: 'A turn in a thread, as it comes', note: 'The same steps, the same glide and the same writing as in the chat, in the thread open.', render: () => <PlayedThread /> },
  {
    id: 'threads-leaving', title: 'A closed thread leaves the list',
    note: "Closed, a thread folds where it stands and its neighbours slide to close the gap (at once with less motion asked); the first one brings the line « See the closed threads » above the list, where it stays readable. A day goes with its last thread.",
    render: () => <LeavingList />,
  },
  {
    id: 'threads-chat', title: "Companion's chat in threads",
    note: "The companion's chat as threads (#1767, #1788): each message of yours opens its thread, always folded in the chat to one line: who took part, its state (back at what time, waiting on you, under way with N agents), its last line, how many replies. A click opens it in the panel over the right column (here the request to Acme Docs's companion, lit in the chat): your message, « N replies », the steps in one line (« 6 steps · 37 s »), the messages, each agent launched in a live card (its steps with their counters, the command it runs now with its timer, how long, « Write to it », « Stop »), then its return; at its foot its own field. A reply sent there shows at once in the panel, the line's count grows with a glow, and nothing else in the chat moves. Esc or × closes it. A message answering no request of yours (the morning's) stays out of every thread.",
    render: () => <WithPanel open="u3">{(panel) => <ThreadsChat panel={panel} />}</WithPanel>,
  },
  {
    id: 'threads-states', title: 'Thread states',
    note: "In the panel, a task back opened (its report in its card), and under its card the companion's answer to omac's notice on it (#1799: « PR #53 opened for #44 »; the notice itself hidden). In the chat, a sub-agent at work (the command it runs and since when), a task back opened (its report in its card), an agent failed (« An agent failed », its error as its return), a message just sent and not answered yet.",
    render: () => <WithPanel open="s2">{(panel) => <ThreadsChat messages={STATES} exchanges={STATE_EXCHANGES} subagent busy panel={panel} />}</WithPanel>,
  },
  {
    id: 'threads-apart', title: 'Threads apart, one session each',
    note: "A companion whose threads run apart (#1801, PROJECT_COMPANION_THREADS=fork): each thread lives in its own session, a fork of the companion's conversation, so two threads are « Under way » at once and neither picks up the other's subject. A thread idle for a while, or closed by hand (threads-closing), writes its notebook section, then its session stops (« At rest », a hollow dot); your next message in it opens it again (« Starting… »). The companion's main conversation stays out of every thread. On a wide screen, a thread open: « Close thread » beside the cross.",
    render: () => (matchMedia('(max-width: 700px)').matches
      ? <div style={{ height: 560, display: 'flex', flexDirection: 'column', border: '1px solid var(--line)', borderRadius: 'var(--radius-card)', overflow: 'hidden', background: 'var(--pane)' }}><ThreadsChat messages={APART} exchanges={APART_EXCHANGES} /></div>
      : <WithPanel open="f1">{(panel) => <ThreadsChat messages={APART} exchanges={APART_EXCHANGES} panel={panel} />}</WithPanel>),
  },
  {
    id: 'threads-pending', title: 'A message being sent, in threads',
    note: "A message you send that opens a thread (#1795) is drawn as that thread's root from the start: the same bubble, as wide, at the same place, so that nothing moves once the Core confirms it. Only the line above it says where it stands until its time takes that place: being sent, held until the agent is free (« Cancel »), not delivered (its reason, « Resend », « Dismiss »). The first message, confirmed, for comparison.",
    render: () => <div style={{ height: 520, display: 'flex', flexDirection: 'column', border: '1px solid var(--line)', borderRadius: 'var(--radius-card)', overflow: 'hidden', background: 'var(--pane)' }}><PendingThreads /></div>,
  },
  {
    id: 'threads-requests', title: 'Requests from other companions',
    note: "A request another project's companion hands (#1877: a card « work for a project's companion » accepted, or companion_tell) opens its own thread. On the left, as what comes to you, in a card rather than your bubble: the project's tile and « Request from OMA suite », then the request's first useful line, never omac's mark. Open (OMA suite's Ads review), the panel shows the whole request folded under its line (« Show all »), then the companion's turn and its agent; a reply quotes that line and stays in the thread. Acme Docs's question, answered, and a message of yours between them for comparison. On a phone, the chat alone: a tap opens the thread full screen.",
    render: () => (matchMedia('(max-width: 700px)').matches
      ? <div style={{ height: 720, display: 'flex', flexDirection: 'column', border: '1px solid var(--line)', borderRadius: 'var(--radius-card)', overflow: 'hidden', background: 'var(--pane)' }}><ThreadsChat messages={ASKED} exchanges={ASKED_EXCHANGES} subagent /></div>
      : <WithPanel open="q3">{(panel) => <ThreadsChat messages={ASKED} exchanges={ASKED_EXCHANGES} subagent panel={panel} />}</WithPanel>),
  },
  {
    id: 'threads-requests-list', title: 'Requests in the threads list',
    note: "The threads list of a project's home (#1877): a request from another companion is named by its project's tile and « Request from … », then its line; its states are those of any thread (at work, waiting on you, answered).",
    render: () => <div style={{ height: 360, display: 'flex', flexDirection: 'column', border: '1px solid var(--line)', borderRadius: 'var(--radius-card)', overflow: 'hidden', background: 'var(--pane)' }}><ThreadInbox path={CHAT} exchanges={ASKED_EXCHANGES} messages={ASKED} pending={[]} busy={false} selected="q3" onOpen={() => {}} /></div>,
  },
  {
    id: 'threads-opening', title: 'A thread that starts',
    note: "On a companion whose threads run apart (#1862), a message that opens a thread is listed at once with what becomes of it: « Starting… » while its session starts (a few seconds), « Waits for a place » when as many as allowed already run. The chat says the same above its bubble.",
    render: () => <div style={{ height: 420, display: 'flex', flexDirection: 'column', border: '1px solid var(--line)', borderRadius: 'var(--radius-card)', overflow: 'hidden', background: 'var(--pane)' }}><ThreadInbox path={CHAT} exchanges={APART_EXCHANGES} messages={APART} pending={PENDING_APART} busy={false} selected="f1" onOpen={() => {}} /></div>,
  },
];
