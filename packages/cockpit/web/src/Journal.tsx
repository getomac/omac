import { Skeleton } from './Skeleton.tsx';
import { EmptyState } from './EmptyState.tsx';
import { useEffect, useMemo } from 'react';
import { api, noAnswer, toast } from './api.ts';
import { t, language } from './i18n.ts';
import { actionSummary, identifierWords } from './journalWords.ts';
import { byDay, mergedRows } from './journalRows.ts';
import { Chip } from './List.tsx';
import { type ChipSpec } from './model.ts';
import { settingCall } from './settings.ts';
import { createStore, useSelector } from './store.ts';
import { Button } from './Button.tsx';
import { useWide } from './Items.tsx';
import { PanelGroup, PanelRow, PanelToggle } from './SidePanel.tsx';
import { SystemPanel } from './System.tsx';
import { Tabs } from './Tabs.tsx';
import { ProjectIcon } from './ProjectIcon.tsx';
import './Journal.css';

type Entry = { ts: number; source: string; project: string; kind: string; summary: string; detail: string; origin: string };

const SOURCES = ['supervise', 'anomaly', 'sent', 'action', 'notify', 'pool'];
const sourceName = (source: string) =>
  ({ supervise: t('journal.source.supervise'), anomaly: t('journal.source.anomaly'), sent: t('journal.source.sent'), action: t('journal.source.action'), notify: t('journal.source.notify'), pool: t('journal.source.pool') })[source] ?? source;
const SOURCE_TONES: Record<string, ChipSpec['tone']> = { supervise: 'accent', anomaly: 'bad', sent: 'good', action: 'accent', notify: 'dim' };
const originName = (origin: string) =>
  ({ cockpit: t('journal.origin.cockpit'), watch: t('journal.origin.watch'), terminal: t('journal.origin.terminal') })[origin] ?? origin;
const ORIGIN_TONES: Record<string, ChipSpec['tone']> = { cockpit: 'accent', watch: 'warn', terminal: 'dim' };
const DONE_ALONE = ['', 'watch'];
const WEEK = 7 * 86400;
const REFRESH_MS = 15000;

const journal = createStore({ rows: [] as Entry[], error: '', loaded: false, source: '', alone: false, open: '' });

// A line's kind in words; an identifier the catalogue does not know is said with spaces (prim agent prompt).
const KIND_WORDS: Record<string, () => string> = {
  done: () => t('journal.kind.done'), failed: () => t('journal.kind.failed'), allow: () => t('journal.kind.allow'), deny: () => t('journal.kind.deny'),
  ask: () => t('journal.kind.ask'), relayed: () => t('journal.kind.relayed'), retry: () => t('journal.kind.retry'),
  prim_agent_prompt: () => t('journal.kind.prim_agent_prompt'), board_feedback: () => t('journal.kind.board_feedback'),
};

// An action's summary in the page's words (journalWords.ts); any other line as omac journal wrote it.
const summaryWords = (entry: Entry) => {
  const action = entry.source === 'action' ? actionSummary(entry.summary) : null;
  if (!action) return entry.summary;
  const verb = identifierWords(action.verb);
  const params = { verb, name: action.name, seconds: action.seconds, follow: action.followUps };
  return action.followUps ? t('journal.action.took_follow', params) : t('journal.action.took', params);
};

const rowKey = (entry: Entry) => `${entry.ts}:${entry.source}:${entry.kind}:${entry.summary}`;

const keyed = (entries: Entry[]) => {
  const seen = new Map<string, number>();
  return entries.map((entry) => {
    const base = rowKey(entry);
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return { entry, id: `${base}:${occurrence}` };
  });
};

// The week the first time, then only what is as recent as the newest row or more (journalRows.ts).
async function loadJournal() {
  const oldest = Math.floor(Date.now() / 1000) - WEEK;
  const { rows, loaded } = journal.get();
  const newest = loaded && rows.length ? rows[0].ts : 0;
  const params = new URLSearchParams({ since: String(newest || oldest) });
  try {
    const result = await api<{ ok: boolean; rows?: Entry[]; output?: string }>(`/api/journal?${params}`);
    const fresh = result.rows ?? [];
    const next = newest ? mergedRows(journal.get().rows, fresh, newest, oldest) : fresh;
    journal.set(result.ok ? { rows: next, error: '', loaded: true } : { error: result.output || t('journal.load_failed'), loaded: true });
  } catch (error) {
    if ((error as Error).message !== 'token') journal.set({ error: noAnswer(error), loaded: true });
  }
}

const dayOf = (ts: number) => new Date(ts * 1000).toLocaleDateString(language() || [], { weekday: 'long', day: 'numeric', month: 'long' });
const timeOf = (ts: number) => new Date(ts * 1000).toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' });

