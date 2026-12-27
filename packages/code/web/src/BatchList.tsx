import { useRef, useState, type KeyboardEvent } from 'react';
import { act } from '@omac/cockpit/web/api.ts';
import { ask, confirmed } from '@omac/cockpit/web/Ask.tsx';
import { batchActions, batchState, titled, dropRank, itemActions, movable, progress, shortSha, stepRank, waitsFor, type BatchAction, type ItemAction } from './batch.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { answerRows } from '@omac/cockpit/web/answerOption.ts';
import { ChoiceList } from '@omac/cockpit/web/ChoiceList.tsx';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { Chevron, Glyph, type IconName } from '@omac/cockpit/web/icons.tsx';
import { parkTask, unparkTask } from './actions.ts';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import { domains } from '@omac/cockpit/web/data.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { BatchItem, Task } from '@omac/cockpit/web/types.ts';
import './BatchList.css';

// The card of a batch of tasks (#1253, docs/BATCH.md § 6), in the task's Detail: its issues in order, each with its state, its
// commit (which opens its diff), its summary and its question; the todo items reorder by the handle or Alt+↑/↓; skip, retry,
// answer and add go to the verb batch-item, stop after the item in progress, pause (park) and the PR without the blocked items
// to the batch. What is allowed is decided by batch.ts.

const TONES: Record<string, string> = { done: 'good', doing: 'accent', blocked: 'warn', todo: 'dim', skipped: 'dim' };
const MARKS: Record<string, IconName | undefined> = { done: 'check', blocked: 'alert', skipped: 'dash' };
const STATE_TONES: Record<string, string> = { running: 'accent', waiting: 'warn', ready: 'good', shipped: 'good' };

const stateName = (state: string) => ({ running: t('batch.state.running'), waiting: t('batch.state.waiting'), ready: t('batch.state.ready'), shipped: t('batch.state.shipped') })[state] ?? state;
const itemStateName = (state: string) => ({ todo: t('batch.item.todo'), doing: t('batch.item.doing'), done: t('batch.item.done'), blocked: t('batch.item.blocked'), skipped: t('batch.item.skipped') })[state] ?? state;
const itemActionName = (action: ItemAction) => ({ skip: t('batch.skip'), retry: t('batch.retry'), resume: t('batch.resume'), answer: t('batch.answer') })[action];
const batchActionName = (action: BatchAction) => ({ stop: t('batch.stop'), park: t('batch.park'), unpark: t('batch.unpark'), 'ship-blocked': t('batch.ship_blocked'), add: t('batch.add') })[action];

type Props = { task: Task; items: BatchItem[]; onCommit?: (sha: string) => void };

const primaryOf = (items: BatchItem[], task: Props['task']) => items[0]?.primary || task.issue || '';

