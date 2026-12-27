// omac — a thread's Tasks view (#2033, docs/mockups/cockpit-iso-vues.html, data-vue="Fils" data-affichage="Tâches"): the
// tasks it launched under way, a card each on the field's own edges, in place of its conversation, which stays laid out
// under them. What waits on you, a merge proposed too, is a row that opens in large, as in every list of decisions
// (DecisionList.tsx); what works shows its step and its command; a PR ready without a merge card, the PR alone. Those over are folded at the foot. Which task goes
// where is threadTasks' (threadTree.ts).
import { type ReactNode, createContext, useRef, useState } from 'react';
import { act } from '@omac/cockpit/web/api.ts';
import { useAnswered } from '@omac/cockpit/web/cardStore.tsx';
import { derivedTitle, useActivity } from '@omac/cockpit/web/AgentTrail.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { CardRun, DecisionList, type DecisionItem, pointItem, proposalItem } from '@omac/cockpit/web/DecisionList.tsx';
import type { DecisionBody } from '@omac/cockpit/web/DecisionPoints.tsx';
import type { CardPoint, PointKind } from '@omac/cockpit/web/decisionPoints.ts';
import { spanText } from '@omac/cockpit/web/conversation/index.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { runningFor } from '@omac/cockpit/web/model.ts';
import type { AgentProposal, ProposalSource } from '@omac/cockpit/web/ProposalCard.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { waitName } from '@omac/cockpit/web/taskState.ts';
import { putOffPoint, putOffProposal } from '@omac/cockpit/web/Todo.tsx';
import { commandNow, progress } from '@omac/cockpit/web/trail.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { launchedStateWord, openLaunched, type Launched } from './Launched.tsx';
import { mergeLabel } from './MergeProposal.tsx';
import { archivedWhen, useClock } from './Threads.tsx';
import type { ThreadTask, threadTasks } from './threadTree.ts';
import './ThreadTasks.css';

export type ThreadWork = ReturnType<typeof threadTasks<Launched, Task, CardPoint, AgentProposal>>;
type OpenTask = ThreadTask<Launched, Task, CardPoint, AgentProposal>;

// What the thread open shows in place of its conversation (null: the conversation), and how a message sent leaves it.
export const ThreadAside = createContext<{ view: ReactNode; leave: () => void }>({ view: null, leave: () => {} });

const ASKS: Record<PointKind, () => string> = {
  plan: () => t('thread.task.asks_plan'), question: () => t('thread.task.asks_question'), permission: () => t('thread.task.asks_permission'), report: () => t('thread.task.asks_report'),
};
// The waits whose own words say more than « Waits on you ».
const SAID_WAITS = ['setup', 'ship', 'conflict', 'ci', 'changes', 'review'];
const known = (value: string | undefined) => (value && value !== '-' ? value : '');
const numberOf = (item: Launched) => /#[0-9]+$/.exec(item.key)?.[0] ?? '';

function labelOf({ item, place, task, point, merge }: OpenTask): string {
  if (merge) return mergeLabel(merge);
  if (place === 'ready') return launchedStateWord('task', 'ready');
  if (place === 'live') return t('side.agent.working');
  if (point) return `${t('thread.waits')} · ${ASKS[point.kind]()}`;
  if (item.state === 'failed') return launchedStateWord('task', 'failed');
  return task?.wait_kind && SAID_WAITS.includes(task.wait_kind) ? `${t('thread.waits')} · ${waitName(task.wait_kind).toLowerCase()}` : t('thread.waits');
}

// Its steps as segments, the one under way in words, the command it runs. The conversation's card of the same task, still
// mounted, reads the trail again while it works: this one only shares its answer.
function Progress({ task }: { task: Task }) {
  const trail = useActivity(task.path, true, [task.head, task.agent_status, task.stage, task.asks].join('|'))?.trail;
  const now = useClock(!!trail?.command && trail.command.ended === null, Date.now() / 1000);
  if (!trail) return null;
  const { done, total } = progress(trail);
  const { steps } = trail;
  const step = steps.find((one) => one.status === 'now' || one.status === 'wait') ?? steps.find((one) => one.status === 'todo');
  const at = Math.min(done + 1, total);
  const command = commandNow(trail, now);
  return (
    <>
      {total > 1 ? (
        <>
          <div className="tkv-bar" aria-hidden="true">{Array.from({ length: total }, (_, index) => <i key={index} className={index < done ? 'done' : index === done ? 'now' : undefined} />)}</div>
          <p className="tkv-step"><b>{!step ? t('trail.delivery') : step.derived ? derivedTitle(step.derived) : step.short || step.text}</b><span>{t('thread.task.step', { at, total })}</span></p>
        </>
      ) : null}
      {command ? <p className="tkv-command" title={command.text}><code>{command.text}</code>{command.seconds === null ? null : <span>{spanText(command.seconds)}</span>}</p> : null}
    </>
  );
}

