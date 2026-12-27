// omac — the Start an agent screen (#1457), the + of the Agents view's Start an agent: an agent on a metier (a free
// session: no issue, nothing delivered of itself, its report in the inbox). Drawn as the Dashboard's start box, in
// steps: 1 the project (LaunchProjects), 2 the metier, 3 what it must do in
// the Dashboard's field, its model and account at its foot, the machine (the VPS: a free session runs there) on the tray
// under it (LaunchAsk). The metiers are omac's and the project's own, read by packages/code/core/metiers.ts through
// start-options, the last ones kept on screen while another project's are read; + Write a metier opens the creator of
// Settings › Metiers (a few words, an agent's draft, #1491), which writes a common metier (STATE/metiers/<name>.md, #1517).
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { act } from '@omac/cockpit/web/api.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { accountName, isClaudeAccount } from '@omac/cockpit/web/claudeAccounts.ts';
import { allDomains, domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Constellation } from '@omac/cockpit/web/Constellation.tsx';
import { Chevron, Glyph } from '@omac/cockpit/web/icons.tsx';
import { WorkDots } from '@omac/cockpit/web/Loader.tsx';
import { useWide } from '@omac/cockpit/web/Items.tsx';
import { PanelToggle } from '@omac/cockpit/web/SidePanel.tsx';
import { loadUsage, usage } from '@omac/cockpit/web/panels.ts';
import { type Pick, PickMenu } from '@omac/cockpit/web/PickMenu.tsx';
import { quotaOf } from '@omac/cockpit/web/quota.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Job, Task } from '@omac/cockpit/web/types.ts';
import { workspaceOfRoot } from '@omac/cockpit/web/workspace.ts';
import { back, closeItem, ui } from '@omac/cockpit/web/ui.ts';
import { botState, isOrchestrator, orchestratorOrder } from '@omac/cockpit/web/orchestrators.ts';
import { useMachineChoice } from './MachineMention.tsx';
import { MetierCreator } from './MetiersSettings.tsx';
import { compose, currentLaunchRoot, launchComposeProjects, pickComposeRoot } from './compose.ts';
import { startEnded } from './startOutcome.ts';
import { type Option, type Options, useStartOptions } from './StartForm.tsx';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';
import './Dashboard.css';
import './NewAgent.css';

// Each project's agent shining in the constellation behind the home, in the colour of its state, in the navigation's order;
// behind the launch screens (LaunchSky).
export function useStars() {
  const tasks = useSelector(domains, (state) => state.tasks);
  const moves = useSelector(ui, (state) => state.moves);
  return useMemo(() => orchestratorOrder(tasks.filter(isOrchestrator), moves).map((task) => ({ name: task.project, state: botState(task, { moves }) })), [tasks, moves]);
}


export type MetierCard = { name: string; description: string; from: string; model: string };
export type NewAgentAccount = { name: string; used: number | null };

export const metierCards = (options: Option[]): MetierCard[] =>
  options.map((one) => ({ name: one.name, description: one.hint, from: one.from || 'omac', model: one.model || '' }));

const modelWord = (model: string) => (model ? model.charAt(0).toUpperCase() + model.slice(1) : t('newagent.model_default'));

// Where a metier comes from: metiers/ for omac's, Settings › Metiers for one the user changed or wrote (common to every
// project, #1517), .omami/metiers/ of the project for its own.
const fromWord = (card: MetierCard, project: string) => (card.from === 'project' ? t('newagent.from_project', { project }) : card.from === 'common' ? t('newagent.from_common') : 'metiers/');

// The model of a launch: '' for the default (the metier's, else the project's); locked to a metier's own model.
export type LaunchModel = { picks: Pick[]; value: string; onPick: (model: string) => void; locked?: string };

export const modelPicks = (options: Options | null): Pick[] =>
  [{ value: '', label: t('newagent.model_default') }, ...(options?.model ?? []).filter((one) => one.name !== 'default').map((one) => ({ value: one.name, label: one.hint || modelWord(one.name) }))];

type Project = { root: string; project: string };

// The projects, the most active first: the one whose task or agent started last, then by name.
export function byActivity(projects: Project[], tasks: Task[]): Project[] {
  const last = new Map<string, number>();
  for (const task of tasks) last.set(task.root, Math.max(last.get(task.root) ?? 0, Number(task.since) || 0));
  return [...projects].sort((a, b) => (last.get(b.root) ?? 0) - (last.get(a.root) ?? 0) || a.project.localeCompare(b.project));
}

