// omac — the thread open in the page's own bar (#2033, docs/mockups/cockpit-iso-vues.html, data-vue="Fils"), its only one:
// Conversation / Tasks, where it stands, « Read aloud », and a menu with its messages, a fresh start of the companion and
// its closing. PageBar and HomeBar (ProjectHome.tsx) lay them out, wide and on a phone.
import { type ReactNode, useState } from 'react';
import { createPortal } from 'react-dom';
import { clock } from '@omac/cockpit/web/Chat.tsx';
import { language, t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { useFloating, useMenuKeys } from '@omac/cockpit/web/PickMenu.tsx';
import { Segmented } from '@omac/cockpit/web/Segmented.tsx';
import type { Exchange } from './Launched.tsx';
import { CloseThread, standings } from './Threads.tsx';
import './ThreadBar.css';

export type ThreadView = 'chat' | 'tasks';

// COUNT: the tasks under way, none said when all are over.
export function ThreadSwitch({ value, count, onChange }: { value: ThreadView; count: number; onChange: (value: ThreadView) => void }) {
  return (
    <Segmented value={value} label={t('thread.view')} onChange={onChange}
      options={[{ value: 'chat', label: t('thread.view_chat') }, { value: 'tasks', label: <>{t('thread.view_tasks')}{count ? <small>{count}</small> : null}</> }]} />
  );
}

// Where the thread stands in one pill, the first of what the Core shows of it; all of it, how many agents work with it, in
// its title.
export function ThreadPill({ exchange, busy }: { exchange: Exchange | undefined; busy: boolean }) {
  const stands = standings(exchange, busy);
  const [now] = stands;
  if (!now) return null;
  const rests = stands.some((one) => one.shown === 'closed' || one.shown === 'rested');
  return (
    <span className="thi-now thb-pill" title={[stands.map((one) => one.word).join(' · '), rests ? t('thread.closed_hint') : ''].filter(Boolean).join('\n')}>
      <span className={`dot ${now.tone}${now.live ? ' pulse' : ''}`} /><span>{now.shown === 'live' ? t('side.agent.working') : now.word}</span>
    </span>
  );
}

// The thread's menu ⋯. ONRENAME: makes its title a field (#2034), for one that can be named. FRESH: the companion's fresh start as a line of it (Detail.tsx's FreshStart). Up and down go
// through its lines, Escape gives the focus back to its button. ONMOVE: puts it above or under the next open thread of the
// list (#2073), null for the one it cannot pass; none for a closed thread.
export function ThreadMenu({ path, id, exchange, messages, openedAt, onRename, onMove, fresh }: { path: string; id: string; exchange: Exchange | undefined; messages: number; openedAt?: number; onRename?: () => void; onMove?: Record<'up' | 'down', (() => void) | null>; fresh?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const floating = useFloating(open, () => setOpen(false), '');
  const { place, toggle, menu, hide } = floating;
  const move = useMenuKeys(open, () => setOpen(false), floating);
  // Closed, and its state says something else (a card that waits on you, a task still under way): said here.
  const closed = (exchange?.fork === 'closed' || (exchange?.archived && !exchange.fork)) && !exchange.closable && standings(exchange, false).every((one) => one.tone !== 'rest');
  const said = [tn('thread.messages', messages), openedAt ? t('thread.opened_at', { time: clock(openedAt, language()) }) : '', closed ? t('thread.closed') : ''].filter(Boolean).join(' · ');
  return (
    <>
      <button ref={toggle} type="button" className={`thb-tool${open ? ' on' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={t('thread.menu')} title={t('thread.menu')}
        onClick={(event) => {
          event.stopPropagation();
          hide();
          setOpen(!open);
        }}><Glyph name="more" /></button>
      {open ? createPortal(
        <div ref={menu} className="more-menu pick-menu thb-menu" role="menu" aria-label={t('thread.menu')} style={place} onKeyDown={move} onClick={(event) => (event.target as Element).closest('[role="menuitem"]') && setOpen(false)}>
          <p role="presentation" title={closed ? t('thread.closed_hint') : undefined}>{said}</p>
          {onRename ? <button type="button" role="menuitem" onClick={onRename}><Glyph name="compose" />{t('thread.rename')}</button> : null}
          {onMove ? (
            <>
              <button type="button" role="menuitem" disabled={!onMove.up} onClick={() => onMove.up?.()}><Glyph name="up" />{t('thread.move_up')}</button>
              <button type="button" role="menuitem" disabled={!onMove.down} onClick={() => onMove.down?.()}><Glyph name="down" />{t('thread.move_down')}</button>
            </>
          ) : null}
          {fresh}
          <CloseThread path={path} id={id} exchange={exchange} className="thb-close" item />
        </div>,
        document.body,
      ) : null}
    </>
  );
}
