// The width of a column dragged from its left edge (PanelGrip.tsx), kept per browser: an edge says where it is kept, its
// default, its minimum, and its maximum for the window's width.
export type Edge = { key: string; variable: string; anchor: string; initial: number; min: number; max: (viewport: number, aside: number) => number };

type Keeper = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// This browser's storage, null where it is refused.
export const keeper = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

export const PANEL_STEP = 24;

// The side panel that slides over the page: up to 70% of the window.
export const PANEL_EDGE: Edge = { key: 'omac.panel.width', variable: '--panel-width', anchor: '#detail', initial: 782, min: 560, max: (viewport) => Math.max(560, Math.floor(viewport * 0.7)) };

// The column beside an open task's conversation (TaskContext.tsx): up to what leaves the conversation 480 px beside what
// stands on its left (ASIDE: the rail and its panel, 232 when unknown), and never more than 60% of the window.
export const CONTEXT_EDGE: Edge = { key: 'omac.context.width', variable: '--ctx-width', anchor: '.task-context', initial: 408, min: 300, max: (viewport, aside) => Math.max(300, Math.floor(Math.min(viewport * 0.6, viewport - 480 - (aside || 232)))) };

export const clampWidth = (edge: Edge, width: number, viewport: number, aside = 0) => Math.round(Math.min(edge.max(viewport, aside), Math.max(edge.min, width)));

export function readWidth(edge: Edge, store: Keeper): number {
  const kept = Number(store.getItem(edge.key));
  return Number.isFinite(kept) && kept > 0 ? kept : edge.initial;
}

export function writeWidth(edge: Edge, store: Keeper, width: number) {
  if (width === edge.initial) store.removeItem(edge.key);
  else store.setItem(edge.key, String(width));
}

// The panel beside the rail (#2010), open unless you folded it on this device.
const FOLD_KEY = 'omac.panel.folded';
export const readFolded = (store: Keeper | null): boolean => {
  try {
    return store?.getItem(FOLD_KEY) === '1';
  } catch {
    return false;
  }
};
export function writeFolded(store: Keeper | null, folded: boolean) {
  try {
    if (folded) store?.setItem(FOLD_KEY, '1');
    else store?.removeItem(FOLD_KEY);
  } catch {}
}
