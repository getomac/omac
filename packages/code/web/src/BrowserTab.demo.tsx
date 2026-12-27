import { useState } from 'react';
import { DEMO_AT, demoTask } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import type { BrowserState } from '@omac/code/browserWire.ts';
import type { FrameState, Live } from './browserInput.ts';
import { pillOf, saidAddress, type Mode, type Site } from './browserMode.ts';
import { BrowserFrame, BrowserLine, type OwnPage } from './BrowserTab.tsx';
import { Said } from './Detail.tsx';
import type { FrontState } from './frontState.ts';
import { SiteView, type Front, type Picking, type SitePage } from './SitePage.tsx';

const at = (seconds: number) => (DEMO_AT + seconds) * 1000;
const at30 = at(30);
const history: BrowserState['history'] = [
  { at: at(0), kind: 'open', name: 'localhost:18031/portails', by: 'agent' },
  { at: at(6), kind: 'click', name: 'Portail Orme', by: 'agent' },
  { at: at(12), kind: 'click', name: 'Ajouter au panier', by: 'agent' },
  { at: at(19), kind: 'click', name: 'Mon compte', by: 'agent' },
  { at: at(24), kind: 'fill', name: 'Téléphone', by: 'agent' },
];
const page: BrowserState = { live: 'open', url: 'http://localhost:18031/compte/code', title: 'Ton code', who: 'agent', screen: '', noHand: '', doing: null, history, size: { width: 1280, height: 1000 }, at: at(30) };
const over: BrowserState['history'] = [...history, { at: at(40), kind: 'take', name: '', by: 'user' }, { at: at(71), kind: 'give', name: '', by: 'user' }, { at: at(76), kind: 'look', name: '', by: 'agent' }];

// The page the browser holds: here a drawing of the mockup's shop (docs/mockups/navigateur-agent.html), in the place of the image.
const Shop = ({ typed = '' }: { typed?: string }) => (
  <svg viewBox="0 0 1280 1000" preserveAspectRatio="xMidYMin slice" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: '#faf9f6' }} fontFamily="Hanken Grotesk" fill="#22281f" role="img" aria-label="Ton code">
    <rect width="1280" height="84" fill="#fff" /><rect y="84" width="1280" height="1" fill="#e6e3da" />
    <text x="40" y="52" fontSize="26" fontWeight="600">Maison Tilleul</text>
    <text x="1020" y="51" fontSize="18" fontWeight="500">Mon compte</text><text x="1150" y="51" fontSize="18" fontWeight="500">Panier (1)</text>
    <text x="400" y="270" fontSize="42" fontWeight="600">Ton code</text>
    <text x="400" y="318" fontSize="19" fill="#4c5347">Un code à six chiffres vient d’être envoyé au numéro</text><text x="400" y="346" fontSize="19" fill="#4c5347">qui finit par 12.</text>
    <rect x="400" y="384" width="480" height="72" rx="6" fill="#fff" stroke="#2f4a36" strokeWidth="2" /><text x="640" y="431" fontSize="30" textAnchor="middle" letterSpacing="12" fontFamily="JetBrains Mono">{typed}</text>
    <rect x="400" y="474" width="480" height="60" rx="6" fill="#2f4a36" /><text x="640" y="511" fontSize="19" fontWeight="600" textAnchor="middle" fill="#fff">Valider</text>
  </svg>
);

const live = (state: Partial<BrowserState> = {}, more: Partial<Live> = {}): Live => ({ link: 'live', state: { ...page, ...state }, cursor: { x: 640, y: 420, presses: 0 }, ...more });
const states: { shown: FrameState; name: string; live: Live; typed?: string }[] = [
  { shown: 'opening', name: 'Opening', live: { link: 'opening', state: { ...page, history: [] }, cursor: null } },
  { shown: 'agent', name: 'Live', live: live({ doing: { at: at(30), kind: 'fill', name: 'Téléphone', by: 'agent' } }) },
  { shown: 'thinks', name: 'The agent thinks, the page is still', live: live() },
  { shown: 'over', name: 'Its turn is over', live: live() },
  { shown: 'calls', name: 'The agent calls', live: live() },
  { shown: 'asked', name: 'Taking over during a gesture', live: live({ who: 'asked' }) },
  { shown: 'mine', name: 'In control', live: live({ who: 'user' }, { cursor: null }), typed: '4821' },
  { shown: 'elsewhere', name: 'In control on another screen', live: live({ who: 'user' }, { cursor: null }), typed: '4821' },
  { shown: 'cut', name: 'Connection lost', live: live({}, { link: 'cut', cursor: null }) },
  { shown: 'offline', name: 'Machine offline', live: live({}, { link: 'cut', cursor: null }) },
  { shown: 'asleep', name: 'Closed at rest', live: live({ live: 'closed', asleep: true, history: [...history, { at: at(660), kind: 'rest', name: '', by: 'agent' }] }, { link: 'closed', cursor: null }) },
  { shown: 'closed', name: 'Closed: the last page', live: live({ live: 'closed', history: over }, { link: 'closed', cursor: null }) },
];

const site: Site = { url: 'http://shop.example/', frame: 'http://shop.example/', port: '18031' };
const nothing = () => undefined;
const own: OwnPage = { back: true, forward: false, away: false, narrow: false, onBack: nothing, onForward: nothing, onReload: nothing, onNarrow: nothing, pick: { ready: true, active: false, onToggle: nothing } };

