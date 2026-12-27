import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { useQuery } from '@tanstack/react-query';
import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { MoreMenu } from '@omac/cockpit/web/MoreMenu.tsx';
import { quickClose } from './actions.ts';
import { act, toast } from '@omac/cockpit/web/api.ts';
import { AutopilotSwitch } from '@omac/cockpit/web/AutopilotMark.tsx';
import { compose, draftOf, openComposer } from './compose.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { Choice, StartForm, preferred, startOptionsQuery, type Option } from './StartForm.tsx';
import { ItemHead, ItemSection, useWide } from '@omac/cockpit/web/Items.tsx';
import { itemId } from './ItemDetails.tsx';
import { Chip, PlainCard } from '@omac/cockpit/web/List.tsx';
import { profileName } from './Loop.tsx';
import { type ChipSpec, TONES, agentsChip, atLimit, issueColumn, kept } from '@omac/cockpit/web/model.ts';
import { createStore, useSelector } from '@omac/cockpit/web/store.ts';
import type { Row } from '@omac/cockpit/web/types.ts';
import { shown, useShown } from '@omac/cockpit/web/address.ts';
import { closeItem, drag, leaveFor, pickProject, select, selectItem, ui } from '@omac/cockpit/web/ui.ts';
import { Loader } from '@omac/cockpit/web/Loader.tsx';
import { Field } from '@omac/cockpit/web/SettingsParts.tsx';
import { canGroupIssue } from './issueGroup.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { Segmented } from '@omac/cockpit/web/Segmented.tsx';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';

const COLUMNS = () => [
  { column: 'rest', title: t('board.backlog'), empty: t('board.no_other_issue'), tone: 'dim' },
  { column: 'mine', title: t('board.assigned'), empty: t('board.nothing_assigned'), tone: 'ink' },
  { column: 'next', title: t('board.next'), empty: t('board.next_empty'), tone: 'warn' },
  { column: 'progress', title: t('board.in_progress'), empty: t('board.no_issue_started'), tone: 'good' },
];

const pick = createStore({ on: '' as '' | 'loop' | 'group', ids: [] as string[], parallel: '2', merge: false, autopilot: false, name: '', profile: 'auto', review: true, budget: false, agent: '', mode: '', env: '' });
// The repo's role leads when its project has several (#1526): the backlog gathers their issues.
const issueChips = (issue: Row, queue: Row[]): (ChipSpec | null)[] => [
  ...(issue.role && issue.role !== '-' ? [{ text: issue.role, tone: 'ink', icon: 'folder' as const, title: t('issue.repo', { role: issue.role }) }] : []),
  ...(issue.started === '1' ? [{ text: t('issue.started'), tone: 'good' }] : []),
  ...(issue.labels ?? '').split(',').filter(Boolean).map((label) => ({ text: label.trim(), tone: 'dim' })),
  ...(issue.next && issue.started !== '1' && atLimit(queue) ? [agentsChip(queue)] : []),
];

const issueSearch = (issue: Row, queue: Row[]) => ({
  project: issue.project, number: issue.number, title: issue.title, status: issue.assignees,
  chips: issueChips(issue, queue).filter((chip): chip is ChipSpec => !!chip),
});

const inColumn = (issues: Row[], column: string) =>
  issues.filter((issue) => issueColumn(issue) === column).sort((a, b) => (column === 'next' ? Number(a.next) - Number(b.next) : 0));

function LoopPickBar() {
  const { on, ids } = useSelector(pick, (state) => state);
  return (
    <>
      <button className={on === 'loop' ? 'picked' : undefined} onClick={() => {
        pick.set({ on: on === 'loop' ? '' : 'loop', ids: [] });
        const kind = shown().item?.kind;
        if (kind === 'group' || kind === 'loop') closeItem();
      }}>
        {on === 'loop' ? t('loop.select_done') : t('loop.select')}
      </button>
      {on === 'loop' ? (
        <>
          <span className="none" role="status">{t('loop.pick_hint')}</span>
          <Button tone="primary" disabled={!ids.length} onClick={() => selectItem('loop', 'loop')}>
            {t('loop.configure', { count: ids.length })}
          </Button>
        </>
      ) : null}
    </>
  );
}

