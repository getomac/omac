import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { act } from '@omac/cockpit/web/api.ts';
import { BotAvatar } from '@omac/cockpit/web/BotAvatar.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { AutopilotSwitch, EnvSwitch } from '@omac/cockpit/web/AutopilotMark.tsx';
import { compose, composeProjects, createIssue, discardDraft, draftOf, parseDraft, pickComposeRoot, updateDraft, uploadIssueFile } from './compose.ts';
import { homeChoice } from './composeRoot.ts';
import type { AttachedFile } from '@omac/cockpit/web/attachedFiles.ts';
import { AttachedFiles } from '@omac/cockpit/web/AttachedFiles.tsx';
import { attachFiles, removeAttached, sendWithAttached } from '@omac/cockpit/web/attaching.ts';
import { sendChat } from './chatSend.ts';
import { THREAD_FACES, type ThreadGroupId, projectOrchestrator } from '@omac/cockpit/web/dashboard.ts';
import { submitsOnEnter, touchScreen } from '@omac/cockpit/web/conversation/index.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph, type IconName } from '@omac/cockpit/web/icons.tsx';
import { WorkDots } from '@omac/cockpit/web/Loader.tsx';
import { ciStatus, duration, projectColor, taskSpec } from '@omac/cockpit/web/model.ts';
import { taskState, waitName } from '@omac/cockpit/web/taskState.ts';
import { useRoomNotes } from '@omac/cockpit/web/Machines.tsx';
import { PickLayers, PickMenu, type Pick, type PickLayer } from '@omac/cockpit/web/PickMenu.tsx';
import { type Chosen, type Option, type Options, shownChoices, startFields, useStartOptions } from './StartForm.tsx';
import { NO_ENV, projectEnvs, withEnvSwitch } from './startEnv.ts';
import { type HomeIssue, homeIssue, slashIssues, startInHome } from './homeIssue.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Job, Row, Task } from '@omac/cockpit/web/types.ts';
import { startEnded } from './startOutcome.ts';
import { select, selectItem, setDraft, setHomeEnv, ui } from '@omac/cockpit/web/ui.ts';
import { isOrchestrator } from '@omac/cockpit/web/orchestrators.ts';
import './Dashboard.css';

// The Dashboard's pieces: its home (what to work on: a task, the project's companion, a free session), the rows of its
// tasks by what they ask of you (dashboard.ts) and Next's issues. The page itself is DashboardPage.tsx (DashboardView).

const orchestrating = isOrchestrator;
const named = (value: string | undefined) => (value && value !== '-' ? value : '');

// A row: the agent's face in the project's colour and the project, the title over what it is at, then how long.
function DashRow({ task, group, picked, onPick }: { task: Task; group: ThreadGroupId; picked: boolean; onPick: (task: Task) => void }) {
  const spec = taskSpec(task, false);
  const moves = useSelector(ui, (store) => store.moves);
  // What a waiting row says it waits for, in a tag of its colour (taskState, as its card's pill): a question, a plan, a PR to merge.
  const state = taskState(task, { moves });
  const ci = ciStatus(task);
  const title = orchestrating(task) ? task.project : named(task.title) || task.branch;
  const sub = orchestrating(task)
    ? t('card.orchestrator')
    : task.asks ? `« ${task.asks} »` : [task.pr ? `PR #${task.pr}` : '', ci?.text ?? '', task.pr ? '' : spec.agent].filter(Boolean).join(' · ');
  const tag = group === 'waiting' && state.waitsOnYou ? { word: waitName(state.kind), tone: state.tone } : null;
  return (
    <button className={`dash-row${picked ? ' picked' : ''}`} data-id={task.path} data-group={group} aria-current={picked ? 'true' : undefined} onClick={() => onPick(task)}>
      <span className="dash-who">
        <BotAvatar name={task.project} state={THREAD_FACES[group]} color={projectColor(task.project)} size={14} />
        <span className="dash-project">{task.project}</span>
      </span>
      <span className="dash-what">
        <span className="dash-name">{title}</span>
        {sub ? <span className="dash-sub">{sub}</span> : null}
      </span>
      <span className="dash-when">
        {tag ? <span className={`dash-tag ${tag.tone}`}>{tag.word}</span> : null}
        {duration(task.since)}
      </span>
    </button>
  );
}

