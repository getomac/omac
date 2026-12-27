import { useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { type FleetAccount, type FleetAlert, type FleetDashboardProps, type FleetLive, type FleetMachine, FleetDashboardView } from './FleetDashboard.tsx';
import type { FleetAnswer, FleetBucket, FleetPeriod } from './fleetDashboard.ts';

// The mockup's day (docs/mockups/cockpit-redesign.html): 9 December 2026, a little past 21 h, local time.
const NOW = new Date(2026, 11, 9, 21, 12).getTime() / 1000;
const MIDNIGHT = new Date(2026, 11, 9).getTime() / 1000;
const ROOTS: Record<string, string> = { '/p/omac': 'OMA suite', '/p/agence': 'Agence', '/p/docs': 'Acme Docs', '/p/lbe': 'La Boutique Éphémère' };
const nameOf = (root: string) => ROOTS[root] ?? root;
const nothing = () => {};

// Turns per hour by project, from midnight to now.
const HOURS: Record<string, number>[] = [
  { '/p/omac': 2 }, {}, {}, { '/p/omac': 3 }, {}, {}, { '/p/omac': 1 }, {}, { '/p/omac': 1, '/p/agence': 3 }, { '/p/omac': 3, '/p/agence': 3 },
  { '/p/omac': 17, '/p/agence': 1 }, { '/p/omac': 24, '/p/agence': 1, '/p/docs': 1 }, { '/p/omac': 19, '/p/agence': 1, '/p/lbe': 1 }, { '/p/omac': 8, '/p/agence': 1 },
  { '/p/omac': 29, '/p/agence': 1 }, { '/p/omac': 18, '/p/agence': 1 }, { '/p/omac': 22, '/p/agence': 1, '/p/docs': 1 }, { '/p/omac': 20, '/p/agence': 1, '/p/lbe': 1 },
  { '/p/omac': 22, '/p/agence': 3 }, { '/p/omac': 11, '/p/agence': 3 }, { '/p/omac': 26, '/p/agence': 1 }, { '/p/omac': 54, '/p/agence': 1 },
];
const TITLES = [
  [1763, 'Le rail suit la maquette ajustée, repère qui glisse, bulles, sans Tableau ni Backlog', '20:49'],
  [1761, 'Une seule barre à gauche, les vues et les projets', '20:19'],
  [1753, 'Le tri entrant confie une demande au compagnon du projet', '16:53'],
  [1754, "Réglages du projet sur place dans l'accueil, sans onglets", '16:45'],
  [1750, "Sous chaque message du chat du compagnon, ce qu'il a lancé et où ça en est", '16:19'],
  [1749, '@machine dans le chat du compagnon : choisir où part une tâche', '15:52'],
  [1748, 'Les cartes de décision forment un tas, hauteur fixe', '14:40'],
  [1747, 'Rappels à une date : un watch qui réveille le compagnon', '14:32'],
  [1744, 'Les passes observe et relay prennent 4 fois moins de CPU', '13:55'],
  [1742, "Le compagnon vit sur l'accueil de son projet", '13:30'],
] as const;
const at = (clock: string) => MIDNIGHT + Number(clock.slice(0, 2)) * 3600 + Number(clock.slice(3)) * 60;
const merged = [
  ...TITLES.map(([number, title, clock]) => ({ root: '/p/omac', number, title, at: at(clock) })),
  ...Array.from({ length: 12 }, (_, index) => ({ root: index % 3 ? '/p/omac' : '/p/lbe', number: 1730 - index, title: `Une livraison plus ancienne du jour, numéro ${index + 1}`, at: at('13:00') - index * 2400 })),
];
const MERGES_BY_HOUR = merged.reduce<number[]>((hours, row) => {
  hours[Math.floor((row.at - MIDNIGHT) / 3600)] += 1;
  return hours;
}, Array(24).fill(0));
const today: FleetAnswer = {
  period: 'today',
  buckets: Array.from({ length: 24 }, (_, hour): FleetBucket => {
    const projects = HOURS[hour] ?? {};
    const turns = Object.values(projects).reduce((sum, n) => sum + n, 0);
    return { at: MIDNIGHT + hour * 3600, turns, deliveries: Math.round(turns / 15), merges: MERGES_BY_HOUR[hour], agents: Object.keys(projects).length + (turns > 20 ? 1 : 0), projects };
  }),
  previous: { turns: 307, deliveries: 19, merges: 16 },
  merged,
};
const week: FleetAnswer = {
  period: '7d',
  buckets: [212, 264, 98, 40, 301, 280, 348].map((turns, day): FleetBucket => ({
    at: MIDNIGHT - (6 - day) * 86400, turns, deliveries: Math.round(turns / 15), merges: Math.round(turns / 16), agents: Math.round(turns / 50),
    projects: { '/p/omac': Math.round(turns * 0.8), '/p/agence': Math.round(turns * 0.12), '/p/lbe': turns - Math.round(turns * 0.8) - Math.round(turns * 0.12) },
  })),
  previous: { turns: 1290, deliveries: 81, merges: 70 },
  merged: merged.map((row, index) => ({ ...row, at: row.at - (index % 7) * 86400 })),
};
const empty: FleetAnswer = { period: 'today', buckets: today.buckets.map((one) => ({ ...one, turns: 0, deliveries: 0, merges: 0, agents: 0, projects: {} })), previous: { turns: 12, deliveries: 1, merges: 2 }, merged: [] };

const accounts: FleetAccount[] = [
  { id: 'claude', name: 'Claude', shortLeft: 0.78, weekLeft: 0.93, paceGap: 0.3 },
  { id: 'claude-perso', name: 'Claude perso', shortLeft: 1, weekLeft: 0.86, paceGap: -4.2 },
  { id: 'claude-pro', name: 'Claude pro', shortLeft: 0.22, weekLeft: 0.4, paceGap: 9.1 },
];
const machines: FleetMachine[] = [
  { name: '', label: 'vps', online: true, load: 1, agents: 3 },
  { name: 'ax-perso', label: 'ax-perso', online: true, load: 0.77, agents: 3 },
  { name: 'vps-annexe', label: 'vps-annexe', online: true, load: 0.06, agents: 0 },
  { name: 'mac-atelier', label: 'mac-atelier', online: false, load: null, agents: 0 },
];
const live: FleetLive[] = [
  { key: 'a', project: 'OMA suite', title: 'Session de re-design', since: NOW - 240, machine: 'vps', onOpen: nothing },
  { key: 'b', project: 'OMA suite', title: '#1758 · Construire la liste et la carte ouverte', since: NOW - 52 * 60, machine: 'ax-perso', onOpen: nothing },
  { key: 'c', project: 'OMA suite', title: '#1756 · Vérifier, capturer, rapporter', since: NOW - 52 * 60, machine: 'ax-perso', onOpen: nothing },
];
const alert: FleetAlert = { kind: 'Conflit', subject: "Contacts e-commerce et paniers abandonnés dans HubSpot depuis l'API", project: 'La Boutique Éphémère', onOpen: nothing };

// 1:40 at night: the day has just begun, now under its column and 00h's label gone.
const EARLY = MIDNIGHT + 100 * 60;
const early: FleetAnswer = {
  period: 'today',
  buckets: today.buckets.map((one, hour) => (hour <= 1 ? one : { ...one, turns: 0, deliveries: 0, merges: 0, agents: 0, projects: {} })),
  previous: { turns: 6, deliveries: 1, merges: 0 },
  merged: [],
};
const ANSWERS: Record<FleetPeriod, FleetAnswer> = { '1h': today, today, '7d': week, '30d': week };

function Live(fields: Partial<FleetDashboardProps> & { start?: FleetPeriod }) {
  const [period, setPeriod] = useState<FleetPeriod>(fields.start ?? 'today');
  const answer = 'answer' in fields ? fields.answer ?? null : ANSWERS[period];
  return (
    <div className="dashboard-main" style={{ height: 900 }}>
      <FleetDashboardView period={period} onPeriod={setPeriod} answer={answer} now={NOW} nameOf={nameOf} alert={null}
        todo={{ count: 2, onOpen: nothing }} live={live} machines={machines} accounts={accounts} onLaunch={nothing} onJournal={nothing} onAgents={nothing} {...fields} />
    </div>
  );
}

export const fleetDashboardDemos: Demo[] = [
  {
    id: 'dashboard-fleet', title: 'Dashboard',
    note: "The Dashboard (#1768, drawn in lines as the Home since #2022): the period in the bar, the alert band, four numbers with their trend on the period before and their curve, the Activity stacked by project in its colour (the value on hover), what was merged, each Claude account's ring and pace, each machine's processor, who works now.",
    render: () => <Live alert={alert} />,
  },
  {
    id: 'dashboard-fleet-7d', title: 'Dashboard, 7 days, no alert',
    note: 'Seven days: a column per day, the weekdays under the axis, today last; no alert band when nothing breaks.',
    render: () => <Live start="7d" />,
  },
  {
    id: 'dashboard-fleet-early', title: 'Dashboard, today at 1:40 am',
    note: 'Today is the calendar day: 00h, 06h, 12h, 18h under the axis, now under the current hour and the label it would cover dropped (#1779).',
    render: () => <Live answer={early} now={EARLY} live={[]} />,
  },
  {
    id: 'dashboard-fleet-empty', title: 'Dashboard, a quiet day',
    note: 'Nothing done yet today: the trends go down, the chart says so, nothing merged; no agent at work.',
    render: () => <Live answer={empty} live={[]} todo={{ count: 0, onOpen: nothing }} />,
  },
  {
    id: 'dashboard-fleet-loading', title: 'Dashboard, loading',
    note: 'While the activity is read: dashes in place of the numbers, the cards wait.',
    render: () => <Live answer={null} />,
  },
];
