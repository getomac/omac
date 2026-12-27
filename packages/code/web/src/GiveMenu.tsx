// omac — giving a task to a thread without a mouse (#2040): the menu ⋯ of its row, « Give it to a thread… » then the open
// threads (the one that has it ticked), a new one, or none. On a phone it rises from the bottom of the screen. The task's
// own page opens the same list from its actions (GiveItem). What can be given and to whom comes from GiveTasks, set by the
// project's page; null where the threads have no session of their own, and then nothing of it shows.
import { createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { useFloating, useMenuKeys } from '@omac/cockpit/web/PickMenu.tsx';
import type { Task } from '@omac/cockpit/web/types.ts';
import { taskNumber, taskShort, taskTitle, type GiveTarget } from './giveTask.ts';
import './GiveMenu.css';

// TARGETS: the threads a task can go to; SEAT: the exchange it is under, '' for none; TO: gives it to a thread's id, `new`
// or `none`. TASK: a demo's rows, which omac's tasks do not hold.
export type Give = { targets: GiveTarget[]; seat: (task: Task) => string; to: (task: Task, thread: string) => void; task?: (path: string) => Task | undefined };
export const GiveTasks = createContext<Give | null>(null);

type Level = 'task' | 'threads';
// The menu open, laid under ANCHOR. FIRST: what it opens on, with no way back when it is the list. ONGIVEN: once given.
function GiveList({ give, task, anchor, first, onClose, onOpen, onGiven }: { give: Give; task: Task; anchor: HTMLElement; first: Level; onClose: () => void; onOpen?: () => void; onGiven?: () => void }) {
  const [level, setLevel] = useState<Level>(first);
  const floating = useFloating(true, onClose, level);
  floating.toggle.current = anchor as HTMLButtonElement;
  const onKeyDown = useMenuKeys(true, onClose, floating, level);
  const seat = give.seat(task);
  const choose = (thread: string) => {
    onClose();
    give.to(task, thread);
    onGiven?.();
  };
  const heading = t('give.heading', { task: taskShort(task) });
  return createPortal(
    <>
      <div className="give-scrim" aria-hidden="true" />
      <div ref={floating.menu} className="more-menu pick-menu give-menu" role="menu" aria-label={level === 'task' ? t('give.menu', { task: taskShort(task) }) : heading} style={floating.place}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' && level === 'threads' && first === 'task') setLevel('task');
          else onKeyDown(event);
        }}>
        {level === 'task' ? (
          <>
            <p role="presentation">{[taskNumber(task), taskTitle(task)].filter(Boolean).join(' ')}</p>
            <button type="button" role="menuitem" aria-haspopup="menu" onClick={() => setLevel('threads')}><Glyph name="give" />{t('give.choose')}</button>
            {onOpen ? <button type="button" role="menuitem" onClick={() => { onClose(); onOpen(); }}><Glyph name="chat" />{t('give.open_task')}</button> : null}
          </>
        ) : (
          <>
            {first === 'task' ? <button type="button" role="menuitem" className="give-back" onClick={() => setLevel('task')}><Glyph name="back" />{heading}</button> : <p role="presentation">{heading}</p>}
            {give.targets.map((one) => (
              <button key={one.thread} type="button" role="menuitemradio" aria-checked={one.id === seat} onClick={() => (one.id === seat ? onClose() : choose(one.thread))}>
                <Glyph name="chat" /><span className="give-name">{one.name}</span>{one.id === seat ? <Glyph name="check" className="pick-check" /> : null}
              </button>
            ))}
            <hr />
            <button type="button" role="menuitem" onClick={() => choose('new')}><Glyph name="plus" />{t('panel.new_thread')}</button>
            {seat ? <button type="button" role="menuitem" onClick={() => choose('none')}><Glyph name="external" />{t('give.detach')}</button> : null}
          </>
        )}
      </div>
    </>,
    document.body,
  );
}

// The ⋯ of a task's row: over its time on hover or focus, always there on a phone.
export function GiveMenu({ task, onOpen, onGiven }: { task: Task; onOpen: () => void; onGiven?: () => void }) {
  const give = useContext(GiveTasks);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (!give) return null;
  const label = t('give.menu', { task: taskShort(task) });
  return (
    <>
      <button type="button" className={`give-more${anchor ? ' on' : ''}`} aria-haspopup="menu" aria-expanded={!!anchor} aria-label={label} title={t('give.more')}
        onClick={(event) => {
          event.stopPropagation();
          setAnchor(anchor ? null : event.currentTarget);
        }}><Glyph name="more" /></button>
      {anchor ? <GiveList give={give} task={task} anchor={anchor} first="task" onClose={() => setAnchor(null)} onOpen={onOpen} onGiven={onGiven} /> : null}
    </>
  );
}

// The line of a menu that opens the list (the task's own page), under what that menu hangs from; WHILE its menu is open it
// asks what can be given (READ), so that nothing is read for a menu nobody opens.
export function GiveItem({ task, open, read, onChoose }: { task: Task; open: boolean; read: (task: Task) => Promise<Give | null>; onChoose: () => void }) {
  const [give, setGive] = useState<Give | null>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    void read(task).then((found) => alive && setGive(found));
    return () => {
      alive = false;
    };
  }, [open, task.path]);
  if (!give) return null;
  return (
    <>
      <button type="button" role="menuitem" onClick={(event) => {
        event.stopPropagation();
        setAnchor(event.currentTarget.closest('.more-wrap')?.querySelector('button') ?? null);
        onChoose();
      }}>{t('give.choose')}</button>
      {anchor ? <GiveList give={give} task={task} anchor={anchor} first="threads" onClose={() => setAnchor(null)} /> : null}
    </>
  );
}
