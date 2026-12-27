// The settings sections drawn as a list rather than rows of keys (#1765): the GitHub accounts, the services' credentials, the secrets,
// the devices, the workspaces, the sources, the server's sizing. Each draws its section head (title, sentence, button)
// then its card; a section the product places (extend.tsx) draws its own body under the head.
import { DeviceItem } from './AppPushRows.tsx';
import { type ReactNode, useState } from 'react';
import { confirmed } from './Ask.tsx';
import { CredentialsBody } from './Credentials.tsx';
import { ComputerUseSettings } from './ComputerUse.tsx';
import { SecretsBody } from './Secrets.tsx';
import { settingsTab } from './extend.tsx';
import { GithubLoginCard, useGithubLogin } from './GithubLogin.tsx';
import { useLoaded } from './hooks.ts';
import { language, t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { api, toast } from './api.ts';
import { ServiceLogo } from './ServiceLogo.tsx';
import { loadSettings, settingCall } from './settings.ts';
import { SectionHead, Seg, pulseSaved } from './SettingsRows.tsx';
import { ShareLink } from './SettingsMore.tsx';
import { githubAccounts, tsvRows, useSettingsData } from './SettingsParts.tsx';
import { SourcesBody } from './Sources.tsx';
import { lazyPart } from './lazyPart.tsx';

const ClaudeAccountsBody = lazyPart(() => import('./ClaudeAccounts.tsx').then((loaded) => loaded.ClaudeAccountsBody));
const WorkspacesBody = lazyPart(() => import('./WorkspaceSettings.tsx').then((loaded) => loaded.WorkspacesBody));

// What /api/health/history answers: per window, the load at p95 and its max, and the size it suggests.
type HistoryStat = { p95: number | null; max: number | null };
type HistoryMeasures = { cpu: HistoryStat; load5: HistoryStat; ram: HistoryStat; swap: HistoryStat };
type HistoryWindow = HistoryMeasures & { days: number; minutes: number; overall: HistoryMeasures; byAgents: (HistoryMeasures & { agents: number | null; minutes: number })[] };
type HistoryTarget = { agents: number; cpuCores: number; ramGb: number; vcpu: number; ramSizeGb: number };
type HistoryData = { windows: HistoryWindow[]; suggestion: { margin: number; targets: HistoryTarget[] } | null };

type Body = (props: { title: string; note?: string; adding?: boolean }) => ReactNode;

const addButton = (label: string, run: () => void) => <button type="button" className="secondary sm" onClick={run}><Glyph name="plus" />{label}</button>;

function GithubBody({ title, note }: { title: string; note?: string }) {
  const data = useSettingsData();
  const github = useGithubLogin();
  const accounts = githubAccounts(data?.prefs);
  const active = data?.prefs?.github ?? '';
  const missing = data?.prefs?.gh !== 'yes';
  const others = accounts.filter((account) => account !== active);
  const switchTo = async (account: string) => {
    if (!(await settingCall('github-switch', [account]))) return;
    await loadSettings();
    pulseSaved();
  };
  return (
    <>
      <SectionHead title={title} note={note} action={missing ? null : addButton(t('rg.github.add'), () => void github.start())} />
      <div className="rg-card">
        {missing ? <div className="rg-row"><div className="rg-l"><span>{t('rg.github.missing')}</span></div></div> : null}
        {!missing && !active ? <div className="rg-row"><div className="rg-l"><span>{t('rg.github.none')}</span></div></div> : null}
        {[...(active ? [active] : []), ...others].map((account) => (
          <div key={account} className="rg-row rg-item">
            <span className="rg-lead"><ServiceLogo service="github" size={16} /></span>
            <div className="rg-l"><b>{account}</b><span>{account === active ? t('rg.github.active') : t('rg.github.other')}</span></div>
            <div className="rg-c">
              {account === active ? <span className="rg-state good"><i />{t('rg.github.state')}</span> : <button type="button" className="ghost sm" onClick={() => void switchTo(account)}>{t('rg.github.make_active')}</button>}
            </div>
          </div>
        ))}
      </div>
      {github.open ? (
        <div className="rg-card rg-pad">
          <GithubLoginCard login={github.login} onCopy={(code) => void github.copy(code)} onCancel={() => void github.cancel()} onRetry={() => void github.start()} onClose={github.close} />
        </div>
      ) : null}
    </>
  );
}

const ServicesBody: Body = ({ title, note }) => <CredentialsBody head={(add) => <SectionHead title={title} note={note} action={add ? addButton(t('rg.services.add'), add) : null} />} />;

const SecretsSection: Body = ({ title, note }) => <SecretsBody head={(add) => <SectionHead title={title} note={note} action={add ? addButton(t('rg.secrets.add'), add) : null} />} />;

const SourcesSection: Body = ({ title, note }) => <SourcesBody head={(add) => <SectionHead title={title} note={note} action={add ? addButton(t('sources.hook.add'), add) : null} />} />;

const WorkspacesSection: Body = ({ title, note, adding }) => <WorkspacesBody title={title} note={note} adding={adding} />;

// The devices that open this cockpit, each with its own link: this browser's, the others', Revoke on each; « Pair a
// device » names one and shows its QR above the list.
function DevicesBody({ title, note }: { title: string; note?: string }) {
  const [round, setRound] = useState(0);
  const [pairing, setPairing] = useState(false);
  const [name, setName] = useState('');
  const [shown, setShown] = useState('');
  const [list] = useLoaded(async () => {
    const result = await settingCall('share-devices');
    return result ? { rows: tsvRows(result.output), device: result.device as string, apps: new Set((result.apps as string[] | undefined) ?? []) } : null;
  }, [round]);
  const revoke = async (device: string, here: boolean) => {
    const why = here ? t('share.why_here') : device === 'default' ? t('share.why_default') : t('share.why_other');
    if (!(await confirmed(t('share.revoke_confirm', { name: device }), t('share.revoke'), why))) return;
    if (!(await settingCall('share-revoke', [device]))) return;
    pulseSaved();
    setRound(round + 1);
  };
  const pair = () => {
    const named = name.trim();
    if (!named) return toast(t('share.name_first'), true);
    setShown(named);
    setRound(round + 1);
  };
  return (
    <>
      <SectionHead title={title} note={note} action={addButton(t('rg.appareils.pair'), () => setPairing(!pairing))} />
      {pairing ? (
        <div className="rg-card rg-pad">
          {shown ? <ShareLink key={`${shown}${round}`} name={shown} hide={() => { setShown(''); setName(''); setPairing(false); setRound(round + 1); }} /> : (
            <form className="rg-pair" onSubmit={(event) => { event.preventDefault(); pair(); }}>
              <input className="rg-txt" autoFocus placeholder={t('share.name_placeholder')} maxLength={40} autoComplete="off" autoCapitalize="off" spellCheck={false} value={name} onChange={(event) => setName(event.target.value)} />
              <button type="submit" className="primary sm">{t('share.pair')}</button>
            </form>
          )}
          <p className="rg-note"><Glyph name="info" />{t('share.warn')}</p>
        </div>
      ) : null}
      <div className="rg-card">
        {list === null ? <div className="rg-row"><div className="rg-l"><span>…</span></div></div> : list?.rows.length ? list.rows.map(([device, added, used]) => {
          const here = device === list.device;
          const sub = [here ? t('rg.appareils.this') : t('rg.appareils.paired'), t('share.added', { date: added }), used === 'never' ? t('share.never_used') : t('share.last_used', { date: used })].join(' · ');
          return <DeviceItem key={device} name={device} app={list.apps.has(device)} sub={sub} onRevoke={() => void revoke(device, here)} />;
        }) : <div className="rg-row"><div className="rg-l"><span>{t('rg.appareils.empty')}</span></div></div>}
      </div>
    </>
  );
}

const GB = 1073741824;
const gb = (bytes: number | null) => (bytes === null ? '—' : t('health.gb', { n: (bytes / GB).toLocaleString(language(), { maximumFractionDigits: 1, minimumFractionDigits: 1 }) }));
const pct = (share: number | null) => (share === null ? '—' : t('usage.percent', { n: Math.round(share * 100) }));

// The server's measured load over a period (CPU, memory and swap at p95, their max) and the size it suggests.
function SizingBody({ title, note }: { title: string; note?: string }) {
  const [history] = useLoaded<HistoryData>(() => api('/api/health/history'), []);
  const [days, setDays] = useState(30);
  const windows = history?.windows ?? [];
  const shown = windows.find((one) => one.days === days) ?? windows[0];
  const targets = history?.suggestion?.targets ?? [];
  const first = targets[0];
  const agents = targets.length > 1 ? `${targets[0].agents} – ${targets[targets.length - 1].agents}` : first ? String(first.agents) : '';
  return (
    <>
      <SectionHead title={title} note={note} />
      <div className="rg-card">
        <div className="rg-size">
          {windows.length ? <Seg value={String(shown?.days ?? days)} label={title} choices={windows.map((one): [string, string] => [String(one.days), tn('health.history.days', one.days)])} onPick={(value) => setDays(Number(value))} /> : null}
          {!history ? <span className="dim">…</span> : !shown || !shown.minutes ? <span className="dim">{t('rg.size.none')}</span> : (
            <div className="rg-kpis">
              <div><span className="lbl">{t('rg.size.cpu')}</span><b>{pct(shown.overall.cpu.p95)}</b><small>{t('rg.size.max', { value: pct(shown.overall.cpu.max) })}</small></div>
              <div><span className="lbl">{t('rg.size.memory')}</span><b>{gb(shown.overall.ram.p95)}</b><small>{t('rg.size.max', { value: gb(shown.overall.ram.max) })}</small></div>
              <div><span className="lbl">{t('rg.size.swap')}</span><b>{gb(shown.overall.swap.p95)}</b><small>{t('rg.size.max', { value: gb(shown.overall.swap.max) })}</small></div>
              <div><span className="lbl">{t('rg.size.suggested')}</span><b>{first ? t('health.history.size', { vcpu: first.vcpu, ram: first.ramSizeGb }) : '—'}</b><small>{agents ? t('rg.size.for', { agents }) : ''}</small></div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// A section the product registered (extend.tsx's settings tabs placed in a group): its head, then its own body.
function PlacedBody({ id, title, note }: { id: string; title: string; note?: string }) {
  const tab = settingsTab(id);
  if (!tab) return null;
  return (
    <>
      <SectionHead title={title} note={note} />
      <div className="rg-placed"><tab.body /></div>
    </>
  );
}

export const BODIES: Record<string, Body> = {
  'claude-accounts': ClaudeAccountsBody, github: GithubBody, services: ServicesBody, secrets: SecretsSection, devices: DevicesBody,
  workspaces: WorkspacesSection, sources: SourcesSection, sizing: SizingBody, 'computer-use': ComputerUseSettings,
};

export function SectionBody({ body, title, note, adding }: { body: string; title: string; note?: string; adding?: boolean }) {
  if (body.startsWith('tab:')) return <PlacedBody id={body.slice(4)} title={title} note={note} />;
  const Drawn = BODIES[body];
  return Drawn ? <Drawn title={title} note={note} adding={adding} /> : null;
}
