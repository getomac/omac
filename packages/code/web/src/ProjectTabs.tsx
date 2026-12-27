// The tabs of a project's home page past its chat (#1757, docs/mockups/cockpit-redesign.html): no card around them, the
// tab is the title and one line of tools sits on top; then one row per item on the pane, hairlines between them, their
// actions at the end. Artifacts are thumbnails (a click opens the viewer in place), repos and routines rows; a
// routine runs from its row (▶) and opens under it like a FAQ, its head line kept in place. Pure: ProjectHome gives the
// data and the actions.

import { type ReactNode, createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { type Artifact, type ArtifactKind, KIND_LABELS, chooseArtifact, useArtifactChoice } from '@omac/cockpit/web/Artifacts.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { EmptyState } from '@omac/cockpit/web/EmptyState.tsx';
import { language, t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph, type IconName } from '@omac/cockpit/web/icons.tsx';
import { SearchField, Toggle } from '@omac/cockpit/web/Lines.tsx';
import { RoutineForm, RoutineState, type RoutineHandlers, type RoutineProject, type RoutineSecrets } from '@omac/cockpit/web/Routines.tsx';
import { TemplatePicker } from '@omac/cockpit/web/RoutineChain.tsx';
import {
  type Routine, type RoutineDraft, draftOf, lastRunLabel, routineCadence, routineMark, routineNext, routineRunning, routineSummary, shortMoment, templateDraft,
} from '@omac/cockpit/web/routines.ts';
import { ServiceLogo } from '@omac/cockpit/web/ServiceLogo.tsx';
import { ArtifactsTab, artifactEntries, entryShown } from './ContextTabs.tsx';
import type { HomeArtifacts, HomeRepo } from './ProjectHome.tsx';
import { ARTIFACT_KIND_ORDER, filterArtifacts } from './projectArtifacts.ts';
import { EnvPanel } from './Projects.tsx';
import { EnvironmentProofPanel } from './EnvironmentProof.tsx';
import { ProjectEnvironmentPanel } from './ProjectEnvironment.tsx';
import { openWorkflows, useStartable } from './Workflows.tsx';
import './ProjectTabs.css';

const HOUR = 3600;

// The tab's one line of tools.
export function TabTools({ children }: { children: ReactNode }) {
  return <div className="pt-bar">{children}</div>;
}

// A switch between a tab's few views, their count beside each (« Tous 24 », « Pages 9 »).
export function TabSeg<T extends string>({ value, options, label, onChange }: { value: T; options: { value: T; label: string; count?: number }[]; label: string; onChange: (value: T) => void }) {
  return (
    <div className="seg pt-seg" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" aria-checked={option.value === value} className={option.value === value ? 'on' : undefined} onClick={() => onChange(option.value)}>
          {option.label}{option.count !== undefined ? <small>{option.count}</small> : null}
        </button>
      ))}
    </div>
  );
}

// What a page offers to do: in the page's bar when it has a place for it (SLOT, ProjectHome.tsx), else at the end of its tools.
export const PageSlot = createContext<HTMLElement | null>(null);
export function PageActions({ children }: { children: ReactNode }) {
  const slot = useContext(PageSlot);
  return slot ? createPortal(children, slot) : <><span className="pt-fill" />{children}</>;
}