// A Bash command the Supervisor asked you about: "Always allow" adds a rule for the commands
// like it (omac supervise allow-like decides the pattern, and refuses the risky ones).
const askedCommand = (entry: Entry) =>
  entry.source === 'supervise' && entry.kind === 'ask' ? /^ask Bash: (.+)$/.exec(entry.summary)?.[1]?.replace(/…$/, '').trim() || '' : '';

async function allowLike(command: string) {
  const result = await settingCall('supervise-allow', ['Bash', command]);
  if (result) toast(String(result.output ?? '').trim() || t('journal.allowed'));
}

// One event as a row of the day's table: the time, the project, what happened, and where it came from. A click unfolds its
// detail under it, across the row; a Bash command the Supervisor asked about offers "Always allow" there.
function JournalRow({ entry, id }: { entry: Entry; id: string }) {
  const open = useSelector(journal, (state) => state.open === id);
  const asked = askedCommand(entry);
  return (
    <div className={`jt-entry${open ? ' open' : ''}`}>
      <button className="jt-row" data-kind="journal" aria-expanded={open} onClick={() => journal.set({ open: open ? '' : id })}>
        <span className="jt-time">{timeOf(entry.ts)}</span>
        <span className="jt-project">
          {entry.project ? (
            <>
              <ProjectIcon name={entry.project} size={14} />
              <span className="jt-name">{entry.project}</span>
            </>
          ) : null}
        </span>
        <span className="jt-what">
          <span className="jt-summary" title={entry.summary}>{summaryWords(entry)}</span>
          {entry.kind ? <span className="jt-kind">{KIND_WORDS[entry.kind]?.() ?? identifierWords(entry.kind)}</span> : null}
        </span>
        <span className="jt-source">
          <Chip chip={{ text: sourceName(entry.source), tone: SOURCE_TONES[entry.source] }} />
          {entry.origin ? <Chip chip={{ text: originName(entry.origin), tone: ORIGIN_TONES[entry.origin] }} /> : null}
        </span>
      </button>
      {open ? <pre className="jt-detail">{entry.detail || t('journal.no_detail')}</pre> : null}
      {open && asked ? (
        <div className="jt-actions">
          <button onClick={() => void allowLike(asked)}>{t('journal.always_allow')}</button>
        </div>
      ) : null}
    </div>
  );
}

export function JournalList() {
  const wide = useWide();
  const { rows, error, loaded, source, alone } = useSelector(journal, (state) => state);
  useEffect(() => {
    void loadJournal();
    const timer = setInterval(() => void loadJournal(), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  const shown = useMemo(
    () => keyed(rows).filter(({ entry }) => (!source || entry.source === source) && (!alone || DONE_ALONE.includes(entry.origin))),
    [rows, source, alone],
  );
  const days = useMemo(() => byDay(shown, (item) => dayOf(item.entry.ts)), [shown]);
  return (
    <div className="jt-view">
      {wide ? (
        <SystemPanel>
          <PanelGroup label={t('journal.sources')}>
            {['', ...SOURCES].map((name) => <PanelRow key={name} label={name ? sourceName(name) : t('journal.all')} on={source === name} onClick={() => journal.set({ source: name })} />)}
          </PanelGroup>
        </SystemPanel>
      ) : null}
      <div className="view-bar ld-bar">
      {wide ? <PanelToggle /> : null}
      <h1>{t('view.journal')}</h1>
      {wide ? null : <Tabs label={t('journal.sources')} value={source} onChange={(name) => journal.set({ source: name })}
        options={['', ...SOURCES].map((name) => ({ value: name, label: name ? sourceName(name) : t('journal.all') }))} />}
      <Button tone="ghost" className={`view-bar-end jt-alone${alone ? ' on' : ''}`} aria-pressed={alone} onClick={() => journal.set({ alone: !alone })}>
        {t('journal.alone')}
      </Button>
      </div>
      {error ? <div className="compose-state bad">{error}</div> : null}
      {days.map(([day, items]) => (
        <section key={day} className="jt-day" aria-label={day}>
          <div className="jt-head" aria-hidden="true">
            <span>{day}</span>
            <span>{t('journal.col.project')}</span>
            <span>{t('journal.col.event')}</span>
            <span>{t('journal.col.source')}</span>
          </div>
          {items.map(({ entry, id }) => (
            <JournalRow key={id} entry={entry} id={id} />
          ))}
        </section>
      ))}
      {!shown.length && !error ? (loaded ? <EmptyState icon="journal" text={t('journal.empty')} /> : <Skeleton label={t('loader.journal')} rows={8} />) : null}
    </div>
  );
}
