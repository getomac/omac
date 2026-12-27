// The Browser tab of a task (#2081, docs/mockups/navigateur-unique.html): the user's own page of its site (SitePage.tsx), and
// one click away the page its agent holds (#2071), live, its cursor and its gestures, with the hand the user takes and gives
// back. Beside the chat it is a tab of the task's panel; narrower, it opens over the whole screen. BrowserFrame draws every
// state; BrowserTab feeds it.
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { strayed } from '@omac/cockpit/web/address.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { Glyph, type IconName } from '@omac/cockpit/web/icons.tsx';
import { openUrl } from '@omac/cockpit/web/shell.ts';
import { createStore, useSelector } from '@omac/cockpit/web/store.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import type { BrowserState, Gesture, Input } from '@omac/code/browserWire.ts';
import { LOCAL, agentHas, frameState, keyOf, pieces, type FrameState, type Live } from './browserInput.ts';
import { LiveBrowser, screenId, type KnownBrowser } from './browserLive.ts';
import { LeavingGesture, addressHere, gestureLeaves, inFrame, leftAt, modeShown, pathOn, pillOf, saidAddress, sitePages, type Mode, type Pill } from './browserMode.ts';
import { sendChat } from './chatSend.ts';
import { usePick } from './Pick.tsx';
import { SiteView, useSitePage, type Front } from './SitePage.tsx';
import './BrowserTab.css';

const ICONS: Record<string, IconName> = { open: 'forward', back: 'back', click: 'pointer', select: 'pointer', hover: 'pointer', drag: 'pointer', fill: 'compose', key: 'compose', wait: 'later', shot: 'image', size: 'expand', tab: 'layout', close: 'close', dialog: 'info', file: 'attach', rest: 'close', take: 'you', give: 'you' };

export function gestureWords({ kind, name }: Pick<Gesture, 'kind' | 'name'>): string {
  switch (kind) {
    case 'open': return t('browser.g.open', { name });
    case 'back': return t('browser.g.back');
    case 'click': return name ? t('browser.g.click', { name }) : t('browser.g.click_bare');
    case 'hover': return name ? t('browser.g.hover', { name }) : t('browser.g.hover_bare');
    case 'drag': return t('browser.g.drag');
    case 'fill': return name ? t('browser.g.fill', { name }) : t('browser.g.fill_bare');
    case 'select': return name ? t('browser.g.select', { name }) : t('browser.g.select_bare');
    case 'key': return name ? t('browser.g.key', { name }) : t('browser.g.key_bare');
    case 'wait': return t('browser.g.wait');
    case 'shot': return t('browser.g.shot');
    case 'size': return t('browser.g.size', { name });
    case 'tab': return t('browser.g.tab');
    case 'close': return t('browser.g.close');
    case 'dialog': return t('browser.g.dialog');
    case 'file': return t('browser.g.file');
    case 'rest': return t('browser.g.rest');
    case 'take': return t('browser.g.take');
    case 'give': return t('browser.g.give');
    default: return t('browser.g.look');
  }
}

