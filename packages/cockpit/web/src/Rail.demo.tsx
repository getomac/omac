import { useState } from 'react';
import type { Demo } from './ds/demos.ts';
import { Glyph } from './icons.tsx';
import { ProjectPicker } from './ProjectPicker.tsx';
import { type ProjectCard, RailView, type RailItem } from './Rail.tsx';
import { railProjects } from './railProjects.ts';

const ITEMS: RailItem[] = [
  { view: 'agents', name: 'Agents', icon: 'agents', on: true, sub: "7 en vie · 2 t'attendent" },
  { view: 'dashboard', name: 'Dashboard', icon: 'dashboard', on: false, sub: 'la semaine' },
  { view: 'todo', name: 'À traiter', icon: 'inbox', on: false, count: 3, tone: 'warn', sub: "6 t'attendent" },
  { view: 'messages', name: 'À lire', icon: 'messages', on: false, count: 2, sub: '2 non lus' },
];

const NOW = new Date(2026, 11, 9, 17, 0).getTime();
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const NAMES: [string, number, number, boolean][] = [
  ['Atelier', at(9, 16, 50), 5, false], ['OMA suite', at(9, 16, 40), 0, true], ['Agence', at(9, 16, 35), 0, false], ['Acme Docs', at(9, 16, 33), 0, false],
  ['Initech', at(9, 16, 31), 0, false], ['La Boutique Éphémère', at(9, 16, 21), 0, false], ['Acme Mobile', at(9, 12, 12), 0, false], ['Maison Cobalt', at(8, 18), 0, false],
  ['Hooli', at(7, 10), 0, false], ['shop-ops', at(7, 9), 0, false], ['SafeGate', at(9, 10) - 14 * 86_400_000, 0, false], ['O-ZE', at(9, 9) - 19 * 86_400_000, 0, false],
];
const PROJECTS = NAMES.map(([name, , waiting, working]) => ({ name, waiting, working }));
const OPENED = Object.fromEntries(NAMES.map(([name, opened]) => [name, opened]));

// The cards of the tiles on hover (#1771), as the mockup's: Atelier waits on you, OMA suite works on 5 tasks, Agence and
// Acme Docs are quiet.
const ago = (minutes: number) => NOW / 1000 - minutes * 60;
const CARDS: Record<string, ProjectCard> = {
  Atelier: { companion: 'waiting', decisions: 5, total: 3, more: 0, tasks: [
    { path: 'a42', number: '42', title: 'Payer avec une carte enregistrée', tone: 'warn', since: ago(30) },
    { path: 'a38', number: '38', title: 'Page contact multilingue', tone: 'accent', since: ago(72) },
    { path: 'a44', number: '44', title: 'Export des commandes en CSV', tone: 'good', since: ago(5) },
  ] },
  'OMA suite': { companion: 'working', decisions: 0, total: 5, more: 1, tasks: [
    { path: 'o1765', number: '1765', title: 'Les réglages en 5 groupes', tone: 'warn', since: ago(40) },
    { path: 'o1756', number: '1756', title: 'L’accueil d’un projet, le chat du compagnon', tone: 'accent', since: ago(24) },
    { path: 'o1767', number: '1767', title: 'Le chat du compagnon en fils', tone: 'accent', since: ago(8) },
    { path: 'o1759', number: '1759', title: 'Agents, la tour de contrôle', tone: 'accent', since: ago(2) },
  ] },
  Agence: { companion: 'ready', decisions: 0, total: 0, more: 0, tasks: [] },
  'Acme Docs': { companion: 'ready', decisions: 0, total: 0, more: 0, tasks: [] },
};

const FOOT = (
  <>
    <button type="button" className="rail-i" data-tip="Rechercher" data-sub="Ctrl K"><Glyph name="search" /></button>
    <button type="button" className="rail-i" data-tip="Opérations" data-sub="tâches de fond"><Glyph name="bell" /></button>
    <button type="button" className="rail-i" data-tip="Système" data-sub="santé, usage, machines, journal, activité"><Glyph name="more" /><em className="rail-d bad" /></button>
    <button type="button" className="rail-i" data-tip="Réglages"><Glyph name="settings" /></button>
  </>
);

// Five projects pinned (#1934), all in the rail, then Atelier, the one open; a pin of the card or a right click on a tile changes them.
function RailDemo() {
  const [pinned, setPinned] = useState(['Acme Mobile', 'Hooli', 'OMA suite', 'Initech', 'La Boutique Éphémère']);
  const { tiles } = railProjects(PROJECTS, OPENED, 'Atelier', pinned);
  const togglePin = (name: string) => setPinned((now) => (now.includes(name) ? now.filter((one) => one !== name) : [...now, name]));
  return (
    <div id="side-col" className="ds-rail">
      <RailView items={ITEMS} tiles={tiles} cards={CARDS} current="Atelier" now={NOW} all={<ProjectPicker rail projects={NAMES.map(([name]) => name)} pinned={pinned} current="Atelier" onPick={() => {}} onAll={() => {}} />} top={<span className="logo" role="img" aria-label="omac" />} bottom={<span className="workspace-avatar" style={{ width: 32, height: 32, flex: 'none', '--workspace': 'var(--accent)', borderRadius: 9, boxShadow: '0 0 0 2px var(--ground), 0 0 0 3.5px var(--accent)' } as React.CSSProperties}>T</span>} foot={FOOT} onView={() => {}} onProject={() => {}} onPin={togglePin} />
    </div>
  );
}

export const railDemos: Demo[] = [
  {
    id: 'rail', title: 'Rail',
    note: 'The cockpit\'s one bar on the left, wide (#1755, #2011): omac\'s logo, the views in line icons (To do\'s number citron, To read\'s unread plain), a short rule, the projects, each its icon on a tile of its colour: every pinned one first, in its order, without a mark (pinned from its card or a right click), filled up to four with those opened last; the open one is added after five pinned. On a short screen only the tiles scroll. A citron dot says one waits on you; at work is said in its card and its name, without a dot. The open one is full, a mark at its left. The grid opens the projects\' picker beside the rail, lit while it is open. A tile hovered shows its card at once. At the bottom the usage, the search, the bell, the ⋯ of the system, the settings and the workspace. A name comes in a bubble beside the rail: at once too.',
    render: () => <RailDemo />,
  },
];
