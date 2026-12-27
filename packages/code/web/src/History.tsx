import type { ReactNode } from 'react';
import { go, useShown } from '@omac/cockpit/web/address.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { domains, link } from '@omac/cockpit/web/data.ts';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { DetailEmpty, DetailHead, ListLoading, ListRow, useRowInSight } from '@omac/cockpit/web/ListDetail.tsx';
import { mailWhen } from '@omac/cockpit/web/mailbox.ts';
import { MessageBody, messageHandlers, useArchivedMessages } from '@omac/cockpit/web/Messages.tsx';
import { type HistoryFilter, HISTORY_FILTERS } from '@omac/cockpit/web/places.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { Tabs } from '@omac/cockpit/web/Tabs.tsx';
import type { Task } from '@omac/cockpit/web/types.ts';
import { select } from '@omac/cockpit/web/ui.ts';
import { type HistoryRow, filteredHistory, historyRows } from './history.ts';
import { RecapView, followUp, seenOf, useRecapReads } from './Recap.tsx';
import { TowerPage } from './TowerPage.tsx';
import './History.css';

// The Agents' History (#1560, #2045), under « Finished » in their panel: one list of what is over, the latest first,
// filtered by its tabs, drawn as the agents are (ListDetail.tsx). The row picked opens beside it: a finished task's recap,
// an archived message (to unarchive), a card's answer, what moved in a task, which opens while it still exists. The filter
// and the row are in the address (/agents?tab=history&source=…&mail=…), so an old link to one of them still opens it.

const FILTER_NAMES: Record<HistoryFilter, () => string> = {
  all: () => t('history.filter.all'), done: () => t('history.filter.done'), cards: () => t('history.filter.cards'), events: () => t('history.filter.events'), archived: () => t('history.filter.archived'),
};

const KIND_NAMES: Record<string, () => string> = {
  merged: () => t('recap.outcome.merged'), closed: () => t('recap.outcome.closed'), discarded: () => t('recap.outcome.discarded'), cleaned: () => t('recap.outcome.cleaned'),
  archived: () => t('history.kind.archived'), dismissed: () => t('history.kind.dismissed'),
  pr: () => t('events.pr'), conflict: () => t('events.conflict'), ci: () => t('events.ci'), stopped: () => t('events.stopped'),
};
const kindName = (row: HistoryRow) => (row.kind === 'cards' && row.what !== 'dismissed' ? t('history.kind.card') : KIND_NAMES[row.what]?.() ?? row.what);

const projectName = (root: string, tasks: Task[]) => tasks.find((task) => task.root === root)?.project || root.split('/').filter(Boolean).pop() || '';

// What the History reads: its rows, whatever the filter, and whether they are all read (FAILED: a part could not be; RETRY).
export type HistoryData = { rows: HistoryRow[]; tasks: Task[]; state: 'ready' | 'loading' | 'failed'; retry?: () => void };

export function History({ wide }: { wide: boolean }) {
  const { source, mail } = useShown();
  const filter = (HISTORY_FILTERS as string[]).includes(source) ? (source as HistoryFilter) : 'all';
  const tasks = useSelector(domains, (state) => state.tasks);
  const events = useSelector(domains, (state) => state.events);
  const proposals = useSelector(domains, (state) => state.agentProposals)?.proposals ?? [];
  const marks = useSelector(domains, (state) => state.feedMarks) ?? [];
  const loaded = useSelector(link, (state) => state.loaded);
  const recapReads = useRecapReads('');
  const archivedReads = useArchivedMessages(true);
  const recaps = recapReads.data ?? [];
  const archived = archivedReads.data ?? [];
  const now = Date.now() / 1000;
  const reads = [recapReads, archivedReads];
  const state = reads.some((read) => read.isError && !read.data) ? 'failed' : !loaded || reads.some((read) => read.isPending) ? 'loading' : 'ready';
  const body = (row: HistoryRow): ReactNode => {
    if (row.kind === 'done') {
      const recap = recaps.find((one) => `done:${one.root}#${one.number}` === row.key);
      return recap ? <RecapView key={row.key} row={recap} bare onSeen={seenOf} onFollowUp={followUp} /> : null;
    }
    if (row.kind === 'archived') {
      const message = archived.find((one) => `messages:${one.id}` === row.key);
      return message ? <MessageBody key={row.key} message={message} tasks={tasks} handlers={messageHandlers} /> : null;
    }
    if (row.kind === 'cards') {
      const proposal = proposals.find((one) => `proposal:${one.id}` === row.key);
      return proposal?.result ? <p className="ld-words history-result">{proposal.result}</p> : null;
    }
    const event = events.find((one) => `events:${one.id}` === row.key);
    return event && tasks.some((task) => task.path === event.path)
      ? <Button tone="primary" onClick={() => select(event.path)}>{t('messages.open_task')}</Button>
      : <p className="ld-words">{t('history.task_gone')}</p>;
  };
  return (
    <HistoryView data={{ rows: historyRows({ recaps, events, archived, proposals, marks, now }), tasks, state, retry: () => reads.forEach((read) => void read.refetch()) }} now={now} wide={wide}
      filter={filter} open={mail} onFilter={(one) => go({ source: one, mail: '' }, 'replace')} onOpen={(key) => go({ mail: key }, wide ? 'replace' : key ? 'push' : 'close')}
      onBack={() => go({ tab: '', source: 'all', mail: '' }, 'close')} body={body} />
  );
}

