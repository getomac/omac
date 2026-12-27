import { Skeleton } from './Skeleton.tsx';
import { EmptyState } from './EmptyState.tsx';
import { useEffect } from 'react';
import { api, noAnswer } from './api.ts';
import { Button } from './Button.tsx';
import { t, language } from './i18n.ts';
import { ItemSection } from './Items.tsx';
import { createStore, useSelector } from './store.ts';

export type Change = { hash: string; time: number; subject: string; pr: number | null };

const PULLS = 'https://github.com/oma-suite/omac/pull/';

const changelog = createStore({ commits: [] as Change[], more: false, loaded: false, loading: false, error: '' });

async function loadChangelog(more: boolean) {
  if (changelog.get().loading) return;
  changelog.set({ loading: true, error: '' });
  try {
    const offset = more ? changelog.get().commits.length : 0;
    const result = await api<{ ok: boolean; commits?: Change[]; more?: boolean; output?: string }>(`/api/changelog?offset=${offset}`);
    if (!result.ok) changelog.set({ error: result.output || t('changelog.load_failed'), loaded: true, loading: false });
    else changelog.set({ commits: more ? [...changelog.get().commits, ...(result.commits ?? [])] : (result.commits ?? []), more: Boolean(result.more), loaded: true, loading: false });
  } catch (error) {
    if ((error as Error).message === 'token') changelog.set({ loading: false });
    else changelog.set({ error: noAnswer(error), loaded: true, loading: false });
  }
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

export function dayLabel(time: number, now: Date = new Date()): string {
  const day = new Date(time * 1000);
  const days = Math.round((startOfDay(now) - startOfDay(day)) / 86_400_000);
  if (days === 0) return t('changelog.today');
  if (days === 1) return t('changelog.yesterday');
  return day.toLocaleDateString(language() || [], { weekday: 'long', day: 'numeric', month: 'long', ...(day.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

export function groupByDay(commits: Change[], now: Date = new Date()): [string, Change[]][] {
  const days = new Map<string, Change[]>();
  for (const commit of commits) {
    const label = dayLabel(commit.time, now);
    days.set(label, [...(days.get(label) ?? []), commit]);
  }
  return [...days];
}

export function ChangelogEntries({ commits, now }: { commits: Change[]; now?: Date }) {
  return (
    <>
      {groupByDay(commits, now).map(([day, changes]) => (
        <ItemSection key={day} id={`changelog:${day}`} title={day} empty="" tone="secondary" count={changes.length}>
          {changes.map((change) => (
            <div key={change.hash} className="card changelog-row" data-kind="changelog">
              <div className="heading">{change.subject}</div>
              <div className="changelog-meta">
                <code>{change.hash}</code>
                {change.pr ? <a href={`${PULLS}${change.pr}`} target="_blank" rel="noreferrer">#{change.pr}</a> : null}
              </div>
            </div>
          ))}
        </ItemSection>
      ))}
    </>
  );
}

// Settings › Changelog: what the checkout in service shipped, one line per change as its commit says it, newest first.
export function ChangelogBody() {
  const { commits, more, loaded, loading, error } = useSelector(changelog, (state) => state);
  useEffect(() => void loadChangelog(false), []);
  return (
    <div className="changelog">
      {error ? <div className="compose-state bad">{error}</div> : null}
      <ChangelogEntries commits={commits} />
      {!commits.length && !error ? (loaded ? <EmptyState icon="journal" text={t('changelog.empty')} /> : <Skeleton label={t('loader.changelog')} />) : null}
      {more ? (
        <div className="list-actions">
          <Button disabled={loading} onClick={() => void loadChangelog(true)}>{t('changelog.more')}</Button>
        </div>
      ) : null}
    </div>
  );
}
