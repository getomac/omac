// omac — « My tasks » (#2109, docs/mockups/mes-taches.html): everything the user has to do, in every project of the workspace
// shown, the lines of omac's checklists and the tasks of their other tools (Asana), one list by date. The field writes a line
// of omac, in the project picked. HomeTasks is its part of the Home: what is late, today's and this week's. Both are pure;
// useMyTasks wires them to the state and to the Core's read.
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { api, toast } from '@omac/cockpit/web/api.ts';
import { domains, link, useInShownWorkspace } from '@omac/cockpit/web/data.ts';
import { useTick } from '@omac/cockpit/web/hooks.ts';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { LinesHead, LinesMore } from '@omac/cockpit/web/Lines.tsx';
import { type Service, ServiceLogo } from '@omac/cockpit/web/ServiceLogo.tsx';
import { Skeleton } from '@omac/cockpit/web/Skeleton.tsx';
import { createStore, useSelector } from '@omac/cockpit/web/store.ts';
import type { ChecklistLine } from '@omac/cockpit/web/types.ts';
import { leaveFor, openAccountsSettings, openProject } from '@omac/cockpit/web/ui.ts';
import { AddLine, type ChecklistData, Empty, Group, LineRow, LinesLoading, Mark, PlaceMenu, type PlacePick, type ProjectPick, Where, projectPicks, useGlide } from './Checklist.tsx';
import { checklistOps, clicks, documentAsked, readTasksAgain, toolOf, useTasksRead } from './checklist.ts';
import { withOlder } from './checklistLines.ts';
import { useLineTies } from './lineTies.ts';
import { type DueGroup, type ShownLine, type SourceState, allLines, countsOf, lineKey, placeKey, sectionsOf, withClicks } from './myTasks.ts';
import './MyTasks.css';

export type MyTasksData = Omit<ChecklistData, 'lines' | 'projects'> & {
  lines: ShownLine[] | null; projects: ProjectPick[];
  // How each other tool could be read; null while the first read is on its way.
  sources: SourceState[] | null;
  onAgain: () => Promise<void>; onAccounts: () => void;
  // A line of omac written in the project of ROOT.
  add: (root: string, title: string, due: string) => Promise<boolean>;
};

const GROUPS: Record<DueGroup, () => string> = {
  late: () => t('mytasks.group.late'), today: () => t('mytasks.group.today'), week: () => t('mytasks.group.week'), later: () => t('mytasks.group.later'), none: () => t('mytasks.group.none'),
};

// The hour of a read, with its day when it is not today.
function readAt(at: number, now: number): string {
  const date = new Date(at * 1000);
  const hour = date.toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date(now).toDateString() ? hour : `${date.toLocaleDateString(language() || [], { day: 'numeric', month: 'short' })}, ${hour}`;
}

// What a tool that could not be read now shows instead, or a list of its tasks cut short: why, and what to do.
function SourceNotes({ sources, now, onAgain, onAccounts }: { sources: SourceState[] | null; now: number; onAgain: () => Promise<void>; onAccounts: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!sources) return <p className="mt-note reading" role="status"><span>{t('mytasks.reading')}</span></p>;
  return sources.map((one) => {
    const tool = toolOf(one.source);
    const logo = one.source ? <ServiceLogo service={one.source as Service} size={16} /> : null;
    if (one.state === 'error') {
      const why = !one.source ? t('mytasks.unread.core') : one.cause === 'refused' ? t('mytasks.unread.refused', { tool }) : one.cause === 'quota' ? t('mytasks.unread.quota', { tool }) : t('mytasks.unread.unreachable', { tool });
      const when = !one.source ? '' : one.at === null ? t('mytasks.unread.never') : t('mytasks.unread.since', { time: readAt(one.at, now) });
      return (
        <p key={one.source} className="mt-note" role="status">
          {logo}<span>{why} {when}</span>
          {one.cause === 'refused' ? <button type="button" onClick={onAccounts}>{t('home.failed.replace')}</button> : null}
          <button type="button" disabled={asking} onClick={() => {
            setAsking(true);
            void onAgain().finally(() => setAsking(false));
          }}>{t('home.retry')}</button>
        </p>
      );
    }
    return one.state === 'ok' && one.more ? <p key={one.source} className="mt-note">{logo}<span>{t('mytasks.more', { tool })}</span></p> : null;
  });
}

const INTO = 'omac.mytasks.project';
const lastInto = () => {
  try {
    return localStorage.getItem(INTO) ?? '';
  } catch {
    return '';
  }
};