// The tasks of one group, each a row; nothing when it has none.
export function DashRows({ tasks, group, picked, onPick }: { tasks: Task[]; group: ThreadGroupId; picked: string; onPick: (task: Task) => void }) {
  if (!tasks.length) return null;
  return <div className="dash-section" data-group={group}>{tasks.map((task) => <DashRow key={task.path} task={task} group={group} picked={picked === task.path} onPick={onPick} />)}</div>;
}

// Where the home's text goes: a new task (an issue, then its start), the project's orchestrator, or a free session
// (#1236), an agent on the prompt alone in a worktree of its own, with no issue and no delivery of its own, on a metier
// or none.
export type HomeTarget = 'task' | 'orchestrator' | 'free';

export type HomeProps = {
  text: string;
  onText: (text: string) => void;
  projects: { root: string; project: string }[];
  root: string;
  onRoot: (root: string) => void;
  options: Options | null;
  chosen: Chosen;
  onChoose: (key: keyof Chosen, value: string) => void;
  target?: HomeTarget;
  targets?: HomeTarget[];
  onTarget?: (target: HomeTarget) => void;
  onEnvSwitch?: (on: boolean) => void;
  metier?: string;
  onMetier?: (metier: string) => void;
  busy: boolean;
  error?: string;
  onSend: () => void;
  onAttach?: (files: File[], at: number) => void;
  files?: ReactNode;
  compact?: boolean;
  linked?: { number: string; title: string };
  onUnlink?: () => void;
  onOpenLinked?: () => void;
  slash?: Row[] | null;
  onLinkIssue?: (issue: Row) => void;
  children?: ReactNode;
};

// What a mode, an effort and a model read as in their buttons (the server's hint under each in the menu).
const MODE_WORDS: Record<string, () => string> = {
  'plan-code': () => t('dashboard.mode_plan_code'),
  plan: () => t('dashboard.mode_plan'),
  code: () => t('dashboard.mode_code'),
  prompt: () => t('dashboard.mode_prompt'),
};
const EFFORT_WORDS: Record<string, () => string> = {
  default: () => t('dashboard.effort_default'),
  low: () => t('dashboard.effort_low'),
  medium: () => t('dashboard.effort_medium'),
  high: () => t('dashboard.effort_high'),
  xhigh: () => t('dashboard.effort_xhigh'),
  max: () => t('dashboard.effort_max'),
};
const picks = (list: Option[], word: (option: Option) => string, hint = true): Pick[] =>
  list.map((option) => ({ value: option.name, label: word(option), hint: hint && option.hint && option.hint !== word(option) ? option.hint : undefined }));

