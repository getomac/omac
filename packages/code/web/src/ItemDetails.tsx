import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { act } from '@omac/cockpit/web/api.ts';
import { queryKeys, readText } from '@omac/cockpit/web/query.ts';
import { ask } from '@omac/cockpit/web/Ask.tsx';
import { jobs } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Markdown } from '@omac/cockpit/web/conversation/index.ts';
import { type ChipSpec, runningJob } from '@omac/cockpit/web/model.ts';
import { Chip } from '@omac/cockpit/web/List.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Job, Row } from '@omac/cockpit/web/types.ts';
import { jobShort } from '@omac/cockpit/web/jobText.ts';
import { Loader } from '@omac/cockpit/web/Loader.tsx';

export const itemId = (row: Row) => `${row.root}#${row.number}`;

export const useItemJob = (row: Row): Job | null => {
  const list = useSelector(jobs, (state) => state.list);
  return runningJob(list, [itemId(row)]);
};

export function BusyNote({ job }: { job: Job }) {
  return (
    <span className="note busy">
      <Loader label={jobShort(job)} />
    </span>
  );
}

export type Details = {
  body?: string;
  state?: string;
  author?: string;
  head?: string;
  base?: string;
  checks?: { name: string; state: string }[];
  commits?: { oid: string; headline: string }[];
  reviews?: { state: string; body?: string; author?: string; createdAt?: string }[];
  comments?: { body?: string; author?: string; createdAt?: string }[];
};

const checkTone = (state: string) => (/fail|error/i.test(state) ? 'bad' : /success|pass/i.test(state) ? 'good' : 'warn');

export function DetailsPanel({ root, kind, number, hideBody, onLoad }: { root: string; kind: 'pr' | 'issue'; number: string; hideBody?: boolean; onLoad?: (details: Details | null) => void }) {
  const query = useQuery({ queryKey: queryKeys.details(root, kind, number), queryFn: () => readText('details', [root, kind, number], true), staleTime: 30000 });
  const state = useMemo<{ raw: string; details: Details | null } | 'loading' | 'failed'>(() => {
    if (query.data === undefined) return query.isError ? 'failed' : 'loading';
    try {
      return { raw: query.data, details: JSON.parse(query.data) as Details };
    } catch {
      return { raw: query.data, details: null };
    }
  }, [query.data, query.isError]);
  useEffect(() => {
    if (typeof state === 'object') onLoad?.(state.details);
  }, [state]);
  if (state === 'loading') return <div className="panel"><div className="placeholder"><Loader label={kind === 'pr' ? t('details.loading_pr', { number }) : t('details.loading_issue', { number })} /></div></div>;
  if (state === 'failed') return <div className="panel" />;
  if (!state.details) return <div className="panel"><pre className="screen">{state.raw}</pre></div>;
  const d = state.details;
  const notes = [...(d.reviews ?? []).map((review) => ({ ...review, label: review.state })), ...(d.comments ?? []).map((comment) => ({ ...comment, label: '' }))]
    .filter((note) => note.body)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const headline = [d.state, d.author, d.head && `${d.head} → ${d.base}`].filter(Boolean).join(' · ');
  return (
    <div className="panel">
      <h3>{headline}</h3>
      {hideBody ? null : d.body ? (
        <div className="body">
          <Markdown text={d.body} />
        </div>
      ) : (
        <p className="none">{t('proof.no_description')}</p>
      )}
      {d.checks?.length ? (
        <>
          <h3>{t('proof.checks')}</h3>
          <ul className="rows">
            {d.checks.map((check) => (
              <li key={check.name}>
                <span className="grow">{check.name}</span>
                <Chip chip={{ text: check.state.toLowerCase(), tone: checkTone(check.state) } satisfies ChipSpec} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {d.commits?.length ? (
        <>
          <h3>{t('proof.commits')}</h3>
          <ul className="rows">
            {d.commits.map((commit) => (
              <li key={commit.oid}>
                <span className="num">{commit.oid}</span>
                <span className="grow">{commit.headline}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {notes.length ? (
        <>
          <h3>{t('proof.conversation')}</h3>
          {notes.map((note, index) => (
            <div className="msg agent" key={index}>
              <div className="bubble">
                <Markdown text={note.body ?? ''} />
              </div>
              <div className="meta">{[note.author, note.label.toLowerCase()].filter(Boolean).join(' · ')}</div>
            </div>
          ))}
        </>
      ) : null}
    </div>
  );
}

export async function askMerge(root: string, number: string) {
  let last = 'squash';
  try {
    last = localStorage.getItem('omac.merge') || last;
  } catch {}
  const answer = await ask({
    title: t('ask.merge_title', { number }),
    choices: [
      { label: t('ask.merge_commit'), value: 'merge' },
      { label: t('ask.squash'), value: 'squash' },
      { label: t('ask.rebase'), value: 'rebase' },
    ].map((choice) => ({ ...choice, main: choice.value === last })),
  });
  if (!answer) return;
  try {
    localStorage.setItem('omac.merge', answer.value);
  } catch {}
  void act('merge', [root, number, answer.value]);
}

// How to close issue NUMBER, as GitHub closes one: its reason, or null when you gave up.
export async function closeReason(number: string): Promise<string | null> {
  const answer = await ask({
    title: t('ask.close.title', { number }),
    text: t('ask.close.text'),
    choices: [
      { label: t('ask.close.not_planned'), value: 'not planned' },
      { label: t('ask.close.completed'), value: 'completed', tone: 'danger', main: true },
    ],
  });
  return answer ? answer.value : null;
}

export async function askClose(root: string, number: string) {
  const reason = await closeReason(number);
  if (reason) void act('close', [root, number, reason]);
}
