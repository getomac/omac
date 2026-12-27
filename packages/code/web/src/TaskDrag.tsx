// omac — a task's row of the project's panel dragged onto a thread, on « Threads » (a new one) or into « No thread » (#2040,
// docs/mockups/fil-pilote.html), with a mouse or a pen: a finger scrolls, and has the row's menu (GiveMenu.tsx). The whole
// thread is the target, its line and its tasks. What moves (the label under the pointer, the target lit, what is no target
// dimmed) is written on the elements as data attributes that TaskDrag.css draws: the panel is not rendered again until the drop.
// A thread's own line is dragged the same way to another place of the list (#2073): a line between two threads, never one
// lit, says where it goes.
//
// The marks it reads: data-task on a row (its path), data-drop on a target (a thread's id, `new`, `none`), data-move on a
// thread that can be moved (its key, threadMove.ts).
import { type PointerEvent as Press, type ReactNode, useCallback, useContext, useEffect, useRef } from 'react';
import { domains } from '@omac/cockpit/web/data.ts';
import { GiveTasks, type Give } from './GiveMenu.tsx';
import { MoveThreads } from './threadMove.ts';
import './TaskDrag.css';

const START_PX = 5;
// How near the panel's top or bottom it scrolls, and at most how fast, in pixels a frame.
const EDGE_PX = 40;
const EDGE_SPEED = 12;
const BACK_MS = 220;

const lessMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// The row of the task at PATH, at its new place once drawn: it glows a moment, and takes the FOCUS a menu gives back.
export const settleTask = (path: string, focus = false) => settle(`[data-task="${CSS.escape(path)}"]`, focus);

function settle(selector: string, focus = false) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(selector);
    if (!row) return;
    if (focus) row.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
    row.dataset.posed = '';
    row.addEventListener('animationend', () => delete row.dataset.posed, { once: true });
  }));
}

// The label that follows the pointer: the row's mark, number and title.
function labelOf(row: HTMLElement): HTMLElement {
  const label = document.createElement('div');
  label.className = 'tt-ghost';
  label.setAttribute('aria-hidden', 'true');
  for (const part of row.querySelectorAll('.sp-state, .dot, .sp-num, .sp-name')) label.append(part.cloneNode(true));
  document.body.append(label);
  return label;
}

// LINE: the row the label is made of. LEAD: what the row held aims at, and what its drop does; whether it did something.
type Drag = { row: HTMLElement; line: HTMLElement; x: number; y: number; label: HTMLElement | null; frame: number; lead: Lead };
type Lead = { start: (area: HTMLElement) => void; aim: (x: number, y: number) => void; end: (area: HTMLElement | null, dropped: boolean) => boolean };

// A task held: the thread under the pointer is lit.
function taskLead(row: HTMLElement, area: () => HTMLElement | null, give: () => Give | null): Lead {
  const path = row.dataset.task!;
  const from = row.closest<HTMLElement>('[data-drop]')?.dataset.drop ?? '';
  let over: HTMLElement | null = null;
  const light = (zone: HTMLElement | null) => {
    if (zone === over) return;
    if (over) delete over.dataset.over;
    if (zone) zone.dataset.over = '';
    over = zone;
  };
  return {
    start: (box) => { box.dataset.dragging = from === 'none' ? 'apart' : 'held'; },
    aim: (x, y) => {
      const zone = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]') ?? null;
      light(zone && zone.dataset.drop !== from && area()?.contains(zone) ? zone : null);
    },
    end: (box, dropped) => {
      const target = over;
      light(null);
      if (box) delete box.dataset.dragging;
      const task = dropped && target ? domains.get().tasks.find((one) => one.path === path) ?? give()?.task?.(path) : undefined;
      if (!task || !target) return false;
      give()?.to(task, target.dataset.drop!);
      settleTask(path);
      return true;
    },
  };
}

// How far past the first and the last thread the pointer still means them.
const PAST_PX = 24;
// A thread held: a line shows between the two threads it would go between, none where it is already.
function threadLead(row: HTMLElement, area: () => HTMLElement | null, move: () => ((thread: string, before: string) => void) | null, after: () => ((thread: string) => string) | null): Lead {
  const key = row.dataset.move!;
  let slot: { row: HTMLElement; side: 'before' | 'after' } | null = null;
  const mark = (next: typeof slot) => {
    if (slot) delete slot.row.dataset.insert;
    if (next) next.row.dataset.insert = next.side;
    slot = next;
  };
  return {
    start: (box) => { box.dataset.sorting = ''; },
    aim: (x, y) => {
      const rows = [...(area()?.querySelectorAll<HTMLElement>('[data-move]') ?? [])];
      const boxes = rows.map((one) => one.getBoundingClientRect());
      const [first, last] = [boxes[0], boxes[boxes.length - 1]];
      if (!first || x < first.left || x > first.right || y < first.top - PAST_PX || y > last.bottom + PAST_PX) return mark(null);
      const next = boxes.findIndex((one) => y < one.top + one.height / 2);
      const own = rows.indexOf(row);
      if (next === own || (next < 0 ? rows.length : next) === own + 1) return mark(null);
      mark(next < 0 ? { row: rows[rows.length - 1], side: 'after' } : { row: rows[next], side: 'before' });
    },
    end: (box, dropped) => {
      const to = slot;
      mark(null);
      if (box) delete box.dataset.sorting;
      const before = to && (to.side === 'before' ? to.row.dataset.move! : after()?.(to.row.dataset.move!));
      if (!dropped || before === null || before === undefined) return false;
      move()?.(key, before);
      settle(`[data-move="${CSS.escape(key)}"]`);
      return true;
    },
  };
}