const clock = (at: number) => new Date(at).toLocaleTimeString(language(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const DOTS: Record<FrameState, string> = { opening: 'accent breathe', agent: 'accent breathe', thinks: 'accent', over: '', calls: 'warn', asked: 'accent breathe', mine: 'ink', elsewhere: 'ink', cut: 'warn', closed: '', asleep: '', offline: 'bad' };

function dockWords(shown: FrameState, state: BrowserState | null, now: number): string {
  const doing = state?.doing ?? state?.history[state.history.length - 1];
  switch (shown) {
    case 'opening': return t('browser.opening');
    case 'thinks': return t('browser.thinks');
    case 'over': return t('browser.over');
    case 'calls': return t('browser.calls');
    case 'asked': return t('browser.asked');
    case 'mine': return state?.endsAt ? t('browser.ends', { seconds: Math.max(0, Math.ceil((state.endsAt - now) / 1000)) }) : t('browser.mine');
    case 'elsewhere': return t('browser.elsewhere');
    case 'cut': return t('browser.cut');
    case 'closed': return t('browser.closed');
    case 'asleep': return t('browser.asleep');
    case 'offline': return t('browser.offline');
    default: return doing ? gestureWords(doing) : t('browser.live');
  }
}

// Its turn goes on, whatever it waits on in it.
const isWorking = (task: Task) => task.agent_status === 'working';
// A gesture stays said a while after its end, or the bar would flicker between two.
const SAID_MS = 1500;
const TOAST_MS = 6000;

function pillWords({ says, where }: Pill, full: boolean): string {
  switch (says) {
    case 'on': return full ? t('browser.pill_on_full', { where }) : t('browser.pill_on', { where });
    case 'site': return t('browser.pill_site');
    case 'calls': return t('browser.calls');
    case 'asleep': return t('browser.pill_asleep');
    case 'closed': return t('browser.pill_closed');
    case 'following': return t('browser.pill_following');
    case 'last': return t('browser.closed');
    case 'mine': return t('browser.mine');
    default: return t('browser.pill_none');
  }
}

type Item = { icon: IconName; label: string; onPick: () => void; on?: boolean; disabled?: boolean };

// A menu of the bar, under it: the next click outside, Escape or a click in the page closes it.
function Menu({ label, items, onClose }: { label: string; items: Item[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    // The click that opened it is still on its way up here.
    const since = performance.now();
    const outside = (event: Event) => event.timeStamp > since && !event.composedPath().includes(box.current!) && onClose();
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      before?.focus();
      onClose();
    };
    document.addEventListener('click', outside);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('click', outside);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', onClose);
    };
  }, []);
  const arrows = (event: KeyboardEvent) => {
    const way = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!way) return;
    event.preventDefault();
    const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
    all[(all.indexOf(document.activeElement as HTMLElement) + way + all.length) % all.length]?.focus();
  };
  return (
    <div className="nb-menu" role="menu" aria-label={label} ref={box} onKeyDown={arrows}>
      {items.map((item) => (
        <button key={item.label} type="button" role="menuitem" className={item.on ? 'on' : undefined} disabled={item.disabled} onClick={() => { onClose(); item.onPick(); }}><Glyph name={item.icon} /><span>{item.label}</span></button>
      ))}
    </div>
  );
}

const Tool = ({ icon, label, title = label, className = '', ...rest }: { icon: IconName; label: string; title?: string; className?: string; disabled?: boolean; onClick?: () => void; 'aria-pressed'?: boolean; 'aria-expanded'?: boolean }) => (
  <button type="button" className={`nb-tool ${className}`.trim()} aria-label={label} title={title} {...rest}><Glyph name={icon} /></button>
);

// The user's page as the bar moves it, null while the agent's shows or there is none.
export type OwnPage = { back: boolean; forward: boolean; away: boolean; narrow: boolean; onBack: () => void; onForward: () => void; onReload: () => void; onNarrow?: (narrow: boolean) => void; pick?: { ready: boolean; active: boolean; onToggle: () => void } };

export type FrameProps = {
  mode: Mode;
  // The address as the bar says it, and as this screen can open it.
  address: string;
  openable?: string;
  pages?: { label: string; onPick: () => void }[];
  own?: OwnPage | null;
  // Its elements can be pointed at: the button keeps its place, off, over the agent's page.
  pickable?: boolean;
  restart?: { disabled: boolean; onClick: () => void };
  pill: Pill;
  onPill?: () => void;
  // The user's page, kept under the agent's while it is followed, `pictured` once its image is there.
  page?: ReactNode;
  pictured?: boolean;
  live: Live;
  shown: FrameState;
  // The image, already placed in the stage, and where the page is drawn in it.
  children?: ReactNode;
  stage?: Ref<HTMLDivElement>;
  cover?: ReactNode;
  toast?: { elsewhere: boolean } | null;
  onToastEnd?: () => void;
  place?: { scale: number; left: number };
  history?: boolean;
  onHistory?: (open: boolean) => void;
  onTake?: () => void;
  onGive?: () => void;
  onQuit?: () => void;
  onInput?: (input: Input) => void;
  onClose?: () => void;
  now?: number;
};

