import type { ReactElement } from 'react';
import type { Demo } from './ds/demos.ts';
import { t } from './i18n.ts';
import { MachinesView, type Here, type Machine, type MachineTask, type ServerUpdate, type SpaceShare, type WorkerEntry } from './Machines.tsx';
import { ResourcesCard } from './Resources.tsx';
import { serverMemory, type WorkspaceResources } from './resources.ts';
import type { HealthData } from './panels.ts';

// The Machines view as the redesign's mockup draws it (#1772): this server loaded, ax-perso and vps-annexe online,
// mac-atelier lost for 6 h with an older omac; the band says it, Update all names it.
const now = Math.floor(Date.now() / 1000);
const COMMIT = '0f45cdb2a1b2c3d4e5f60718293a4b5c6d7e8f9a';
const here: Here = { omac: { commit: COMMIT, date: '2026-12-09T20:00:00Z' }, protocol: 3, silent: 60, lost: 600, offlineWarn: 345600, gh: 'octo-dev', versions: { claude: '2.1.337' } };
const task = (path: string, project: string, title: string, fields: Partial<MachineTask> = {}): MachineTask => ({ path, project, issue: '', title, working: true, since: String(now - 18 * 60), ...fields });
const machine = (fields: Partial<Machine> & Pick<Machine, 'id' | 'name'>): Machine => ({
  state: 'online', seenAt: now - 25, late: false, blocked: false, server: false, kind: 'Worker', workspace: 'Travail', host: fields.name, os: 'Ubuntu 24.04',
  cpu: 0.1, memory: 0.1, disk: 0.1, agents: 0, limit: null, tasks: [], omac: here.omac, protocol: 3, gap: null, freeMb: 13800, totalMb: 15053,
  gh: 'octo-dev', claude: '2.1.337', worker: null, ...fields,
});
// The server as the real one: two agents at work under a limit of 2, nineteen companions asleep beside them.
const ASLEEP = ['Agence', 'Initech', 'Acme Mobile', 'Hooli', 'shop-ops', 'Vandelay', 'SafeGate', 'O-ZE', 'MK Plast', 'Maison Cobalt', 'La Boutique', 'Acme Docs', 'Wiki', 'Blog', 'Atelier', 'Studio', 'Labo', 'Notes', 'Site'];
const lostWorker: WorkerEntry = { name: 'mac-atelier', seenAt: now - 6 * 3600, online: false, inventory: { protocol: 3, omac: { commit: '33d413d0aa', date: '2026-12-01T09:00:00Z' } }, update: null };
// The pools (#1813): ax-perso lacks a plugin whose install failed and a skill of the hub, kept its own impeccable; vps-annexe aligned.
const failedPool: WorkerEntry = {
  name: 'ax-perso', seenAt: now - 25, online: true, update: null, poolAlign: null,
  inventory: { protocol: 3, omac: here.omac, pool: {
    at: now - 4 * 60, state: 'failed', missing: ['skill audit-tracking'],
    failed: [{ item: 'plugin frontend-design@claude-plugins-official', reason: 'Error: marketplace claude-plugins-official could not be reached' }, { item: 'repo acme-skill-hub', reason: 'gh: Could not resolve to a Repository with the name Acme-Agency/acme-skill-hub' }],
    kept: [{ item: 'skill impeccable', path: '~/.claude/skills/impeccable' }],
  } },
};
const alignedPool: WorkerEntry = { name: 'vps-annexe', seenAt: now - 24, online: true, update: null, inventory: { protocol: 3, omac: here.omac, pool: { at: now - 3600, state: 'ok', missing: [], failed: [], kept: [] } } };
const rows: Machine[] = [
  machine({
    id: '', name: 'vps', server: true, kind: 'Serveur · Core', state: 'loaded', seenAt: now, host: 'omac-internal', os: 'Ubuntu 24.04.5 LTS', cpu: 0.73, memory: 0.51, disk: 0.71,
    agents: 2, limit: 2, freeMb: 7680, totalMb: 15565,
    slice: { state: 'on', memoryMb: 3280, highMb: 6226, maxMb: 7782, weight: 20, active: true, cpu: 140 }, tasks: [
      task('/w/oma/main', 'OMA suite', 'Session de re-design sur maquette', { companion: true, since: String(now - 112 * 60) }),
      task('/w/oma/1772', 'OMA suite', '#1772 Machines, un tableau des machines', { since: String(now - 26 * 60) }),
      ...ASLEEP.map((project, index) => task(`/w/c${index}/main`, project, `Compagnon de ${project}`, { companion: true, asleep: true })),
    ],
  }),
  machine({
    id: 'ax-perso', name: 'ax-perso', cpu: 0.42, memory: 0.15, disk: 0.07, agents: 11, freeMb: 19660, totalMb: 23142, claude: '2.1.334', worker: failedPool, tasks: [
      task('/w/oma/1759', 'OMA suite', '#1759 Agents, la tour de contrôle'),
      task('/w/oma/1765', 'OMA suite', '#1765 Les réglages en 5 groupes', { since: String(now - 64 * 60) }),
      task('/w/shop/88', 'shop-ops', '#88 Le panier garde ses articles', { since: String(now - 7 * 60) }),
      task('/w/blog/12', 'Acme Mobile', '#12 Un flux RSS', { working: false, since: String(now - 3 * 3600) }),
      task('/w/lock/40', 'Hooli', '#40 Les relances par e-mail', { since: String(now - 41 * 60) }),
      ...[1801, 1802, 1803, 1804, 1805, 1806].map((issue) => task(`/w/oma/${issue}`, 'OMA suite', `#${issue} Une tâche de la boucle`, { since: String(now - (issue - 1790) * 60) })),
    ],
  }),
  machine({ id: 'vps-annexe', name: 'vps-annexe', workspace: 'Perso', seenAt: now - 24, cpu: 0, memory: 0.06, disk: 0.01, gh: 'octo-perso', freeMb: 14130, totalMb: 15053, worker: alignedPool,
    slice: { state: 'off', why: 'no systemd user manager' } }),
  machine({
    id: 'mac-atelier', name: 'mac-atelier', state: 'lost', seenAt: now - 6 * 3600, os: 'macOS 15', late: true, cpu: null, memory: null, disk: null, limit: 8,
    omac: lostWorker.inventory.omac!, freeMb: 3280, totalMb: null, claude: '2.1.334', worker: lostWorker,
    starts: [{ task: '/w/shop#92', worker: 'mac-atelier', at: now - 3 * 3600, title: 'Le panier vide propose une suite', sent: false }, { task: '/w/oma#free-notes-1a2b', worker: 'mac-atelier', at: now - 25 * 60, title: 'Relire les notes de version', sent: false }],
    gap: { tone: 'warn', text: 'Un omac plus ancien que celui du serveur' },
  }),
];
// Workers behind this server (#1999): one whose agents work takes the task now and updates once they stop, a free one updates first.
const OLDER = { commit: '33d413d0aa', date: '2026-12-01T09:00:00Z' };
const olderWorker = (name: string, updateWanted: number): WorkerEntry => ({ name, seenAt: now - 20, online: true, inventory: { protocol: 3, omac: OLDER }, update: null, updateWanted });
const gap = { tone: 'warn' as const, text: t('machines.gap.older') };
const starting = { at: now - 12, task: '/w/shop#93', title: 'Le panier garde ses articles' };
const behindRows = (rows: Machine[]): Machine[] => rows.map((one) => {
  if (one.id === 'ax-perso') return { ...one, late: true, gap, omac: OLDER, worker: olderWorker(one.id, 1), tasks: one.tasks.slice(0, 2), agents: 3, starts: [{ ...starting, worker: one.id, sent: true }] };
  if (one.id === 'vps-annexe') return { ...one, late: true, gap, omac: OLDER, worker: olderWorker(one.id, 0), starts: [{ ...starting, worker: one.id, sent: false }] };
  return one;
});
const spaces: SpaceShare[] = [
  { id: 'work', name: 'Travail', color: 0, mb: 5840, sessions: 21, machines: ['ax-perso', 'vps'] },
  { id: 'perso', name: 'Perso', color: 4, mb: 615, sessions: 2, machines: ['vps-annexe'] },
];
const memory = { totalMb: 15565, usedMb: 7885, freeMb: 7680, shares: [5840, 615], otherMb: 1430 };
const current: ServerUpdate = { behind: 0, restart: 0, rollback: 'b81f0e2', busy: false, status: '', error: '', output: '', pending: [], pulled: [] };
const busy: ServerUpdate = { ...current, busy: true, status: 'Récupération de la nouvelle version…' };
const none = () => undefined;
const handlers = { onUpdate: none, onUpdateAll: none, onUpdateServer: none, onRollback: none };
const night = { tone: 'bad' as const, title: '3 tests en échec cette nuit', sub: '09/12 · tâche de réparation #1771', action: { label: 'Voir', run: none } };
// Opened alone (/demo#ID), the view fills the window as in the cockpit, to compare with the mockup at 1440 × 900.
const frame = (id: string, child: ReactElement) => <div className={`m-demo${location.hash === `#${id}` ? ' alone' : ''}`}>{child}</div>;
const base = { here, machines: rows, spaces, memory, now, placement: 'ax-perso', preferred: 'ax-perso', ...handlers };

const GB = 1073741824;
const gauge = (ratio: number, total: number) => ({ used: ratio * total, total, ratio, level: 'ok' as const });
const health: HealthData = {
  cpu: { ...gauge(0.31, 4), load: [1.2, 1.4, 1.1], cores: 4, quota: null }, memory: { ...gauge(0.62, 16 * GB), availableMb: 6200 }, swap: null,
  disks: [{ path: '~', ...gauge(0.48, 160 * GB) }], uptime: 86400 * 9, host: 'omac-vps', os: 'Ubuntu 24.04 LTS', agents: 3, docker: 2, worst: null,
};
const workspaceRows: WorkspaceResources[] = [
  { id: 'work', name: 'Travail', color: 0, sessions: 14, mb: 4300, machines: [{ machine: '', tasks: 1 }, { machine: 'ax-perso', tasks: 6 }], account: 'claude', asleep: [{ project: 'docs', since: String(now - 3 * 86400) }] },
  { id: 'perso', name: 'Perso', color: 4, sessions: 3, mb: 1100, machines: [{ machine: 'vps-annexe', tasks: 2 }], account: 'claude-perso', asleep: [] },
];
const records = [{ id: 'claude', limits: [{ label: 'Current session', percent: 64 }], limitsFetchedAt: Date.now() }];

export const machinesDemos: Demo[] = [
  {
    id: 'machines-view', title: 'MachinesView',
    note: 'The Machines view (#1772, #2022, docs/mockups/cockpit-iso-vues.html): the bar (count, online, agents; Add a machine, Update all whose hover names the late machines), no band for mac-atelier, switched off 6 h ago (#1816: only « Offline », grey, before 96 h without a heartbeat), one table of the machines (state dot, name and kind · workspace, a dot per agent and its limit, CPU / memory / disk bars green, orange from 65 %, red from 85 %, omac sha with ✓ or « behind », state and last contact; an offline one hollow, « offline for N h » instead of its resources), the server\'s memory by workspace, and the machine picked in a 400 px panel: gauges, its agents (a click opens the task), its settings (agents limit in − / +), its version and update. Default pick: the shown workspace\'s machine while it is up.',
    render: () => frame('machines-view', <MachinesView {...base} server={current} />),
  },
  {
    id: 'machines-server', title: 'MachinesView, this server picked',
    note: 'This server picked: the night\'s tests red as a note with View, its companions as agents, its agents\' slice (#1790: what they use together against its max, where they slow down, their CPU and weight), Restart, and the rollback as a quiet link under its version.',
    render: () => frame('machines-server', <MachinesView {...base} server={current} serverNotes={[night]} picked="" />),
  },
  {
    id: 'machines-lost', title: 'MachinesView, an offline machine picked',
    note: 'An offline machine picked: grey dot, no gauges, « omac older than the server » with « updated on its return, at the next start », its memory at last contact, Update; the starts that wait for its return, each with Cancel (#1964).',
    render: () => frame('machines-lost', <MachinesView {...base} server={current} picked="mac-atelier" />),
  },
  {
    id: 'machines-behind-busy', title: 'MachinesView, a busy worker behind this server',
    note: 'ax-perso picked (#1999): an older omac, two agents at work and a task being started there now; its update is planned, once its last agent stops.',
    render: () => frame('machines-behind-busy', <MachinesView {...base} machines={behindRows(rows)} server={current} picked="ax-perso" />),
  },
  {
    id: 'machines-behind-free', title: 'MachinesView, a free worker behind this server',
    note: 'vps-annexe picked (#1999): an older omac and no agent; it updates before its next task, the start waits for that.',
    render: () => frame('machines-behind-free', <MachinesView {...base} machines={behindRows(rows)} server={current} picked="vps-annexe" />),
  },
  {
    id: 'machines-offline-long', title: 'MachinesView, a machine offline past 96 h',
    note: 'mac-atelier silent for 4 days (#1816): the band « mac-atelier offline · for 4 d · its tasks go to ax-perso », View picks it.',
    render: () => frame('machines-offline-long', <MachinesView {...base} machines={rows.map((one) => (one.id === 'mac-atelier' ? { ...one, seenAt: now - 100 * 3600 } : one))} server={current} />),
  },
  {
    id: 'machines-pool', title: 'MachinesView, a worker whose pool failed',
    note: 'ax-perso picked (#1813): « incomplete pool » beside its name in the table; its Plugins and skills block says the alignment failed, each item that failed in red with its reason and each one missing in orange, the skill kept as found on the machine, and Align. vps-annexe\'s says Aligned with the server.',
    render: () => frame('machines-pool', <MachinesView {...base} server={current} picked="ax-perso" />),
  },
  {
    id: 'machines-unbounded', title: 'MachinesView, agents unbounded on a worker',
    note: 'vps-annexe picked: no systemd user manager there, so its agents run as before and the slice section says why, once (#1790).',
    render: () => frame('machines-unbounded', <MachinesView {...base} server={current} picked="vps-annexe" />),
  },
  {
    id: 'machines-quiet', title: 'MachinesView, no alert, update running',
    note: 'Every machine up and current: no band; this server updating (Update all busy, its version says what it does).',
    render: () => frame('machines-quiet', <MachinesView {...base} machines={rows.slice(0, 3)} server={busy} picked="" />),
  },
  {
    id: 'machines-resources', title: 'ResourcesCard, what each workspace costs',
    note: 'The resources card (#1689) on a workspace\'s page (Settings › Workspaces): the server\'s memory as one bar cut by workspace, that workspace\'s line alone.',
    render: () => <div style={{ maxWidth: 480 }}><ResourcesCard rows={workspaceRows} memory={serverMemory(health.memory, workspaceRows)} records={records} now={Date.now()} only="perso" /></div>,
  },
];