// The loop to start on the picked issues, in the detail pane like a group: how it chains them, its name and its options.
export function LoopDetail() {
  const { on, ids, parallel, merge, autopilot, name, profile, review, budget, agent, mode, env } = useSelector(pick, (state) => state);
  const backlog = useSelector(domains, (state) => state.backlog);
  const rows = ids.map((id) => backlog.find((issue) => itemId(issue) === id)).filter((issue): issue is Row => !!issue);
  const [starting, setStarting] = useState(false);
  const first = rows[0];
  const options = useQuery({ ...startOptionsQuery(first?.root ?? '', first?.number ?? ''), enabled: !!first }).data ?? null;
  const chosenAgent = options && options.agent.some((option) => option.name === agent) ? agent : preferred(options?.agent ?? []);
  const modes = options?.mode[chosenAgent] ?? [];
  const chosenMode = modes.some((option) => option.name === mode) ? mode : preferred(modes);
  const chosenEnv = options && options.env.some((option) => option.name === env) ? env : preferred(options?.env ?? []);
  const go = async () => {
    setStarting(true);
    const byRoot: Record<string, string[]> = {};
    for (const id of ids) {
      const [root, number] = id.split('#');
      (byRoot[root] ??= []).push(number);
    }
    for (const [root, numbers] of Object.entries(byRoot)) {
      const own = (value: string) => (root === first?.root && value) || '-';
      await act('loop-start', [root, numbers.join(' '), profile === 'auto' ? parallel : '1', merge ? '1' : '0', name.trim() || '-', profile, review ? 'ai' : 'off', budget ? 'wait' : '-', own(chosenAgent), own(chosenMode), own(chosenEnv), autopilot ? '1' : '0'], t('loop.started', { count: numbers.length }));
    }
    setStarting(false);
    pick.set({ on: '', ids: [], autopilot: false, agent: '', mode: '', env: '' });
    closeItem();
  };
  return (
    <>
      <ItemHead project={rows[0]?.project ?? ''} title={t('loop.new_title')} line={tn('loop.picked_count', rows.length)} />
      <div className="scroll">
        <div className="form loop-form">
          {on === 'loop' && rows.length ? (
            <>
              <ul className="loop-picked">
                {rows.map((issue) => (
                  <li key={itemId(issue)}>
                    <span className="num">{`#${issue.number}`}</span>
                    <span>{issue.title}</span>
                  </li>
                ))}
              </ul>
              <Field label={t('loop.profile')}>
                <select value={profile} onChange={(event) => pick.set({ profile: event.target.value })}>
                  {['auto', 'serial', 'dependent'].map((p) => (
                    <option key={p} value={p}>{profileName(p)}</option>
                  ))}
                </select>
              </Field>
              {profile === 'auto' ? (
                <Field label={t('loop.parallel')}>
                  <select value={parallel} onChange={(event) => pick.set({ parallel: event.target.value })}>
                    {['1', '2', '3', '4', '5', '6'].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </Field>
              ) : null}
              {options ? (
                <>
                  <OptionField label={t('proof.start.agent')} list={options.agent} value={chosenAgent} change={(value) => pick.set({ agent: value, mode: '' })} />
                  <OptionField label={t('proof.start.mode')} list={modes} value={chosenMode} change={(value) => pick.set({ mode: value })} />
                  <OptionField label={t('proof.start.environment')} list={options.env} value={chosenEnv} change={(value) => pick.set({ env: value })} />
                </>
              ) : (
                <Loader label={t('proof.start.loading')} />
              )}
              <Field label={t('loop.name')}>
                <input type="text" maxLength={40} placeholder={rows[0]?.project ?? ''} value={name} onChange={(event) => pick.set({ name: event.target.value })} />
              </Field>
              <AutopilotSwitch on={autopilot} change={(on) => pick.set({ autopilot: on })} />
              <label className="check">
                <input type="checkbox" checked={merge} onChange={(event) => pick.set({ merge: event.target.checked })} />
                {t('loop.merge')}
              </label>
              <label className="check">
                <input type="checkbox" checked={review} onChange={(event) => pick.set({ review: event.target.checked })} />
                {t('loop.review_ai')}
              </label>
              <label className="check" title={t('budget.wait.hint')}>
                <input type="checkbox" checked={budget} onChange={(event) => pick.set({ budget: event.target.checked })} />
                {t('budget.wait')}
              </label>
              <Button tone="primary" disabled={starting} onClick={() => void go()}>
                {t('loop.go', { count: rows.length })}
              </Button>
            </>
          ) : (
            <p className="none" role="status">{t('loop.pick_hint')}</p>
          )}
        </div>
      </div>
    </>
  );
}

function OptionField({ label, list, value, change }: { label: string; list: Option[]; value: string; change: (value: string) => void }) {
  if (!list.length) return null;
  return (
    <Field label={label}>
      <select value={value} onChange={(event) => change(event.target.value)}>
        {list.map((option) => (
          <option key={option.name} value={option.name}>{option.hint ? `${option.name} — ${option.hint}` : option.name}</option>
        ))}
      </select>
    </Field>
  );
}

function GroupPickBar() {
  const { on, ids } = useSelector(pick, (state) => state);
  return (
    <>
      <button className={on === 'group' ? 'picked' : undefined} onClick={() => {
        pick.set({ on: on === 'group' ? '' : 'group', ids: [] });
        if (shown().item?.kind === 'group') closeItem();
      }}>
        {on === 'group' ? t('group.cancel') : t('group.select')}
      </button>
      {on === 'group' ? (
        <>
          <span className="none" role="status">{t('group.hint')}</span>
          <Button tone="primary" disabled={ids.length < 2} onClick={() => selectItem('group', 'group')}>
            {t('group.configure', { count: ids.length })}
          </Button>
        </>
      ) : null}
    </>
  );
}

export function GroupDetail() {
  const { on, ids } = useSelector(pick, (state) => state);
  const backlog = useSelector(domains, (state) => state.backlog);
  const tasks = useSelector(domains, (state) => state.tasks);
  const rows = ids.map((id) => backlog.find((issue) => itemId(issue) === id));
  const first = rows[0];
  const reserved = !!first && rows.length >= 2 && rows.every((issue) => issue?.started === '1');
  const valid = on === 'group' && ids.length >= 2 && (reserved || rows.every((issue) => issue && canGroupIssue(issue, ids)));
  const task = reserved ? tasks.find((known) => known.root === first.root && String(known.issue) === first.number) : undefined;
  const [how, setHow] = useState<'together' | 'batch'>('together');
  useEffect(() => {
    if (!task) return;
    pick.set({ on: '', ids: [] });
    const ref = rows.map((issue) => `#${issue!.number}`).join(', ');
    toast(how === 'batch' ? t('job.batch-start.said', { ref }) : t('job.group-start.said', { ref }));
    leaveFor('agents');
    select(task.path);
  }, [task?.path]);
  return (
    <>
      <ItemHead project={first?.project ?? ''} title={how === 'batch' ? t('batch.group_title') : t('group.title')} line={how === 'batch' ? t('batch.group_hint') : t('group.hint')} />
      <div className="scroll">
        <div className="form">
          <Segmented label={t('batch.how')} value={how} onChange={setHow} options={[{ value: 'together', label: t('batch.together') }, { value: 'batch', label: t('batch.one_by_one') }]} />
          {how === 'batch' ? (
            <ol className="group-order">{rows.map((issue, index) => issue ? <li key={ids[index]}>{`#${issue.number} ${issue.title}`}</li> : null)}</ol>
          ) : rows.map((issue, index) => issue ? <p key={ids[index]}>{`#${issue.number} ${issue.title}`}</p> : null)}
          {valid && first ? <StartForm key={`${how} ${ids.join(' ')}`} issue={first} focus pending={reserved} groupNumbers={rows.map((issue) => issue!.number)} batch={how === 'batch'} /> : <p className="none" role="status">{t('group.unavailable')}</p>}
        </div>
      </div>
    </>
  );
}

function IssueCard({ issue, grouped, from }: { issue: Row; grouped: boolean; from: string }) {
  const queue = useSelector(domains, (state) => state.queue);
  const cleaning = useSelector(ui, (state) => state.cleaning);
  const item = useShown().item;
  const { on, ids } = useSelector(pick, (state) => state);
  const id = itemId(issue);
  const picking = !!on && issue.started !== '1';
  const unavailable = on === 'group' && !canGroupIssue(issue, ids);
  const started = issue.started === '1';
  const toggle = () => pick.set({ ids: ids.includes(id) ? ids.filter((known) => known !== id) : ids.concat(id) });
  return (
    <PlainCard
      kind="issue"
      id={id}
      disabled={unavailable}
      hint={unavailable ? t('group.same_project') : undefined}
      picked={picking ? ids.includes(id) : item?.kind === 'issue' && item.id === id}
      project={grouped ? undefined : issue.project}
      number={issue.number}
      title={issue.title}
      status={issue.assignees}
      chips={issueChips(issue, queue)}
      removing={!picking && !started && cleaning.includes(id)}
      cleanLabel={t('issue.close')}
      onClean={picking || started ? undefined : () => void quickClose(issue.root, issue.number)}
      drag={!on && grouped && from !== 'progress' ? { id, from } : undefined}
      onPick={picking ? toggle : () => selectItem('issue', id)}
    />
  );
}

export type Entry = { key: string; project: string; node: ReactNode };

export function ProjectColumn({ column, title, empty, tone, entries, movable }: { column: string; title: string; empty: string; tone: string; entries: Entry[]; movable: boolean }) {
  const filter = useSelector(ui, (state) => state.filter);
  const [over, setOver] = useState(false);
  const projects = [...new Set(entries.map((entry) => entry.project))].sort();
  const takes = (event: React.DragEvent) => movable && column !== 'progress' && !!drag.current && drag.current.from !== column && !!event.dataTransfer;
  return (
    <div
      className={`stage${over ? ' drop' : ''}`}
      data-stage={title}
      onDragOver={(event) => {
        if (!takes(event)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(event) => {
        setOver(false);
        if (!takes(event)) return;
        event.preventDefault();
        const [root, number] = drag.current!.id.split('#');
        void act('place', [root, number, column]);
      }}
    >
      <div className={`stage-head${entries.length ? '' : ' empty'}`} style={entries.length ? { borderBottomColor: TONES[tone] } : undefined}>
        <span className="name">{title}</span>
        <span className="n">{entries.length}</span>
      </div>
      {entries.length ? (
        projects.map((project) => (
          <div className="group" key={project}>
            <button className={`group-head${filter.projects.includes(project) ? ' on' : ''}`} title={t('card.only_project', { project })} onClick={() => pickProject(project)}>
              <ProjectIcon name={project} size={14} />
              {project}
              <span className="n">{entries.filter((entry) => entry.project === project).length}</span>
            </button>
            <div className="cards rows">
              {entries.filter((entry) => entry.project === project).map((entry) => (
                <Fragment key={entry.key}>{entry.node}</Fragment>
              ))}
            </div>
          </div>
        ))
      ) : (
        <div className="none">{empty}</div>
      )}
    </div>
  );
}

// Narrow, New issue and Loop… go in More; choosing the loop's issues keeps its controls in the row.
export function BacklogActions({ compact = false }: { compact?: boolean }) {
  const item = useShown().item;
  const drafts = useSelector(compose, (state) => state.drafts);
  const picking = useSelector(pick, (state) => state.on);
  const ready = Object.keys(drafts).find((root) => drafts[root].ready);
  const actions = (
    <>
      <button className={`new-issue${item?.kind === 'new' ? ' picked' : ''}`} title={t('board.new_issue_title')} onClick={() => openComposer(ready)}>
        <Glyph name="plus" />
        {t('board.new_issue')}
        {ready ? <Chip chip={{ text: t('board.ai_draft_ready'), tone: 'good' }} /> : null}
      </button>
      <LoopPickBar />
      <GroupPickBar />
    </>
  );
  return compact && !picking ? <MoreMenu>{actions}</MoreMenu> : actions;
}

export function BacklogList() {
  const backlog = useSelector(domains, (state) => state.backlog);
  const queue = useSelector(domains, (state) => state.queue);
  const filter = useSelector(ui, (state) => state.filter);
  const item = useShown().item;
  const wide = useWide();
  const columnEntries = (column: string): Entry[] =>
    inColumn(backlog, column)
      .filter((issue) => kept(issueSearch(issue, queue), filter))
      .map((issue) => ({ key: itemId(issue), project: issue.project, node: <IssueCard issue={issue} grouped from={column} /> }));
  if (wide) {
    return (
      <div className="columns">
        {COLUMNS().map(({ column, ...rest }) => (
          <ProjectColumn key={column} column={column} entries={columnEntries(column)} movable {...rest} />
        ))}
      </div>
    );
  }
  const shown = (column: string) => inColumn(backlog, column).filter((issue) => kept(issueSearch(issue, queue), filter));
  const rest = shown('rest');
  const progress = shown('progress');
  const cards = (rows: Row[]) => rows.map((issue) => <IssueCard key={itemId(issue)} issue={issue} grouped={false} from="" />);
  const projects = [...new Set(rest.map((issue) => issue.project))].sort();
  return (
    <>
      <ItemSection id="backlog:next" title={t('board.next')} empty={t('board.next_empty')} tone="warn" count={shown('next').length}>
        {cards(shown('next'))}
      </ItemSection>
      <ItemSection id="backlog:mine" title={t('board.assigned')} empty={t('board.nothing_assigned')} tone="ink" count={shown('mine').length}>
        {cards(shown('mine'))}
      </ItemSection>
      {progress.length ? (
        <ItemSection id="backlog:progress" title={t('board.in_progress')} empty="" tone="good" count={progress.length}>
          {cards(progress)}
        </ItemSection>
      ) : null}
      {projects.map((project) => {
        const rows = rest.filter((issue) => issue.project === project);
        return (
          <ItemSection key={project} id={`backlog:${project}`} title={project} empty="" tone="dim" count={rows.length}>
            {cards(rows)}
          </ItemSection>
        );
      })}
    </>
  );
}
