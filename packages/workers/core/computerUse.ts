// omac — computer use in the background on a Mac, a worker or the one omac itself runs on (HERE, #2038; #1890,
// docs/WORKERS.md § 10): an agent of a task that runs on that Mac reads and uses the applications the user allowed, through Cua Driver (MIT, trycua/cua), without the user's pointer nor
// raising a window. Off by default, set per worker; kept in omac.db (computer_use), written here only. The Core decides the
// driver's bounded manifest and policy from the user's list; the worker lays them and starts the driver's daemon with them
// (packages/workers/lib/computeruse.sh), so that no agent changes either. HERE follows the same rules by the same queue of
// orders, run in place (computerUseHere.ts); only where its facts are kept differs (computer_use_here). Stop holds every agent of the Mac until Resume;
// the Stop of a session (#1918) holds that task's agent alone, refused before the driver by its PreToolUse hook.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runAsCommand } from '@omac/base/main.ts';
import { HERE, Refused, enabled as workersEnabled, enqueue, inventoryOf, leaseFor, queued, seenAt, workerList, type Inventory, type WorkerOrder } from './workers.ts';

// icon: the app's icon the Mac gave the picker (a PNG data: URL, kept small), for the list and the journal.
export type AllowedApp = { bundleId: string; name: string; icon?: string };
export type Setting = { worker: string; enabled: boolean; apps: AllowedApp[]; stoppedAt: number | null; stoppedBy: string };
// What the worker says of the driver in its inventory (computeruse.sh worker_computer_use_facts), on a Mac only. held, read on
// HERE alone: the driver's service is another omac's this Mac works for (omac), or a program's omac did not install (program).
export type DriverFacts = { macos?: string; installed?: boolean; version?: string; signed?: boolean; accessibility?: boolean | null; screen?: boolean | null; daemon?: 'running' | 'expired' | 'suspended' | 'down'; locked?: boolean; held?: 'omac' | 'program' };
export type MachineState = 'unavailable' | 'elsewhere' | 'absent' | 'missing' | 'off' | 'ready' | 'running' | 'stopped' | 'error';
export type Action = 'enable' | 'disable' | 'apps' | 'install' | 'grant' | 'stop' | 'resume';
export const ACTIONS: readonly Action[] = ['enable', 'disable', 'apps', 'install', 'grant', 'stop', 'resume'];

// The lowest macOS Cua Driver runs on.
export const MACOS_MIN = 14;
// The tools an agent is given: reading a window and acting on it, never a whole-desktop capture, a recording, the clipboard,
// a shell or a browser of the driver's (omac has its own).
export const TOOLS = ['start_session', 'end_session', 'list_apps', 'list_windows', 'get_window_state', 'launch_app', 'click', 'double_click', 'scroll', 'type_text', 'press_key', 'hotkey', 'set_value'] as const;
// The tools that send input, held to the background by the policy: none ever raises a window or moves the pointer.
const INPUT_TOOLS = ['click', 'double_click', 'scroll', 'type_text', 'press_key', 'hotkey'];
// A bundle id as macOS writes it: nothing that could break out of the manifest's YAML.
const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/;
// How recent an agent's last gesture is for it to be shown as working now.
export const LIVE_SECONDS = 20;
// The driver's bounded manifest lasts 24 h at most from the daemon's start, and its idle timeout ends the whole daemon: the
// Core starts the daemon again after RENEW_SECONDS, or once it says expired (not sooner than RETRY_SECONDS after the last).
export const RENEW_SECONDS = 20 * 3600;
export const RETRY_SECONDS = 600;

const facts = (inventory: Inventory | null): DriverFacts | null => {
  const found = inventory?.computerUse;
  return found && typeof found === 'object' ? (found as DriverFacts) : null;
};