export function BrowserFrame(props: FrameProps) {
  const { mode, address, openable = '', pages = [], own, pickable = !!own?.pick, restart, pill, onPill, page, pictured = true, live, shown, children, stage, cover, toast, onToastEnd, onClose, onInput } = props;
  const [menu, setMenu] = useState<'' | 'more' | 'pages'>('');
  const follows = mode === 'follow';
  const mine = follows && shown === 'mine';
  const go = (to: 'back' | 'forward' | 'reload') => onInput?.({ kind: 'go', to });
  const pillButton = useRef<HTMLButtonElement>(null);
  const narrow = own?.narrow ?? false;
  const local = /^localhost(:|\/|$)/.test(address) || LOCAL.test(`http://${address}`);
  const url = <>{own?.away ? null : local ? <em>{t('browser.local')}</em> : null}<span>{own?.away ? t('browser.away') : local ? <><i>{address.replace(/\/.*$/, '')}</i>{address.replace(/^[^/]*/, '')}</> : address}</span></>;
  const more: Item[] = [
    ...(own?.pick ? [{ icon: 'pointer' as const, label: t('pick.button'), on: own.pick.active, disabled: !own.pick.ready, onPick: own.pick.onToggle }] : []),
    ...(own?.onNarrow ? [{ icon: narrow ? 'machine' as const : 'phone' as const, label: narrow ? t('panel.desktop') : t('panel.phone'), onPick: () => own.onNarrow?.(!narrow) }] : []),
    ...(restart ? [{ icon: 'power' as const, label: t('browser.restart'), disabled: restart.disabled, onPick: restart.onClick }] : []),
    ...(openable ? [{ icon: 'external' as const, label: t('browser.open_mine'), onPick: () => openUrl(openable) }] : []),
  ];
  const does = pill.does === 'follow' ? t('browser.follow') : pill.does === 'see' ? t('browser.see') : pill.does === 'quit' ? t('browser.quit') : '';
  const hint = pill.does === 'follow' ? t('browser.follow_hint') : pill.does === 'see' ? t('browser.see_hint') : pill.does === 'quit' ? t('browser.to_mine') : undefined;
  const on = follows ? (mine ? ' nb-has' : ' nb-on') : '';
  return (
    <section className={`nb nb-${follows ? `follow nb-${shown}` : 'page'}`} aria-label={t('browser.tab')}>
      <div className="nb-address">
        {onClose ? <Tool icon="chevron" label={t('browser.leave')} className="nb-leave" onClick={onClose} /> : null}
        <Tool icon="back" label={t('browser.previous')} disabled={follows ? !mine : !own?.back} onClick={() => (follows ? go('back') : own?.onBack())} />
        <Tool icon="forward" label={t('browser.next')} className="nb-next" disabled={follows ? !mine : !own?.forward} onClick={() => (follows ? go('forward') : own?.onForward())} />
        <Tool icon="refresh" label={t('browser.reload')} disabled={follows ? !mine : !own} onClick={() => (follows ? go('reload') : own?.onReload())} />
        {pages.length > 1 && !follows ? (
          <button type="button" className="nb-url" title={address} aria-haspopup="menu" aria-expanded={menu === 'pages'} aria-label={`${address}. ${t('browser.pages')}`} onClick={() => setMenu(menu === 'pages' ? '' : 'pages')}>{url}<Glyph name="chevron" /></button>
        ) : <div className="nb-url" title={address}>{url}</div>}
        {pickable ? <Tool icon="pointer" label={t('pick.button')} title={own?.pick && !own.pick.ready ? t('pick.waiting') : t('pick.button')} className="nb-wide" aria-pressed={!!own?.pick?.active} disabled={!own?.pick?.ready} onClick={own?.pick?.onToggle} /> : null}
        {restart && !onClose ? (
          <div className="nb-sizes nb-wide" role="group" aria-label={t('panel.width')}>
            <Tool icon="machine" label={t('panel.desktop')} aria-pressed={!narrow} disabled={!own} onClick={() => own?.onNarrow?.(false)} />
            <Tool icon="phone" label={t('panel.phone')} aria-pressed={narrow} disabled={!own} onClick={() => own?.onNarrow?.(true)} />
          </div>
        ) : null}
        {restart ? <Tool icon="power" label={t('browser.restart')} title={t('ctx.env_restart_hint')} className="nb-wide" disabled={restart.disabled} onClick={restart.onClick} /> : null}
        {openable ? <Tool icon="external" label={t('browser.open_mine')} className="nb-wide" onClick={() => openUrl(openable)} /> : null}
        {more.length ? <Tool icon="more" label={t('browser.more')} className="nb-more" aria-expanded={menu === 'more'} onClick={() => setMenu(menu === 'more' ? '' : 'more')} /> : null}
        <button ref={pillButton} type="button" className={`nb-pill${on}${pill.busy ? ' nb-busy' : ''}`} disabled={!pill.does && !mine} aria-pressed={pill.does || mine ? follows : undefined} title={hint} onClick={pill.does ? onPill : undefined}>
          <i aria-hidden="true"><Glyph name="agents" /></i>
          <span className="nb-short">{pillWords(pill, false)}</span><span className="nb-full">{pillWords(pill, true)}</span>
          {does ? <em>{does}</em> : null}
        </button>
        {menu === 'more' ? <Menu label={t('browser.more')} items={more} onClose={() => setMenu('')} /> : null}
        {menu === 'pages' ? <Menu label={t('browser.pages')} items={pages.map(({ label, onPick }) => ({ icon: 'page', label, onPick }))} onClose={() => setMenu('')} /> : null}
      </div>
      <div className="nb-stage" ref={stage}>
        {page ? <div className={`nb-own${follows && pictured ? ' off' : ''}`} inert={follows}>{page}</div> : null}
        {follows ? <AgentPage {...props} /> : null}
        {cover}
        <p className="nb-said" role="status">{follows ? t('browser.label') : page ? t('browser.page') : ''}</p>
        {toast ? <Left elsewhere={toast.elsewhere} onEnd={() => onToastEnd?.()} onFollow={() => { onPill?.(); pillButton.current?.focus(); }} /> : null}
      </div>
    </section>
  );
}