export function BatchList({ task, items: given, onCommit }: Props) {
  const backlog = useSelector(domains, (state) => state.backlog);
  const items = titled(given, backlog, task);
  const [open, setOpen] = useState(true);
  const dragged = useRef<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  if (!items.length) return null;
  const root = items[0].root;
  const primary = primaryOf(items, task);
  const counts = progress(items);
  const state = batchState(items, task);
  const doing = items.find((item) => item.state === 'doing');
  const send = (number: string, op: string, value?: string) => act('batch-item', [root, primary, number, op, ...(value === undefined ? [] : [value])]);
  const move = (number: string, rank: number | null) => {
    if (rank === null) return;
    void send(number, 'move', String(rank));
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-item="${number}"]`)?.focus());
  };
  const keys = (event: KeyboardEvent, item: BatchItem) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || !movable(items, item, task)) return;
    event.preventDefault();
    move(item.number, stepRank(items, item.number, event.key === 'ArrowUp' ? -1 : 1));
  };

  const answer = async (item: BatchItem) => {
    const given = await ask<boolean>({
      title: t('batch.answer_title', { number: item.number }),
      text: item.question?.text,
      field: { label: t('batch.answer_label'), placeholder: t('batch.answer_placeholder'), hint: t('batch.answer_hint'), multiline: true, maxLength: 4000 },
      choices: [{ label: t('ask.cancel'), value: false }, { label: t('batch.answer'), value: true, main: true }],
    });
    if (given?.value && given.text.trim()) void send(item.number, 'answer', given.text.trim());
  };
  const itemAction = async (item: BatchItem, action: ItemAction) => {
    if (action === 'answer') return answer(item);
    if (action === 'skip' && !(await confirmed(t('batch.skip_confirm', { number: item.number }), t('batch.skip')))) return;
    void send(item.number, action === 'resume' ? 'retry' : action);
  };
  const batchAction = async (action: BatchAction) => {
    if (action === 'park') return parkTask(task as Task);
    if (action === 'unpark') return unparkTask(task as Task);
    if (action === 'stop' && doing) {
      if (await confirmed(t('batch.stop_confirm', { number: doing.number }), t('batch.stop'))) void send(doing.number, 'stop');
      return;
    }
    if (action === 'ship-blocked') {
      if (await confirmed(tn('batch.ship_blocked_confirm', counts.blocked), t('batch.ship_blocked'))) void send(primary, 'ship-blocked');
      return;
    }
    const added = await ask<boolean>({
      title: t('batch.add_title'),
      field: { label: t('batch.add_label'), placeholder: '123', hint: t('batch.add_hint'), maxLength: 9 },
      choices: [{ label: t('ask.cancel'), value: false }, { label: t('batch.add'), value: true, main: true }],
    });
    const number = added?.text.trim().replace(/^#/, '') ?? '';
    if (added?.value && number) void send(primary, 'add', number);
  };

  const actions = batchActions(items, task);
  return (
    <section className={`batch${open ? ' open' : ''}`} aria-label={t('batch.title')}>
      <header className="batch-head">
        <button type="button" className="batch-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Chevron open={open} className="batch-caret" />
          <b>{t('batch.chip', { done: counts.done, total: counts.total })}</b>
          <span className="batch-bar" aria-hidden><span style={{ transform: `scaleX(${counts.done / counts.total})` }} /></span>
        </button>
        <Pill tone={STATE_TONES[state]} working={state === 'running' && !!doing}>{stateName(state)}</Pill>
        {counts.blocked ? <Pill tone="warn">{tn('batch.blocked_count', counts.blocked)}</Pill> : null}
      </header>
      {open ? (
        <>
          <ol className="batch-items" ref={list}>
            {items.map((item, at) => {
              const waiting = waitsFor(items, item);
              const canMove = movable(items, item, task);
              const allowed = itemActions(items, item, task);
              const inline = item.state === 'todo' || item.state === 'skipped';
              const picks = item.state === 'blocked' && item.question?.by !== 'omac' && !!item.question?.options.length;
              const buttons = allowed.map((action) => (
                <Button key={action} type="button" className={inline ? 'batch-inline' : undefined} tone={(action === 'answer' && !picks) || action === 'resume' ? 'primary' : 'ghost'} onClick={() => void itemAction(item, action)}>
                  {action === 'answer' && picks ? t('batch.answer_other') : itemActionName(action)}
                </Button>
              ));
              return (
                <li
                  key={item.number}
                  data-item={item.number}
                  className={`batch-item ${item.state}`}
                  tabIndex={canMove ? 0 : undefined}
                  onKeyDown={(event) => keys(event, item)}
                  onDragOver={canMove ? (event) => event.preventDefault() : undefined}
                  onDrop={canMove ? () => dragged.current && move(dragged.current, dropRank(items, dragged.current, item.number)) : undefined}
                >
                  <span
                    className={`batch-grip${canMove ? '' : ' off'}`}
                    draggable={canMove}
                    title={canMove ? `${t('batch.drag')} (Alt+↑/↓)` : undefined}
                    aria-hidden
                    onDragStart={() => { dragged.current = item.number; }}
                    onDragEnd={() => { dragged.current = null; }}
                  >
                    <Glyph name="grip" />
                  </span>
                  <span className={`batch-mark ${item.state}`} aria-hidden>{MARKS[item.state] ? <Glyph name={MARKS[item.state] as IconName} /> : at + 1}</span>
                  <div className="batch-body">
                    <div className="batch-line">
                      <span className="batch-title"><span className="batch-no">#{item.number}</span> {item.title || t('batch.untitled')}</span>
                      {inline ? buttons : null}
                      <Pill tone={TONES[item.state] ?? 'dim'} working={item.state === 'doing'}>{itemStateName(item.state)}</Pill>
                    </div>
                    {item.state === 'done' && item.head ? (
                      <div className="batch-meta">
                        <button type="button" className="batch-sha" title={t('batch.commit_open')} disabled={!onCommit} onClick={() => onCommit?.(item.head)}>{shortSha(item.head)}</button>
                        {item.summary ? <span className="batch-summary">{item.summary}</span> : null}
                      </div>
                    ) : null}
                    {waiting.length ? <div className="batch-wait">{t('batch.waits_for', { numbers: waiting.map((number) => `#${number}`).join(', ') })}</div> : null}
                    {item.state === 'todo' && item.answer ? <div className="batch-answer">{t('batch.answered', { answer: item.answer })}</div> : null}
                    {item.state === 'blocked' && item.question ? (
                      <div className="batch-question">
                        <p>{item.question.by === 'omac' ? t('batch.omac_says', { text: item.question.text }) : item.question.text}</p>
                        {item.question.by !== 'omac' && item.question.options.length ? (
                          <div className="batch-options">
                            <ChoiceList choices={answerRows(item.question.options)} onPick={(choice) => send(item.number, 'answer', choice.id)} />
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {allowed.length && !inline ? <div className="batch-actions">{buttons}</div> : null}
                  </div>
                </li>
              );
            })}
          </ol>
          {actions.length ? (
            <div className="batch-foot">
              {actions.map((action) => (
                <Button key={action} type="button" tone={action === 'ship-blocked' ? 'primary' : 'ghost'} onClick={() => void batchAction(action)}>
                  {batchActionName(action)}
                </Button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