// The page itself, given its rows: the History's, or a demo's (History.demo.tsx). Wide, the first row is open until one is picked.
export function HistoryView({ data, now, wide, filter, open, onFilter, onOpen, onBack, body }: { data: HistoryData; now: number; wide: boolean; filter: HistoryFilter; open: string; onFilter: (filter: HistoryFilter) => void; onOpen: (key: string) => void; onBack: () => void; body: (row: HistoryRow) => ReactNode }) {
  const { tasks, state, retry } = data;
  const rows = filteredHistory(data.rows, filter);
  const picked = rows.find((row) => row.key === open) ?? (wide ? rows[0] : undefined);
  const list = useRowInSight(wide ? picked?.key ?? '' : '');
  const metaOf = (row: HistoryRow) => [kindName(row), projectName(row.root, tasks)].filter(Boolean).join(' · ');
  const failed = state === 'failed' ? <DetailEmpty icon="warn" tone="bad" title={t('history.failed')} note={t('todo.failed_note')} action={<Button onClick={retry}>{t('jobs.retry')}</Button>} /> : null;
  const nothing = failed ?? (state === 'loading' ? null : <DetailEmpty title={data.rows.length ? t('history.none_here') : t('history.none')} note={data.rows.length ? undefined : t('history.none_note')} />);
  return (
    <TowerPage title={t('history.title')} wide={wide} listRef={list} onBack={onBack} onClose={() => onOpen('')}
      tabs={<Tabs label={t('history.filters')} value={filter} onChange={onFilter} options={HISTORY_FILTERS.map((one) => ({ value: one, label: FILTER_NAMES[one]() }))} />}
      nothing={rows.length ? null : nothing}
      list={(
        <>
          {/* A part of it not read, the rest stands: said over the rows. */}
          {failed && rows.length ? <p className="tower-none history-failed">{t('history.failed')} <button type="button" onClick={retry}>{t('jobs.retry')}</button></p> : null}
          {state === 'loading' && !rows.length ? <ListLoading label={t('history.loading')} /> : null}
          {rows.map((row) => {
            const project = projectName(row.root, tasks);
            const title = row.title || kindName(row);
            return <ListRow key={row.key} id={row.key} project={project} lead={project ? undefined : <Glyph name="check" />} title={row.number && row.title !== `#${row.number}` ? `#${row.number} ${title}` : title} meta={metaOf(row)} end={mailWhen(row.at, language(), now * 1000)} on={wide && row.key === picked?.key} onOpen={() => onOpen(row.key)} />;
          })}
        </>
      )}
      detail={picked ? (
        <div key={picked.key} className="tower-detail">
          <DetailHead project={projectName(picked.root, tasks)} pill={kindName(picked)} tone={picked.kind === 'done' && picked.what === 'merged' ? 'good' : ''} end={mailWhen(picked.at, language(), now * 1000)}>{picked.number ? <span>{`#${picked.number}`}</span> : null}</DetailHead>
          <h2 className="ld-heading">{picked.title || kindName(picked)}</h2>
          <div className="mail-open">{body(picked)}</div>
        </div>
      ) : null}
    />
  );
}
