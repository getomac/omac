// omac — the New task screen (#1457, #2116, docs/mockups/nouvelle-tache.html), opened from a project's panel or from the
// Agents: an agent on a metier (a free session: no issue, nothing delivered of itself, its report in the inbox). Its bar as
// the project's other pages, then, centred under a calm sky (LaunchSky), what the agent must do in a field that looks like a
// thread's, and at its foot (LaunchAsk) the project when none is fixed, the metier, the model, the account and its usage, the
// machine. The metiers are omac's and the project's own, read by packages/code/core/metiers.ts through
// start-options, the last ones kept on screen while another project's are read; + Write a metier opens the creator of
// Settings › Metiers (a few words, an agent's draft, #1491), which writes a common metier (STATE/metiers/<name>.md, #1517).
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { act } from '@omac/cockpit/web/api.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { accountName, isClaudeAccount } from '@omac/cockpit/web/claudeAccounts.ts';
import { allDomains, domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { go } from '@omac/cockpit/web/address.ts';
import { Constellation } from '@omac/cockpit/web/Constellation.tsx';
import type { Star } from '@omac/cockpit/web/constellation.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { WorkDots } from '@omac/cockpit/web/Loader.tsx';
import { useWide } from '@omac/cockpit/web/Items.tsx';
import { PanelToggle } from '@omac/cockpit/web/SidePanel.tsx';
import { loadUsage, usage } from '@omac/cockpit/web/panels.ts';
import { type Pick, PickMenu } from '@omac/cockpit/web/PickMenu.tsx';
import { quotaOf } from '@omac/cockpit/web/quota.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { type Job, type Task, present } from '@omac/cockpit/web/types.ts';
import { workspaceOfRoot } from '@omac/cockpit/web/workspace.ts';
import { back, closeItem, ui } from '@omac/cockpit/web/ui.ts';
import { botState } from '@omac/cockpit/web/orchestrators.ts';
import { useMachineChoice } from './MachineMention.tsx';
import { MetierCreator } from './MetiersSettings.tsx';
import { compose, currentLaunchRoot, launchComposeProjects, pickComposeRoot } from './compose.ts';
import { startEnded } from './startOutcome.ts';
import { type Option, type Options, useStartOptions } from './StartForm.tsx';
import { homeItem } from './companionBubble.ts';
import './NewAgent.css';

// Every agent alive and its state, the companions and the tasks': the sky shows those at work or waiting on you. A task set
// aside, merged or to clean up has none, as in the Agents (towerAlive).
function useStars(): Star[] {
  const tasks = useSelector(domains, (state) => state.tasks);
  const moves = useSelector(ui, (state) => state.moves);
  return useMemo(() => tasks.filter((task) => task.stage !== 'cleanup' && task.stage !== 'parked' && !present(task.merged_at)).map((task) => ({ name: task.path, state: botState(task, { moves }) })), [tasks, moves]);
}

export type MetierCard = { name: string; description: string; from: string; model: string };
export type NewAgentAccount = { name: string; used: number | null };

const metierCards = (options: Option[]): MetierCard[] =>
  options.map((one) => ({ name: one.name, description: one.hint, from: one.from || 'omac', model: one.model || '' }));

const modelWord = (model: string) => (model ? model.charAt(0).toUpperCase() + model.slice(1) : t('newagent.model_default'));

// Where a metier comes from: metiers/ for omac's, Settings › Metiers for one the user changed or wrote (common to every
// project, #1517), .omami/metiers/ of the project for its own.
const fromWord = (card: MetierCard, project: string) => (card.from === 'project' ? t('newagent.from_project', { project }) : card.from === 'common' ? t('newagent.from_common') : 'metiers/');

// The model of a launch: '' for the default (the metier's, else the project's); locked to a metier's own model.
type LaunchModel = { picks: Pick[]; value: string; onPick: (model: string) => void; locked?: string };

const modelPicks = (options: Options | null): Pick[] =>
  [{ value: '', label: t('newagent.model_default') }, ...(options?.model ?? []).filter((one) => one.name !== 'default').map((one) => ({ value: one.name, label: one.hint || modelWord(one.name) }))];

type Project = { root: string; project: string };

// The projects, the most active first: the one whose task or agent started last, then by name.
function byActivity(projects: Project[], tasks: Task[]): Project[] {
  const last = new Map<string, number>();
  for (const task of tasks) last.set(task.root, Math.max(last.get(task.root) ?? 0, Number(task.since) || 0));
  return [...projects].sort((a, b) => (last.get(b.root) ?? 0) - (last.get(a.root) ?? 0) || a.project.localeCompare(b.project));
}

// Behind the screen, the agents at work or waiting on you, on a calm grid that fades out around the title and the field.
function LaunchSky({ stars, children }: { stars: Star[]; children: ReactNode }) {
  return (
    <div className="launch-sky">
      <Constellation stars={stars} around=".new-in" />
      {children}
    </div>
  );
}

// The page's bar, as the project's other pages (PageBar, ProjectHome.tsx): the project, or the Agents when none is fixed,
// then where you are; a phone's leads back.
function LaunchBar({ project, phone }: { project: string; phone: boolean }) {
  const from = project || t('view.agents');
  const leave = () => (project ? go({ view: 'agents', task: '', item: homeItem(project), project: '', tab: '' }, 'close') : back());
  return (
    <header className={`view-bar home-bar${phone ? ' narrow' : ''}`}>
      {phone ? <button type="button" className="home-back" aria-label={t('newagent.back')} title={t('newagent.back')} onClick={leave}><Glyph name="back" /></button> : <PanelToggle />}
      <button type="button" className="home-crumb" title={from} onClick={leave}>{from}</button>
      <span className="home-crumb-sep" aria-hidden="true">/</span>
      <h1>{t('panel.new_task')}</h1>
    </header>
  );
}

// The field: the text, then at its foot, a chip each, CHIPS (the project, the metier), the model (Claude's only, fixed
// when the metier names its own), the account with its 5-hour window and the machine the free session runs on (#1904): this
// server, a worker, or Automatic; fixed on this server without a worker. Send, round, at its corner.
type LaunchMachine = { value: string; picks: Pick[]; onPick: (value: string) => void };
function LaunchAsk({ text, onText, label, placeholder, model, agents, agent, onAgent, account, ready, busy, send, onSend, machine = null, chips }: {
  text: string; onText: (text: string) => void; label: string; placeholder: string; model: LaunchModel;
  agents: Pick[]; agent: string; onAgent: (agent: string) => void; account: NewAgentAccount; ready: boolean; busy: boolean; send: string; onSend: () => void;
  machine?: LaunchMachine | null; chips?: ReactNode;
}) {
  const claude = !agent || isClaudeAccount(agent);
  const used = account.used !== null ? ` · ${Math.round(account.used * 100)} %` : '';
  return (
    <div className="launch-ask">
      <textarea
        rows={2} value={text} placeholder={placeholder} aria-label={label} onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || !ready) return;
          event.preventDefault();
          onSend();
        }}
      />
      <div className="launch-foot">
        {chips}
        {!claude ? null : model.locked ? (
          <span className="launch-fixed" title={t('newagent.model_locked')}><Glyph name="mode" />{modelWord(model.locked)}</span>
        ) : (
          <PickMenu label={t('newagent.model')} icon="mode" value={model.value} picks={model.picks} onPick={model.onPick} />
        )}
        {agents.length > 1 ? (
          <PickMenu label={t('newagent.account')} icon="agents" value={agent} picks={agents.map((one) => (one.value === agent ? { ...one, label: `${one.label}${used}` } : one))} onPick={onAgent} />
        ) : (
          <span className="launch-fixed" title={t('newagent.account')}><Glyph name="agents" />{(account.name || accountName('claude')) + used}</span>
        )}
        {machine ? (
          <PickMenu label={t('newagent.machine')} icon="machine" value={machine.value} picks={machine.picks} onPick={machine.onPick} />
        ) : (
          <span className="launch-fixed" title={t('newagent.machine_hint')}><Glyph name="machine" />{t('proof.start.machine_vps')}</span>
        )}
        <Button tone="primary" className="launch-send" disabled={!ready} aria-busy={busy || undefined} aria-label={send} title={send} onClick={onSend}>
          {busy ? <WorkDots /> : <Glyph name="up" />}
        </Button>
      </div>
    </div>
  );
}