function Frame({ mode, shown, live: at, typed, calls = false, left = false, front }: { mode: Mode; shown: FrameState; live: Live; typed?: string; calls?: boolean; left?: boolean; front?: FrontState }) {
  const [open, setOpen] = useState(false);
  const follows = mode === 'follow';
  const running = !front || front.kind === 'live';
  const framed = !front || (front.kind === 'live' && !front.block);
  const page = front ? <SiteView task={calling} front={{ state: front, site, relayKey: '', launch: nothing, retry: nothing, busy: front.kind === 'starting', there: true } satisfies Front} page={{} as SitePage} pick={{} as Picking} narrow={false} followable /> : <Shop />;
  return (
    <BrowserFrame
      mode={mode} address={saidAddress(at.state?.url ?? 'http://localhost:18031/portails', site)} openable="http://shop.example" own={follows || !framed ? null : own} pickable={framed} restart={{ disabled: front?.kind === 'starting', onClick: nothing }}
      pill={pillOf(at.state, { mode, hasSite: true, stopped: !running, calls, working: true, mine: follows && shown === 'mine', site })} page={page} pictured={shown !== 'opening'}
      live={at} shown={shown} place={{ scale: 0.5, left: 0 }} toast={left ? { elsewhere: false } : null} history={open} onHistory={setOpen} onQuit={nothing} now={at30}
    >
      {shown === 'opening' ? null : <Shop typed={typed} />}
    </BrowserFrame>
  );
}

const yours: { id: string; name: string; live: Live; calls?: boolean; left?: boolean; front?: FrontState }[] = [
  { id: 'page', name: 'Your page, the agent elsewhere on the site', live: live() },
  { id: 'left', name: 'Back on your page by a gesture', live: live(), left: true },
  { id: 'page-calls', name: 'Your page, the agent calls', live: live(), calls: true },
  { id: 'page-asleep', name: 'Your page, the agent at rest', live: live({ live: 'closed', asleep: true }) },
  { id: 'page-none', name: 'Your page, no page of the agent', live: { link: 'opening', state: null, cursor: null } },
  { id: 'page-away', name: 'Your page, the agent on another site', live: live({ url: 'https://preprod.shop.example/portails' }) },
  { id: 'site-stopped', name: 'The site is stopped', live: live(), front: { kind: 'launch' } },
  { id: 'site-starting', name: 'The site starts', live: live(), front: { kind: 'starting', step: 'url', reason: '', slow: true, why: 'tailscale: port 13001 is not served (serve config denied)' } },
  { id: 'site-failed', name: 'The site did not start', live: live(), front: { kind: 'error', reason: 'port 5432 is busy', retry: 'stack' } },
  { id: 'site-unpublished', name: 'The site runs on a worker, not published', live: live(), front: { kind: 'unpublished', reason: 'tailscale serve --http=13000: Access denied: serve config denied' } },
  { id: 'site-undeclared', name: 'No site declared: the detection proposed', live: live(), front: { kind: 'undeclared' } },
  { id: 'site-refused', name: 'The site refuses frames', live: live(), front: { kind: 'live', block: 'refused' } },
];

const box = { height: 560, display: 'flex', background: 'var(--panel)', border: '1px solid var(--line)' };
const calling = demoTask({ stage: 'toi', path: '/omac-demo/shop/48-gate-warranty', branch: '48-gate-warranty', issue: '48', title: 'Show the warranty of a gate', agent_status: 'waiting', waits_on_you: '1', wait_kind: 'finished', bot: 'waiting', lane: 'waiting' });
const report = { status: 'blocked', at: DEMO_AT, browser: true, question: 'Can you type the code you received by SMS?' };

export const browserDemos: Demo[] = [
  ...yours.map((one): Demo => ({
    id: `browser-${one.id}`, title: `Browser: ${one.name}`, note: "The Browser tab of a task (#2081) on the user's own page of its site: its address, back and forward, its width, and the pill that says where the agent is and leads to its page. While the site cannot show, what its start is at and what to do.",
    render: () => <div style={box}><Frame mode="page" shown="agent" live={one.live} calls={one.calls} left={one.left} front={one.front} /></div>,
  })),
  ...states.map((one): Demo => ({
    id: `browser-${one.shown}`, title: `Browser, following the agent: ${one.name}`, note: "The same tab following the agent (#2071, #2081): its page edge to edge under an edge of its colour, its cursor, the bar at its foot with the history and the hand. A click or a scroll goes back to the user's page, except with the hand.",
    render: () => <div style={box}><Frame mode="follow" shown={one.shown} live={one.live} typed={one.typed} calls={one.shown === 'calls'} /></div>,
  })),
  {
    id: 'browser-card', title: 'Browser: the call', note: 'The agent asks for the hand in its browser: taking over is the first answer; with its browser closed since, only the others are left. Then the line under the thread, narrower than the panel.',
    render: () => (
      <div className="ds-stack">
        <Said task={calling} report={report} browser={{ open: true, take: () => undefined }} />
        <Said task={calling} report={report} browser={{ open: false, take: () => undefined }} />
        <BrowserLine known={{ state: page, linked: true, picture: 0 }} calls={false} onOpen={() => undefined} />
        <BrowserLine known={{ state: page, linked: true, picture: 0 }} calls onOpen={() => undefined} />
        <BrowserLine known={{ state: { ...page, live: 'closed' }, linked: false, picture: 0 }} calls={false} onOpen={() => undefined} />
        <BrowserLine known={null} calls={false} onOpen={() => undefined} />
      </div>
    ),
  },
];