// Back on their page by a gesture: said for a while, longer under the pointer or the keyboard, with the way back.
function Left({ elsewhere, onEnd, onFollow }: { elsewhere: boolean; onEnd: () => void; onFollow: () => void }) {
  const [held, setHeld] = useState(false);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => end.current(), TOAST_MS);
    return () => clearTimeout(timer);
  }, [held]);
  return (
    <div className="nb-toast" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <span role="status">{t('browser.left')}<small>{elsewhere ? t('browser.left_elsewhere') : t('browser.left_note')}</small></span>
      <Button onClick={onFollow}>{t('browser.again')}</Button>
    </div>
  );
}

// The page the agent holds, over the user's own: its image, its cursor, and the bar that floats at its foot.
function AgentPage({ live, shown, children, place = { scale: 1, left: 0 }, history = false, onHistory, onTake, onGive, onQuit, onInput, now = Date.now() }: FrameProps) {
  const { state, cursor } = live;
  const mine = shown === 'mine';
  const noHand = state?.noHand ? t('browser.no_hand') : '';
  const steps = [...(state?.history ?? [])].reverse();
  return (
    <>
      {children}
      {shown === 'opening' ? <div className="nb-wait" role="status">{t('browser.opening')}</div> : null}
      {cursor && (agentHas(shown) || shown === 'asked') ? (
        <div className="nb-cursor" aria-hidden="true" style={{ transform: `translate(${place.left + cursor.x * place.scale}px, ${cursor.y * place.scale}px)` } as CSSProperties}>
          {cursor.presses ? <i key={cursor.presses} /> : null}
          <svg viewBox="0 0 24 24"><path d="M4 2l16 9-7 2-3 7z" /></svg>
          <span>{t('browser.agent')}</span>
        </div>
      ) : null}
      <div className="nb-edge" aria-hidden="true" />
      {state?.dialog && mine ? (
        <div className="nb-dialog" role="alertdialog" aria-label={t('browser.dialog')}>
          <p>{state.dialog.message || t('browser.dialog')}</p>
          <div>
            {state.dialog.type === 'alert' ? null : <Button onClick={() => onInput?.({ kind: 'dialog', accept: false })}>{t('browser.dialog_no')}</Button>}
            <Button onClick={() => onInput?.({ kind: 'dialog', accept: true })}>{t('browser.dialog_yes')}</Button>
          </div>
        </div>
      ) : null}
      {history ? (
        <div className="nb-log" id="nb-log">
          <h4>{t('browser.history')}</h4>
          {steps.length ? (
            <ul>
              {steps.map((one, index) => (
                <li key={`${one.at}-${index}`} className={one.by === 'user' ? 'nb-you' : undefined}>
                  <Glyph name={ICONS[one.kind] ?? 'eye'} />
                  <span>{gestureWords(one)}{one.failed ? ` · ${t('browser.failed')}` : ''}</span>
                  <time>{clock(one.at)}</time>
                </li>
              ))}
            </ul>
          ) : <p>{t('browser.history_empty')}</p>}
        </div>
      ) : null}
      <div className="nb-dock" data-foot>
        <span className={`dot ${DOTS[shown]}`} />
        <strong aria-live="polite">{dockWords(shown, state, now)}</strong>
        <button type="button" className="nb-tool" aria-expanded={history} aria-controls="nb-log" aria-label={t('browser.history')} title={t('browser.history')} onClick={() => onHistory?.(!history)}><Glyph name="later" /></button>
        {shown === 'mine' ? <Button tone="primary" className="nb-hand" onClick={onGive}>{t('browser.give')}</Button>
          : shown === 'asked' ? <Button className="nb-hand" onClick={onGive}>{t('browser.cancel')}</Button>
            : shown === 'elsewhere' ? <Button className="nb-hand" onClick={onTake}>{t('browser.take_here')}</Button>
              : agentHas(shown) || shown === 'opening' ? <Button tone={shown === 'calls' ? 'primary' : undefined} className="nb-hand" disabled={shown === 'opening' || !!noHand} title={noHand || undefined} onClick={onTake}>{t('browser.take')}</Button>
                : (shown === 'cut' || shown === 'offline') && onQuit ? <Button className="nb-hand" onClick={onQuit}>{t('browser.to_mine')}</Button> : null}
      </div>
    </>
  );
}