export type NewAgentProps = {
  projects: { root: string; project: string }[];
  root: string;
  onRoot: (root: string) => void;
  metiers: MetierCard[] | null;
  metier: string;
  onMetier: (name: string) => void;
  text: string;
  onText: (text: string) => void;
  model: LaunchModel;
  agents: Pick[];
  agent: string;
  onAgent: (agent: string) => void;
  account: NewAgentAccount;
  writing: boolean;
  onWriting: (writing: boolean) => void;
  writer?: ReactNode;
  busy: boolean;
  error: string;
  onLaunch: () => void;
  phone?: boolean;
  // The project's options are still being read: nothing can be launched yet.
  reading?: boolean;
  // The agents alive, for the sky.
  stars?: Star[];
  // The project fixed (a launch from its page): named in the bar, not picked.
  fixed?: boolean;
  // The machine it runs on (#1904); none without a worker.
  machine?: LaunchMachine | null;
};

// The metier's choices: none (a free session), the project's metiers with where each comes from, + Write a metier.
const WRITE = '+write';
const metierPicks = (metiers: MetierCard[] | null, project: string): Pick[] => [
  { value: '', label: t('newagent.metier_none') },
  ...(metiers ?? []).map((card) => ({ value: card.name, label: card.name, hint: `${card.description} · ${fromWord(card, project)}` })),
  ...(metiers ? [{ value: WRITE, label: t('newagent.write'), hint: t('newagent.write.card') }] : []),
];

