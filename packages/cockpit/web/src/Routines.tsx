import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { go } from './address.ts';
import { api, toast } from './api.ts';
import { Button } from './Button.tsx';
import { domains, useInShownWorkspace } from './data.ts';
import { language, t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { Toggle } from './Lines.tsx';
import { queryClient } from './query.ts';
import { AgentEditor, ChainFlow, ChainLine, ChainSheet, ChainTrace, OutputEditor, PromptFileText, PromptTexts, SourcesEditor, TemplatePicker, type ChainCard } from './RoutineChain.tsx';
import {
  type Routine, type RoutineDraft, type RoutineRun, type Schedule, type Template, WEEK, cronOf, dayName, draftOf, draftReady, lastResult, runSaid,
  routineGroups, routineSummary, scheduleOf, spokenDuration, spokenMoment, spokenSchedule, templateDraft,
} from './routines.ts';
import { SecretBindings, SecretMark, secretHandlers, useSecrets, type Secret, type SecretHandlers } from './Secrets.tsx';
import type { SourceProject } from './Sources.tsx';
import { Segmented } from './Segmented.tsx';
import { settings } from './settings.ts';
import { useSelector } from './store.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import './Routines.css';

export type RoutineHandlers = {
  onSave: (draft: RoutineDraft) => void;
  onPause: (routine: Routine, active: boolean) => void;
  onRun: (routine: Routine) => void;
  onDelete: (routine: Routine) => void;
  onOpenMessage: (messageId: number) => void;
};

// A project as the view needs it: its name, and the routines its bot holds from its metier (#1468), to tag them.
export type RoutineProject = { path: string; label: string; metier?: string; metierRoutines?: string[] };

const RESULT_LABELS = {
  running: () => t('routines.state.running'), waiting: () => t('routines.state.waiting'),
  ok: () => t('routines.state.ok'), error: () => t('routines.state.error'), never: () => t('routines.state.never'),
};
const RUN_LABELS = { ok: () => t('routines.run.ok'), error: () => t('routines.run.error'), running: () => t('routines.run.running'), waiting: () => t('routines.run.waiting') };
const RESULT_TONES = { running: 'accent', waiting: 'warn', ok: 'good', error: 'bad', never: 'dim' } as const;

// The models a routine may run on: the project's (empty), then those the cockpit proposes elsewhere.
const MODELS = ['opus', 'sonnet', 'haiku'];
const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

type Kind = Schedule['kind'] | 'advanced';

// The cadence a kind of the form starts from, at the time already chosen: once, tomorrow.
function scheduleFor(kind: Schedule['kind'], from: Schedule | null): Schedule {
  const time = { hour: from?.hour ?? 8, minute: from?.minute ?? 0 };
  if (kind === 'days') return { kind, ...time, days: from?.kind === 'days' ? from.days : [1] };
  if (kind === 'once') {
    const tomorrow = new Date(Date.now() + 86_400_000);
    return from?.kind === 'once' ? from : { kind, ...time, month: tomorrow.getMonth() + 1, day: tomorrow.getDate() };
  }
  return { kind, ...time };
}

function WhenField({ cron, onCron }: { cron: string; onCron: (cron: string) => void }) {
  const schedule = scheduleOf(cron);
  const [advanced, setAdvanced] = useState(schedule === null);
  const kind: Kind = advanced || !schedule ? 'advanced' : schedule.kind;
  const set = (next: Schedule) => onCron(cronOf(next));
  const pick = (picked: Kind) => {
    if (picked === 'advanced') return setAdvanced(true);
    setAdvanced(false);
    set(scheduleFor(picked, schedule));
  };
  const time = schedule ? `${String(schedule.hour).padStart(2, '0')}:${String(schedule.minute).padStart(2, '0')}` : '';
  const year = new Date().getFullYear();
  return (
    <div className="routine-when-field">
      <Segmented<Kind>
        label={t('routines.when')} value={kind} onChange={pick}
        options={[
          { value: 'daily', label: t('routines.when.daily') }, { value: 'weekdays', label: t('routines.when.weekdays') },
          { value: 'days', label: t('routines.when.days') }, { value: 'once', label: t('routines.when.once') }, { value: 'advanced', label: t('routines.when.advanced') },
        ]}
      />
      {kind === 'advanced' ? (
        <span className="routine-when-line">
          <input aria-label={t('routines.cron')} value={cron} spellCheck={false} onChange={(event) => onCron(event.target.value)} />
          <span className="hint">{t('routines.cron.hint')}</span>
        </span>
      ) : schedule ? (
        <span className="routine-when-line">
          {schedule.kind === 'days' ? (
            <span className="routine-days" role="group" aria-label={t('routines.when.days')}>
              {WEEK.map((day) => {
                const on = schedule.days.includes(day);
                const days = on ? schedule.days.filter((one) => one !== day) : [...schedule.days, day].sort((a, b) => a - b);
                return <button key={day} type="button" className={on ? 'on' : undefined} aria-pressed={on} title={dayName(day, language(), 'long')} disabled={on && days.length === 0} onClick={() => set({ ...schedule, days })}>{dayName(day, language(), 'narrow')}</button>;
              })}
            </span>
          ) : null}
          {schedule.kind === 'once' ? (
            <input
              type="date" aria-label={t('routines.when.date')}
              value={`${year}-${String(schedule.month).padStart(2, '0')}-${String(schedule.day).padStart(2, '0')}`}
              onChange={(event) => { const [, month, day] = event.target.value.split('-').map(Number); if (month && day) set({ ...schedule, month, day }); }}
            />
          ) : null}
          <input
            type="time" aria-label={t('routines.when.time')} value={time}
            onChange={(event) => { const [hour, minute] = event.target.value.split(':').map(Number); if (Number.isFinite(hour) && Number.isFinite(minute)) set({ ...schedule, hour, minute }); }}
          />
          <code className="hint">{cron}</code>
        </span>
      ) : null}
    </div>
  );
}

const CARD_TITLES: Record<ChainCard, () => string> = { sources: () => t('chain.sources'), agent: () => t('chain.agent'), output: () => t('chain.output') };

// A chain's cards in the form: each opens its settings in the side panel, bound to the draft.
function ChainFields({ draft, files, project, set }: { draft: RoutineDraft; files: string[]; project?: SourceProject; set: (patch: Partial<RoutineDraft>) => void }) {
  const [card, setCard] = useState<ChainCard | null>(null);
  return (
    <>
      <span>{t('chain.label')}</span>
      <div className="routine-chain-field">
        <ChainFlow shape={draft} project={project} now={Date.now() / 1000} onOpen={setCard} />
        <small className="hint">{t('chain.form_hint')}</small>
      </div>
      {card ? (
        <ChainSheet title={CARD_TITLES[card]()} onClose={() => setCard(null)} footer={<Button type="button" tone="primary" onClick={() => setCard(null)}>{t('chain.done')}</Button>}>
          {card === 'sources' ? <SourcesEditor sources={draft.sources ?? []} project={project} onChange={(sources) => set({ sources })} />
            : card === 'agent' ? <AgentEditor shape={draft} files={files} onChange={set} />
            : <OutputEditor handler={draft.handler} onChange={(handler) => set({ handler })} />}
        </ChainSheet>
      ) : null}
    </>
  );
}

// The vault's secrets a routine's form offers its script (#1878), and how it makes a new one.
export type RoutineSecrets = { secrets: Secret[]; handlers: SecretHandlers };
export const useRoutineSecrets = (): RoutineSecrets => ({ secrets: useSecrets().secrets, handlers: secretHandlers });

export function RoutineForm({ draft, projects, files, sources = [], secrets, onChange, onSave, onCancel }: { draft: RoutineDraft; projects: RoutineProject[]; files: string[]; sources?: SourceProject[]; secrets: RoutineSecrets; onChange: (draft: RoutineDraft) => void; onSave: () => void; onCancel: () => void }) {
  const set = (patch: Partial<RoutineDraft>) => onChange({ ...draft, ...patch });
  const models = draft.model && !MODELS.includes(draft.model) ? [...MODELS, draft.model] : MODELS;
  return (
    <form className="routine-form" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
      <label htmlFor="routine-name">{t('routines.name')}</label>
      <input id="routine-name" value={draft.name} onChange={(event) => set({ name: event.target.value })} />
      <label htmlFor="routine-project">{t('routines.project')}</label>
      <select id="routine-project" value={draft.root} onChange={(event) => set({ root: event.target.value })}>
        <option value="">-</option>
        {projects.map((project) => <option key={project.path} value={project.path}>{project.label}</option>)}
        {draft.root && !projects.some((project) => project.path === draft.root) ? <option value={draft.root}>{draft.root}</option> : null}
      </select>
      <span>{t('routines.when')}</span>
      <WhenField cron={draft.cron} onCron={(cron) => set({ cron })} />
      {draft.chain ? <ChainFields draft={draft} files={files} project={sources.find((one) => one.root === draft.root)} set={set} /> : <>
      <label htmlFor="routine-prompt">{t('routines.prompt')}</label>
      <div className="routine-prompt-field">
        <select id="routine-prompt" value={draft.promptFile} onChange={(event) => set({ promptFile: event.target.value })}>
          <option value="">{t('routines.prompt_text')}</option>
          {files.map((file) => <option key={file} value={file}>{file}</option>)}
        </select>
        {draft.promptFile === '' ? <textarea aria-label={t('routines.prompt')} rows={5} value={draft.prompt} onChange={(event) => set({ prompt: event.target.value })} /> : <PromptFileText file={draft.promptFile} />}
      </div>
      <label htmlFor="routine-model">{t('routines.model')}</label>
      <select id="routine-model" value={draft.model} onChange={(event) => set({ model: event.target.value })}>
        <option value="">{t('routines.model_default')}</option>
        {models.map((model) => <option key={model} value={model}>{capitalized(model)}</option>)}
      </select>
      <label htmlFor="routine-script">{t('routines.script')}</label>
      <div className="routine-script-field">
        <input id="routine-script" value={draft.script ?? ''} spellCheck={false} placeholder={t('routines.script_placeholder')} aria-describedby="routine-script-hint" onChange={(event) => set({ script: event.target.value })} />
        <small id="routine-script-hint" className="hint">{t('routines.script_hint')}</small>
      </div>
      {secrets && (draft.script ?? '').trim() ? <>
        <span>{t('routines.secrets')}</span>
        <SecretBindings
          bindings={draft.secrets ?? []} secrets={secrets.secrets} root={draft.root} projects={projects} handlers={secrets.handlers} stale={draft.secretsStale}
          onChange={(bindings) => set({ secrets: bindings })}
        />
      </> : null}
      </>}
      <span />
      <div className="routine-actions">
        <Button type="submit" tone="primary" disabled={!draftReady(draft)}>{t('routines.save')}</Button>
        <Button type="button" tone="ghost" onClick={onCancel}>{t('routines.cancel')}</Button>
      </div>
    </form>
  );
}

function RunCard({ run, now, onOpen }: { run: RoutineRun; now: number; onOpen: (messageId: number) => void }) {
  const line = run.status === 'error' ? run.reason || t('routines.run.error') : [spokenDuration(run.durationMs) || RUN_LABELS[run.status](), run.messageId ? t('routines.open_message') : ''].filter(Boolean).join(' · ');
  return (
    <button type="button" className={`routine-run ${run.status}`} disabled={!run.messageId} onClick={() => run.messageId && onOpen(run.messageId)} title={run.reason || runSaid(run, language()) || undefined}>
      <b>{spokenMoment(run.startedAt, now, language())}</b>
      <small>{line}</small>
    </button>
  );
}

// A chain's detail: its three cards and the state of its last pass, « Test the chain » (a run now and what each card
// received and gave), a click on a card opening its settings.
function ChainDetail({ routine, project, files, now, handlers }: { routine: Routine; project?: SourceProject; files: string[]; now: number; handlers: RoutineHandlers }) {
  const [sheet, setSheet] = useState<ChainCard | 'trace' | null>(null);
  const [draft, setDraft] = useState<RoutineDraft>(() => draftOf(routine));
  const open = (card: ChainCard | 'trace') => { setDraft(draftOf(routine)); setSheet(card); };
  const set = (patch: Partial<RoutineDraft>) => setDraft({ ...draft, ...patch });
  const save = () => { handlers.onSave(draft); setSheet(null); };
  return (
    <>
      <ChainFlow shape={draftOf(routine)} routine={routine} project={project} now={now} onOpen={open} />
      <div className="routine-actions routine-chain-actions">
        <Button tone="primary" disabled={lastResult(routine) === 'running'} onClick={() => { handlers.onRun(routine); open('trace'); }}>{t('chain.test')}</Button>
        <Button tone="ghost" disabled={!routine.lastPass} onClick={() => open('trace')}>{t('chain.last_pass')}</Button>
      </div>
      {sheet === 'trace' ? (
        <ChainSheet title={t('chain.trace.title', { name: routine.name })} onClose={() => setSheet(null)}><ChainTrace routine={routine} now={now} /></ChainSheet>
      ) : sheet ? (
        <ChainSheet title={CARD_TITLES[sheet]()} onClose={() => setSheet(null)} footer={<><Button tone="ghost" onClick={() => setSheet(null)}>{t('routines.cancel')}</Button><Button tone="primary" disabled={!draftReady(draft)} onClick={save}>{t('routines.save')}</Button></>}>
          {sheet === 'sources' ? <SourcesEditor sources={draft.sources ?? []} project={project} onChange={(sources) => set({ sources })} />
            : sheet === 'agent' ? <AgentEditor shape={draft} files={files} onChange={set} />
            : <OutputEditor handler={draft.handler} onChange={(handler) => set({ handler })} />}
        </ChainSheet>
      ) : null}
    </>
  );
}

export function RoutineDetail({ routine, project, files, now, handlers, secrets = [], onEdit }: { routine: Routine; project?: SourceProject; files: string[]; now: number; handlers: RoutineHandlers; secrets?: Secret[]; onEdit: () => void }) {
  const said = runSaid(routine.runs.find((run) => run.status !== 'running'), language());
  return (
    <div className="routine-detail">
      {routine.chain ? <ChainDetail routine={routine} project={project} files={files} now={now} handlers={handlers} /> : null}
      <h4>{t('routines.history')}</h4>
      {routine.runs.length ? (
        <div className="routine-runs">{routine.runs.slice(0, 5).map((run) => <RunCard key={run.id} run={run} now={now} onOpen={handlers.onOpenMessage} />)}</div>
      ) : <p className="none">{t('routines.no_runs')}</p>}
      {said ? <p className="routine-last-said"><b>{t('routines.last_said')}</b> {said}</p> : null}
      {routine.chain ? null : <>
        <h4>{t('routines.prompt')}</h4>
        {routine.promptFile ? <PromptFileText file={routine.promptFile} /> : <div className="routine-prompt">{routine.prompt}</div>}
        {routine.script ? <>
          <h4>{t('routines.script')}</h4>
          <div className="routine-prompt"><code>{routine.script}</code></div>
        </> : null}
        {routine.secrets?.length ? <>
          <h4>{t('routines.secrets')}</h4>
          {routine.secretsStale ? <p className="secret-warn" role="alert"><b>{t('secrets.stale')}</b> {t('secrets.stale_text')}</p> : null}
          <div className="routine-prompt routine-secrets-view">
            {routine.secrets.map((binding) => {
              const secret = secrets.find((one) => one.id === binding.credential);
              return <span key={binding.env}>{secret ? <SecretMark secret={secret} size={14} /> : null}{secret?.name ?? t('secrets.state.missing')} → <code>{binding.env}</code></span>;
            })}
          </div>
        </> : null}
      </>}
      <div className="routine-actions">
        {routine.chain ? null : <Button disabled={lastResult(routine) === 'running'} onClick={() => handlers.onRun(routine)}>{t('routines.run')}</Button>}
        <Button tone="ghost" onClick={onEdit}>{t('routines.edit')}</Button>
        <Button tone="danger" onClick={() => { if (window.confirm(t('routines.delete_confirm', { name: routine.name }))) handlers.onDelete(routine); }}>{t('routines.delete')}</Button>
      </div>
    </div>
  );
}

// How its last run went, or that one runs: a dot of its tone, then a word.
export type RoutineTone = 'accent' | 'good' | 'warn' | 'bad' | 'dim';
export const RoutineState = ({ tone, children }: { tone: RoutineTone; children: ReactNode }) => <span className={`routine-state ${tone}`}><span className={`dot ${tone}`} aria-hidden="true" />{children}</span>;

export function RoutineRow({ routine, metier, project, now, open, onToggle, handlers }: { routine: Routine; metier: string; project?: SourceProject; now: number; open: boolean; onToggle: () => void; handlers: RoutineHandlers }) {
  const result = lastResult(routine);
  return (
    <div className={`routine-row${open ? ' open' : ''}${routine.active ? '' : ' paused'}`}>
      <Toggle on={routine.active} label={routine.active ? t('routines.pause') : t('routines.resume')} title={routine.active ? t('routines.pause') : t('routines.resume')} onChange={(active) => handlers.onPause(routine, active)} />
      <button type="button" className="routine-line" aria-expanded={open} onClick={onToggle}>
        <span className="routine-name">
          <b>{routine.name}</b>
          <small>{routine.chain ? <ChainLine routine={routine} project={project} /> : routineSummary(routine)}{metier ? <span className="routine-tag">{t('routines.metier', { metier })}</span> : null}</small>
        </span>
        <span className="routine-when">{spokenSchedule(routine.cron, language())}</span>
        <span className="routine-next">{routine.active && routine.nextAt ? spokenMoment(routine.nextAt, now, language()) : routine.active ? '—' : t('routines.state.paused')}</span>
        <RoutineState tone={RESULT_TONES[result]}>{RESULT_LABELS[result]()}</RoutineState>
        <Glyph name="chevron" />
      </button>
    </div>
  );
}

// What is open under a line: nothing, a routine's detail, or the form editing it (or a new one, at the head of its project).
// A new routine first picks what it starts from (editing null).
type Opened = { id: number; editing: RoutineDraft | null } | { id: 'new'; root: string; editing: RoutineDraft | null } | null;

export function RoutinesView({ routines, projects, files, sources = [], secrets, handlers, now = Date.now() / 1000, loading = false }: { routines: Routine[]; projects: RoutineProject[]; files: string[]; sources?: SourceProject[]; secrets: RoutineSecrets; handlers: RoutineHandlers; now?: number; loading?: boolean }) {
  const [opened, setOpened] = useState<Opened>(null);
  const groups = routineGroups(routines, projects, now);
  const adding = opened?.id === 'new' ? opened : null;
  if (adding && !groups.some((group) => group.root === adding.root)) {
    groups.push({ root: adding.root, routines: [], past: [] });
    groups.sort((a, b) => (a.root === '' ? 1 : b.root === '' ? -1 : projects.findIndex((one) => one.path === a.root) - projects.findIndex((one) => one.path === b.root)));
  }
  const save = (draft: RoutineDraft) => { handlers.onSave(draft); setOpened(null); };
  const form = (draft: RoutineDraft, edit: (draft: RoutineDraft) => void) => (
    <RoutineForm draft={draft} projects={projects} files={files} sources={sources} secrets={secrets} onChange={edit} onSave={() => save(draft)} onCancel={() => setOpened(null)} />
  );
  const start = (root: string) => setOpened({ id: 'new', root, editing: null });
  const pick = (root: string, template: Template) => setOpened({ id: 'new', root, editing: templateDraft(template, root) });
  const row = (routine: Routine, project: RoutineProject | undefined) => {
    const open = opened?.id === routine.id;
    const metier = project?.metier && project.metierRoutines?.includes(routine.name) ? project.metier : '';
    const read = sources.find((one) => one.root === routine.root);
    return (
      <li key={routine.id}>
        <RoutineRow routine={routine} metier={metier} project={read} now={now} open={open} handlers={handlers} onToggle={() => setOpened(open ? null : { id: routine.id, editing: null })} />
        {open && opened.editing ? (
          <div className="routine-detail">{form(opened.editing, (editing) => setOpened({ id: routine.id, editing }))}</div>
        ) : open ? (
          <RoutineDetail routine={routine} project={read} files={files} now={now} handlers={handlers} secrets={secrets?.secrets} onEdit={() => setOpened({ id: routine.id, editing: draftOf(routine) })} />
        ) : null}
      </li>
    );
  };
  return (
    <div className="routines">
      <div className="routines-head">
        <p className="hint">{t('routines.note')}</p>
        <Button tone="primary" onClick={() => start(projects[0]?.path ?? '')}>{t('routines.new')}</Button>
      </div>
      {groups.length ? groups.map((group) => {
        const project = projects.find((one) => one.path === group.root);
        const count = group.routines.length + group.past.length;
        return (
          <section key={group.root} className="routine-group" aria-label={project?.label ?? t('routines.no_project')}>
            <h3>
              {project ? <ProjectIcon name={project.label} size={16} /> : null}
              {project?.label ?? t('routines.no_project')}
              <span>{tn('routines.count', count)}</span>
            </h3>
            <ul className="routine-list">
              {adding?.root === group.root ? (
                <li className="routine-detail">
                  {adding.editing ? form(adding.editing, (editing) => setOpened({ ...adding, editing })) : <TemplatePicker onPick={(template) => pick(group.root, template)} onCancel={() => setOpened(null)} />}
                </li>
              ) : null}
              {group.routines.map((routine) => row(routine, project))}
              {group.past.length ? (
                <li>
                  <details className="routine-past">
                    <summary>{t('routines.past', { n: group.past.length })}</summary>
                    <ul className="routine-list">{group.past.map((routine) => row(routine, project))}</ul>
                  </details>
                </li>
              ) : null}
            </ul>
          </section>
        );
      }) : loading ? (
        <div className="routine-skeleton" aria-busy="true" aria-label={t('routines.loading')}><i /><i /><i /></div>
      ) : (
        <div className="routine-empty">
          <b>{t('routines.none')}</b>
          <p className="hint">{t('routines.none_hint')}</p>
          <Button tone="primary" onClick={() => start(projects[0]?.path ?? '')}>{t('routines.new')}</Button>
        </div>
      )}
    </div>
  );
}

const refresh = () => queryClient.invalidateQueries({ queryKey: ['routines'] });

const call = async (route: string, body: object, done?: string) => {
  const answer = await api<{ ok: boolean; output?: string }>(route, body).catch((error) => ({ ok: false, output: String(error.message ?? error) }));
  // Said done once the routines are read again (#1690): the list shown is the one saved.
  await refresh();
  if (!answer.ok) toast(answer.output || t('routines.failed'), true);
  else if (done) toast(done);
};

// A routine saved, then the secrets of its script given (#1878): saving its form confirms its script as it shows it, so a
// script changed since they were given gets them again.
async function saveRoutine(draft: RoutineDraft) {
  const { secrets, secretsStale: _stale, ...routine } = draft;
  const answer = await api<{ ok: boolean; id?: number; output?: string }>('/api/routines', routine).catch((error) => ({ ok: false, id: undefined, output: String(error.message ?? error) }));
  const id = answer.id ?? draft.id;
  const given = (secrets ?? []).filter((binding) => binding.credential > 0);
  const secretsAnswer = answer.ok && id && !draft.chain && (given.length || draft.id) && (secrets !== undefined)
    ? await api<{ ok: boolean; output?: string }>('/api/routines/secrets', { id, secrets: (draft.script ?? '').trim() ? given : [] }).catch((error) => ({ ok: false, output: String(error.message ?? error) }))
    : { ok: true };
  await refresh();
  if (!answer.ok || !secretsAnswer.ok) toast((!answer.ok ? answer.output : secretsAnswer.output) || t('routines.failed'), true);
  else toast(t('routines.saved'));
}

// A run's message: in To read, or in the Agents' History once it was archived (#1560).
const openMessage = (messageId: number) => {
  const live = domains.get().inbox.some((message) => message.id === messageId);
  const mail = `messages:${messageId}`;
  go(live ? { view: 'messages', task: '', item: null, source: 'messages', mail } : { view: 'agents', task: '', item: null, tab: 'history', source: 'archived', mail });
};

export const routineHandlers: RoutineHandlers = {
  onSave: (draft) => void saveRoutine(draft),
  onPause: (routine, active) => void call('/api/routines/pause', { id: routine.id, active }),
  onRun: (routine) => void call('/api/routines/run', { id: routine.id }, t('routines.started')),
  onDelete: (routine) => void call('/api/routines/delete', { id: routine.id }),
  onOpenMessage: openMessage,
};

const metierOf = (field: unknown): { metier?: string; routines?: string[] } => {
  try {
    return field ? JSON.parse(String(field)) : {};
  } catch {
    return {};
  }
};

const NO_ROUTINES: Routine[] = [];
const NO_PROMPTS: Record<string, string> = {};

// The routines of the workspace shown (#1683), as the Agents view lists them.
export function RoutinesBody() {
  const projects = (useSelector(settings, (state) => state.projects) ?? []).map((project): RoutineProject => {
    const bot = metierOf(project.bot_routines);
    return { path: String(project.path), label: String(project.label), metier: bot.metier, metierRoutines: bot.routines };
  });
  const { data, isPending } = useQuery({
    queryKey: ['routines'],
    queryFn: () => api<{ ok: boolean; routines: Routine[]; files: string[]; prompts?: Record<string, string> }>('/api/routines'),
    refetchInterval: (query) => (query.state.data?.routines.some((routine) => routine.runs[0]?.status === 'running') ? 2000 : 10000),
  });
  const read = useQuery({ queryKey: ['sources'], queryFn: () => api<{ ok: boolean; projects: SourceProject[] }>('/api/sources') });
  const routines = useInShownWorkspace(data?.routines ?? NO_ROUTINES);
  const secrets = useRoutineSecrets();
  return (
    <PromptTexts.Provider value={data?.prompts ?? NO_PROMPTS}>
      <RoutinesView routines={routines} projects={projects} files={data?.files ?? []} sources={read.data?.projects ?? []} secrets={secrets} handlers={routineHandlers} loading={isPending} />
    </PromptTexts.Provider>
  );
}
