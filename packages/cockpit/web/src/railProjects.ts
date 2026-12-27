// omac — the projects of the rail (Rail.tsx, #1755), pure: the pinned as tiles, filled up to four with those opened last, the others after them, each
// with its state: one of its agents waits on you (the tile's citron dot), one is at work (said in words), or neither. A project never opened comes after those opened, the ones with something going on first, then by name. The
// projects pinned (#1934, kept in the Core per workspace) come first, in the order they were pinned.

export type RailProjectInput = { name: string; waiting: number; working: boolean };
export type RailStatus = 'warn' | 'accent' | '';
export type RailProject = RailProjectInput & { status: RailStatus; opened: number; pinned: boolean };

export const RAIL_TILES = 4;

export const railStatus = ({ waiting, working }: Pick<RailProjectInput, 'waiting' | 'working'>): RailStatus => (waiting > 0 ? 'warn' : working ? 'accent' : '');

// opened: when each project's page was last opened, by its name (ms). current: the project open, always among the tiles.
// pinned: the names pinned, in their order: they lead and are all tiles, even beyond four; the project open never takes the place of
// one; a name no project has is left out.
export function railProjects(projects: RailProjectInput[], opened: Record<string, number>, current = '', pinned: string[] = [], tiles = RAIL_TILES): { tiles: RailProject[]; others: RailProject[] } {
  const pins = new Set(pinned);
  const rows = projects.map((one): RailProject => ({ ...one, status: railStatus(one), opened: opened[one.name] ?? 0, pinned: pins.has(one.name) }));
  const busy = (row: RailProject) => (row.status === 'warn' ? 2 : row.status === 'accent' ? 1 : 0);
  rows.sort((a, b) => b.opened - a.opened || busy(b) - busy(a) || a.name.localeCompare(b.name));
  const lead = [...pins].map((name) => rows.find((row) => row.name === name)).filter((row): row is RailProject => !!row);
  const ordered = [...lead, ...rows.filter((row) => !row.pinned)];
  const shown = ordered.slice(0, Math.max(tiles, lead.length));
  const open = current ? ordered.find((row) => row.name === current) : undefined;
  if (open && !shown.includes(open) && tiles > 0) shown.splice(Math.max(tiles - 1, lead.length), 1, open);
  return { tiles: shown, others: ordered.filter((row) => !shown.includes(row)) };
}

// A project's card, on hover of its tile (#1771): its tasks under way, the ones waiting on you first, then the ones at
// work, then the PRs ready to merge, the most recent first in each; CARD_TASKS at most, the rest counted. A task under
// way is one of the project's, not its companion, not cleaned up nor done (as its home's « En cours »).
export const CARD_TASKS = 4;
export type CardTone = 'warn' | 'accent' | 'good';
export type CardTaskInput = { task: { project?: string; companion?: string; stage?: string; since?: string }; waitsOnYou: boolean; kind: string };
export type CardLine<T extends CardTaskInput> = { state: T; tone: CardTone };
const READY_KINDS = ['merge', 'ship'];
const TONE_ORDER: CardTone[] = ['warn', 'accent', 'good'];

export const cardTone = ({ waitsOnYou, kind }: Pick<CardTaskInput, 'waitsOnYou' | 'kind'>): CardTone => (!waitsOnYou ? 'accent' : READY_KINDS.includes(kind) ? 'good' : 'warn');

export function projectCardTasks<T extends CardTaskInput>(states: T[], project: string, max = CARD_TASKS): { lines: CardLine<T>[]; total: number; more: number } {
  const mine = states
    .filter(({ task }) => task.project === project && task.companion !== '1' && task.stage !== 'cleanup' && task.stage !== 'done')
    .map((state): CardLine<T> => ({ state, tone: cardTone(state) }))
    .sort((a, b) => TONE_ORDER.indexOf(a.tone) - TONE_ORDER.indexOf(b.tone) || Number(b.state.task.since || 0) - Number(a.state.task.since || 0));
  const lines = mine.slice(0, max);
  return { lines, total: mine.length, more: mine.length - lines.length };
}
