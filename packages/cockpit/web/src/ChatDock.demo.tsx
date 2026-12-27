import { useEffect, useRef, useState } from 'react';
import { ChatDock, Composer, Scroller, TranscriptRows } from './conversation/index.ts';
import { measureDock } from './conversation/dock.ts';
import { language } from './i18n.ts';
import { Glyph } from './icons.tsx';
import type { Message } from './types.ts';
import { KEYBOARD_BEZIER, KEYBOARD_LEAD_MS, KEYBOARD_MS, keyboardWay, moveDock } from './viewport.ts';
import type { Demo } from './ds/demos.ts';

const AT = 1793400000;
const KEYBOARD = 291;
const TALK: Message[] = [
  ['user', 'Where does the shop release stand?'],
  ['assistant', 'The release branch is green. Two things are left: the saved cards, which wait on your review, and the export of the orders, which runs again tonight.'],
  ['user', 'What did the last export miss?'],
  ['assistant', 'Eleven orders placed on the 12th between 23:00 and midnight. The job read its window from a cached manifest, so it stopped an hour early. The manifest is now read again at every run, and a run refuses to start on one older than its window.'],
  ['user', 'Good. Anything else before we ship?'],
  ['assistant', 'The changelog still names the old checkout. I can rewrite those three lines, then open the PR with the captures of the new page, on a phone and on a computer.\n\nThe last line of the conversation stays readable, above the fade.'],
].map(([role, text], index) => ({ id: `dock-${index}`, role: role as 'user' | 'assistant', text, time: AT + index * 60 }));

const phone = { position: 'relative', display: 'flex', flexDirection: 'column', width: '100%', maxWidth: 390, height: 560, overflow: 'hidden', background: 'var(--void)', borderRadius: 'var(--radius-card)', boxShadow: 'var(--outline-card)', '--chat-back': 'var(--void)' } as const;
const keys = { position: 'absolute', zIndex: 5, left: 0, right: 0, bottom: 0, height: KEYBOARD, display: 'grid', placeItems: 'center', background: 'var(--surface-alt)', color: 'var(--dim)', transform: 'translateY(100%)' } as const;

function Chat({ quick }: { quick: boolean }) {
  const [value, setValue] = useState('');
  return (
    <>
      <Scroller version="demo"><div className="journal"><TranscriptRows messages={TALK} lang={language()} /></div></Scroller>
      <ChatDock>
        <Composer value={value} onChange={setValue} onSend={() => setValue('')} placeholder="Reply" onQuick={setValue}
          quick={quick ? [{ text: 'Open the PR', highlighted: true }, { text: 'Rewrite the changelog' }, { text: 'Later' }] : []}
          before={<button type="button" className="ghost attach" aria-label="Attach a file"><Glyph name="attach" /></button>}
          labels={{ options: 'Options', send: 'Send', sendLabel: 'Send', sendTitle: 'Send (Enter)', sendIcon: <Glyph name="send" /> }} />
      </ChatDock>
    </>
  );
}

const tell = (name: string, keyboardHeight?: number) => window.dispatchEvent(Object.assign(new Event(name), { keyboardHeight }));

// The cockpit's own motion (viewport.ts), told of a drawn keyboard as the iOS app tells it of the real one: KEYBOARD_LEAD_MS late.
// The gap between the field and the keyboard is read at each frame.
function DrawnKeyboard() {
  const frame = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const [gaps, setGaps] = useState('');
  const go = (open: boolean) => {
    const element = board.current!, host = frame.current!;
    const from = getComputedStyle(element).transform;
    const to = open ? 'translateY(0)' : 'translateY(100%)';
    element.getAnimations().forEach((animation) => animation.cancel());
    element.style.transform = to;
    if (open) host.querySelector<HTMLElement>('textarea')!.focus({ preventScroll: true });
    tell(open ? 'keyboardWillShow' : 'keyboardWillHide', open ? KEYBOARD : undefined);
    element.animate([{ transform: from }, { transform: to }], { duration: KEYBOARD_MS, easing: `cubic-bezier(${KEYBOARD_BEZIER.join(', ')})`, delay: -KEYBOARD_LEAD_MS });
    const read: number[] = [], began = performance.now();
    const step = () => {
      read.push(Math.round((element.getBoundingClientRect().top - host.querySelector('.composer .row')!.getBoundingClientRect().bottom) * 10) / 10);
      if (performance.now() - began < KEYBOARD_MS + 60) requestAnimationFrame(step);
      else setGaps(`${read.length} frames, gap ${Math.min(...read)} to ${Math.max(...read)} px`);
    };
    requestAnimationFrame(step);
  };
  return (
    <div className="ds-stack">
      <div className="flow">
        <button type="button" onClick={() => go(true)}>Open</button>
        <button type="button" onClick={() => go(false)}>Close</button>
        <button type="button" onClick={() => { go(true); setTimeout(() => go(false), 120); }}>Close on its way up</button>
        <span className="hint">{gaps}</span>
      </div>
      <div ref={frame} style={phone}><Chat quick /><div ref={board} style={keys}>Keyboard</div></div>
    </div>
  );
}

function Still({ at, quick = true, closing = false }: { at: number; quick?: boolean; closing?: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const way = closing ? 1 - keyboardWay(at + KEYBOARD_LEAD_MS) : at < 0 ? 0 : keyboardWay(at + KEYBOARD_LEAD_MS);
  useEffect(() => {
    if (at < 0) return undefined;
    const host = frame.current!, dock = host.querySelector<HTMLElement>('.chat-dock')!;
    const lay = (open: boolean) => () => {
      host.style.setProperty('--keyboard', open ? `${KEYBOARD}px` : '0px');
      dock.toggleAttribute('data-typing', open);
      measureDock(dock);
    };
    const timer = setTimeout(() => {
      if (closing) lay(true)();
      for (const animation of moveDock(dock, lay(!closing))) {
        animation.pause();
        animation.currentTime = at;
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [at, closing]);
  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="hint">{at < 0 ? 'At rest' : `${at} ms${closing ? ', closing' : ''}`}</figcaption>
      <div ref={frame} style={phone}><Chat quick={quick} /><div style={{ ...keys, transform: `translateY(${(1 - way) * 100}%)` }}>Keyboard</div></div>
    </figure>
  );
}

const board = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 'var(--space-16)' } as const;

export const chatDockDemos: Demo[] = [
  {
    id: 'chat-dock', title: 'Chat dock · the keyboard opens',
    note: 'The field rises with the iOS keyboard, takes its two rows on the way and stops 8 px above it; closed on its way up, it goes back from where it is. Drawn at a phone\'s width; the line beside the buttons is the gap read at each frame.',
    render: () => <DrawnKeyboard />,
  },
  {
    id: 'chat-dock-way', title: 'Chat dock · its way, image by image',
    note: 'The same move held at 0, 33, 67, 100, 200 and 350 ms, then closing at 67 ms.',
    render: () => <div style={board}>{[0, 33, 67, 100, 200, 350].map((at) => <Still key={at} at={at} />)}<Still at={67} closing /></div>,
  },
  {
    id: 'chat-dock-fade', title: 'Chat dock · the fade',
    note: 'The conversation goes on behind the quick replies and dissolves there, blurred, down to the field; without quick replies it stops at the field. The last message rests above it.',
    render: () => <div style={board}><Still at={-1} /><Still at={-1} quick={false} /></div>,
  },
];