// A row's ⋯: its menu, closed by the next click anywhere or Escape.
export type MenuItem = { label: string; icon: IconName; run: () => void; danger?: boolean };
export function RowMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && close();
    window.addEventListener('click', close);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', escape);
    };
  }, [open]);
  if (!items.length) return <span className="pt-more" aria-hidden="true" />;
  return (
    <span className={`pt-more-wrap${open ? ' open' : ''}`}>
      <button type="button" className="pt-more" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen(!open); }}>
        <Glyph name="more" />
      </button>
      {open ? (
        <div className="more-menu pt-menu" role="menu" onClick={(event) => event.stopPropagation()}>
          {items.map((item) => (
            <button key={item.label} type="button" role="menuitem" className={item.danger ? 'danger' : undefined} onClick={() => { setOpen(false); item.run(); }}>
              <Glyph name={item.icon} />{item.label}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

// ── Artifacts ────────────────────────────────────────────────────────────────

const authorText = (author: string) => author || t('home.artifacts.companion');
// What a thumbnail draws of its kind, in 220 × 138: bars and blocks, [x, y, width, height, what they are, corner].
type Block = [number, number, number, number, 'line' | 'soft' | 'strong' | 'accent' | 'card' | 'deep' | 'panel', number?];
const THUMBS: Record<ArtifactKind, Block[]> = {
  html: [[24, 22, 92, 9, 'strong'], [24, 40, 150, 5, 'line'], [24, 51, 128, 5, 'line'], ...[24, 84, 144].flatMap((x, at): Block[] => [[x, 74, 52, 42, 'card', 4], [x + 8, 84, [20, 26, 16][at], 8, at ? 'strong' : 'accent']])],
  markdown: [[60, 14, 100, 130, 'card', 4], [74, 30, 48, 7, 'strong'], ...[72, 66, 40, 72, 58, 70, 30].map((width, at): Block => [74, [46, 56, 66, 84, 94, 104, 114][at], width, 4, 'line'])],
  csv: [[24, 24, 172, 14, 'card'], ...[56, 44, 62, 38, 50].flatMap((width, at): Block[] => [[24, 48 + at * 16, width, 5, 'soft'], [110, 48 + at * 16, 28, 5, 'line'], [168, 48 + at * 16, 28, 5, at === 3 ? 'accent' : 'line']])],
  image: [[24, 20, 172, 100, 'deep', 5], [36, 20, 44, 100, 'panel', 0], [44, 32, 26, 5, 'strong'], [44, 46, 28, 4, 'line'], [44, 56, 22, 4, 'line'], [92, 34, 60, 5, 'strong'], [92, 50, 88, 30, 'card', 3]],
  demo: [[24, 22, 40, 12, 'accent', 6], [70, 22, 34, 12, 'card', 6], [24, 46, 80, 70, 'card', 5], [116, 46, 80, 70, 'card', 5], [34, 58, 44, 6, 'strong'], [34, 72, 58, 4, 'line'], [34, 82, 50, 4, 'line'], [126, 58, 34, 6, 'strong'], [126, 72, 24, 34, 'line', 3], [156, 72, 30, 34, 'line', 3]],
  file: [[70, 22, 80, 94, 'card', 5], [84, 40, 40, 6, 'strong'], [84, 56, 52, 4, 'line'], [84, 66, 44, 4, 'line']],
};
const Thumb = ({ kind }: { kind: ArtifactKind }) => (
  <svg viewBox="0 0 220 138" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    {(THUMBS[kind] ?? THUMBS.file).map(([x, y, width, height, what, corner = 2], at) => <rect key={at} className={`home-art-${what}`} x={x} y={y} width={width} height={height} rx={corner} />)}
  </svg>
);
const KIND_ICONS: Record<ArtifactKind, IconName> = { html: 'layout', markdown: 'document', csv: 'table', image: 'image', demo: 'artifacts', file: 'page' };

// When an artifact last changed, short: « il y a 2 h » within six hours, then « ce matin », « hier », « lun. », « 28 nov. ».
export function changedText(at: number, now: number): string {
  const ago = now - at;
  if (ago < HOUR) return t('deck.ago.min', { n: String(Math.max(1, Math.round(ago / 60))) });
  if (ago < 6 * HOUR) return t('deck.ago.h', { n: String(Math.round(ago / HOUR)) });
  return shortMoment(at, now, language());
}

// One artifact: a thumbnail of its kind, its name, and (DETAIL) its kind, version, maker and age, or its version and maker.
export function ArtifactThumb({ artifact, author, now, detail = false, onOpen }: { artifact: Artifact; author: string; now?: number; detail?: boolean; onOpen: () => void }) {
  const version = `v${artifact.versions.length || 1}`;
  const meta = detail ? [KIND_LABELS[artifact.kind](), version, authorText(author).toLowerCase(), changedText(artifact.updated, now ?? artifact.updated)] : [version, authorText(author)];
  return (
    <button type="button" className="home-art" title={artifact.name} onClick={onOpen}>
      <span className="home-art-th"><Thumb kind={artifact.kind} /></span>
      <b>{artifact.name}</b>
      <small>{detail ? <Glyph name={KIND_ICONS[artifact.kind] ?? 'page'} /> : null}<span>{meta.join(' · ')}</span></small>
    </button>
  );
}

const KIND_PLURALS: Record<ArtifactKind, () => string> = {
  html: () => t('home.artifacts.kinds.html'), markdown: () => t('home.artifacts.kinds.markdown'), csv: () => t('home.artifacts.kinds.csv'),
  image: () => t('home.artifacts.kinds.image'), demo: () => t('home.artifacts.kinds.demo'), file: () => t('home.artifacts.kinds.file'),
};

// The Artifacts tab: a filter by name and the kinds with their counts, then every artifact as a thumbnail; one opened
// shows in the viewer (versions, download, copy into the folder, delete), « Artefacts / its name » leading back.
export function ArtifactsPage({ artifacts, root, now, opened, onOpen, onCopied }: {
  artifacts: HomeArtifacts; root: string; now: number; opened: Artifact | null; onOpen: (artifact: Artifact | null) => void; onCopied?: (artifact: Artifact, version: number) => void;
}) {
  const [text, setText] = useState('');
  const [kind, setKind] = useState<ArtifactKind | 'all'>('all');
  const { list, author, source, remover } = artifacts;
  const kinds = ARTIFACT_KIND_ORDER.filter((one) => list?.some((artifact) => artifact.kind === one));
  const shown = filterArtifacts(list ?? [], text, kind);
  const [choice] = useArtifactChoice();
  if (opened) {
    const kept = shown.length ? shown : [opened];
    return (
      <>
        <TabTools>
          <nav className="pt-crumb" aria-label={t('home.artifacts')}>
            <button type="button" onClick={() => onOpen(null)}>{t('home.artifacts')}</button>
            <span aria-hidden="true">/</span>
            <b>{entryShown(artifactEntries(kept, null), choice)?.name}</b>
          </nav>
        </TabTools>
        <div className="pt-viewer">
          <ArtifactsTab path={root} kept={kept} previews={null} full source={source} remover={remover} labelOf={(artifact) => `${authorText(author(artifact))} · ${changedText(artifact.updated, now)}`} onCopy={onCopied} />
        </div>
      </>
    );
  }
  return (
    <>
      <TabTools>
        {list?.length ? (
          <TabSeg label={t('home.artifacts.kind')} value={kind} onChange={setKind} options={[
            { value: 'all', label: t('home.artifacts.kind_all'), count: list.length },
            ...kinds.map((one) => ({ value: one, label: KIND_PLURALS[one](), count: list.filter((artifact) => artifact.kind === one).length })),
          ]} />
        ) : null}
        <SearchField value={text} placeholder={t('home.artifacts.filter_all')} onChange={setText} />
      </TabTools>
      {list === null ? <div className="pt-grid" aria-busy="true" aria-label={t('home.loading')}>{[0, 1, 2, 3].map((index) => <span key={index} className="pt-skel-art" />)}</div>
        : !list.length ? <EmptyState icon="page" text={`${t('home.artifacts.none')}. ${t('home.artifacts.none_hint')}`} />
        : !shown.length ? <EmptyState icon="search" text={t('home.artifacts.no_match')} />
        : <div className="pt-grid">{shown.map((artifact) => <ArtifactThumb key={artifact.id} artifact={artifact} author={author(artifact)} now={now} detail onOpen={() => { chooseArtifact({ key: `kept:${artifact.id}` }); onOpen(artifact); }} />)}</div>}
    </>
  );
}

// ── Repos ────────────────────────────────────────────────────────────────────

// What the Repos tab can do beyond showing: add one (its form), open a repo's own settings, take one off the project.
export type RepoActions = { form?: (close: () => void) => ReactNode; onSettings?: (repo: HomeRepo) => void; onRemove?: (repo: HomeRepo) => void };

function RepoRow({ one, actions }: { one: HomeRepo; actions: RepoActions }) {
  const [open, setOpen] = useState<'' | 'env' | 'dev'>('');
  const { repo } = one;
  const workflows = useStartable(repo.path, !repo.missing).workflows;
  const toggle = (part: 'env' | 'dev') => setOpen(open === part ? '' : part);
  const menu: MenuItem[] = [
    ...(one.url ? [{ label: t('home.repo.dev_url'), icon: 'external' as const, run: () => window.open(one.url, '_blank', 'noreferrer') }] : []),
    ...(workflows.length ? [{ label: t('gha.open'), icon: 'workflow' as const, run: () => openWorkflows(repo.path) }] : []),
    ...(actions.onSettings && repo.label ? [{ label: t('repos.settings'), icon: 'settings' as const, run: () => actions.onSettings?.(one) }] : []),
    ...(actions.onRemove && repo.id && !repo.main ? [{ label: t('resources.remove'), icon: 'trash' as const, danger: true, run: () => actions.onRemove?.(one) }] : []),
  ];
  return (
    <div className={`pt-item${open ? ' open' : ''}`}>
      <div className={`pt-row tall${repo.missing ? ' missing' : ''}`}>
        <span className="pt-ic big"><ServiceLogo service="github" size={16} /></span>
        <span className="pt-two">
          <span className="pt-name">{repo.github || repo.label || repo.role}{repo.main ? <span className="pt-chip accent">{t('home.repo.main_chip')}</span> : null}</span>
          <small>{repo.missing ? t('home.repo.missing') : `dev/${repo.role}`}</small>
        </span>
        <span className="pt-meta">{one.base ? <><Glyph name="branch" />{one.base}</> : null}</span>
        <span className="pt-num">{`${tn('home.repo.tasks', one.tasks)} · ${tn('home.repo.prs', one.prs)}`}</span>
        <span className="pt-acts">
          {repo.missing ? null : (
            <>
              <Button tone="ghost" aria-expanded={open === 'env'} onClick={() => toggle('env')}><Glyph name="key" />{t('home.repo.env_short')}</Button>
              <Button tone="ghost" aria-expanded={open === 'dev'} onClick={() => toggle('dev')}><Glyph name="env" />{t('home.repo.dev')}</Button>
            </>
          )}
        </span>
        <RowMenu label={t('home.row.menu', { name: repo.role })} items={menu} />
      </div>
      {open === 'env' ? <div className="pt-panel"><EnvPanel project={{ path: repo.path }} /></div> : null}
      {open === 'dev' ? <div className="pt-panel"><EnvironmentProofPanel root={repo.path} /><ProjectEnvironmentPanel root={repo.path} /></div> : null}
    </div>
  );
}

export function ReposPage({ repos, actions }: { repos: HomeRepo[]; actions: RepoActions }) {
  const [adding, setAdding] = useState(false);
  const add = actions.form ? () => setAdding(true) : undefined;
  return (
    <>
      <TabTools>
        <span className="pt-note">{t('home.repos.note')}</span>
        {add && !adding ? <PageActions><Button onClick={add}><Glyph name="plus" />{t('home.repos.add')}</Button></PageActions> : null}
      </TabTools>
      {adding && actions.form ? <div className="pt-form">{actions.form(() => setAdding(false))}</div> : null}
      {repos.length ? <div className="pt-rows">{repos.map((one) => <RepoRow key={one.repo.path} one={one} actions={actions} />)}</div>
        : adding ? null : <EmptyState icon="branch" text={t('home.repos.none')} action={add ? <Button onClick={add}>{t('home.repos.add')}</Button> : undefined} />}
    </>
  );
}

// ── Routines ─────────────────────────────────────────────────────────────────

// What the Routines tab needs beyond the list: the projects a routine may belong to, the prompt files, the clock.
export type RoutinesInput = { routines: Routine[] | null; handlers: RoutineHandlers; projects: RoutineProject[]; files: string[]; secrets: RoutineSecrets; root: string; now: number };

function RoutineLine({ routine, now, open, launched, editing, onToggle, onRun, onEdit, form, handlers }: {
  routine: Routine; now: number; open: boolean; launched: number; editing: boolean; onToggle: () => void; onRun: () => void; onEdit: () => void; form: ReactNode; handlers: RoutineHandlers;
}) {
  const lang = language();
  const mark = routineMark(routine, now, lang, launched);
  const running = routineRunning(routine, now, launched);
  const last = routine.runs.find((run) => run.status === 'ok' || run.status === 'error');
  const menu: MenuItem[] = [
    { label: t('routines.edit'), icon: 'compose', run: onEdit },
    { label: t('routines.delete'), icon: 'trash', danger: true, run: () => { if (window.confirm(t('routines.delete_confirm', { name: routine.name }))) handlers.onDelete(routine); } },
  ];
  const what = routine.chain ? t('home.routines.chain') : routineSummary(routine);
  return (
    <div className={`pt-row rt${routine.active ? '' : ' off'}${open ? ' open' : ''}${running ? ' running' : ''}`} onClick={(event) => {
      if ((event.target as HTMLElement).closest('button, a, input, select, textarea, label, .pt-menu, form')) return;
      onToggle();
    }}>
      <Toggle on={routine.active} label={routine.active ? t('routines.pause') : t('routines.resume')} title={routine.active ? t('routines.pause') : t('routines.resume')} onChange={(active) => handlers.onPause(routine, active)} />
      <button type="button" className="pt-name" aria-expanded={open} onClick={onToggle}>{routine.name}</button>
      <span className="pt-meta">{routineCadence(routine.cron, lang)}</span>
      <span className="pt-num">{routineNext(routine, now, lang)}</span>
      <RoutineState tone={mark.tone === 'run' ? 'accent' : mark.tone}>{mark.label}</RoutineState>
      <span className="pt-end">
        <button type="button" className="pt-run" title={t('routines.run')} aria-label={t('routines.run')} disabled={running} onClick={onRun}><Glyph name="play" /></button>
        <RowMenu label={t('home.row.menu', { name: routine.name })} items={menu} />
      </span>
      <div className="pt-desc" aria-hidden={!open}>
        <div>
          {editing ? form : (
            <>
              {what ? <p>{what}</p> : null}
              <div className="pt-desc-acts">
                <Button disabled={running} tabIndex={open ? 0 : -1} onClick={onRun}><Glyph name="play" />{t('routines.run')}</Button>
                <Button tone="ghost" disabled={!last?.messageId} tabIndex={open ? 0 : -1} onClick={() => last?.messageId && handlers.onOpenMessage(last.messageId)}>
                  <Glyph name="history" />{t('home.routines.last')}{last ? <span className="pt-dim">· {lastRunLabel(last, now, lang)}</span> : null}
                </Button>
                <Button tone="ghost" tabIndex={open ? 0 : -1} onClick={onEdit}>{t('routines.edit')}</Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// The Routines tab: one line per routine, its switch, cadence, next run and last state; ▶ runs it at once.
// A click on the line opens it under itself (its description, Run now, Last run, Edit) and pushes the next ones down.
export function RoutinesPage({ input }: { input: RoutinesInput }) {
  const { routines, handlers, projects, files, secrets, root, now } = input;
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const [launched, setLaunched] = useState<Record<number, number>>({});
  const [editing, setEditing] = useState<{ id: number | 'new'; draft: RoutineDraft | null } | null>(null);
  const toggle = (id: number) => setOpen((now) => {
    const next = new Set(now);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const run = (routine: Routine) => {
    setLaunched((now) => ({ ...now, [routine.id]: Date.now() / 1000 }));
    handlers.onRun(routine);
  };
  const save = (draft: RoutineDraft) => {
    handlers.onSave(draft);
    setEditing(null);
  };
  const form = (draft: RoutineDraft, id: number | 'new') => (
    <RoutineForm draft={draft} projects={projects} files={files} secrets={secrets} onChange={(changed) => setEditing({ id, draft: changed })} onSave={() => save(draft)} onCancel={() => setEditing(null)} />
  );
  const adding = editing?.id === 'new' ? editing : null;
  return (
    <>
      <TabTools>
        <span className="pt-note">{t('home.routines.note')}</span>
        <PageActions><Button tone="primary" disabled={!!adding} onClick={() => setEditing({ id: 'new', draft: null })}><Glyph name="plus" />{t('home.routines.new')}</Button></PageActions>
      </TabTools>
      {adding ? (
        <div className="pt-form">
          {adding.draft ? form(adding.draft, 'new') : <TemplatePicker onPick={(template) => setEditing({ id: 'new', draft: templateDraft(template, root) })} onCancel={() => setEditing(null)} />}
        </div>
      ) : null}
      {routines === null ? <div className="pt-rows" aria-busy="true" aria-label={t('home.loading')}>{[0, 1, 2].map((index) => <span key={index} className="pt-skel-row" />)}</div>
        : routines.length ? (
          <div className="pt-rows">
            <div className="pt-row rt pt-heads" aria-hidden="true"><span /><span>{t('home.routines.col.name')}</span><span>{t('home.routines.col.cadence')}</span><span>{t('home.routines.col.next')}</span><span>{t('home.routines.col.last')}</span></div>
            {routines.map((routine) => {
              const mine = editing?.id === routine.id ? editing : null;
              return (
                <RoutineLine
                  key={routine.id} routine={routine} now={now} open={open.has(routine.id)} launched={launched[routine.id] ?? 0} handlers={handlers}
                  editing={!!mine?.draft} form={mine?.draft ? form(mine.draft, routine.id) : null}
                  onToggle={() => toggle(routine.id)} onRun={() => run(routine)}
                  onEdit={() => {
                    setOpen((now) => new Set(now).add(routine.id));
                    setEditing({ id: routine.id, draft: draftOf(routine) });
                  }}
                />
              );
            })}
          </div>
        ) : adding ? null : <EmptyState icon="later" text={t('home.routines.none')} action={<Button onClick={() => setEditing({ id: 'new', draft: null })}>{t('home.routines.add')}</Button>} />}
    </>
  );
}