// The screen, pure (its demo shows it): the bar, then centred on the pane the title, the creator of a metier while one is
// written, and the field.
export function NewAgentView({ projects, root, onRoot, metiers, metier, onMetier, text, onText, model, agents, agent, onAgent, account, writing, onWriting, writer = null, busy, error, onLaunch, phone = false, reading = false, stars = [], fixed = false, machine = null }: NewAgentProps) {
  const project = projects.find((one) => one.root === root)?.project ?? (fixed ? root.split('/').pop() ?? '' : '');
  const picked = metiers?.find((one) => one.name === metier) ?? null;
  const ready = !!root && !!text.trim() && !busy && !reading;
  const chips = (
    <>
      {fixed || !projects.length ? null : <PickMenu label={t('newagent.project')} icon="folder" value={root} picks={projects.map((one) => ({ value: one.root, label: one.project }))} onPick={onRoot} />}
      {root && !metiers ? <span className="launch-fixed" role="status"><WorkDots />{t('newagent.loading')}</span> : (
        <PickMenu label={t('newagent.metier')} icon="metier" value={writing ? WRITE : metier} picks={metierPicks(metiers, project)} onPick={(value) => (value === WRITE ? onWriting(true) : (onWriting(false), onMetier(value)))} />
      )}
    </>
  );
  return (
    <>
      <LaunchBar project={fixed ? project : ''} phone={phone} />
      <LaunchSky stars={stars}>
        <main className="new">
          <div className="new-in">
            <div className="launch-head">
              <h2>{t('newagent.title')}</h2>
              <p>{t('newagent.subtitle')}</p>
            </div>
            {writing ? writer : null}
            <LaunchAsk
              text={text} onText={onText} label={t('newagent.ask')} placeholder={phone ? t('newagent.ask_short') : t('newagent.ask_placeholder')} model={model}
              agents={agents} agent={agent} onAgent={onAgent} account={account} ready={ready} busy={busy} chips={chips}
              send={picked ? t('newagent.launch', { metier: picked.name }) : t('newagent.launch_free')} onSend={onLaunch} machine={machine}
            />
            {error ? <div className="new-error" role="alert">{error}</div> : null}
          </div>
        </main>
      </LaunchSky>
    </>
  );
}

