// Computer use in the background on a Mac, a worker or the one omac runs on (« Ce Mac », #2038; #1890, docs/WORKERS.md § 10):
// its setting per Mac in Settings › Agents › Computer use (the steps to Ready on this Mac, on, the driver, the two macOS permissions, the allowed applications), the live bar above a task's field
// with Stop while its agent acts on the Mac, and the Mac tab of the task's context, its journal of gestures. The views are
// pure (shown in the design system's demos); ComputerUseSettings and useTaskComputerUse load them from the Core.
import { type ReactNode, useEffect, useState } from 'react';
import { go } from './address.ts';
import { api, noAnswer, toast } from './api.ts';
import { confirmed } from './Ask.tsx';
import { Button } from './Button.tsx';
import { EmptyState } from './EmptyState.tsx';
import { t, tn } from './i18n.ts';
import { Glyph, type IconName } from './icons.tsx';
import { LinesHead, Toggle } from './Lines.tsx';
import { Pill } from './Pill.tsx';
import { SectionHead } from './SettingsRows.tsx';
import './Settings.css';
import './ComputerUse.css';

export type MachineState = 'unavailable' | 'elsewhere' | 'absent' | 'missing' | 'off' | 'ready' | 'running' | 'stopped' | 'error';
export type Discouraged = 'passwords' | 'terminal' | 'system' | 'bank';
export type CuApp = { bundleId: string; name: string; icon?: string; discouraged?: Discouraged | null };
export type DriverFacts = { macos?: string; installed?: boolean; version?: string; signed?: boolean; accessibility?: boolean | null; screen?: boolean | null; daemon?: string; held?: 'omac' | 'program' };
export type CuStep = 'install' | 'grant' | 'apps' | 'enable';
// here: the Mac omac runs on; step: what is left to do there before Ready; doing and failed: its last order, under way or refused.
export type CuMachine = {
  worker: string; here?: boolean; step?: CuStep | null; doing?: 'install' | 'enable' | null; failed?: { action: 'install' | 'enable' | 'disable' | 'grant' | 'stop'; error: string } | null; online: boolean; state: MachineState; driver: DriverFacts; apps: CuApp[];
  setting: { enabled: boolean; stoppedAt: number | null; stoppedBy: string }; working?: { task: string; app: string } | null;
};
export type Gesture = { at: string; tool: string; app: string; bundleId: string; chars?: number; keys?: string; ok: boolean | null; refusal: string };
// session: the Stop of this task's agent alone (#1918), events its Stops and Resumes for the journal; state is the Mac's.
export type SessionEvent = { at: number; action: 'stop' | 'resume'; by: string };
export type TaskComputerUse = {
  machine: string; here?: boolean; state: MachineState; stoppedAt?: number | null; session?: { stoppedAt: number; by: string } | null; events?: SessionEvent[];
  gestures: Gesture[]; apps: CuApp[]; live: boolean; image: string; agent: string;
};
export type CuAction = 'enable' | 'disable' | 'apps' | 'install' | 'grant' | 'stop' | 'resume';

const STATE_TONES: Record<MachineState, string> = { unavailable: 'dim', elsewhere: 'warn', absent: 'dim', missing: 'warn', off: 'dim', ready: 'good', running: 'accent', stopped: 'bad', error: 'bad' };
const STATE_WORDS: Record<MachineState, () => string> = {
  unavailable: () => t('cu.state.unavailable'), elsewhere: () => t('cu.state.elsewhere'), absent: () => t('cu.state.absent'), missing: () => t('cu.state.missing'), off: () => t('cu.state.off'),
  ready: () => t('cu.state.ready'), running: () => t('cu.state.running'), stopped: () => t('cu.state.stopped'), error: () => t('cu.state.error'),
};
// A Mac's name: its own, or « Ce Mac » for the one omac runs on, « ce Mac » inside a sentence.
const nameOf = (name: string, here?: boolean) => (here ? t('cu.here') : name);
const nameIn = (name: string, here?: boolean) => (here ? t('cu.here.in') : name);
export const stateWord = (state: MachineState) => STATE_WORDS[state]();
const DISCOURAGED_WORDS: Record<Discouraged, () => string> = {
  passwords: () => t('cu.why.passwords'), terminal: () => t('cu.why.terminal'), system: () => t('cu.why.system'), bank: () => t('cu.why.bank'),
};
const clock = (at: string) => {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
};
const hour = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '');

