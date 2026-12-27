// omac — a phone linked to this omac from the cockpit (#2096, docs/COCKPIT.md § Relier un téléphone): the computer's
// address on its owner's Tailscale network, the QR code's device, the phone's arrival, and a notification tried on it.
// The one writer of phone_links (migration 143). The code's token goes to the page that shows it and nowhere else: the
// table and serve.devices keep its hash. The phone counts as arrived when its own page says so with that token, never on
// a click of the computer; a code nobody scanned is revoked when another is asked, when the page is left, or
// SHOWN_FOR after it was last on a page.

import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { DEVICES, STATE, db, now, omac, readText, statePath } from '@omac/base/state.ts';
import { devices as pushDevices, sendTo } from './webpush.ts';

const SHOWN_FOR = 600;
const PROBE_MS = 45_000;
const NAME = 'Mobile';

// ---- The computer: what `omac serve --phone-status` says, and what the Core remembers of the address it asked for.

// opening: the address is made, its first certificate on the way; unanswered: it did not answer in time.
export type ComputerState = 'ready' | 'absent' | 'stopped' | 'signed-out' | 'consent' | 'address' | 'denied' | 'failed' | 'opening' | 'unanswered';
export type Computer = { state: ComputerState; account: string; machine: string; url: string; secure: boolean; page: string; command: string; reason: string };

export function parseComputer(out: string): Computer {
  const said = Object.fromEntries(out.split('\n').map((line) => [line.slice(0, line.indexOf('\t')), line.slice(line.indexOf('\t') + 1)]));
  const page = said.page?.startsWith('https://login.tailscale.com/') ? said.page : '';
  return {
    state: (said.state as ComputerState) || 'failed', account: said.account ?? '', machine: said.machine ?? '', url: said.url ?? '', secure: said.secure === '1',
    page, command: said.command ?? '', reason: said.reason ?? '',
  };
}

export type LinkHands = {
  db: () => DatabaseSync; now: () => number; omac: (args: string[], seconds: number) => Promise<{ code: number; out: string }>;
  reach: (url: string) => Promise<boolean>; paired: () => Set<string>; names: () => string[];
  subscribed: (device: string) => boolean; push: (device: string, payload: object) => Promise<string>; address: () => string;
};

// Whether the address answers from here, whatever it answers. A name this computer cannot resolve says nothing of the
// phone (Tailscale without its DNS, on a server): it is taken as good.
async function reach(url: string): Promise<boolean> {
  try {
    await fetch(new URL('/api/session', url), { signal: AbortSignal.timeout(PROBE_MS), redirect: 'manual' });
    return true;
  } catch (error) {
    return ['ENOTFOUND', 'EAI_AGAIN'].includes(String((error as { cause?: { code?: string } }).cause?.code));
  }
}

const HANDS: LinkHands = {
  db, now, omac: (args, seconds) => omac(args, { timeout: seconds, data: true }), reach,
  paired: () => new Set(DEVICES.all().map(([hash]) => hash)), names: () => DEVICES.all().map(([, name]) => name),
  subscribed: (device) => pushDevices(STATE).some((row) => row.device === device),
  push: (device, payload) => sendTo(STATE, device, Buffer.from(JSON.stringify(payload))),
  address: () => readText(statePath('serve.url')) ?? '',
};

export class LinkRefused extends Error {}
const asOmac = (code: number, out: string) => {
  if (code !== 0) throw new LinkRefused(out.split('\n').filter(Boolean).pop() ?? `exit ${code}`);
  return out;
};

export type PhoneRow = { device: string; name: string; label: string; arrivedAt: number | null; testSentAt: number | null; testReceivedAt: number | null };
export type Phone = PhoneRow & { subscribed: boolean };
type Row = { device: string; name: string; created_at: number; shown_at: number; label: string; arrived_at: number | null; test_id: string; test_sent_at: number | null; test_received_at: number | null };