// ── The keys and the pointer of the user, to the page ───────────────────────

const TAP_PX = 8;
const TWICE_MS = 400;

// The page under the user's hand: a field nobody sees takes the keys (a phone opens its keyboard for it and offers the code
// it just received), the pointer goes to the same place of the page.
function Hand({ place, onInput, onLeave }: { place: { scale: number; left: number }; onInput: (input: Input) => void; onLeave: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const last = useRef({ at: 0, x: 0, y: 0, count: 0 });
  const composing = useRef(false);
  const at = (event: { clientX: number; clientY: number }) => {
    const box = layer.current!.getBoundingClientRect();
    return { x: Math.round((event.clientX - box.left - place.left) / place.scale), y: Math.round((event.clientY - box.top) / place.scale) };
  };
  // iOS opens its keyboard only for a field focused at the end of a touch, and not for one that already had the focus: there,
  // the first tap on the page does it.
  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) field.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const node = layer.current!;
    // Listened to by hand: React's own wheel listener cannot keep the cockpit from scrolling.
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : 1;
      onInput({ kind: 'wheel', ...at(event), dx: Math.round((event.deltaX * unit) / place.scale), dy: Math.round((event.deltaY * unit) / place.scale) });
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [onInput, place.scale, place.left]);
  const press = (event: PointerEvent, point: { x: number; y: number }) => {
    const before = last.current;
    const again = event.timeStamp - before.at < TWICE_MS && Math.hypot(point.x - before.x, point.y - before.y) < TAP_PX;
    last.current = { at: event.timeStamp, ...point, count: again ? Math.min(3, before.count + 1) : 1 };
    return last.current.count;
  };
  const button = (event: PointerEvent) => (event.button === 2 ? 'right' as const : event.button === 1 ? 'middle' as const : 'left' as const);
  const down = (event: PointerEvent) => {
    event.preventDefault();
    layer.current!.setPointerCapture(event.pointerId);
    if (event.pointerType === 'touch') return void (touch.current = { x: event.clientX, y: event.clientY, moved: false });
    field.current?.focus({ preventScroll: true });
    onInput({ kind: 'down', ...at(event), button: button(event), count: press(event, at(event)) });
  };
  const move = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') return onInput({ kind: 'move', ...at(event) });
    const from = touch.current;
    if (!from) return;
    const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
    if (!from.moved && Math.hypot(dx, dy) < TAP_PX) return;
    touch.current = { x: event.clientX, y: event.clientY, moved: true };
    onInput({ kind: 'wheel', ...at(event), dx: Math.round(-dx / place.scale), dy: Math.round(-dy / place.scale) });
  };
  const up = (event: PointerEvent) => {
    const from = touch.current;
    touch.current = null;
    if (event.pointerType !== 'touch') return onInput({ kind: 'up', ...at(event), button: button(event), count: Math.max(1, last.current.count) });
    if (!from || from.moved) return;
    field.current?.focus({ preventScroll: true });
    const count = press(event, at(event));
    onInput({ kind: 'down', ...at(event), button: 'left', count });
    onInput({ kind: 'up', ...at(event), button: 'left', count });
  };
  const typed = () => {
    const input = field.current!;
    if (composing.current || !input.value) return;
    for (const piece of pieces(input.value)) onInput(piece);
    input.value = '';
  };
  const keys = (event: KeyboardEvent) => {
    // The page has every key but this one, which gives the keyboard back to the cockpit.
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && event.shiftKey) {
      event.preventDefault();
      return onLeave();
    }
    const key = keyOf(event);
    if (!key) return;
    event.preventDefault();
    onInput({ kind: 'key', key });
  };
  return (
    <div ref={layer} className="nb-hands" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => (touch.current = null)} onMouseDown={(event) => event.preventDefault()} onContextMenu={(event) => event.preventDefault()}>
      <input
        ref={field} type="text" aria-label={t('browser.keys')} autoComplete="one-time-code" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true"
        onKeyDown={keys} onInput={typed}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => {
          composing.current = false;
          typed();
        }}
        onPaste={(event) => {
          event.preventDefault();
          for (const piece of pieces(event.clipboardData.getData('text/plain'))) onInput(piece);
        }}
      />
    </div>
  );
}