// What to work on: the task in words, then at the foot of its box what runs it, behind one button whose menu lists each
// setting (where it goes, the agent, its mode, model and effort) and opens its choices, then a paperclip and Start;
// under the box, on a tray it rests on, where it runs (the project, its environment, the branch it starts from, the machine). A setting is listed only when
// there is a choice. The first line becomes the issue's title. A project with an environment has its switch beside the autopilot's
// (#1145): on, it comes up in the background as the agent starts (`chosen.env` one of the project's); off, None.
export function HomeComposer({ text, onText, projects, root, onRoot, options, chosen, onChoose, target = 'task', targets = ['task', 'orchestrator'], onTarget, onEnvSwitch, metier = '', onMetier, busy, error, onSend, onAttach, files, compact = false, linked, onUnlink, onOpenLinked, slash = null, onLinkIssue, children }: HomeProps) {
  const orchestrating = target === 'orchestrator';
  const free = target === 'free';
  const modes = free ? [] : options?.mode[chosen.agent] ?? [];
  const ready = (linked ? !!options : !!text.trim() && (orchestrating || !!options)) && !busy;
  const ownEnvs = orchestrating ? [] : projectEnvs(options?.env ?? []);
  const envOn = chosen.env !== NO_ENV;
  const shown = options && !orchestrating && !free ? shownChoices(options, chosen) : null;
  const targetWords: Record<HomeTarget, string> = { task: t('dashboard.target_task'), orchestrator: t('dashboard.target_orchestrator'), free: t('free.target') };
  const modeWord = (name: string) => MODE_WORDS[name]?.() ?? name;
  const modelWord = (option: Option) => (option.name === 'default' ? t('dashboard.model_default') : option.hint || option.name);
  const roomNoteOf = useRoomNotes();
  const settings: PickLayer[] = [
    ...(onTarget && targets.length > 1 ? [{ key: 'target', label: t('dashboard.target'), icon: (orchestrating ? 'agents' : free ? 'mode' : 'issue') as IconName, value: target,
      picks: targets.map((value) => ({ value, label: targetWords[value] })), onPick: (value: string) => onTarget(value as HomeTarget) }] : []),
    ...(free && onMetier && options?.metier.length ? [{ key: 'metier', label: t('free.metier'), icon: 'agents' as IconName, value: metier,
      picks: [{ value: '', label: t('free.metier_none') }, ...picks(options.metier, (option) => option.name)], onPick: onMetier }] : []),
    ...(!orchestrating && options && options.agent.length > 1 ? [{ key: 'agent', label: t('dashboard.agent'), icon: 'agents' as IconName, value: chosen.agent, picks: picks(options.agent, (option) => option.name), onPick: (agent: string) => onChoose('agent', agent) }] : []),
    ...(!orchestrating && modes.length > 1 ? [{ key: 'mode', label: t('dashboard.mode'), icon: 'mode' as IconName, value: chosen.mode, picks: picks(modes, (option) => modeWord(option.name)), onPick: (mode: string) => onChoose('mode', mode) }] : []),
    ...(shown?.model ? [{ key: 'model', label: t('dashboard.model'), icon: 'model' as IconName, value: chosen.model, picks: picks(options?.model ?? [], modelWord), onPick: (model: string) => onChoose('model', model) }] : []),
    ...(shown?.effort ? [{ key: 'effort', label: t('dashboard.effort'), icon: 'effort' as IconName, value: chosen.effort, picks: picks(options?.effort ?? [], (option) => EFFORT_WORDS[option.name]?.() ?? option.name, false), onPick: (effort: string) => onChoose('effort', effort) }] : []),
  ];
  // The button says what matters: where it goes when it is the orchestrator, else the mode, then a model or an effort
  // other than the default.
  const model = options?.model.find((option) => option.name === chosen.model);
  const summary = orchestrating
    ? t('dashboard.target_orchestrator')
    : free
    ? [t('free.target'), metier, chosen.agent].filter(Boolean).join(' · ')
    : [modes.length ? modeWord(chosen.mode) : chosen.agent, shown?.model && model && model.name !== 'default' ? modelWord(model) : '', shown?.effort && chosen.effort !== 'default' ? EFFORT_WORDS[chosen.effort]?.() ?? chosen.effort : '']
        .filter(Boolean)
        .join(' · ');
  // The field grows a line at a time with its text, up to its CSS max-height where it scrolls, and shrinks back once sent.
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [slashAt, setSlashAt] = useState(0);
  const slashing = !linked && !!onLinkIssue && !!slash;
  const slashPick = slashing && slash.length ? slash[Math.min(slashAt, slash.length - 1)] : null;
  useEffect(() => setSlashAt(0), [text]);
  const linkIssue = (issue: Row) => {
    onText('');
    onLinkIssue?.(issue);
  };
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  }, [text]);
  return (
    <div className={`dash-home${compact ? ' compact' : ''}`}>
      <h1 className="dash-title">{t('dashboard.title')}</h1>
      <div className="dash-ask">
        {linked ? (
          // Next's issue in place of the text: its number and title (clicked, the issue opens to be edited), × to take it out.
          <div className="dash-issue">
            <button type="button" className="dash-issue-badge" title={t('dashboard.open_issue', { title: linked.title })} onClick={onOpenLinked}>
              <span className="num">#{linked.number}</span>
              <span className="dash-issue-title">{badgeTitle(linked.title)}</span>
            </button>
            {onUnlink ? <button type="button" className="dash-unlink" title={t('dashboard.unlink')} aria-label={t('dashboard.unlink')} onClick={onUnlink}>×</button> : null}
          </div>
        ) : null}
        <textarea
          hidden={!!linked}
          id="dash-draft"
          ref={field}
          rows={2}
          value={text}
          placeholder={t('dashboard.placeholder')}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (slashing && slash.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              setSlashAt((at) => (Math.min(at, slash.length - 1) + (event.key === 'ArrowDown' ? 1 : slash.length - 1)) % slash.length);
              return;
            }
            if (slashing && event.key === 'Escape') {
              event.preventDefault();
              onText('');
              return;
            }
            if (!submitsOnEnter({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing }, touchScreen())) return;
            event.preventDefault();
            if (slashPick) linkIssue(slashPick);
            else if (ready && !slashing) onSend();
          }}
        />
        {slashing ? (
          // A "/" opens the project's backlog under the text: a pick puts that issue in the box, as Next's cards do (#1288).
          <div className="dash-slash" role="listbox" aria-label={t('dashboard.slash_title')}>
            {slash.length ? (
              slash.map((issue) => (
                <button
                  type="button"
                  role="option"
                  key={issue.number}
                  aria-selected={issue === slashPick}
                  className="dash-slash-row"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => linkIssue(issue)}
                >
                  <span className="num">#{issue.number}</span>
                  <span className="dash-slash-title">{issue.title}</span>
                  {issue.next ? <span className="dash-slash-tag">{t('dashboard.follow')}</span> : null}
                </button>
              ))
            ) : (
              <p className="dash-slash-none">{t('dashboard.slash_none')}</p>
            )}
          </div>
        ) : null}
        {linked ? null : files}
        <div className="dash-ask-foot">
          {settings.length ? <PickLayers label={t('dashboard.settings')} icon="mode" summary={summary} layers={settings} /> : null}
          {shown?.auto ? <AutopilotSwitch compact on={chosen.auto === 'on'} change={(on) => onChoose('auto', on ? 'on' : 'off')} /> : null}
          {onEnvSwitch && ownEnvs.length ? <EnvSwitch on={envOn} change={onEnvSwitch} /> : null}
          {onAttach && !linked ? (
            <>
              <Button type="button" className="dash-attach" title={t('compose.attach_title')} aria-label={t('compose.attach_title')} onClick={() => picker.current?.click()}>
                <Glyph name="attach" />
              </Button>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = '';
                  if (files.length) onAttach(files, field.current?.selectionStart ?? text.length);
                }}
              />
            </>
          ) : null}
          <Button tone="primary" className="dash-send" disabled={!ready} aria-busy={busy || undefined} aria-label={t('dashboard.start')} title={orchestrating ? t('dashboard.send_title') : free ? t('free.start_title') : t('dashboard.start_title')} onClick={onSend}>
            {busy ? <WorkDots /> : <Glyph name="send" />}
          </Button>
        </div>
      </div>
      {error ? <div className="compose-state bad dash-start-error" role="alert">{error}</div> : null}
      <div className="dash-where">
        {projects.length > 1 ? (
          <PickMenu label={t('dashboard.project')} icon="folder" value={root} picks={projects.map((known) => ({ value: known.root, label: known.project }))} onPick={onRoot} />
        ) : null}
        {envOn && ownEnvs.length > 1 ? (
          <PickMenu
            label={t('dashboard.environment')} icon="env" value={chosen.env}
            picks={ownEnvs.map((env) => ({ value: env.name, label: env.name }))}
            onPick={(env) => onChoose('env', env)}
          />
        ) : null}
        {!orchestrating && !free && options && options.base.length > 1 ? (
          <PickMenu label={t('dashboard.base')} icon="branch" value={chosen.base} picks={picks(options.base, (option) => option.name)} onPick={(base) => onChoose('base', base)} />
        ) : null}
        {!orchestrating && !free && options && options.machine.length > 1 ? (
          <PickMenu
            label={t('proof.start.machine')} icon="machine" value={chosen.machine}
            picks={picks(options.machine, (option) => [option.name === 'vps' ? t('proof.start.machine_vps') : option.name, roomNoteOf(option.name)].filter(Boolean).join(' · '))}
            onPick={(machine) => onChoose('machine', machine)}
          />
        ) : null}
      </div>
      {children}
    </div>
  );
}