const PROJECTS_SHOWN = 5;

// Step 1 of a launch: the project, on one line: the most active ones in pills ($projects in that order, the one picked
// always among them, raised), then « + N others » opening the rest in a menu.
export function LaunchProjects({ projects, root, onRoot }: { projects: Project[]; root: string; onRoot: (root: string) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);
  const first = projects.slice(0, PROJECTS_SHOWN);
  const picked = projects.find((one) => one.root === root);
  const shown = !picked || first.includes(picked) ? first : [...first.slice(0, PROJECTS_SHOWN - 1), picked];
  const others = projects.filter((one) => !shown.includes(one));
  const pill = (one: Project) => (
    <button key={one.root} type="button" role="radio" aria-checked={one.root === root} className={`launch-project${one.root === root ? ' on' : ''}`} onClick={() => onRoot(one.root)}>
      <ProjectIcon name={one.project} size={16} />
      {one.project}
    </button>
  );
  return (
    <div className="launch-projects" role="radiogroup" aria-label={t('newagent.project')}>
      {shown.map(pill)}
      {others.length ? (
        <div className={`more-wrap launch-more${open ? ' open' : ''}`}>
          <button type="button" className="launch-project more" aria-haspopup="menu" aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen(!open); }}>
            {t('newagent.projects_more', { n: String(others.length) })}
            <Chevron open={open} />
          </button>
          <div className="more-menu" role="menu">
            {others.map((one) => (
              <button key={one.root} type="button" role="menuitem" onClick={() => onRoot(one.root)}>
                <ProjectIcon name={one.project} size={16} />
                {one.project}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Behind a launch screen, the Dashboard's constellation: each project's agent shining in its state, the points fading
// around the form (.new-in), still under reduced motion.
export function LaunchSky({ children }: { children: ReactNode }) {
  const stars = useStars();
  return (
    <div className="launch-sky">
      <Constellation stars={stars} around=".new-in" />
      {children}
    </div>
  );
}

// A step's head: its number in a small round, its name.
export function LaunchStep({ n, label }: { n?: number; label: string }) {
  return <div className="launch-step">{n ? <span className="launch-n">{n}</span> : null}{label}</div>;
}

// The last step of a launch, the Dashboard's field (.dash-ask): the text, then at its foot the model (Claude's only, fixed
// when the metier names its own) and the account with its 5-hour window, and Send, round; on the tray under it, the
// machine the free session runs on (#1904): this server, a worker, or Automatic; fixed on this server without a worker.
export type LaunchMachine = { value: string; picks: Pick[]; onPick: (value: string) => void };
export function LaunchAsk({ text, onText, label, placeholder, model, agents, agent, onAgent, account, ready, busy, send, onSend, machine = null }: {
  text: string; onText: (text: string) => void; label: string; placeholder: string; model: LaunchModel;
  agents: Pick[]; agent: string; onAgent: (agent: string) => void; account: NewAgentAccount; ready: boolean; busy: boolean; send: string; onSend: () => void;
  machine?: LaunchMachine | null;
}) {
  const claude = !agent || isClaudeAccount(agent);
  const used = account.used !== null ? ` · ${Math.round(account.used * 100)} %` : '';
  return (
    <div className="launch-ask">
      <div className="dash-ask">
        <textarea
          rows={2} value={text} placeholder={placeholder} aria-label={label} onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || !ready) return;
            event.preventDefault();
            onSend();
          }}
        />
        <div className="dash-ask-foot">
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
          <Button tone="primary" className="dash-send" disabled={!ready} aria-busy={busy || undefined} aria-label={send} title={send} onClick={onSend}>
            {busy ? <WorkDots /> : <Glyph name="send" />}
          </Button>
        </div>
      </div>
      <div className="dash-where">
        {machine ? (
          <PickMenu label={t('newagent.machine')} icon="machine" value={machine.value} picks={machine.picks} onPick={machine.onPick} />
        ) : (
          <span className="launch-fixed" title={t('newagent.machine_hint')}><Glyph name="machine" />{t('newagent.machine')} · {t('newagent.machine_vps')}</span>
        )}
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
  // The project fixed (a launch from its home): named in the title, not picked.
  fixed?: boolean;
  // The machine it runs on (#1904); none without a worker.
  machine?: LaunchMachine | null;
};

// The metier picked in the title: none (a free session), the project's metiers with where each comes from, + Write a metier.
const WRITE = '+write';
const metierPicks = (metiers: MetierCard[] | null, project: string): Pick[] => [
  { value: '', label: t('newagent.metier_none') },
  ...(metiers ?? []).map((card) => ({ value: card.name, label: card.name, hint: `${card.description} · ${fromWord(card, project)}` })),
  ...(metiers ? [{ value: WRITE, label: t('newagent.write'), hint: t('newagent.write.card') }] : []),
];

// The screen, pure (its demo shows it), centred on the pane: the title, a sentence picking the project and the metier
// (or + Write a metier, its creator under it), then what it must do in the Dashboard's field.
export function NewAgentView({ projects, root, onRoot, metiers, metier, onMetier, text, onText, model, agents, agent, onAgent, account, writing, onWriting, writer = null, busy, error, onLaunch, phone = false, fixed = false, machine = null }: NewAgentProps) {
  const project = projects.find((one) => one.root === root)?.project ?? (fixed ? root.split('/').pop() ?? '' : '');
  const picked = metiers?.find((one) => one.name === metier) ?? null;
  const ready = !!root && !!text.trim() && !busy;
  return (
    <main className="new">
      <div className="new-in">
        {phone ? <Button tone="ghost" className="new-back" aria-label={t('newagent.back')} onClick={back}><Glyph name="back" /></Button> : null}
        <div className="launch-head">
          <h1 className="dash-title launch-title">
            {t('newagent.title.on')}{' '}
            {fixed ? <b className="launch-fixed-project">{project}</b> : <PickMenu label={t('newagent.project')} lead value={root} picks={projects.map((one) => ({ value: one.root, label: one.project }))} onPick={onRoot} />}
            {' '}{t('newagent.title.as')}{' '}
            <PickMenu label={t('newagent.metier')} lead value={writing ? WRITE : metier} picks={metierPicks(metiers, project)} onPick={(value) => (value === WRITE ? onWriting(true) : (onWriting(false), onMetier(value)))} />
            {t('newagent.title.end')}
          </h1>
          <p>{metiers ? t('newagent.subtitle') : t('newagent.loading')}</p>
        </div>
        {writing ? writer : null}
        <section>
          <LaunchStep label={t('newagent.ask')} />
          <LaunchAsk
            text={text} onText={onText} label={t('newagent.ask')} placeholder={t('newagent.ask_placeholder')} model={model}
            agents={agents} agent={agent} onAgent={onAgent} account={account} ready={ready} busy={busy}
            send={picked ? t('newagent.launch', { metier: picked.name }) : t('newagent.launch_free')} onSend={onLaunch} machine={machine}
          />
          <p className="launch-hint">{t('newagent.launch_hint')}</p>
        </section>
        {error ? <div className="new-error" role="alert">{error}</div> : null}
      </div>
    </main>
  );
}

// The Claude account a launch runs on and its 5-hour window as used, from /api/usage.
export function useAccount(agent: string): NewAgentAccount {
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
    <LaunchSky>
      <span className="launch-panel"><PanelToggle /></span>
      <NewAgentView
        projects={projects} root={root} onRoot={pickComposeRoot} metiers={metiers} metier={metier} onMetier={setMetier}
        text={text} onText={setText} model={{ picks: modelPicks(options), value: model, onPick: setModel, locked }} agents={agents} agent={chosen.agent} onAgent={changeAgent} account={account}
        writing={writing} onWriting={setWriting}
        writer={root ? <MetierCreator key={root} root={root} workspace={workspaces.list.length > 1 ? workspaceOfRoot(workspaces, root) : ''} shown="" onSaved={(name) => { setMetier(name); setWriting(false); }} onCancel={() => setWriting(false)} /> : null}
        busy={busy} error={error} onLaunch={() => void launch()} phone={!wide} fixed={!!fixed}
        machine={machines.length ? { value: where, picks: machinePicks, onPick: setMachine } : null}
      />
    </LaunchSky>
  );
}