// ── The two pages, live ─────────────────────────────────────────────────────

// Which page each task's tab shows, while the cockpit is open.
const modes = createStore<Record<string, Mode>>({});
export const showPage = (path: string) => modes.set({ [path]: 'page' });

// Asked before the view is there (the card's « Take over »): taken as soon as it is.
let wanted = '';
export function followAgent(path: string, take = false) {
  if (take) wanted = path;
  modes.set({ [path]: 'follow' });
}

type TabProps = { task: Task; here: boolean; front: Front; known: KnownBrowser | null; calls: boolean; phone?: boolean; onClose?: () => void };

const NO_LIVE: Live = { link: 'opening', state: null, cursor: null };

// The agent's page while it is followed: its image drawn in CANVAS, at the size of STAGE. Nothing is asked of the browser else.
function useAgentPage(path: string, on: boolean, phone: boolean) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const browser = useRef<LiveBrowser | null>(null);
  const [live, setLive] = useState<Live>(NO_LIVE);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [image, setImage] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!on) return;
    const node = stage.current!;
    const size = () => ({ width: Math.max(100, Math.round(node.clientWidth)), height: Math.max(100, Math.round(node.clientHeight)), phone, density: Math.min(2, window.devicePixelRatio || 1) });
    const drawn = (bitmap: ImageBitmap) => {
      const target = canvas.current;
      const context = target?.getContext('2d');
      if (!target || !context) return bitmap.close();
      const { width, height } = bitmap;
      if (target.width !== width || target.height !== height) [target.width, target.height] = [width, height];
      setImage((before) => (before.width === width && before.height === height ? before : { width, height }));
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      // What the page does not cover takes the colour of its last corner.
      const [red, green, blue] = context.getImageData(1, target.height - 2, 1, 1).data;
      node.style.backgroundColor = `rgb(${red}, ${green}, ${blue})`;
    };
    const followed = (browser.current = new LiveBrowser(path, size(), { changed: setLive, picture: drawn }));
    setBox(size());
    let timer: ReturnType<typeof setTimeout>;
    const watcher = new ResizeObserver(() => {
      setBox(size());
      clearTimeout(timer);
      timer = setTimeout(() => followed.resized(size()), 300);
    });
    watcher.observe(node);
    return () => {
      clearTimeout(timer);
      watcher.disconnect();
      followed.close();
      browser.current = null;
      node.style.backgroundColor = '';
      setLive(NO_LIVE);
      setImage({ width: 0, height: 0 });
    };
  }, [path, on, phone]);
  return { stage, canvas, browser, live, box, image };
}