// The inventory of WORKER; of HERE, what its driver last said (keepHere).
export function machineInventory(db: DatabaseSync, worker: string): Inventory | null {
  if (worker !== HERE) return inventoryOf(db, worker);
  const row = db.prepare('SELECT facts FROM computer_use_here WHERE id = 1').get() as { facts: string } | undefined;
  return row ? { computerUse: JSON.parse(row.facts) as DriverFacts } : null;
}
export function keepHere(db: DatabaseSync, said: DriverFacts, at: number): void {
  db.prepare('INSERT INTO computer_use_here (id, facts, read_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET facts = excluded.facts, read_at = excluded.read_at').run(JSON.stringify(said), at);
}

// The worker is a Mac Cua Driver runs on: its inventory says a macOS of MACOS_MIN or later. Never Linux.
export function macOnly(inventory: Inventory | null): string | null {
  const driver = facts(inventory);
  if (!driver?.macos) return 'computer use runs on a Mac worker only';
  if (Number.parseInt(driver.macos, 10) < MACOS_MIN) return `computer use needs macOS ${MACOS_MIN} or later, not ${driver.macos}`;
  return null;
}

type SettingRow = { worker: string; enabled: number; apps: string; stopped_at: number | null; stopped_by: string };
const settingOfRow = (row: SettingRow): Setting => ({ worker: row.worker, enabled: row.enabled === 1, apps: JSON.parse(row.apps) as AllowedApp[], stoppedAt: row.stopped_at, stoppedBy: row.stopped_by });

// A worker's setting: off with no application when the user never set it up.
export function settingOf(db: DatabaseSync, worker: string): Setting {
  const row = db.prepare('SELECT * FROM computer_use WHERE worker = ?').get(worker) as SettingRow | undefined;
  return row ? settingOfRow(row) : { worker, enabled: false, apps: [], stoppedAt: null, stoppedBy: '' };
}

const ICON = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const ICON_MAX = 24_000;

// The user's list cleaned: each bundle id once, valid, with a name (its id when none).
export function cleanApps(apps: unknown): AllowedApp[] {
  if (!Array.isArray(apps)) throw new Refused('apps is a list of {bundleId, name}');
  const kept = new Map<string, AllowedApp>();
  for (const app of apps) {
    const bundleId = typeof app?.bundleId === 'string' ? app.bundleId.trim() : '';
    if (!BUNDLE_ID.test(bundleId)) throw new Refused(`not an application's bundle id: ${String(app?.bundleId ?? '')}`);
    const name = typeof app?.name === 'string' && app.name.trim() ? app.name.trim().slice(0, 120) : bundleId;
    const icon = typeof app?.icon === 'string' && ICON.test(app.icon) && app.icon.length <= ICON_MAX ? app.icon : '';
    if (!kept.has(bundleId)) kept.set(bundleId, { bundleId, name, ...(icon ? { icon } : {}) });
  }
  return [...kept.values()];
}

// The driver's capability manifest (bounded mode): every tool not listed and every application not in the user's list is
// refused by the driver itself; the desktop's full capture and its screen coordinates are refused too, so a capture is the
// allowed window's. An empty list allows no application.
export function manifestOf(apps: AllowedApp[]): string {
  const lines = ['# Written by omac (#1890) from Settings › Agents › Computer use: changed there, not here.', 'version: 3', 'expires_after: 24h', 'idle_timeout: 24h', 'allow:', '  tools:'];
  for (const tool of TOOLS) lines.push(`    - ${tool}`);
  lines.push('resources:');
  if (apps.length) {
    lines.push('  apps:');
    for (const app of apps) lines.push(`    - bundle_id: ${app.bundleId}`, '      launch: true', '      windows: all', '      terminate: driver_launched');
  } else lines.push('  apps: []');
  lines.push('  desktop:', '    display: false', '');
  return lines.join('\n');
}