// An application's icon: the one the Mac gave, else its initial on a tile.
export function AppIcon({ app, size = 28 }: { app: Pick<CuApp, 'name' | 'icon' | 'bundleId'>; size?: number }) {
  const label = app.name || app.bundleId || '?';
  return app.icon
    ? <img className="cu-icon" src={app.icon} alt="" width={size} height={size} />
    : <span className="cu-icon cu-initial" style={{ width: size, height: size }} aria-hidden="true">{label.slice(0, 1).toUpperCase()}</span>;
}

const GESTURE_WORDS = new Map<string, () => string>([
  ['click', () => t('cu.g.click')],
  ['double_click', () => t('cu.g.double_click')],
  ['scroll', () => t('cu.g.scroll')],
  ['launch_app', () => t('cu.g.launch_app')],
  ['list_apps', () => t('cu.g.list_apps')],
  ['list_windows', () => t('cu.g.list_windows')],
  ['get_window_state', () => t('cu.g.get_window_state')],
  ['start_session', () => t('cu.g.start_session')],
  ['end_session', () => t('cu.g.end_session')],
]);

// A gesture in words: « Tape 42 caractères », « Clique », « Lit la fenêtre ». Never the text typed.
export function gestureWords(gesture: Gesture): string {
  if (gesture.tool === 'type_text') return tn('cu.g.type_text', gesture.chars ?? 0);
  if (gesture.tool === 'set_value') return tn('cu.g.set_value', gesture.chars ?? 0);
  if (gesture.tool === 'press_key' || gesture.tool === 'hotkey') return gesture.keys ? (gesture.tool === 'hotkey' ? t('cu.g.hotkey', { keys: gesture.keys }) : t('cu.g.press_key', { keys: gesture.keys })) : t('cu.g.one_key');
  return GESTURE_WORDS.get(gesture.tool)?.() ?? gesture.tool;
}
const REFUSAL_WORDS = new Map<string, () => string>([
  ['session_stopped', () => t('cu.refusal.session_stopped')],
  ['ambiguous_window_target', () => t('cu.refusal.ambiguous_window_target')],
  ['authorization_suspended', () => t('cu.refusal.authorization_suspended')],
  ['background_unavailable', () => t('cu.refusal.background_unavailable')],
  ['bounded_resource_outside_manifest', () => t('cu.refusal.bounded_resource_outside_manifest')],
  ['computer_screen_locked', () => t('cu.refusal.computer_screen_locked')],
  ['permission_denied', () => t('cu.refusal.permission_denied')],
  ['security_prompt_protected', () => t('cu.refusal.security_prompt_protected')],
  ['window_target_not_found', () => t('cu.refusal.window_target_not_found')],
]);
const refusalWords = (refusal: string) => REFUSAL_WORDS.get(refusal)?.() ?? t('cu.refusal.error');

function Check({ ok }: { ok: boolean | null | undefined }) {
  if (ok === true) return <span className="cu-ok"><Glyph name="check" /></span>;
  if (ok === false) return <span className="cu-ko"><Glyph name="close" /></span>;
  return <span className="cu-dash">—</span>;
}

function Note({ tone, icon, children, action }: { tone: 'run' | 'bad' | 'info'; icon: IconName; children: ReactNode; action?: ReactNode }) {
  return <div className={`cu-note ${tone}`}><Glyph name={icon} /><span>{children}</span>{action}</div>;
}

