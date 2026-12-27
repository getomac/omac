// The four ways an open task shares its width between its chat and its panel (#1764, the mockup's Task view), named
// by their shares out of five: 41 the chat and the panel (the origin), 50 the chat alone (focus), 14 the panel wide and
// the chat reduced, 05 the panel alone and the chat floating over it.
export type TaskLayout = '41' | '50' | '14' | '05';
export const TASK_LAYOUTS: TaskLayout[] = ['41', '50', '14', '05'];
export const ORIGIN_LAYOUT: TaskLayout = '41';

// Its anchor in the mockup (#tache, #focus, #artefact, #flottant), the way a link opens a task in one of them.
const ANCHORS: Record<TaskLayout, string> = { '41': 'tache', '50': 'focus', '14': 'artefact', '05': 'flottant' };
export const layoutAnchor = (layout: TaskLayout) => ANCHORS[layout];
export function layoutOfAnchor(hash: string): TaskLayout | null {
  const name = hash.replace(/^#/, '');
  return TASK_LAYOUTS.find((layout) => ANCHORS[layout] === name) ?? null;
}

// What moves the layout: a button of the header picks one; Escape goes back to the origin; an artifact card of the
// chat opens the panel wide (14) on its Artifacts tab, unless the panel is already wide (05 keeps the chat floating).
export type LayoutEvent = { kind: 'pick'; layout: TaskLayout } | { kind: 'escape' } | { kind: 'artifact' } | { kind: 'dock' };
export function nextLayout(current: TaskLayout, event: LayoutEvent): TaskLayout {
  if (event.kind === 'pick') return event.layout;
  if (event.kind === 'escape') return ORIGIN_LAYOUT;
  if (event.kind === 'dock') return '14';
  return current === '05' ? '05' : '14';
}

// The chat reduced (14) or floating (05): its chips and quick answers keep one line, a question's choices stack.
export const chatReduced = (layout: TaskLayout) => layout === '14' || layout === '05';
// The step and machine chips of the header: when the panel that says them is not beside the chat.
export const headChips = (layout: TaskLayout) => layout === '50' || layout === '05';

// The model's menu, laid against its chip: its left edge on the chip's, its bottom GAP above the chip's top, both from
// the box that holds them (the composer), whose bottom edge the menu's `bottom` counts from.
export const MENU_GAP = 8;
type Box = { left: number; top: number; bottom: number };
export function menuPlace(container: Box, chip: Box): { left: number; bottom: number } {
  return { left: Math.round(chip.left - container.left), bottom: Math.round(container.bottom - chip.top + MENU_GAP) };
}
