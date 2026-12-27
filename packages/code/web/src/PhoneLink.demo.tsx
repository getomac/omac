import type { ReactNode } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { PhoneLinkBox, type Computer, type PhoneLinkHandlers, type PhoneLinkState } from './PhoneLink.tsx';
import { PhoneLinked, PhoneNotify } from './PhoneWelcome.tsx';

const none = () => undefined;
const on: PhoneLinkHandlers = { start: none, stop: none, address: none, copy: none, stuck: none, test: none, end: none };
const computer: Computer = { state: 'ready', account: 'camille@exemple.fr', machine: 'mac-de-camille', url: 'https://mac-de-camille.example.ts.net/', secure: true, page: '', command: '', reason: '' };
const at = (state: Computer['state'], more: Partial<Computer> = {}): Computer => ({ ...computer, url: '', secure: false, state, ...more });
const base: PhoneLinkState = { started: true, computer, code: 'https://mac-de-camille.example.ts.net/#token=0000000000000000000000000000000000000000', stuck: false, phone: null, test: '' };
const iphone = { label: 'iPhone', arrivedAt: Math.floor(Date.now() / 1000), subscribed: false };

// The states of the phone's step, for the first start's own demos too.
export const PHONE_STATES: [string, string, string, Partial<PhoneLinkState>][] = [
  ['offer', 'proposed', 'nothing is asked of Tailscale before she says so.', { started: false, computer: at('absent', { account: '', machine: '' }) }],
  ['install', 'Tailscale to install', 'its page; omac goes on by itself once it is connected.', { computer: at('absent', { account: '', machine: '' }) }],
  ['closed', 'Tailscale closed', 'installed, not open.', { computer: at('stopped', { account: '', machine: '' }) }],
  ['consent', 'the approval', 'Tailscale’s own page, once, and the link to send whoever manages the network.', { computer: at('consent', { page: 'https://login.tailscale.com/f/serve?node=sample' }) }],
  ['opening', 'the address on its way', 'its first certificate takes a few seconds.', { computer: at('opening') }],
  ['denied', 'an administrator needed', 'Linux, when Tailscale refuses: the command to run.', { computer: at('denied', { command: 'sudo tailscale serve --bg --https=443 http://127.0.0.1:7685' }) }],
  ['unanswered', 'the address does not answer', 'why, and another try.', { computer: at('unanswered') }],
  ['scan', 'the code to scan', 'the same account, the code, and the wait: green only when the phone arrived.', {}],
  ['stuck', 'the phone opens nothing', 'what to check, then the same code again.', { stuck: true }],
  ['linked', 'the phone linked', 'it arrived; its notifications wait for its own yes.', { phone: iphone }],
  ['test', 'a test to send', 'the phone accepted the notifications.', { phone: { ...iphone, subscribed: true } }],
  ['sent', 'the test sent', 'green only when the phone says it got it.', { phone: { ...iphone, subscribed: true }, test: 'sent' }],
  ['late', 'the test not received', 'what to check, and another one.', { phone: { ...iphone, subscribed: true }, test: 'late' }],
  ['done', 'all set', 'the test received.', { phone: { ...iphone, subscribed: true }, test: 'received' }],
];
export const phoneState = (state: Partial<PhoneLinkState>): PhoneLinkState => ({ ...base, ...state });

const frame = (node: ReactNode) => <div style={{ position: 'relative', width: '100%', maxWidth: 390, height: 760, overflow: 'hidden', transform: 'translateZ(0)', borderRadius: 'var(--radius-card)', boxShadow: 'var(--outline-card)' }}>{node}</div>;
const note = 'A phone linked to omac (#2096, docs/mockups/premier-demarrage-telephone.html): ';

export const phoneLinkDemos: Demo[] = [
  {
    id: 'phone-link-settings', title: 'Phone · In the settings', note: `${note}the first start’s own step, opened from Settings › Accounts and access.`,
    render: () => <div className="fs-settings"><PhoneLinkBox {...base} ends={{ phone: 'Close', bell: 'Finish without notifications', done: 'Done' }} on={on} /></div>,
  },
  { id: 'phone-linked-iphone', title: 'Phone · Linked, on an iPhone', note: `${note}right after the scan: Safari’s gestures to the home screen.`, render: () => frame(<PhoneLinked apple secure onGo={none} />) },
  { id: 'phone-linked-android', title: 'Phone · Linked, on Android', note: `${note}right after the scan: Chrome’s gestures.`, render: () => frame(<PhoneLinked apple={false} secure onGo={none} />) },
  { id: 'phone-linked-insecure', title: 'Phone · Linked, without https', note: `${note}an omac whose address is not https: no home screen app, no notifications.`, render: () => frame(<PhoneLinked apple secure={false} onGo={none} />) },
  { id: 'phone-notify', title: 'Phone · Notifications', note: `${note}opened from its icon the first time.`, render: () => frame(<PhoneNotify busy={false} error="" onAllow={none} onGo={none} />) },
];