// OPENED: the line open as the page shows, by its key; DRAFTED: the project first picked in the field.
export function MyTasksPage({ data, now: seconds, opened = '', drafted = '' }: { data: MyTasksData; now: number; opened?: string; drafted?: string }) {
  const now = seconds * 1000;
  const [open, setOpen] = useState(opened);
  const [folded, setFolded] = useState(true);
  const [only, setOnly] = useState('');
  const [into, setInto] = useState(() => drafted || lastInto());
  const [older, setOlder] = useState<ChecklistLine[]>([]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(opened), [opened]);
  useEffect(() => {
    if (opened) list.current?.querySelector(`[data-line="${CSS.escape(opened)}"]`)?.scrollIntoView({ block: 'center' });
  }, [opened]);
  useGlide(list);
  const { projects } = data;
  const all = [...withOlder((data.lines ?? []).filter((line) => !line.source), older, data.removed), ...(data.lines ?? []).filter((line) => line.source)] as ShownLine[];
  const places = new Map(all.map((line) => [placeKey(line), line] as const));
  const picks: PlacePick[] = [
    { key: '', label: t('mytasks.all_projects'), mark: null },
    ...projectPicks(projects.filter((one) => places.has(one.root))),
    ...[...places].filter(([key, line]) => key && !line.root).map(([key, line]) => ({ key, label: line.place!, mark: <ServiceLogo service={line.source as Service} size={14} /> })),
  ];
  const kept = picks.some((one) => one.key === only) ? only : '';
  const { running, due, done } = sectionsOf(kept ? all.filter((line) => placeKey(line) === kept) : all, now);
  const left = running.length + due.reduce((sum, one) => sum + one.lines.length, 0);
  // The project filtered on is the one a line goes to, unless another is picked.
  const target = [kept, into].find((root) => projects.some((one) => one.root === root)) ?? projects[0]?.root ?? '';
  const pickInto = (root: string) => {
    setInto(root);
    if (kept) setOnly('');
    try {
      localStorage.setItem(INTO, root);
    } catch {}
  };
  const ops = { add: (title: string, day: string) => data.add(target, title, day) };
  const rows = (lines: ShownLine[]) => <ul>{lines.map((line) => <LineRow key={lineKey(line)} line={line} data={data} now={now} open={open === lineKey(line)} onOpen={(on) => setOpen(on ? lineKey(line) : '')} />)}</ul>;
  const missing = data.done - all.filter((line) => line.state === 'done' && !line.source).length;
  const none = !all.length && data.done === 0;
  return (
    <div className="mt">
      <header className="view-bar ld-bar mt-bar">
        <Glyph name="backlog" />
        <h1>{t('view.mytasks')}</h1>
        {left ? <span className="mt-count">{left}</span> : null}
        {picks.length > 2 ? <PlaceMenu label={t('mytasks.filter')} className="mt-pick" value={kept} picks={picks} onPick={setOnly} /> : null}
      </header>
      <div className="mt-body">
        <div className="ck" ref={list}>
          {data.failed && !data.lines ? <div className="ck-empty" role="alert"><h2>{t('checklist.unread')}</h2><p>{t('checklist.unread_note')}</p></div>
            : data.lines === null ? <LinesLoading />
            : (
              <>
                {target ? <AddLine ops={ops} now={now} place={<PlaceMenu label={t('mytasks.into')} className="mt-pick" value={target} picks={projectPicks(projects)} onPick={pickInto} />} /> : null}
                <SourceNotes sources={data.sources} now={now} onAgain={data.onAgain} onAccounts={data.onAccounts} />
                {none && target && data.sources?.every((one) => one.state !== 'error') ? (
                  <Empty ops={ops} now={now}>
                    {data.sources.some((one) => one.state === 'absent') ? <p className="mt-note"><ServiceLogo service="asana" size={16} /><span>{t('mytasks.connect_note')}</span><button type="button" onClick={data.onAccounts}>{t('mytasks.connect')}</button></p> : null}
                  </Empty>
                ) : null}
                {none && !target ? <div className="ck-empty"><h2>{t('mytasks.no_projects')}</h2><p>{t('mytasks.no_projects_note')}</p></div> : null}
                <Group title={t('checklist.running')} count={running.length}>{rows(running)}</Group>
                {due.map(({ group, lines }) => <Group key={group} title={GROUPS[group]()} tone={group === 'late' ? 'late' : undefined} count={lines.length}>{rows(lines)}</Group>)}
                <Group title={t('checklist.done')} count={done.length + (kept ? 0 : Math.max(0, missing))} folded={folded} onFold={() => setFolded(!folded)}>
                  {rows(done)}
                  {missing > 0 && !kept ? <Button tone="ghost" onClick={() => void data.ops.more().then((lines) => lines && setOlder(lines))}>{t('checklist.more_done', { n: String(missing) })}</Button> : null}
                </Group>
              </>
            )}
        </div>
      </div>
    </div>
  );
}