// A task that waits on no decision of yours, on its card: its state and number, its title that opens it, what it does, its gestures.
type TaskGesture = { label: string; tone?: 'primary' | 'ghost'; run: () => void };
function TaskFrame({ tone, label, number, title, note, gestures, link, onOpen, children }: { tone: string; label: string; number: string; title: string; note: string; gestures: TaskGesture[]; link?: { name: string; url: string } | null; onOpen: () => void; children?: ReactNode }) {
  return (
    <article className="tkv-card" aria-label={[number, title].filter(Boolean).join(' ')}>
      <div className="tkv-kind"><span className={`dot ${tone}`} aria-hidden="true" /><span className={tone}>{label}</span>{note ? <small>{note}</small> : null}</div>
      <h3><button type="button" onClick={onOpen}>{number ? <small>{number}</small> : null}<span>{title}</span><Glyph name="forward" /></button></h3>
      {children}
      <div className="tkv-acts">
        {gestures.map((one) => <Button key={one.label} tone={one.tone} onClick={one.run}>{one.label}</Button>)}
        {link ? <a href={link.url} target="_blank" rel="noreferrer">{link.name}<Glyph name="external" /></a> : null}
      </div>
    </article>
  );
}

function TaskCard({ one, now, source, decide, onOpen }: { one: OpenTask; now: number; source: ProposalSource; decide: (point: CardPoint, body: Omit<DecisionBody, 'id'>) => Promise<void>; onOpen: () => void }) {
  const { item, place, task, point, merge } = one;
  const last = useRef<DecisionItem | null>(null);
  const asked = point ? pointItem(point, { send: (body) => decide(point, body), onTask: onOpen, onLater: () => putOffPoint(point) })
    : merge ? proposalItem(merge.id, { root: merge.root, at: merge.created, source, onTask: onOpen, onLater: () => putOffProposal(merge) }) : null;
  const leaving = useAnswered(last.current?.key ?? '');
  // Answered, the row slides off before the task takes its card back.
  if (asked) last.current = asked;
  else if (!leaving || leaving.gone) last.current = null;
  if (last.current) return <DecisionList items={asked ? [asked] : []} now={now} label={[numberOf(item), item.label].filter(Boolean).join(' ')} />;
  const since = Number(task?.since) || item.at || 0;
  const prUrl = known(task?.pr_url);
  const failed = item.state === 'failed';
  const target = task ? task.agent || task.pane : '';
  const write = { label: t('thread.agent.write'), run: onOpen };
  const gestures: TaskGesture[] = place === 'ready' ? (prUrl ? [] : [{ label: t('home.decision.see_chat'), run: onOpen }])
    : place === 'you' ? [failed ? write : { label: t('deck.answer'), tone: 'primary', run: onOpen }]
      : [...(task ? [write] : []), ...(target ? [{ label: t('thread.agent.stop'), tone: 'ghost' as const, run: () => void act('keys', [target, 'esc'], t('task.esc_sent')) }] : [])];
  return (
    <TaskFrame tone={failed ? 'bad' : place === 'you' ? 'warn' : place === 'ready' ? 'good' : 'accent'} label={labelOf(one)} number={numberOf(item)} title={item.label} note={since ? runningFor(now - since) : ''}
      gestures={gestures} link={prUrl && place === 'ready' ? { name: t('delivery.pr_open', { pr: known(task?.pr) }), url: prUrl } : null} onOpen={onOpen}>
      {place === 'live' && task ? <Progress task={task} /> : null}
      {place === 'you' && known(task?.asks) ? <p className="tkv-said">{task!.asks}</p> : null}
    </TaskFrame>
  );
}

function OverRow({ item, task, onOpen }: { item: Launched; task?: Task; onOpen: () => void }) {
  const at = Date.parse(known(task?.merged_at)) / 1000 || item.ended;
  return (
    <button type="button" className="tkv-over" onClick={onOpen}>
      <Glyph name="check" className={item.state === 'merged' ? 'good' : undefined} />
      <small>{numberOf(item)}</small>
      <span>{item.label}</span>
      <small className="tkv-end">{[launchedStateWord('task', item.state), at ? archivedWhen(at) : ''].filter(Boolean).join(' · ')}</small>
    </button>
  );
}

export function ThreadTasksView({ work, now, source, decide }: { work: ThreadWork; now: number; source: ProposalSource; decide: (point: CardPoint, body: Omit<DecisionBody, 'id'>) => Promise<void> }) {
  const github = useSelector(domains, (state) => state.github);
  const [unfolded, setUnfolded] = useState(false);
  return (
    <div className="tkv" role="region" aria-label={t('thread.view_tasks')}>
      <div className="tkv-in">
        <CardRun roots={[...new Set(work.open.flatMap(({ task, point, merge }) => [task?.root, point?.root, merge?.root]).filter((root) => root !== undefined))]} />
        {work.open.map((one) => <TaskCard key={one.item.key} one={one} now={now} source={source} decide={decide} onOpen={() => openLaunched(one.item.open, github)} />)}
        {work.open.length ? null : <p className="tkv-none">{t('thread.task.none')}</p>}
        {work.over.length ? (
          <section>
            <Button tone="ghost" type="button" className="tkv-fold" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>{t('thread.task.over')}<small>{work.over.length}</small><Glyph name="chevron" /></Button>
            {unfolded ? work.over.map(({ item, task }) => <OverRow key={item.key} item={item} task={task} onOpen={() => openLaunched(item.open, github)} />) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