// The Claude account a launch runs on and its 5-hour window as used, from /api/usage.
function useAccount(agent: string): NewAgentAccount {
  const agents = useSelector(usage, (state) => state.agents);
  const loaded = useSelector(usage, (state) => state.loaded);
  useEffect(() => {
    if (!loaded) void loadUsage(false);
  }, [loaded]);
  const short = quotaOf(agents.find((one) => one.id === agent), Date.now()).short;
  return { name: agent ? accountName(agent) : '', used: short ? 1 - short.left : null };
}

// The metiers last read, kept from one opening to the next: the list stays on screen while another project's are read.
let lastMetiers: MetierCard[] | null = null;

export function NewAgent({ fixed = '' }: { fixed?: string }) {
  useSelector(domains, (state) => [state.backlog, state.tasks, state.reviews, state.projects].flat().map((row) => row.root).join('\n'));
  useSelector(compose, (state) => state.last);
  const tasks = useSelector(domains, (state) => state.tasks);
  const projects = byActivity(launchComposeProjects(), tasks);
  const root = fixed || (projects.length ? currentLaunchRoot() : '');
  const workspaces = useSelector(allDomains, (state) => state.workspaces);
  const { options, chosen, changeAgent } = useStartOptions(root);
  const [metier, setMetier] = useState('');
  const [text, setText] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [writing, setWriting] = useState(false);
  const [machine, setMachine] = useState('');
  const machineWords = useMachineChoice();
  const account = useAccount(chosen.agent);
  const wide = useWide();
  const stars = useStars();
  useEffect(() => {
    setModel('');
    setError('');
    setWriting(false);
  }, [root]);
  if (options) lastMetiers = metierCards(options.metier);
  const metiers = lastMetiers;
  // A metier the newly picked project does not have is let go.
  useEffect(() => {
    if (options && metier && !options.metier.some((one) => one.name === metier)) setMetier('');
  }, [options, metier]);
  const locked = metiers?.find((one) => one.name === metier)?.model ?? '';
  const agents: Pick[] = (options?.agent ?? []).map((one) => ({ value: one.name, label: accountName(one.name), hint: one.hint || undefined }));
  // The machine (#1904): this server until another is picked, the same list and words as a Start's.
  const machines = options?.machine ?? [];
  const where = machines.some((one) => one.name === machine && !one.off) ? machine : machines.length ? 'vps' : '';
  const machinePicks: Pick[] = machines.map((one) => ({
    value: one.name, label: machineWords.names[one.name] ?? one.name, disabled: !!one.off,
    hint: one.off ? [machineWords.offNames[one.off] ?? one.off, one.why].filter(Boolean).join(' · ') : undefined,
  }));
  const launch = async () => {
    if (!options || !text.trim() || busy) return;
    setBusy(true);
    setError('');
    let job: Job | null = null;
    const accepted = await act('free-start', [root, text.trim(), chosen.agent || '-', chosen.env || '-', metier || '-', (!locked && model) || '-', where && where !== 'vps' ? where : '-'], undefined, { refused: setError, queued: (queued) => (job = queued) });
    const outcome = accepted === null ? null : job ? await startEnded((job as Job).id, t('api.failed')) : { started: true as const };
    setBusy(false);
    if (!outcome) return;
    if (!outcome.started) return setError(outcome.reason);
    setText('');
    closeItem();
  };
  return (
    <NewAgentView
      projects={projects} root={root} onRoot={pickComposeRoot} metiers={metiers} metier={metier} onMetier={setMetier}
      text={text} onText={setText} model={{ picks: modelPicks(options), value: model, onPick: setModel, locked }} agents={agents} agent={chosen.agent} onAgent={changeAgent} account={account}
      writing={writing} onWriting={setWriting}
      writer={root ? <MetierCreator key={root} root={root} workspace={workspaces.list.length > 1 ? workspaceOfRoot(workspaces, root) : ''} shown="" onSaved={(name) => { setMetier(name); setWriting(false); }} onCancel={() => setWriting(false)} /> : null}
      busy={busy} error={error} onLaunch={() => void launch()} phone={!wide} reading={!options} stars={stars} fixed={!!fixed}
      machine={machines.length ? { value: where, picks: machinePicks, onPick: setMachine } : null}
    />
  );
}