export function BrowserTab({ task, here, front, known, calls, phone = false, onClose }: TabProps) {
  const { path } = task;
  const { site } = front;
  const asked = useSelector(modes, (all) => all[path] ?? 'page');
  const mode = modeShown(asked, { hasSite: front.there, hasBrowser: !!known });
  const follows = mode === 'follow';
  const { stage, canvas, browser, live, box, image } = useAgentPage(path, follows, phone);
  const page = useSitePage(path, site, front.relayKey);
  // Made the first time it shows, then kept under the agent's: what was typed and where it was scrolled stay.
  const [opened, setOpened] = useState(!follows);
  useEffect(() => {
    if (!follows) setOpened(true);
  }, [follows]);
  const [narrow, setNarrow] = useState(false);
  const pick = usePick({ frame: page.frame.current, relayKey: front.relayKey, frameRef: page.frame, task, phone: narrow || phone });
  const [history, setHistory] = useState(false);
  const [toast, setToast] = useState<{ elsewhere: boolean } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [now, setNow] = useState(Date.now());

  const doing = !!live.state?.doing;
  const [acts, setActs] = useState(doing);
  useEffect(() => {
    if (doing) return setActs(true);
    const timer = setTimeout(() => setActs(false), SAID_MS);
    return () => clearTimeout(timer);
  }, [doing]);
  const shown = frameState(live, { acts: acts || doing, working: isWorking(task), calls, screen: screenId(), offline: ['worker-silent', 'worker-lost'].includes(task.held ?? '') });
  const agent = (follows ? live.state : null) ?? known?.state ?? null;
  const size = live.state?.size ?? { width: 1280, height: 720 };
  const drawn = image.width ? image : size;
  const scale = Math.min(box.width / drawn.width, box.height / drawn.height) || 1;
  const place = useMemo(() => ({ scale: (scale * drawn.width) / size.width, left: (box.width - drawn.width * scale) / 2 }), [scale, drawn.width, size.width, box.width]);

  const take = useCallback(() => {
    setHistory(false);
    browser.current?.take();
  }, []);
  const ready = follows && agentHas(shown);
  useEffect(() => {
    if (!ready || wanted !== path) return;
    wanted = '';
    take();
  }, [ready, path, take]);
  const ends = !!live.state?.endsAt;
  useEffect(() => {
    if (!ends) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ends]);
  const input = useCallback((one: Input) => browser.current?.input(one), []);
  const give = async () => {
    const mine = shown === 'mine';
    await browser.current?.give();
    // The agent that asked for help has ended its turn: this is its answer.
    if (mine && calls) void sendChat(task, t('browser.given'));
  };

  // By its button, the user finds their page as they left it.
  const quit = () => {
    setHistory(false);
    showPage(path);
  };
  const follow = () => {
    setToast(null);
    if (pick.active) pick.toggle();
    followAgent(path);
  };
  // By a gesture, at the agent's address.
  const gesture = useMemo(() => new LeavingGesture(() => setLeaving(false)), []);
  useEffect(() => () => gesture.stop(), [gesture]);
  const leave = () => {
    if (!follows) return;
    const { go, elsewhere } = leftAt(agent?.url ?? '', opened ? page.at.href : '', site, agent?.live === 'closed');
    if (go) page.go(go);
    setLeaving(true);
    setToast({ elsewhere });
    quit();
  };
  const covers = leaving || (follows && gestureLeaves(shown, front.there));

  const running = front.state.kind === 'live';
  const framed = running && front.state.kind === 'live' && !front.state.block;
  const own: OwnPage | null = follows || !framed ? null : {
    back: page.at.back, forward: page.at.forward, away: page.at.away, narrow,
    onBack: page.back, onForward: page.forward, onReload: page.reload, onNarrow: phone ? undefined : setNarrow,
    pick: pick.can ? { ready: pick.ready, active: pick.active, onToggle: pick.toggle } : undefined,
  };
  const address = follows ? agent?.url ?? '' : framed ? page.at.href : site.url;
  const pages = running && task.front && task.front !== '-' ? sitePages(task).map((url) => {
    const where = pathOn(url, site);
    return { label: where ?? url.replace(/^https?:\/\//, ''), onPick: () => (where === null || !framed ? openUrl(url) : page.go(inFrame(where, site))) };
  }) : [];
  return (
    <BrowserFrame
      mode={mode} address={saidAddress(address, site)} openable={addressHere(address, site, { here, locally: here && (!task.worker || task.worker === '-') })} pages={pages} own={own} pickable={framed && pick.can}
      restart={front.there ? { disabled: front.busy || !['live', 'launch', 'error'].includes(front.state.kind), onClick: front.launch } : undefined}
      pill={pillOf(agent, { mode, hasSite: front.there, stopped: !running, calls, working: isWorking(task), mine: follows && shown === 'mine', site })} onPill={follows ? quit : follow}
      page={front.there && (opened || !follows) ? <SiteView task={task} front={front} page={page} pick={pick} narrow={narrow} followable={!!known} /> : null}
      pictured={!!image.width} live={live} shown={shown} stage={stage} place={place}
      cover={covers ? (
        <div
          className="nb-cover"
          onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); gesture.press(); leave(); }}
          onPointerUp={() => gesture.release()} onPointerCancel={() => gesture.release()}
          onWheel={() => { gesture.wheel(); leave(); }} onContextMenu={(event) => event.preventDefault()}
        />
      ) : null}
      toast={follows ? null : toast} onToastEnd={() => setToast(null)}
      history={history} onHistory={setHistory} onTake={take} onGive={() => void give()} onQuit={front.there ? quit : undefined} onInput={input} onClose={onClose} now={now}
    >
      <canvas ref={canvas} role="img" aria-label={live.state?.title || t('browser.label')} style={{ width: drawn.width * scale, height: drawn.height * scale, left: place.left, visibility: image.width ? undefined : 'hidden' }} />
      {shown === 'mine' ? <Hand place={place} onInput={input} onLeave={() => stage.current?.querySelector<HTMLElement>('.nb-hand')?.focus()} /> : null}
    </BrowserFrame>
  );
}