export function TaskDrag({ children }: { children: ReactNode }) {
  const give = useContext(GiveTasks);
  const threads = useContext(MoveThreads);
  const latest = useRef({ give, threads });
  latest.current = { give, threads };
  const area = useRef<HTMLDivElement>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const press = useCallback((event: Press) => {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || event.pointerType === 'touch' || target.closest('.give-more, .tt-end') || stop.current) return;
    const task = target.closest<HTMLElement>('[data-task]');
    const thread = task ? null : target.closest<HTMLElement>('.tt-item')?.closest<HTMLElement>('[data-move]') ?? null;
    const row = task ? latest.current.give && task : latest.current.threads && thread;
    if (!row) return;
    const lead = task ? taskLead(row, () => area.current, () => latest.current.give) : threadLead(row, () => area.current, () => latest.current.threads?.move ?? null, () => latest.current.threads?.after ?? null);
    const drag: Drag = { row, line: task ? row : row.querySelector<HTMLElement>('.sp-row')!, x: event.clientX, y: event.clientY, label: null, frame: 0, lead };
    const box = area.current!.closest<HTMLElement>('.sp-body');
    const aim = () => lead.aim(drag.x, drag.y);
    // Near an edge the panel scrolls on its own, the target under the pointer changing with it.
    const follow = () => {
      drag.frame = requestAnimationFrame(follow);
      if (!box) return;
      const { top, bottom, left, right } = box.getBoundingClientRect();
      if (drag.x < left || drag.x > right) return;
      const near = drag.y < top + EDGE_PX ? drag.y - top - EDGE_PX : drag.y > bottom - EDGE_PX ? drag.y - bottom + EDGE_PX : 0;
      if (!near) return;
      const before = box.scrollTop;
      box.scrollTop += Math.max(-EDGE_SPEED, Math.min(EDGE_SPEED, near / 3));
      if (box.scrollTop !== before) aim();
    };
    const start = () => {
      drag.label = labelOf(drag.line);
      row.dataset.lifted = '';
      lead.start(area.current!);
      document.body.classList.add('tt-grabbing');
      getSelection()?.removeAllRanges();
      drag.frame = requestAnimationFrame(follow);
    };
    const end = (dropped: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key, true);
      stop.current = null;
      const { label } = drag;
      if (!label) return;
      cancelAnimationFrame(drag.frame);
      delete row.dataset.lifted;
      document.body.classList.remove('tt-grabbing');
      if (lead.end(area.current, dropped) || lessMotion() || !row.isConnected) return label.remove();
      const home = drag.line.getBoundingClientRect();
      label.animate([{ transform: label.style.transform, opacity: 1 }, { transform: `translate(${home.left}px, ${home.top}px)`, opacity: 0 }], { duration: BACK_MS, easing: 'cubic-bezier(.23, 1, .32, 1)' }).finished.then(() => label.remove(), () => label.remove());
    };
    const move = (moved: PointerEvent) => {
      if (moved.pointerId !== event.pointerId) return;
      if (!drag.label && Math.hypot(moved.clientX - drag.x, moved.clientY - drag.y) < START_PX) return;
      drag.x = moved.clientX;
      drag.y = moved.clientY;
      if (!drag.label) start();
      drag.label!.style.transform = `translate(${drag.x + 10}px, ${drag.y + 8}px)`;
      aim();
    };
    const up = (released: PointerEvent) => {
      if (released.pointerId !== event.pointerId) return;
      // The click this release makes opens nothing.
      if (drag.label) {
        const swallow = (click: MouseEvent) => {
          click.preventDefault();
          click.stopPropagation();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, true));
      }
      end(true);
    };
    const cancel = () => end(false);
    const key = (pressed: KeyboardEvent) => {
      if (pressed.key !== 'Escape' || !drag.label) return;
      pressed.preventDefault();
      pressed.stopPropagation();
      end(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key, true);
    stop.current = cancel;
  }, []);
  return <div ref={area} className={`tt-drag${give ? ' on' : ''}`} onPointerDown={press}>{children}</div>;
}