const HOME_DRAFT = 'dashboard';

const NO_ATTACHED: AttachedFile[] = [];

// The home wired to the cockpit: its text survives a trip to another view; Start creates the issue in the chosen
// project, then starts it as the issue's own Launch would, with the project's defaults and the agent and mode picked here.
// `onStarted` once its task is started or its text sent.
export function DashboardHome({ compact = false, onStarted }: { compact?: boolean; onStarted?: () => void }) {
  // The projects come from every list the state serves (composeProjects): a new one shows as soon as one lists it.
  useSelector(domains, (state) => [state.backlog, state.tasks, state.reviews, state.github].flat().map((row) => row.root).join('\n'));
  useSelector(compose, (state) => state.last);
  const creating = useSelector(compose, (state) => state.creating);
  const attached = useSelector(ui, (state) => state.attached[HOME_DRAFT] ?? NO_ATTACHED);
  const text = useSelector(ui, (state) => state.drafts[HOME_DRAFT] ?? '');
  // The issue put in the home (from Next, its panel, a proposal…) holds until it is started, unlinked, or another project
  // chosen; its own start options come with it (its last choices, its branch). One of a repo no project lists brings it in.
  const picked = useSelector(homeIssue, (state) => state.issue);
  const projectRows = useSelector(domains, (state) => state.projects);
  const home = homeChoice(composeProjects(), compose.get().last, picked, projectRows);
  const projects = home.projects;
  const root = projects.length ? home.root : '';
  const { issue } = home;
  const backlog = useSelector(domains, (state) => state.backlog);
  const slash = useMemo(() => (issue ? null : slashIssues(backlog, root, text)), [issue, backlog, root, text]);
  const linkIssue = (row: Row) => {
    const linked: HomeIssue = { root, number: String(row.number), title: row.title || `#${row.number}` };
    homeIssue.set({ issue: linked });
    globalThis.requestAnimationFrame?.(() => document.querySelector<HTMLElement>('.dash-home .dash-send')?.focus());
  };
  const { options, chosen: offered, setChosen, changeAgent } = useStartOptions(root, issue?.number ?? '');
  const envSwitch = useSelector(ui, (state) => state.homeEnv[root]);
  const chosen = options ? withEnvSwitch(offered, options.env, envSwitch) : offered;
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');
  const tasks = useSelector(domains, (state) => state.tasks);
  const orchestrator = projectOrchestrator(tasks, root);
  const [picksTarget, setTarget] = useState<HomeTarget>('task');
  const [metier, setMetier] = useState('');
  const targets: HomeTarget[] = issue ? ['task'] : orchestrator ? ['task', 'orchestrator', 'free'] : ['task', 'free'];
  const target = targets.includes(picksTarget) ? picksTarget : 'task';
  const orchestrating = target === 'orchestrator' && !!orchestrator;
  useEffect(() => setTarget('task'), [root]);
  useEffect(() => setMetier(''), [root]);
  useEffect(() => setStartError(''), [root]);
  useEffect(() => {
    if (picked?.pick) {
      if (!home.outside) pickComposeRoot(picked.root);
      homeIssue.set({ issue: { ...picked, pick: false } });
    } else if (picked && picked.root !== root) homeIssue.set({ issue: null });
  }, [picked, root]);
  const pickRoot = (next: string) => {
    if (picked && next !== picked.root) homeIssue.set({ issue: null });
    pickComposeRoot(next);
  };
  const unlink = () => homeIssue.set({ issue: null });
  if (!projects.length) {
    return (
      <div className={`dash-home${compact ? ' compact' : ''}`}>
        <h1 className="dash-title">{t('dashboard.title')}</h1>
        <p className="dash-hint">{t('compose.no_project_yet')}</p>
      </div>
    );
  }
  const startFieldsOn = (number: string, offeredOptions: Options) => {
    const fields = startFields(root, number, offeredOptions, chosen);
    if (chosen.machine) fields.push(chosen.machine);
    return fields;
  };
  // A start counts once its job has ended well: a failed one leaves the home as it was, with why (#1300).
  const startJob = async (verb: string, args: string[]) => {
    let job: Job | null = null;
    const accepted = await act(verb, args, undefined, { refused: setStartError, queued: (queued) => (job = queued) });
    if (accepted === null) return false;
    if (!job) return true;
    const outcome = await startEnded((job as Job).id, t('api.failed'));
    if (!outcome.started) setStartError(outcome.reason);
    return outcome.started;
  };
  const send = async () => {
    setStartError('');
    if (orchestrating && orchestrator) {
      if (!text.trim() || starting) return;
      setStarting(true);
      const sent = await sendWithAttached(HOME_DRAFT, text, (message) => sendChat(orchestrator, message));
      setStarting(false);
      if (!sent) return;
      setDraft(HOME_DRAFT, '');
      onStarted?.();
      select(orchestrator.path);
      return;
    }
    if (target === 'free') {
      // A free session starts on the prompt alone: no issue, nothing delivered for it (#1236).
      if (!options || !text.trim() || starting) return;
      setStarting(true);
      const started = await sendWithAttached(HOME_DRAFT, text, (message) => startJob('free-start', [root, message, chosen.agent || '-', chosen.env || '-', metier || '-']));
      setStarting(false);
      if (!started) return;
      setDraft(HOME_DRAFT, '');
      onStarted?.();
      return;
    }
    if (issue) {
      // The issue in the home starts as it is, with what the home sets.
      if (!options || starting) return;
      setStarting(true);
      const started = await startJob('start', startFieldsOn(issue.number, options));
      setStarting(false);
      if (!started) return;
      unlink();
      onStarted?.();
      return;
    }
    if (!options || !text.trim() || creating || starting) return;
    const kept = draftOf(compose.get().drafts, root);
    setStarting(true);
    let unstarted: HomeIssue | null = null;
    const created = await sendWithAttached(HOME_DRAFT, text, (message) => {
      const ready = parseDraft(message);
      updateDraft(root, { title: ready.title, body: ready.body });
      return createIssue(true, async (number) => {
        if (!(await startJob('start', startFieldsOn(number, options)))) unstarted = { root, number, title: ready.title || `#${number}` };
      }, root);
    });
    setStarting(false);
    // The issue composer's own draft for this project comes back as it was.
    if (kept.title || kept.body) updateDraft(root, { title: kept.title, body: kept.body, error: '' });
    else discardDraft(root);
    if (!created) return;
    setDraft(HOME_DRAFT, '');
    // The issue now holds the words: it stays in the home, started again as it is.
    if (unstarted) {
      homeIssue.set({ issue: unstarted });
      return;
    }
    onStarted?.();
  };
  const composer = (
    <HomeComposer
      compact={compact}
      text={text}
      onText={(value) => setDraft(HOME_DRAFT, value)}
      projects={projects}
      root={root}
      onRoot={pickRoot}
      options={options}
      chosen={chosen}
      onChoose={(key, value) => (key === 'agent' ? changeAgent(value) : setChosen((now) => ({ ...now, [key]: value })))}
      target={target}
      targets={targets}
      onTarget={setTarget}
      onEnvSwitch={(on) => setHomeEnv(root, on)}
      metier={metier}
      onMetier={setMetier}
      linked={issue ?? undefined}
      onUnlink={unlink}
      onOpenLinked={() => issue && selectItem('issue', `${issue.root}#${issue.number}`)}
      slash={slash}
      onLinkIssue={linkIssue}
      busy={creating || starting}
      error={startError}
      onSend={() => void send()}
      onAttach={(files) => void attachFiles(HOME_DRAFT, files, (file) => uploadIssueFile(root, file))}
      files={<AttachedFiles files={attached} onRemove={(id) => removeAttached(HOME_DRAFT, id)} />}
    />
  );
  return composer;
}

const BADGE_MOST = 60;
const badgeTitle = (title: string) => (title.length > BADGE_MOST ? `${title.slice(0, BADGE_MOST).trimEnd()}…` : title);

// A card of Next picked: its issue in the home, which then sets how it starts.
export const pickIntoHome = (issue: Row) => startInHome(issue);