// The driver's policy: the input tools in the background only (a window never comes forward, the pointer never moves), a
// click on a window only. Foreground needs the user's agreement, which v1 never gives: such a gesture is refused and the
// agent asks the user (prompts/computer-use.md).
export function policyOf(): string {
  const lines = ['# Written by omac (#1890): input in the background only.', 'allow:', '  tools:'];
  for (const tool of TOOLS.filter((one) => !INPUT_TOOLS.includes(one))) lines.push(`    - ${tool}`);
  lines.push('  rules:');
  for (const tool of INPUT_TOOLS) {
    lines.push(`    - tool: ${tool}`, '      constraints:', '        delivery_mode:', '          optional: true', '          allowed: [background]');
    if (tool === 'click' || tool === 'double_click') lines.push('        scope:', '          optional: true', '          allowed: [window]');
  }
  lines.push('');
  return lines.join('\n');
}

// The applications strongly advised against: they hold passwords, run anything typed, change the Mac's security or move money.
export type Discouraged = 'passwords' | 'terminal' | 'system' | 'bank';
const DISCOURAGED: [Discouraged, RegExp][] = [
  ['passwords', /password|passwort|mot de passe|keychain|trousseau|bitwarden|dashlane|lastpass|keepass|enpass|nordpass|proton ?pass|agilebits|\.Passwords$/i],
  ['terminal', /terminal|iterm|warp|ghostty|alacritty|kitty|wezterm|hyper\b|tabby/i],
  ['system', /system ?(settings|preferences)|systempreferences|com\.apple\.settings|réglages système|préférences système/i],
  ['bank', /bank|banque|boursorama|revolut|qonto|\bn26\b|paypal|\bwise\b|crédit|credit agricole|caisse d'épargne|lcl|sumup|stripe/i],
];
export function discouraged(app: AllowedApp): Discouraged | null {
  const text = `${app.name} ${app.bundleId}`;
  return DISCOURAGED.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

// The machine's state for the cockpit: not a Mac, its driver another omac's or program's, the driver not installed, a macOS permission missing, off, ready, an agent
// working now (WORKING), stopped by the user (or suspended on the Mac), or the driver down while on.
export function stateOf(setting: Setting, inventory: Inventory | null, working = false): MachineState {
  if (macOnly(inventory)) return 'unavailable';
  const driver = facts(inventory)!;
  if (driver.held) return 'elsewhere';
  if (!driver.installed || driver.signed === false) return 'absent';
  if (driver.accessibility === false || driver.screen === false) return 'missing';
  if (!setting.enabled) return 'off';
  if (setting.stoppedAt !== null || driver.daemon === 'suspended') return 'stopped';
  if (driver.daemon === 'down') return 'error';
  return working ? 'running' : 'ready';
}

// What the user does next for computer use to work on this Mac, in order; null when nothing is left or a Stop holds.
export type Step = 'install' | 'grant' | 'apps' | 'enable';
export function nextStep(setting: Setting, inventory: Inventory | null): Step | null {
  const state = stateOf(setting, inventory);
  if (state === 'absent') return 'install';
  if (state === 'missing') return 'grant';
  if (state === 'unavailable' || state === 'elsewhere' || state === 'stopped') return null;
  if (!setting.apps.length) return 'apps';
  return setting.enabled ? null : 'enable';
}

// Whether a task on WORKER may have a journal of gestures: a Mac the user set computer use up on. Every other machine (Linux,
// a Mac never set up) answers at once, without reading a transcript.
export function configured(db: DatabaseSync, worker: string): boolean {
  return !!db.prepare('SELECT 1 FROM computer_use WHERE worker = ?').get(worker) && !macOnly(machineInventory(db, worker));
}

// Whether an agent started now on WORKER gets the driver: on, ready, not stopped.
export function offered(db: DatabaseSync, worker: string): boolean {
  const state = stateOf(settingOf(db, worker), machineInventory(db, worker));
  return state === 'ready' || state === 'running';
}

// The settings task-start carries (the brief's `settings`) with OMAC_COMPUTER_USE set to 1 when the task's worker offers the
// driver, and taken out otherwise: the VPS's config.sh never decides it.
export function withComputerUse(settings: unknown, on: boolean): unknown {
  if (!on && !(settings && typeof settings === 'object')) return settings;
  const kept = settings && typeof settings === 'object' ? { ...(settings as Record<string, unknown>) } : {};
  delete kept.OMAC_COMPUTER_USE;
  return on ? { ...kept, OMAC_COMPUTER_USE: '1' } : kept;
}

const appliedAt = (db: DatabaseSync, worker: string) =>
  (db.prepare('SELECT applied_at FROM computer_use WHERE worker = ?').get(worker) as { applied_at: number } | undefined)?.applied_at ?? 0;

// Whether the daemon of a Mac that is on must start again on its manifest so that computer use stays usable without a
// gesture of the user: the manifest near its end, or the daemon expired. Never after a Stop, pressed in the cockpit or on the
// Mac (the daemon suspended): only Resume lifts it.
export function renewDue(setting: Setting, inventory: Inventory | null, applied: number, at: number): boolean {
  if (!setting.enabled || setting.stoppedAt !== null || macOnly(inventory)) return false;
  const driver = facts(inventory)!;
  if (driver.held || !driver.installed || driver.daemon === 'suspended') return false;
  if (driver.daemon === 'expired') return at - applied >= RETRY_SECONDS;
  return at - applied >= RENEW_SECONDS;
}

const write = (db: DatabaseSync, setting: Setting, at: number) => {
  db.prepare(`INSERT INTO computer_use (worker, enabled, apps, stopped_at, stopped_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(worker) DO UPDATE SET enabled = excluded.enabled, apps = excluded.apps, stopped_at = excluded.stopped_at, stopped_by = excluded.stopped_by, updated_at = excluded.updated_at`)
    .run(setting.worker, setting.enabled ? 1 : 0, JSON.stringify(setting.apps), setting.stoppedAt, setting.stoppedBy, at);
};

const send = (db: DatabaseSync, worker: string, name: string, args: string[], at: number): WorkerOrder => {
  const sent = enqueue(db, `${name}-${worker}-${at}`, { worker, task: '', epoch: 0 }, name, args, at);
  queued.emit(worker);
  return sent;
};
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
// The order that lays the manifest and the policy and (re)starts the driver's daemon with them, or unloads it when off.
// resume (Enable, Resume) lifts a Stop written on the Mac; renew (the list changed, the manifest near its end) never does.
type Apply = 'resume' | 'renew';
const applyOrder = (db: DatabaseSync, setting: Setting, at: number, mode: Apply) => {
  db.prepare('UPDATE computer_use SET applied_at = ? WHERE worker = ?').run(at, setting.worker);
  return send(db, setting.worker, 'computer-use-apply', setting.enabled ? [mode, b64(manifestOf(setting.apps)), b64(policyOf())] : ['0'], at);
};

// At each poll of WORKER (POST /api/worker/poll), or each round of HERE (computerUseHere.ts): its daemon started again when renewDue says so, the order sent or null.
export function renew(db: DatabaseSync, worker: string, at: number): WorkerOrder | null {
  const setting = settingOf(db, worker);
  return renewDue(setting, machineInventory(db, worker), appliedAt(db, worker), at) ? applyOrder(db, setting, at, 'renew') : null;
}

// Why no order goes to WORKER: a worker that never connected, a machine that is no Mac, a driver another omac or program has.
function reachable(db: DatabaseSync, worker: string): void {
  if (worker !== HERE && !seenAt(db, worker)) throw new Refused(`${worker} is not a paired worker that connected`);
  const inventory = machineInventory(db, worker);
  const why = macOnly(inventory);
  if (why) throw new Refused(why);
  const { held } = facts(inventory)!;
  if (held) throw new Refused(`the Cua Driver of this Mac belongs to another ${held}`);
}

// The user's action on WORKER from the cockpit (POST /api/workers/computer-use): the row written first, then the order queued.
// Stop is written before its order goes, so that no task starting meanwhile gets the driver; Resume and every change of the
// list restart the daemon on the new manifest. Refused by reachable.
export function act(db: DatabaseSync, worker: string, action: Action, at: number, given: { apps?: unknown; by?: string } = {}): { setting: Setting; order: WorkerOrder | null } {
  if (!ACTIONS.includes(action)) throw new Refused(`computer use: ${ACTIONS.join(', ')}, not ${String(action)}`);
  reachable(db, worker);
  const setting = settingOf(db, worker);
  if (action === 'install') return { setting, order: send(db, worker, 'computer-use-install', [], at) };
  if (action === 'grant') return { setting, order: send(db, worker, 'computer-use-grant', [], at) };
  if (action === 'stop') {
    const stopped = { ...setting, stoppedAt: at, stoppedBy: given.by ?? 'cockpit' };
    write(db, stopped, at);
    return { setting: stopped, order: send(db, worker, 'computer-use-stop', [], at) };
  }
  const changed: Setting =
    action === 'enable' ? { ...setting, enabled: true }
    : action === 'disable' ? { ...setting, enabled: false, stoppedAt: null, stoppedBy: '' }
    : action === 'resume' ? { ...setting, stoppedAt: null, stoppedBy: '' }
    : { ...setting, apps: cleanApps(given.apps) };
  write(db, changed, at);
  if (changed.stoppedAt !== null) return { setting: changed, order: null };
  return { setting: changed, order: applyOrder(db, changed, at, action === 'apps' ? 'renew' : 'resume') };
}

// --- The Stop of one session (#1918): a task's agent held, the other agents of the Mac going on ----------------------------

export type SessionAction = 'stop' | 'resume';
export type SessionEvent = { at: number; action: SessionAction; by: string };
const SESSION_ACTIONS: readonly SessionAction[] = ['stop', 'resume'];

// Where the task of the worktree TASKPATH runs and the id its Stop goes by: its lease's, or for a task of this Mac, which has
// none, the real path of its folder, as its hook reads it (computeruse.sh computer_use_gate), or its path once the folder
// is gone. Null for a worker's when they are off.
export function taskOn(db: DatabaseSync, taskPath: string): { worker: string; task: string; agent: string } | null {
  const held = leaseFor(db, 'push', [taskPath]);
  if (held) return workersEnabled() ? { worker: held.worker, task: held.task, agent: held.agent ?? 'claude' } : null;
  let real = taskPath;
  try {
    real = fs.realpathSync(taskPath);
  } catch {}
  return { worker: HERE, task: real, agent: 'claude' };
}

// The Stops and Resumes of TASK (its id, taskOn) on WORKER, oldest first: the journal shows them all.
export function sessionEvents(db: DatabaseSync, worker: string, task: string): SessionEvent[] {
  return db.prepare('SELECT at, action, by FROM computer_use_session_events WHERE worker = ? AND task = ? ORDER BY at, rowid').all(worker, task).map((row) => ({ ...(row as SessionEvent) }));
}

// The Stop that holds TASK now, null when none: its last event, when it is a stop.
export function sessionStop(db: DatabaseSync, worker: string, task: string): SessionEvent | null {
  const last = db.prepare('SELECT at, action, by FROM computer_use_session_events WHERE worker = ? AND task = ? ORDER BY at DESC, rowid DESC LIMIT 1').get(worker, task) as SessionEvent | undefined;
  return last?.action === 'stop' ? last : null;
}

// Why TASK's agent may not act on WORKER now: the whole Mac stopped (in the cockpit or on the Mac), this session stopped by
// the user, or null.
export function stopReason(db: DatabaseSync, worker: string, task: string, inventory: Inventory | null = machineInventory(db, worker)): 'mac' | 'session' | null {
  if (stateOf(settingOf(db, worker), inventory) === 'stopped') return 'mac';
  return sessionStop(db, worker, task) ? 'session' : null;
}

// Stop or Resume in the live bar of TASK's agent on WORKER: the event written first, then the Mac told which session (its
// hook refuses that session's next gesture). The Stop of the Mac is act's.
export function actSession(db: DatabaseSync, worker: string, task: string, action: SessionAction, at: number, by: string): WorkerOrder {
  if (!SESSION_ACTIONS.includes(action)) throw new Refused(`computer use of a session: ${SESSION_ACTIONS.join(', ')}, not ${String(action)}`);
  if (!task) throw new Refused('computer use of a session: no task');
  db.prepare('INSERT INTO computer_use_session_events (worker, task, at, action, by) VALUES (?, ?, ?, ?, ?)').run(worker, task, at, action, by);
  return send(db, worker, 'computer-use-session', [action, task], at);
}

// The applications of WORKER, read there for the list's picker (computer-use-apps, a read order): the order sent.
export function askApps(db: DatabaseSync, worker: string, at: number): WorkerOrder {
  reachable(db, worker);
  return send(db, worker, 'computer-use-apps', [], at);
}

// What the last order of the user's on WORKER came to (install, enable, disable, grant, stop; never a list read nor one
// session's Stop): under way, or failed with the Mac's reason, so that the card says it and offers to try again.
export type Doing = 'install' | 'enable';
export type Failed = { action: 'install' | 'enable' | 'disable' | 'grant' | 'stop'; error: string };
export function lastOutcome(db: DatabaseSync, worker: string): { doing: Doing | null; failed: Failed | null } {
  const last = db.prepare(`SELECT name, args, state, code, out FROM worker_orders WHERE worker = ?
    AND name IN ('computer-use-install', 'computer-use-apply', 'computer-use-grant', 'computer-use-stop') ORDER BY at DESC, rowid DESC LIMIT 1`)
    .get(worker) as { name: string; args: string; state: string; code: number | null; out: string } | undefined;
  if (!last) return { doing: null, failed: null };
  const mode = (JSON.parse(last.args) as string[])[0];
  const action = last.name === 'computer-use-apply' ? (mode === '0' ? 'disable' : 'enable') : (last.name.slice('computer-use-'.length) as Failed['action']);
  if (last.state === 'pending') return { doing: action === 'install' || (action === 'enable' && mode === 'resume') ? action : null, failed: null };
  if (last.code === 0) return { doing: null, failed: null };
  const said = parsed(last.out.trim().split('\n').at(-1) ?? '') as { error?: unknown } | null;
  return { doing: null, failed: { action, error: typeof said?.error === 'string' ? said.error.slice(0, 300) : '' } };
}

// The setting of each Mac for Settings › Agents › Computer use, HERE first when it is one, then the Mac workers when there are
// workers: its state, what its driver says, its list with the applications advised against marked, its last order and, for
// HERE, the next step to Ready. WORKING: the machines where an agent made a gesture a moment ago.
export type MachineView = {
  worker: string; here: boolean; online: boolean; state: MachineState; step: Step | null; doing: Doing | null; failed: Failed | null;
  driver: DriverFacts; setting: Setting; apps: (AllowedApp & { discouraged: Discouraged | null })[];
};
export function machinesView(db: DatabaseSync, at: number, working: Set<string> = new Set()): MachineView[] {
  const here = { name: HERE, online: true, inventory: machineInventory(db, HERE) };
  return [here, ...(workersEnabled() ? workerList(db, at) : [])]
    .filter((machine) => !macOnly(machine.inventory))
    .map((machine) => {
      const setting = settingOf(db, machine.name);
      const state = stateOf(setting, machine.inventory, working.has(machine.name));
      const { doing, failed } = lastOutcome(db, machine.name);
      return {
        worker: machine.name, here: machine.name === HERE, online: machine.online, setting, driver: facts(machine.inventory)!, state,
        step: machine.name === HERE ? nextStep(setting, machine.inventory) : null,
        doing: machine.online ? doing : null, failed: state === 'ready' || state === 'running' ? null : failed,
        apps: setting.apps.map((app) => ({ ...app, discouraged: discouraged(app) })),
      };
    });
}

// --- The journal of a task's gestures on the Mac, read from its agent's transcript ---------------------------------------

// One gesture: when, which tool, the application (named by the pids the driver's answers gave), its words' parameters, and
// how it ended (null while it runs). Text typed is never kept, only its length: a password typed never shows here.
export type Gesture = { at: string; tool: string; app: string; bundleId: string; chars?: number; keys?: string; ok: boolean | null; refusal: string };
export type Journal = { gestures: Gesture[]; image: string };

const PREFIX = 'mcp__cua__';
type Block = { type?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; is_error?: boolean; text?: string; source?: { type?: string; media_type?: string; data?: string } };

const NAME_KEYS = ['app_name', 'appName', 'localized_name', 'localizedName', 'owner_name', 'ownerName', 'application', 'name'];
const BUNDLE_KEYS = ['bundle_id', 'bundleId', 'bundle_identifier', 'bundleIdentifier'];

// Every {pid, name, bundle id} an answer of the driver names, however deep: list_apps, list_windows, launch_app.
function learnApps(value: unknown, apps: Map<number, { name: string; bundleId: string }>, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 6) return;
  if (Array.isArray(value)) {
    for (const item of value) learnApps(item, apps, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  const pid = typeof record.pid === 'number' ? record.pid : null;
  if (pid !== null) {
    const name = NAME_KEYS.map((key) => record[key]).find((one) => typeof one === 'string' && one) as string | undefined;
    const bundleId = BUNDLE_KEYS.map((key) => record[key]).find((one) => typeof one === 'string' && one) as string | undefined;
    const known = apps.get(pid);
    if (name || bundleId) apps.set(pid, { name: name ?? known?.name ?? '', bundleId: bundleId ?? known?.bundleId ?? '' });
  }
  for (const nested of Object.values(record)) learnApps(nested, apps, depth + 1);
}

const textsOf = (content: unknown): string[] =>
  typeof content === 'string' ? [content] : Array.isArray(content) ? (content as Block[]).filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text!) : [];
const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const REFUSAL = /"(?:code|error_code)"\s*:\s*"([a-z][a-z_]+)"/;
const KNOWN_REFUSALS = /\b(session_stopped|bounded_resource_outside_manifest|permission_denied|authorization_suspended|background_unavailable|security_prompt_protected|computer_screen_locked|window_target_not_found|ambiguous_window_target)\b/;
const pidOf = (input: Record<string, unknown>): number | null => {
  const target = input.target as Record<string, unknown> | undefined;
  const pid = typeof input.pid === 'number' ? input.pid : typeof target?.pid === 'number' ? target.pid : null;
  return pid;
};
// The keys of a press_key or hotkey as the journal keeps them: named keys (return, tab, escape…) and shortcuts with cmd, ctrl
// or option; a character alone, or with shift only, is '' (« a key »), so that a password typed key by key is never read.
const SHORTCUT = new Set(['cmd', 'command', 'ctrl', 'control', 'alt', 'option', 'opt', 'fn', 'meta', 'super', 'win']);
const keysOf = (input: Record<string, unknown>): string | undefined => {
  const keys = typeof input.key === 'string' ? input.key.split('+') : Array.isArray(input.keys) ? input.keys.filter((key): key is string => typeof key === 'string') : null;
  if (!keys) return undefined;
  const shortcut = keys.some((key) => SHORTCUT.has(key.trim().toLowerCase()));
  const characters = keys.filter((key) => key.trim().toLowerCase() !== 'shift').every((key) => [...key].length === 1);
  return !shortcut && characters ? '' : keys.join('+');
};

// The gestures of the cua tools in a transcript's lines (JSONL), oldest first, and the last window capture the driver gave
// (a data: URL, '' when none: a line too long for the relay of a worker arrives omitted, docs/WORKERS.md § 3.3).
export function journalOf(lines: string[]): Journal {
  const apps = new Map<number, { name: string; bundleId: string }>();
  const byId = new Map<string, Gesture & { pid: number | null; bundleArg: string }>();
  const gestures: (Gesture & { pid: number | null; bundleArg: string })[] = [];
  let image = '';
  for (const line of lines) {
    const entry = parsed(line) as { timestamp?: string; message?: { content?: unknown } } | null;
    const content = entry?.message?.content;
    if (!Array.isArray(content)) continue;
    const at = typeof entry!.timestamp === 'string' ? entry!.timestamp : '';
    for (const block of content as Block[]) {
      if (block?.type === 'tool_use' && typeof block.name === 'string' && block.name.startsWith(PREFIX)) {
        const input = block.input ?? {};
        const tool = block.name.slice(PREFIX.length);
        const typed = tool === 'type_text' ? input.text : tool === 'set_value' ? input.value : undefined;
        const gesture = {
          at, tool, app: '', bundleId: '', ok: null, refusal: '', pid: pidOf(input), bundleArg: typeof input.bundle_id === 'string' ? input.bundle_id : '',
          ...(typeof typed === 'string' ? { chars: [...typed].length } : {}),
          ...(keysOf(input) !== undefined ? { keys: keysOf(input) } : {}),
        };
        gestures.push(gesture);
        if (block.id) byId.set(block.id, gesture);
      } else if (block?.type === 'tool_result' && block.tool_use_id && byId.has(block.tool_use_id)) {
        const gesture = byId.get(block.tool_use_id)!;
        const texts = textsOf(block.content);
        for (const text of texts) learnApps(parsed(text), apps);
        const said = texts.join('\n');
        const refusal = REFUSAL.exec(said)?.[1] ?? KNOWN_REFUSALS.exec(said)?.[1] ?? '';
        gesture.ok = !block.is_error && !refusal && !/"effect"\s*:\s*"refused"/.test(said);
        gesture.refusal = gesture.ok ? '' : refusal || 'error';
        if (Array.isArray(block.content)) {
          const shot = (block.content as Block[]).filter((one) => one?.type === 'image' && one.source?.type === 'base64' && one.source.data).pop();
          if (shot) image = `data:${shot.source!.media_type ?? 'image/png'};base64,${shot.source!.data}`;
        }
      }
    }
  }
  return {
    image,
    gestures: gestures.map(({ pid, bundleArg, ...gesture }) => {
      const app = pid !== null ? apps.get(pid) : [...apps.values()].find((one) => one.bundleId && one.bundleId === bundleArg);
      return { ...gesture, app: app?.name ?? '', bundleId: app?.bundleId || bundleArg };
    }),
  };
}

// Whether the last gesture is recent enough to show the agent as working now (the live bar), at AT in seconds.
export function workingNow(journal: Journal, at: number): boolean {
  const last = journal.gestures.at(-1);
  if (!last) return false;
  if (last.ok === null) return true;
  const when = Date.parse(last.at) / 1000;
  return Number.isFinite(when) && at - when < LIVE_SECONDS;
}

// `computerUse.ts offered STATE_DIR`: exit 0 when an agent started now on HERE gets the driver (computeruse.sh cu_offered, at each
// start and resume), 1 otherwise. Reads omac.db, writes nothing.
if (runAsCommand(import.meta)) {
  const [verb, dir] = process.argv.slice(2);
  if (verb !== 'offered' || !dir) {
    console.error('usage: computerUse.ts offered STATE_DIR');
    process.exitCode = 2;
  } else {
    const db = new DatabaseSync(path.join(dir, 'omac.db'), { readOnly: true });
    db.exec('PRAGMA busy_timeout = 5000');
    process.exitCode = offered(db, HERE) ? 0 : 1;
    db.close();
  }
}
