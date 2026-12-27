import { type ReactNode, useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { DemoSheet } from '@omac/cockpit/web/ds/DemoSheet.tsx';
import { DEMO_AT, demoTask } from '@omac/cockpit/web/ds/sample.ts';
import { createStore } from '@omac/cockpit/web/store.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { type AgentLook, type RecapLine, agentList } from './agentList.ts';
import { NO_FILTER, type TowerTab, type TowerUi, TowerView, type TowerData } from './AgentsTower.tsx';
import { DemoHistory } from './History.demo.tsx';
import { demoLoop } from './Loop.demo.tsx';

// The day of the redesign's mockup (docs/mockups/cockpit-redesign.html#agents): two agents wait on you, five work, on
// this server and a worker, eight PRs merged today.
const OMAC = { root: '/omac-demo/omac', project: 'OMA suite' };
const SHOP = { root: '/omac-demo/shop', project: 'La Boutique Éphémère' };
const PROG = { root: '/omac-demo/prog', project: 'Initech' };
const iso = (ago: number) => new Date((DEMO_AT - ago) * 1000).toISOString();
const working = { stage: 'working', bot: 'working', working: '1', lane: 'running', agent_status: 'working' };
const tasks: Task[] = [
  demoTask({ ...OMAC, path: '/omac-demo/omac', stage: 'main', orchestrator: '1', companion: '1', bot: 'working', working: '1', since: String(DEMO_AT - 60) }),
  demoTask({ ...OMAC, path: '/omac-demo/omac-wt/1751', stage: 'toi', mode: 'plan-code', issue: '1751', title: 'Le tri entrant confie une demande au compagnon du projet au lieu de la rendre en étapes manuelles', worker: 'ax-perso', since: String(DEMO_AT - 600), started_at: iso(72 * 60), waits_on_you: '1', wait_kind: 'plan', bot: 'waiting', lane: 'waiting', status_line: 'Plan prêt : attend ta validation' }),
  demoTask({ ...SHOP, path: '/omac-demo/shop-wt/749', stage: 'toi', mode: 'code', issue: '749', title: 'Suivi des achats et du tunnel de paiement sur la boutique : purchase côté serveur', since: String(DEMO_AT - 400), started_at: iso(2 * 86400 + 3600), waits_on_you: '1', wait_kind: 'merge', bot: 'waiting', lane: 'waiting', status_line: 'PR #810 prête : à fusionner' }),
  demoTask({ ...OMAC, path: '/omac-demo/omac-wt/free-redesign', ...working, mode: 'free', title: 'Re-design du cockpit sur maquette artefact', since: String(DEMO_AT - 20), started_at: iso(160 * 60), status_line: 'Publie accueil-projet-A v15' }),
  demoTask({ ...OMAC, path: '/omac-demo/omac-wt/1745', ...working, mode: 'code', issue: '1745', title: "Sous chaque message du chat du compagnon, ce qu'il a lancé et où ça en est ; chaque échange se replie", worker: 'ax-perso', since: String(DEMO_AT - 30), started_at: iso(48 * 60), status_line: 'Lance node --test turns.test.ts' }),
  demoTask({ ...OMAC, path: '/omac-demo/omac-wt/1746', ...working, mode: 'code', issue: '1746', title: "@machine dans le chat du compagnon : choisir où part une tâche en l'écrivant", worker: 'ax-perso', since: String(DEMO_AT - 40), started_at: iso(35 * 60), status_line: 'Résout un conflit avec main dans Composer.tsx' }),
  demoTask({ ...PROG, path: '/omac-demo/prog-wt/10', ...working, mode: 'code', issue: '10', title: 'Fiche programme dans le tableau de bord, avec les compléments à saisir dans le hub', worker: 'ax-perso', since: String(DEMO_AT - 50), started_at: iso(65 * 60), status_line: 'Écrit la fiche programme' }),
  demoTask({ ...OMAC, path: '/omac-demo/omac-wt/1740', stage: 'review', issue: '1740', title: 'Rappels à une date : un watch qui réveille le compagnon', pr: '1747', merged_at: iso(150 * 60), since: String(DEMO_AT - 9000) }),
];
// What is no longer alive (#2045): two tasks set aside, a merged one whose worktree was kept, a PR closed without a merge.
const over: Task[] = [
  demoTask({ ...SHOP, path: '/omac-demo/shop-wt/702', stage: 'parked', issue: '702', title: 'Comparer trois prestataires de paiement avant de choisir', status_line: 'De côté', since: String(DEMO_AT - 4 * 3600), started_at: iso(3 * 86400) }),
  demoTask({ ...PROG, path: '/omac-demo/prog-wt/6', stage: 'parked', issue: '6', title: 'Exporter les programmes en PDF', status_line: 'De côté', since: String(DEMO_AT - 6 * 86400), started_at: iso(8 * 86400), idle: '1' }),
  demoTask({ ...OMAC, path: '/omac-demo/omac-wt/1702', stage: 'cleanup', issue: '1702', title: 'Le compagnon attend une vraie question', pr: '1710', merged_at: iso(3 * 86400), since: String(DEMO_AT - 3 * 86400) }),
  demoTask({ ...PROG, path: '/omac-demo/prog-wt/4', stage: 'cleanup', issue: '4', title: 'Essai de mise en page sur deux colonnes', pr: '5', since: String(DEMO_AT - 2 * 86400) }),
];
const recaps: RecapLine[] = [
  [1733, 1744, 'Les passes observe et relay prennent 4 fois moins de CPU', 5 * 3600],
  [1736, 1742, "Le compagnon vit sur l'accueil de son projet", 5.5 * 3600],
  [1738, 1741, 'Le compagnon confie la lecture à Haiku et le tri à Sonnet', 5.6 * 3600],
].map(([number, pr, title, ago]) => ({ root: OMAC.root, number: Number(number), project: OMAC.project, pr: String(pr), ts: DEMO_AT - Number(ago), recap: { outcome: 'merged', issue: { title: String(title) } } }));
const look = (task: Task): AgentLook => ({ bot: task.bot as AgentLook['bot'], waits: task.waits_on_you === '1', kind: task.wait_kind, status: task.status_line ?? '' });
const listOf = (all: Task[]) => agentList({ tasks: all, routines: [], projects: [OMAC, SHOP, PROG], look, now: DEMO_AT });
const list = listOf(tasks);
const say = (id: number, text: string) => ({ id, role: 'agent', text });
const tool = (id: number, name: string, target: string, status?: 'ok' | 'failed') => ({ id, role: 'tool', text: name, detail: target, ...(status ? { status } : {}) });
const chats = {
  '/omac-demo/omac-wt/1751': [tool(1, 'Read', 'packages/agents/core/triage.ts', 'ok'), tool(2, 'Grep', 'companionProjects', 'ok'), say(3, "Je propose une nouvelle sorte « companion » dans le tri : le brief cite la demande, la liste des projets avec compagnon vient du Core, l'acceptation la transmet une seule fois."), tool(4, 'Write', 'PLAN.md', 'ok')],
  '/omac-demo/omac-wt/1745': [tool(1, 'Edit', 'packages/code/web/src/turns.ts', 'ok'), tool(2, 'Bash', 'node --test turns.test.ts', 'failed'), say(3, "Le test voit l'échange replié ; je corrige l'ordre des lancements."), tool(4, 'Edit', 'packages/code/web/src/turns.ts', 'ok'), tool(5, 'Bash', 'node --test turns.test.ts')],
};
const data = (loaded = true): TowerData => ({ list, tasks, recaps, vpsLabel: 'VPS', here: false, loaded, projects: [OMAC, SHOP, PROG], machines: [{ name: 'VPS', online: true }, { name: 'ax-perso', online: true }, { name: 'mac-atelier', online: false }], offline: { chats } });
const ui = (more: Partial<TowerUi> = {}) => createStore<TowerUi>({ by: 'state', ...NO_FILTER, ...more });
const withOver = (): TowerData => ({ ...data(), list: listOf([...tasks, ...over]), tasks: [...tasks, ...over], loop: demoLoop });
const frame = (node: ReactNode, width: number | string = '100%') => <div style={{ width, height: 760, display: 'flex' }}>{node}</div>;

function Tower({ first = '', ...props }: { data: TowerData; now: number; ui: ReturnType<typeof ui>; wide: boolean; first?: TowerTab }) {
  const [tab, setTab] = useState<TowerTab>(first);
  return <TowerView {...props} tab={tab} onTab={setTab} history={(wide) => <DemoHistory wide={wide} onBack={() => setTab('')} />} />;
}

export const agentsDemos: Demo[] = [
  {
    id: 'agents-tower', title: 'Agents · by state',
    note: "The control tower of the agents alive, every project (#1759, #2015, docs/mockups/cockpit-iso.html). The panel beside the rail starts an agent and filters them by state, machine or project, each with its count. The 380 px list: what waits on you first, then what works, then those finished in 24 h; a row its project's icon, its title on two lines, its last action, how long it lives. On the right the agent picked: its state, its title, what it is at, the decision it waits for, its last steps, then its conversation, its diff and its front.",
    render: () => <DemoSheet><Tower data={data()} now={DEMO_AT} ui={ui()} wide /></DemoSheet>,
  },
  {
    id: 'agents-tower-machine', title: 'Agents · one machine',
    note: 'A machine picked in the panel: its agents only, one at work open, its last command failed.',
    render: () => <DemoSheet><Tower data={data()} now={DEMO_AT} ui={ui({ machine: 'ax-perso', open: '/omac-demo/omac-wt/1745' })} wide /></DemoSheet>,
  },
  {
    id: 'agents-tower-phone', title: 'Agents · phone',
    note: 'A phone: the bar wraps, with the project and the grouping, the list fills the page; a row opens the agent.',
    render: () => <div className="todo-demo-phones">{[ui(), ui({ open: '/omac-demo/omac-wt/1751' })].map((store, at) => <div key={at} className="todo-demo phone">{frame(<Tower data={data()} now={DEMO_AT} ui={store} wide={false} />)}</div>)}</div>,
  },
  {
    id: 'agents-tower-loading', title: 'Agents · loading',
    note: 'Before the state is read, rows drawn as the real ones, grey bars that breathe.',
    render: () => <DemoSheet><Tower data={{ ...data(false), list: { mine: [], recent: [], idle: [] }, recaps: [] }} now={DEMO_AT} ui={ui()} wide /></DemoSheet>,
  },
  {
    id: 'agents-tower-empty', title: 'Agents · none alive',
    note: 'No agent alive: the list says so, the pane shows the empty state.',
    render: () => <DemoSheet><Tower data={{ ...data(), list: { mine: [], recent: [], idle: [] }, recaps: [] }} now={DEMO_AT} ui={ui()} wide /></DemoSheet>,
  },
  {
    id: 'agents-tower-history', title: 'Agents · History',
    note: "Under « Finished » in the panel, the History (#1560, #2045): what is over, the latest first, filtered by its tabs, drawn with the agents' rows; the one picked opens beside. The panel also counts the tasks set aside and the loops, each line only when there is one.",
    render: () => <DemoSheet><Tower data={withOver()} now={DEMO_AT} ui={ui()} wide first="history" /></DemoSheet>,
  },
  {
    id: 'agents-tower-parked', title: 'Agents · set aside',
    note: 'The tasks set aside, the last one first; Resume puts the one picked back at work.',
    render: () => <DemoSheet><Tower data={withOver()} now={DEMO_AT} ui={ui({ state: 'parked' })} wide /></DemoSheet>,
  },
  {
    id: 'agents-tower-loops', title: 'Agents · loops',
    note: 'The loops of every project: how far each is, in the citron when one needs you; open, one row per issue with its step, its reason and its actions.',
    render: () => <DemoSheet><Tower data={withOver()} now={DEMO_AT} ui={ui()} wide first="loops" /></DemoSheet>,
  },
  {
    id: 'agents-tower-finished', title: 'Agents · finished',
    note: 'Those finished in 24 h, then the ones whose worktree is still there: each opens on its page, where it is cleaned up.',
    render: () => <DemoSheet><Tower data={withOver()} now={DEMO_AT} ui={ui({ state: 'done' })} wide /></DemoSheet>,
  },
  {
    id: 'agents-tower-phone-foot', title: 'Agents · phone, what is over',
    note: 'A phone has no panel: the tasks set aside, those finished, then the loops and the History, at the foot of the list.',
    render: () => <div className="todo-demo-phones">{(['', 'loops'] as const).map((first) => <div key={first} className="todo-demo phone"><div style={{ height: first ? 760 : 1900, display: 'flex' }}><Tower data={withOver()} now={DEMO_AT} ui={ui()} wide={false} first={first} /></div></div>)}</div>,
  },
];