// ── Narrower than the panel: a line under the thread, and the whole screen ──

const LAYER = 'omacBrowser';

// What the line says of the agent's browser, or of the site alone while its agent has opened none.
export function BrowserLine({ known, stopped = false, calls, working = true, onOpen }: { known: KnownBrowser | null; stopped?: boolean; calls: boolean; working?: boolean; onOpen: () => void }) {
  const state = known?.state;
  const closed = !state || state.live === 'closed';
  const now = !closed && state.who !== 'user' && !calls;
  const words = stopped ? t('browser.stopped') : !state ? t('browser.yours') : calls && !closed ? t('browser.calls') : state.who === 'user' ? t('browser.mine') : closed ? (state.asleep ? t('browser.asleep') : t('browser.closed')) : state.doing ? gestureWords(state.doing) : working ? t('browser.thinks') : t('browser.over');
  return (
    <button type="button" className="nb-line" onClick={onOpen}>
      <span className={`dot ${closed ? '' : calls ? 'warn' : state.who === 'user' ? 'ink' : now && state.doing ? 'accent breathe' : now && working ? 'accent' : ''}`} />
      <span><b>{t('browser.tab')}</b><small>{words}</small></span>
      <Glyph name="forward" />
    </button>
  );
}

let depth = 0;
export function openBrowserLayer() {
  history.pushState({ ...history.state, [LAYER]: true }, '');
  depth = history.length;
}

export function BrowserLayer({ onClose, ...tab }: TabProps & { onClose: () => void }) {
  const leave = useCallback(() => {
    if (!history.state?.[LAYER]) return onClose();
    // The pages gone through in the frame are in this history too: going back would move the frame, and not close this.
    if (history.length === depth) return history.back();
    const { [LAYER]: _layer, ...state } = history.state;
    history.replaceState(state, '');
    strayed();
    onClose();
  }, [onClose]);
  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      leave();
    };
    window.addEventListener('popstate', onClose);
    document.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('popstate', onClose);
      document.removeEventListener('keydown', escape);
    };
  }, [onClose, leave]);
  return createPortal(<div className="nb-layer" role="dialog" aria-modal="true" aria-label={t('browser.tab')}><BrowserTab {...tab} phone onClose={leave} /></div>, document.body);
}