const STEPS: CuStep[] = ['install', 'grant', 'apps', 'enable'];
const STEP_WORDS: Record<CuStep, { title: () => string; hint: () => string; action: () => string }> = {
  install: { title: () => t('cu.step.install'), hint: () => t('cu.step.install.hint'), action: () => t('cu.install') },
  grant: { title: () => t('cu.step.grant'), hint: () => t('cu.step.grant.hint'), action: () => t('cu.step.grant.do') },
  apps: { title: () => t('cu.step.apps'), hint: () => t('cu.step.apps.hint'), action: () => t('cu.step.apps.do') },
  enable: { title: () => t('cu.step.enable'), hint: () => t('cu.step.enable.hint'), action: () => t('cu.enable') },
};

// What is left before Ready on the Mac omac runs on: the four steps in order, the next one alone with its button.
function Guide({ machine, step, onAction, onBrowse }: { machine: CuMachine; step: CuStep; onAction: (action: CuAction) => void; onBrowse: () => void }) {
  const at = STEPS.indexOf(step);
  const { driver, doing } = machine;
  return (
    <div className="cu-guide">
      <p className="cu-guide-head">{tn('cu.steps_left', STEPS.length - at)}</p>
      <ol className="cu-guide-list">
        {STEPS.map((one, index) => {
          const words = STEP_WORDS[one];
          const next = index === at;
          return (
            <li key={one} className={next ? 'next' : ''} aria-current={next ? 'step' : undefined}>
              {index < at ? <Check ok={true} /> : <span className="cu-guide-n">{index + 1}</span>}
              <div className="cu-guide-text">
                <b>{words.title()}</b>
                {next ? <span>{one === 'install' && doing === 'install' ? t('cu.installing.hint') : words.hint()}</span> : null}
                {next && one === 'grant' ? (
                  <ul className="cu-guide-permissions">
                    <li><Check ok={driver.accessibility} />{t('cu.accessibility')}</li>
                    <li><Check ok={driver.screen} />{t('cu.screen')}</li>
                  </ul>
                ) : null}
              </div>
              {!next ? null : doing === 'install' ? <Pill tone="accent" working>{t('cu.installing')}</Pill>
                : doing === 'enable' ? <Pill tone="accent" working>{t('cu.enabling')}</Pill>
                : <Button tone="primary" className="sm" onClick={() => (one === 'apps' ? onBrowse() : onAction(one))}>{machine.failed?.action === one ? t('cu.retry') : words.action()}</Button>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// One Mac's card: its state, Stop or Resume, what its last order came to, then the steps left on this Mac, or the switch, the
// driver and the two permissions; what leaves for the model.
export function ComputerUseMachineCard({ machine, onAction, onBrowse }: { machine: CuMachine; onAction: (action: CuAction) => void; onBrowse: () => void }) {
  const { state, driver, setting, failed, doing } = machine;
  const step = machine.step ?? null;
  const installed = state !== 'absent';
  const permission = (granted: boolean | null | undefined) => (installed ? <Check ok={granted === false ? false : granted === true ? true : null} /> : <span className="cu-dash">—</span>);
  return (
    <div className="rg-card cu-card">
      <div className="cu-head">
        <span className="rg-lead"><Glyph name="machine" /></span>
        <div className="cu-name"><b>{nameOf(machine.worker, machine.here)}</b><span>{[driver.macos ? t('cu.macos', { version: driver.macos }) : '', machine.here ? t('cu.here.hint') : machine.online ? t('cu.online') : t('cu.offline')].filter(Boolean).join(' · ')}</span></div>
        <Pill tone={STATE_TONES[state]} working={state === 'running'}>{state === 'running' && machine.working?.app ? `${stateWord(state)} · ${machine.working.app}` : stateWord(state)}</Pill>
      </div>
      {state === 'running' ? (
        <Note tone="run" icon="pointer" action={<Button tone="danger" className="sm" onClick={() => onAction('stop')}><Glyph name="stop" />{t('cu.stop')}</Button>}>
          {machine.working?.app ? t('cu.running_in', { app: machine.working.app, task: machine.working.task }) : t('cu.running')}
        </Note>
      ) : null}
      {state === 'stopped' ? (
        <Note tone="bad" icon="stop" action={<Button className="sm" onClick={() => onAction('resume')}><Glyph name="play" />{t('cu.resume')}</Button>}>
          {setting.stoppedAt ? t('cu.stopped_at', { time: hour(setting.stoppedAt) }) : t('cu.stopped_on_mac')}
        </Note>
      ) : null}
      {failed ? (
        <Note tone="bad" icon="alert" action={failed.action === step ? undefined : <Button className="sm" onClick={() => onAction(failed.action)}>{t('cu.retry')}</Button>}>
          {failed.action === 'install' ? t('cu.failed.install') : t('cu.failed.other')}
          {failed.error ? <span className="cu-detail">{failed.error}</span> : null}
        </Note>
      ) : null}
      {state === 'elsewhere' ? <Note tone="info" icon="alert">{driver.held === 'program' ? t('cu.elsewhere.program') : t('cu.elsewhere.omac')}</Note> : null}
      {state === 'error' && !failed ? (
        <Note tone="bad" icon="alert" action={<Button className="sm" onClick={() => onAction('resume')}>{t('cu.restart')}</Button>}>{t('cu.error')}</Note>
      ) : null}
      {step ? <Guide machine={machine} step={step} onAction={onAction} onBrowse={onBrowse} /> : null}
      {state !== 'elsewhere' && (!step || setting.enabled) ? <div className="rg-row">
        <div className="rg-l"><b>{t('cu.use')}</b><span>{t('cu.use.hint', { machine: nameIn(machine.worker, machine.here) })}</span></div>
        <div className="rg-c">
          <Toggle on={setting.enabled} label={t('cu.use')} disabled={!installed} onChange={(on) => onAction(on ? 'enable' : 'disable')} />
        </div>
      </div> : null}
      {state === 'elsewhere' || step ? null : <>
      <div className="rg-row">
        <div className="rg-l"><b>{t('cu.driver')}</b><span>{installed ? [driver.version, driver.signed ? t('cu.signed') : t('cu.unsigned'), t('cu.telemetry_off')].filter(Boolean).join(' · ') : t('cu.driver.absent')}</span></div>
        <div className="rg-c">{installed ? <Check ok={true} /> : doing === 'install' ? <Pill tone="accent" working>{t('cu.installing')}</Pill> : <Button tone="primary" className="sm" onClick={() => onAction('install')}>{t('cu.install')}</Button>}</div>
      </div>
      <div className="rg-row">
        <div className="rg-l"><b>{t('cu.accessibility')}</b><span className={driver.accessibility === false ? 'warn' : ''}>{driver.accessibility === false ? t('cu.accessibility.missing') : t('cu.accessibility.hint')}</span></div>
        <div className="rg-c">{driver.accessibility === false ? <Button className="sm" onClick={() => onAction('grant')}>{t('cu.open_on_mac')}</Button> : permission(driver.accessibility)}</div>
      </div>
      <div className="rg-row">
        <div className="rg-l"><b>{t('cu.screen')}</b><span className={driver.screen === false ? 'warn' : ''}>{driver.screen === false ? t('cu.screen.missing') : t('cu.screen.hint')}</span></div>
        <div className="rg-c">{driver.screen === false ? <Button className="sm" onClick={() => onAction('grant')}>{t('cu.open_on_mac')}</Button> : permission(driver.screen)}</div>
      </div>
      </>}
      {state === 'elsewhere' ? null : <Note tone="info" icon="eye">{t('cu.privacy')}</Note>}
    </div>
  );
}

// The allowed applications, each removable; the picker lists the Mac's own, the ones advised against marked.
export function ComputerUseApps({ apps, offer, onRemove, onAdd, onBrowse, loading = false }: { apps: CuApp[]; offer: CuApp[] | null; onRemove: (app: CuApp) => void; onAdd: (app: CuApp) => void; onBrowse: () => void; loading?: boolean }) {
  const [query, setQuery] = useState('');
  const kept = new Set(apps.map((app) => app.bundleId));
  const words = query.trim().toLowerCase();
  const offered = (offer ?? []).filter((app) => !kept.has(app.bundleId) && (!words || `${app.name} ${app.bundleId}`.toLowerCase().includes(words))).slice(0, 60);
  return (
    <>
      <SectionHead title={t('cu.apps')} note={t('cu.apps.note')} action={<Button className="sm" onClick={onBrowse}><Glyph name="plus" />{t('cu.add')}</Button>} />
      <div className="rg-card">
        {apps.length ? (
          <ul className="cu-apps">
            {apps.map((app) => (
              <li key={app.bundleId}>
                <AppIcon app={app} />
                <span className="cu-app-name"><b>{app.name}</b><span className="mono">{app.bundleId}</span></span>
                {app.discouraged ? <span className="cu-tag">{t('cu.discouraged')}</span> : null}
                <Button tone="ghost" className="sm" aria-label={t('cu.remove', { app: app.name })} title={t('cu.remove', { app: app.name })} onClick={() => onRemove(app)}><Glyph name="close" /></Button>
              </li>
            ))}
          </ul>
        ) : <EmptyState icon="machine" text={t('cu.apps.empty')} />}
        {offer !== null || loading ? (
          <div className="cu-picker">
            <input className="cu-search" autoFocus placeholder={t('cu.search')} value={query} onChange={(event) => setQuery(event.target.value)} />
            {loading ? <p className="cu-wait">{t('cu.apps.loading')}</p> : (
              <ul className="cu-apps">
                {offered.map((app) => (
                  <li key={app.bundleId}>
                    <AppIcon app={app} />
                    <span className="cu-app-name"><b>{app.name}</b>{app.discouraged ? <span>{DISCOURAGED_WORDS[app.discouraged]()}</span> : <span className="mono">{app.bundleId}</span>}</span>
                    {app.discouraged ? <span className="cu-tag">{t('cu.discouraged')}</span> : null}
                    <Button className="sm" onClick={() => onAdd(app)}>{t('cu.add_one')}</Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}

// The whole section for each Mac, drawn from what the Core gives.
export function ComputerUseView({ machines, reading = false, offers, onAction, onBrowse }: { machines: CuMachine[]; reading?: boolean; offers: Record<string, CuApp[] | 'loading' | undefined>; onAction: (machine: CuMachine, action: CuAction, apps?: CuApp[]) => void; onBrowse: (machine: CuMachine) => void }) {
  if (!machines.length && reading) return <div className="rg-card"><p className="cu-wait">{t('cu.reading')}</p></div>;
  if (!machines.length) return <div className="rg-card"><EmptyState icon="machine" text={t('cu.no_mac')} /></div>;
  return (
    <div className="cu-stack">
      {machines.map((machine) => {
        const offer = offers[machine.worker];
        return (
          <div key={machine.worker} className="cu-stack">
            <ComputerUseMachineCard machine={machine} onAction={(action) => onAction(machine, action)} onBrowse={() => onBrowse(machine)} />
            {machine.state === 'absent' || machine.state === 'elsewhere' || machine.step === 'grant' ? null : (
              <div>
                <ComputerUseApps
                  apps={machine.apps} offer={Array.isArray(offer) ? offer : null} loading={offer === 'loading'} onBrowse={() => onBrowse(machine)}
                  onRemove={(app) => onAction(machine, 'apps', machine.apps.filter((one) => one.bundleId !== app.bundleId))}
                  onAdd={(app) => onAction(machine, 'apps', [...machine.apps, app])}
                />
              </div>
            )}
            {machine.state === 'elsewhere' || machine.step ? null : <div className="rg-card"><div className="rg-row"><div className="rg-l"><b>{t('cu.stop_on_mac')}</b><span>{t('cu.stop_on_mac.hint')}</span></div></div></div>}
          </div>
        );
      })}
    </div>
  );
}

// What an action says when the Core refuses it.
const refusedWords = (answer: { ok?: boolean; output?: string; error?: string }) => answer.output || answer.error || t('api.refused');
async function postAction(worker: string, action: CuAction, apps?: CuApp[]) {
  try {
    const answer = await api<{ ok: boolean; output?: string; error?: string }>('/api/workers/computer-use', { worker, action, ...(apps ? { apps: apps.map(({ bundleId, name, icon }) => ({ bundleId, name, ...(icon ? { icon } : {}) })) } : {}) });
    if (!answer.ok) toast(refusedWords(answer), true);
    return answer.ok;
  } catch (error) {
    if ((error as Error).message !== 'token') toast(noAnswer(error), true);
    return false;
  }
}
export const stopMac = (worker: string) => postAction(worker, 'stop');
export const resumeMac = (worker: string) => postAction(worker, 'resume');

// Stop or Resume of one task's agent on its Mac (#1918): the other agents there go on.
async function postSession(path: string, action: 'stop' | 'resume') {
  try {
    const answer = await api<{ ok: boolean; output?: string; error?: string }>('/api/task-computer-use', { path, action });
    if (!answer.ok) toast(refusedWords(answer), true);
    return answer.ok;
  } catch (error) {
    if ((error as Error).message !== 'token') toast(noAnswer(error), true);
    return false;
  }
}
export const stopSession = (path: string) => postSession(path, 'stop');
export const resumeSession = (path: string) => postSession(path, 'resume');
export const openComputerUseSettings = () => go({ view: 'settings', item: { kind: 'omac', id: 'agents-computer-use' }, task: '' });

// Settings › Agents › Computer use: loaded from the Core, read again every few seconds while open.
export function ComputerUseSettings({ title, note }: { title: string; note?: string }) {
  const [machines, setMachines] = useState<CuMachine[] | null>(null);
  const [reading, setReading] = useState(false);
  const [offers, setOffers] = useState<Record<string, CuApp[] | 'loading' | undefined>>({});
  const [round, setRound] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => api<{ ok: boolean; machines?: CuMachine[]; reading?: boolean }>('/api/computer-use').then((answer) => {
      if (!alive) return;
      setMachines(answer.machines ?? []);
      setReading(!!answer.reading);
    }, () => undefined);
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [round]);
  const act = async (machine: CuMachine, action: CuAction, apps?: CuApp[]) => {
    const added = apps?.find((app) => app.discouraged && !machine.apps.some((one) => one.bundleId === app.bundleId));
    if (added && !(await confirmed(t('cu.discouraged.confirm', { app: added.name }), t('cu.add_one'), DISCOURAGED_WORDS[added.discouraged!]()))) return;
    if (action === 'disable' && !(await confirmed(t('cu.disable.confirm', { machine: nameIn(machine.worker, machine.here) }), t('cu.disable'), t('cu.disable.why')))) return;
    if (await postAction(machine.worker, action, apps)) setRound((known) => known + 1);
  };
  const browse = async (machine: CuMachine) => {
    if (offers[machine.worker]) return setOffers({ ...offers, [machine.worker]: undefined });
    setOffers({ ...offers, [machine.worker]: 'loading' });
    try {
      const answer = await api<{ ok: boolean; apps?: CuApp[]; error?: string }>('/api/workers/computer-use/apps', { worker: machine.worker });
      if (!answer.ok) toast(answer.error || t('cu.apps.unanswered'), true);
      setOffers((known) => ({ ...known, [machine.worker]: answer.ok ? (answer.apps ?? []).map((app) => ({ ...app, discouraged: discouragedOf(app) })) : undefined }));
    } catch {
      setOffers((known) => ({ ...known, [machine.worker]: undefined }));
    }
  };
  return (
    <>
      <SectionHead title={title} note={note} />
      {machines === null ? <div className="rg-card"><div className="rg-row"><div className="rg-l"><span>…</span></div></div></div> : <ComputerUseView machines={machines} reading={reading} offers={offers} onAction={(machine, action, apps) => void act(machine, action, apps)} onBrowse={(machine) => void browse(machine)} />}
    </>
  );
}

// The applications advised against, as the Core marks them (computerUse.ts discouraged), for the picker.
const DISCOURAGED: [Discouraged, RegExp][] = [
  ['passwords', /password|passwort|mot de passe|keychain|trousseau|bitwarden|dashlane|lastpass|keepass|enpass|nordpass|proton ?pass|agilebits|\.Passwords$/i],
  ['terminal', /terminal|iterm|warp|ghostty|alacritty|kitty|wezterm|hyper\b|tabby/i],
  ['system', /system ?(settings|preferences)|systempreferences|com\.apple\.settings|réglages système|préférences système/i],
  ['bank', /bank|banque|boursorama|revolut|qonto|\bn26\b|paypal|\bwise\b|crédit|credit agricole|caisse d'épargne|lcl|sumup|stripe/i],
];
export const discouragedOf = (app: CuApp): Discouraged | null => DISCOURAGED.find(([, pattern]) => pattern.test(`${app.name} ${app.bundleId}`))?.[0] ?? null;

// The live bar above a task's field while its agent acts on its Mac: what it does now and Stop, which holds this session
// alone; this session stopped, Resume; the whole Mac stopped (Settings, or on the Mac), a link to the setting, which alone
// lifts it; the screen locked, it waits. Nothing for a task that never used the Mac.
export function ComputerUseBar({ data, onStop, onResume, onSettings }: { data: TaskComputerUse; onStop: () => void; onResume: () => void; onSettings: () => void }) {
  const last = data.gestures[data.gestures.length - 1];
  if (!last) return null;
  const app = data.apps.find((one) => one.bundleId === last.bundleId) ?? { name: last.app, bundleId: last.bundleId };
  if (data.state === 'stopped') {
    return (
      <div className="cu-live">
        <span className="cu-live-icon bad"><Glyph name="stop" /></span>
        <div className="cu-live-text"><b>{t('cu.bar.mac_stopped', { machine: nameIn(data.machine, data.here) })}</b><span>{t('cu.bar.mac_stopped.hint')}</span></div>
        <Button onClick={onSettings}><Glyph name="settings" />{t('cu.bar.open_settings')}</Button>
      </div>
    );
  }
  if (data.session) {
    return (
      <div className="cu-live">
        <span className="cu-live-icon bad"><Glyph name="stop" /></span>
        <div className="cu-live-text"><b>{t('cu.bar.session_stopped', { time: hour(data.session.stoppedAt) })}</b><span>{t('cu.bar.session_stopped.hint', { machine: nameIn(data.machine, data.here) })}</span></div>
        <Button onClick={onResume}><Glyph name="play" />{t('cu.resume')}</Button>
      </div>
    );
  }
  if (!data.live) return null;
  const locked = last.refusal === 'computer_screen_locked';
  return (
    <div className="cu-live" role="status">
      {data.image ? <img className="cu-thumb" src={data.image} alt={t('cu.bar.capture', { app: app.name })} /> : <AppIcon app={app} size={36} />}
      <div className="cu-live-text">
        <b>{locked ? t('cu.bar.locked') : t('cu.bar.using', { app: app.name || t('cu.bar.an_app'), machine: nameIn(data.machine, data.here) })}</b>
        <span className="cu-now"><i />{locked ? t('cu.bar.locked.hint') : `${gestureWords(last)} · ${t('cu.bar.background')}`}</span>
        <span className="cu-meta">{t('cu.bar.meta', { agent: data.agent, count: data.gestures.length })}</span>
      </div>
      <Button tone="danger" onClick={onStop} title={t('cu.bar.stop_hint')}><Glyph name="stop" />{t('cu.stop')}</Button>
    </div>
  );
}

// The Mac tab of a task's context: every gesture, newest first, and the Stops and Resumes of this session at their time;
// the text typed never kept.
type JournalRow = { kind: 'gesture'; at: number; gesture: Gesture } | { kind: 'event'; at: number; event: SessionEvent };
export function ComputerUseJournal({ data }: { data: TaskComputerUse }) {
  const rows: JournalRow[] = [
    ...data.gestures.map((gesture): JournalRow => ({ kind: 'gesture', at: Date.parse(gesture.at) || 0, gesture })),
    ...(data.events ?? []).map((event): JournalRow => ({ kind: 'event', at: event.at * 1000, event })),
  ].sort((one, other) => one.at - other.at).reverse();
  return (
    <div className="cu-journal">
      <LinesHead title={t('cu.tab')} count={[nameOf(data.machine, data.here), data.agent].filter(Boolean).join(' · ')} />
      <ul>
        {rows.map((row, index) => {
          if (row.kind === 'event') {
            const stopped = row.event.action === 'stop';
            return (
              <li key={`event-${row.event.at}-${index}`} className="cu-event">
                <span className="cu-time mono">{clock(new Date(row.at).toISOString())}</span>
                <span className={`cu-icon cu-initial cu-machine${stopped ? ' bad' : ''}`} style={{ width: 22, height: 22 }}><Glyph name={stopped ? 'stop' : 'play'} /></span>
                <span className="cu-what"><b>{stopped ? t('cu.j.session_stopped') : t('cu.j.session_resumed')}</b><span>{stopped ? t('cu.j.session_stopped.hint') : t('cu.j.session_resumed.hint')}</span></span>
              </li>
            );
          }
          const { gesture } = row;
          const app = data.apps.find((one) => one.bundleId === gesture.bundleId) ?? { name: gesture.app, bundleId: gesture.bundleId };
          const where = [app.name, gesture.tool === 'type_text' || gesture.tool === 'set_value' ? t('cu.j.not_kept') : ''].filter(Boolean).join(' · ');
          return (
            <li key={`${gesture.at}-${index}`}>
              <span className="cu-time mono">{clock(gesture.at)}</span>
              {app.name || app.bundleId ? <AppIcon app={app} size={22} /> : <span className="cu-icon cu-initial cu-machine" style={{ width: 22, height: 22 }}><Glyph name="machine" /></span>}
              <span className="cu-what"><b>{gestureWords(gesture)}</b><span>{gesture.ok === false ? [app.name, refusalWords(gesture.refusal)].filter(Boolean).join(' · ') : where || nameOf(data.machine, data.here)}</span></span>
              {gesture.ok === null ? <Pill tone="accent" working>{t('cu.j.now')}</Pill> : gesture.ok ? <span className="cu-ok"><Glyph name="check" /></span> : <Pill tone={gesture.refusal === 'background_unavailable' ? 'warn' : 'bad'}>{gesture.refusal === 'session_stopped' ? t('cu.j.stopped_by_you') : gesture.refusal === 'authorization_suspended' ? t('cu.j.stopped') : t('cu.j.refused')}</Pill>}
            </li>
          );
        })}
      </ul>
      <p className="cu-foot"><Glyph name="key" />{t('cu.j.foot')}</p>
    </div>
  );
}

const NONE: TaskComputerUse = { machine: '', state: 'unavailable', gestures: [], apps: [], live: false, image: '', agent: '' };
// A task's computer use, read every few seconds for a task on a Mac computer use was set up on (every 2 s while its agent
// acts there); asked once for any other machine, which the Core says not to watch, and never for a companion, which does not use it.
export function useTaskComputerUse(path: string, companion = false): TaskComputerUse {
  const [data, setData] = useState<TaskComputerUse>(NONE);
  useEffect(() => {
    setData(NONE);
    if (companion) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      let next = NONE;
      try {
        const answer = await api<TaskComputerUse & { ok: boolean; watch?: boolean }>(`/api/task-computer-use?path=${encodeURIComponent(path)}`);
        if (answer.ok && answer.watch === false) return void (alive && setData(NONE));
        if (answer.ok) next = answer;
      } catch {
        next = NONE;
      }
      if (!alive) return;
      setData(next);
      timer = setTimeout(() => void load(), next.live ? 2000 : 8000);
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path, companion]);
  return data;
}