const LATE_SHOWN = 3;
// The Home's part: what is late (folded past a few), today's and this week's, ticked in place; a title opens its line.
export function HomeTasks({ data, now: seconds, onAll, onOpen }: { data: MyTasksData; now: number; onAll: () => void; onOpen: (key: string) => void }) {
  const now = seconds * 1000;
  const { due } = sectionsOf(data.lines ?? [], now);
  const near = due.filter(({ group }) => group === 'late' || group === 'today' || group === 'week');
  const count = near.reduce((sum, one) => sum + one.lines.length, 0);
  return (
    <section id="acc-tasks" className="acc-part">
      <LinesHead icon="backlog" title={t('view.mytasks')} count={count ? t('mytasks.home_count', { n: String(count) }) : ''} action={<LinesMore label={t('home.see_all')} onClick={onAll} />} />
      {data.lines === null ? <Skeleton label={t('home.loading')} rows={4} /> : (
        <>
          <SourceNotes sources={data.sources} now={now} onAgain={data.onAgain} onAccounts={data.onAccounts} />
          {near.map(({ group, lines }) => (
            <details key={group} className={`acc-due${group === 'late' ? ' late' : ''}`} open={group !== 'late' || lines.length <= LATE_SHOWN}>
              <summary><b>{GROUPS[group]()}</b>{lines.length}<Glyph name="chevron" /></summary>
              {lines.map((line) => (
                <div key={lineKey(line)} className="mt-near">
                  <Mark line={line} onTick={() => void data.ops.tick(line, true)} />
                  <button type="button" className="mt-title" onClick={() => onOpen(lineKey(line))}><span title={line.title}>{line.title}{line.failed ? <small>{line.failed}</small> : null}</span></button>
                  <Where line={line} projects={data.projects} />
                </div>
              ))}
            </details>
          ))}
          {near.length || !data.sources ? null : <p className="ln-note">{t('mytasks.home_empty')}</p>}
        </>
      )}
    </section>
  );
}

// ---- Wired

// The line to open as the page shows, by its key (a title of the Home).
export const myTasksUi = createStore({ open: '' });
// The Core did not answer for the other tools: said so, the lines of omac shown all the same.
const NO_ANSWER: SourceState[] = [{ source: '', state: 'error', at: null, more: false, error: '', cause: 'unreachable' }];

export function useMyTasks(): MyTasksData {
  const lists = useSelector(domains, (state) => state.checklist);
  const lost = useSelector(link, (state) => state.unreached && !state.loaded);
  const { done, failed } = useSelector(clicks, (state) => state);
  const { data: read, isError } = useTasksRead();
  const own = useInShownWorkspace(useMemo(() => lists?.lines ?? [], [lists]));
  const others = useInShownWorkspace(useMemo(() => read?.tasks ?? [], [read]));
  const projects = useInShownWorkspace(useMemo(() => lists?.projects ?? [], [lists]));
  const sources = read?.sources ?? (isError ? NO_ANSWER : null);
  const lines = useMemo(() => {
    if (!lists) return null;
    const seen = withClicks(sources && { sources, tasks: others }, done, Date.now() / 1000);
    return allLines(own, seen).map((line) => (failed[lineKey(line)] ? { ...line, failed: failed[lineKey(line)] } : line));
  }, [lists, own, others, sources, done, failed]);
  const nameOf = (root: string) => projects.find((one) => one.root === root)?.label ?? root.split('/').pop() ?? root;
  const ties = useLineTies(nameOf);
  const counted = projects.filter((one) => lists?.done[one.root]);
  const ops = useMemo(() => checklistOps(''), []);
  return {
    lines, failed: lost, projects, sources, removed: lists?.removed ?? [], done: counted.reduce((sum, one) => sum + (lists?.done[one.root] ?? 0), 0), ...ties,
    ops: { ...ops, more: async () => {
      const read = await Promise.all(counted.map((one) => api<{ lines?: ChecklistLine[] }>(`/api/checklist/done?root=${encodeURIComponent(one.root)}`).catch(() => null)));
      if (read.some((one) => !one?.lines)) toast(t('checklist.failed'), true);
      return read.flatMap((one) => one?.lines ?? []);
    } },
    add: async (root, title, due) => {
      const added = await checklistOps(root).add(title, due);
      if (added) toast(t('mytasks.added', { project: nameOf(root) }));
      return added;
    },
    document: () => t('checklist.document'),
    onDocument: (line) => {
      if (!line.artifact) return;
      documentAsked.set({ id: line.artifact });
      openProject(nameOf(line.root), 'artifacts');
    },
    onAgain: readTasksAgain, onAccounts: openAccountsSettings,
  };
}

export function MyTasksView() {
  useTick(60_000);
  const data = useMyTasks();
  const opened = useSelector(myTasksUi, (state) => state.open);
  useEffect(() => () => myTasksUi.set({ open: '' }), []);
  return <MyTasksPage data={data} now={Date.now() / 1000} opened={opened} />;
}

const HomeTasksWired = (): ReactNode => (
  <HomeTasks data={useMyTasks()} now={Date.now() / 1000} onAll={() => leaveFor('mytasks')} onOpen={(key) => {
    myTasksUi.set({ open: key });
    leaveFor('mytasks');
  }} />
);
// What the Home shows of them (extend.tsx, homeTasks).
export const homeTasks = {
  useCounts: () => {
    const { lines } = useMyTasks();
    return lines && countsOf(lines, Date.now());
  },
  Part: HomeTasksWired,
};