export function phoneLinks(hands: LinkHands = HANDS) {
  const rows = () => {
    const paired = hands.paired();
    return (hands.db().prepare('SELECT * FROM phone_links ORDER BY created_at DESC, rowid DESC').all() as Row[]).filter((row) => paired.has(row.device));
  };
  const rowOf = (device: string) => rows().find((row) => row.device === device);

  let told: { computer: Computer; probed: 'opening' | 'unanswered' | 'ready' } | null = null;
  let asking: Promise<Computer> | null = null;

  // What the state alone does not say is remembered from the last ask: the consent's page, a refusal, the probe.
  async function computer(): Promise<Computer> {
    const { code, out } = await hands.omac(['serve', '--phone-status'], 30);
    const seen = parseComputer(asOmac(code, out));
    if (!told) return seen;
    const last = told.computer;
    if (seen.state === 'ready') return last.state === 'ready' && last.url === seen.url && told.probed !== 'ready' ? { ...seen, state: told.probed } : seen;
    if (seen.state === 'consent' && last.state === 'consent') return { ...seen, page: last.page };
    if (seen.state === 'address' && (last.state === 'denied' || last.state === 'failed')) return { ...seen, state: last.state, command: last.command, reason: last.reason };
    return seen;
  }

  async function askAddress(): Promise<Computer> {
    const { code, out } = await hands.omac(['serve', '--phone-address'], 90);
    const answered = parseComputer(asOmac(code, out));
    const mine = { computer: answered, probed: 'ready' as 'opening' | 'unanswered' | 'ready' };
    told = mine;
    if (answered.state !== 'ready' || !answered.secure) return answered;
    mine.probed = 'opening';
    void hands.reach(answered.url).catch(() => false).then((ok) => (mine.probed = ok ? 'ready' : 'unanswered'));
    return { ...answered, state: 'opening' };
  }

  // The address asked once at a time: a second click follows the first.
  const address = (): Promise<Computer> => (asking ??= askAddress().finally(() => (asking = null)));

  const revoke = async (row: Row) => {
    asOmac(...(await hands.omac(['serve', '--revoke', row.name], 30).then(({ code, out }) => [code, out] as const)));
    hands.db().prepare('DELETE FROM phone_links WHERE device = ?').run(row.device);
  };
  // The codes nobody scanned: ALL of them, or those no page has shown for a while.
  const dropCodes = async (all: boolean) => {
    for (const row of rows()) if (row.arrived_at === null && (all || row.shown_at < hands.now() - SHOWN_FOR)) await revoke(row);
  };

  let coding: Promise<{ url: string }> | null = null;
  async function newCode(): Promise<{ url: string }> {
    await dropCodes(true);
    const taken = new Set(hands.names());
    let name = NAME;
    for (let n = 2; taken.has(name); n++) name = `${NAME} ${n}`;
    const { code, out } = await hands.omac(['serve', '--pair', name], 30);
    // Its token is in what it printed: never in an error, which the log would keep.
    const url = code === 0 ? out.split('\n').find((line) => /^https?:\/\/\S+#token=[0-9a-f]+$/.test(line)) : undefined;
    if (!url) throw new LinkRefused('omac serve --pair gave no address');
    const device = createHash('sha256').update(url.slice(url.indexOf('#token=') + 7)).digest('hex');
    hands.db().prepare('INSERT INTO phone_links (device, name, created_at, shown_at) VALUES (?, ?, ?, ?)').run(device, name, hands.now(), hands.now());
    return { url };
  }
  const code = () => (coding ??= newCode().finally(() => (coding = null)));

  // The phone linked last, or its code still waiting; read by the page that shows it, which keeps the code alive.
  function phone(): Phone | null {
    const row = rows()[0];
    if (!row) return null;
    if (row.arrived_at === null) hands.db().prepare('UPDATE phone_links SET shown_at = ? WHERE device = ?').run(hands.now(), row.device);
    return {
      device: row.device, name: row.name, label: row.label, arrivedAt: row.arrived_at, testSentAt: row.test_sent_at, testReceivedAt: row.test_received_at,
      subscribed: row.arrived_at !== null && hands.subscribed(row.device),
    };
  }

  // The page of DEVICE says it is open there: a linked phone arrives the first time. LABEL: iPhone, Android…
  function hello(device: string, label: string): { linked: boolean; subscribed: boolean } {
    const row = rowOf(device);
    if (!row) return { linked: false, subscribed: false };
    if (row.arrived_at === null) hands.db().prepare('UPDATE phone_links SET arrived_at = ?, label = ? WHERE device = ?').run(hands.now(), label, device);
    return { linked: true, subscribed: hands.subscribed(device) };
  }

  // A notification to the phone linked last, and to it alone. Its service worker answers with the id it carries.
  async function test(note: { title: string; body: string }): Promise<void> {
    const row = rows()[0];
    if (!row || row.arrived_at === null || !hands.subscribed(row.device)) throw new LinkRefused('the phone does not take notifications yet');
    const id = randomUUID();
    hands.db().prepare('UPDATE phone_links SET test_id = ?, test_sent_at = ?, test_received_at = NULL WHERE device = ?').run(id, hands.now(), row.device);
    const failed = await hands.push(row.device, { ...note, receipt: id });
    if (failed) throw new LinkRefused(failed);
  }
  const received = (device: string, id: string): boolean => !!id
    && hands.db().prepare('UPDATE phone_links SET test_received_at = COALESCE(test_received_at, ?) WHERE device = ? AND test_id = ?').run(hands.now(), device, id).changes > 0;

  // Once a minute: the codes left behind revoked, the phones revoked in the settings forgotten; omac started before Tailscale announces its local address, which a
  // phone's notifications cannot open: read again until the relay is back.
  async function pass(): Promise<void> {
    await dropCodes(false);
    const paired = hands.paired();
    for (const { device } of hands.db().prepare('SELECT device FROM phone_links').all() as { device: string }[]) if (!paired.has(device)) hands.db().prepare('DELETE FROM phone_links WHERE device = ?').run(device);
    if (rows().some((row) => row.arrived_at !== null) && /^http:\/\/(127\.|localhost)/.test(hands.address())) await hands.omac(['serve', '--url'], 30);
  }

  return { computer, address, code, close: () => dropCodes(true), phone, linked: (device: string) => !!rowOf(device), hello, test, received, pass };
}

export const PHONE_LINKS = phoneLinks();
