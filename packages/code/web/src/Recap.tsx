import { useQuery } from '@tanstack/react-query';
import { queryClient, queryKeys } from '@omac/cockpit/web/query.ts';
import { api, session } from '@omac/cockpit/web/api.ts';
import { clock } from '@omac/cockpit/web/Chat.tsx';
import { openComposer, updateDraft } from './compose.ts';
import { language, t, tn } from '@omac/cockpit/web/i18n.ts';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { compactCount, lengthOf, tokensOf } from './recaps.ts';
import './Recap.css';

export type RecapCriterion = { criterion: string; status: string; proof: string };
export type RecapData = {
  pr: string | null;
  base: string | null;
  branch: string | null;
  commit: string | null;
  summary: string | null;
  tests: { command: string | null; ok: boolean | null } | null;
  qa: { route: string; summary: string | null; criteria: RecapCriterion[] } | null;
  sentBack: { review: number; qa: number; ci: number };
  shots: string[];
  outcome?: 'merged' | 'closed' | 'discarded' | 'cleaned';
  issue?: { number: number; title: string; url: string } | null;
  prUrl?: string | null;
  seconds?: number | null;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number; costUsd: number | null } | null;
  transcript?: { kind: string } | null;
};
export type RecapRow = { root: string; number: number; project: string; pr: string; base: string; recap: RecapData; posted: boolean; ts: number; seen: boolean };
type TranscriptMessage = { id: string | number; role: string; text?: string; detail?: string };

export const recapShotUrl = (row: RecapRow, name: string) =>
  `/api/recap/shot?root=${encodeURIComponent(row.root)}&number=${row.number}&name=${encodeURIComponent(name)}&token=${encodeURIComponent(session.get().token)}`;

const OUTCOME = { merged: () => t('recap.outcome.merged'), closed: () => t('recap.outcome.closed'), discarded: () => t('recap.outcome.discarded'), cleaned: () => t('recap.outcome.cleaned') };

const missing = () => <span className="recap-missing">{t('recap.not_reported')}</span>;

function testsLine(tests: RecapData['tests']) {
  if (!tests) return missing();
  const result = tests.ok === true ? <Pill tone="good">{t('recap.tests.passed')}</Pill> : tests.ok === false ? <Pill tone="bad">{t('recap.tests.failed')}</Pill> : missing();
  return (
    <>
      {tests.command ? <code>{tests.command}</code> : null} {result}
    </>
  );
}

export function useRecapReads(root: string) {
  return useQuery({
    queryKey: queryKeys.recaps(root),
    queryFn: async () => {
      const result = await api<{ ok: boolean; recaps: RecapRow[] }>(`/api/recaps?${new URLSearchParams(root ? { root } : {})}`);
      return result.ok ? result.recaps : [];
    },
    refetchInterval: 15000,
  });
}

export async function markSeen(body: { root: string; number: number } | { all: true }) {
  await api('/api/recaps/seen', body);
  await queryClient.invalidateQueries({ queryKey: ['recaps'] });
}

export function followUp(row: RecapRow) {
  const title = row.recap.issue?.title || `#${row.number}`;
  const pr = row.recap.prUrl ?? (row.recap.pr ? `#${row.recap.pr}` : '');
  updateDraft(row.root, { title: t('recap.follow_up.title', { title }), body: t('recap.follow_up.body', { number: row.number, pr: pr || t('recap.not_reported') }), ready: null, error: '' });
  openComposer(row.root);
}

function Transcript({ row }: { row: RecapRow }) {
  const query = useQuery({
    queryKey: ['recaps', 'transcript', row.root, row.number],
    queryFn: async () => (await api<{ ok: boolean; messages: TranscriptMessage[] }>(`/api/recap/transcript?${new URLSearchParams({ root: row.root, number: String(row.number) })}`)).messages ?? [],
    staleTime: Infinity,
  });
  if (query.isError) return missing();
  if (!query.data) return null;
  return (
    <ol className="recap-transcript">
      {query.data.slice(-200).map((message) => (
        <li key={message.id} className={message.role}>
          <b>{message.role}</b>
          <span>{message.text || message.detail || ''}</span>
        </li>
      ))}
    </ol>
  );
}

// The recap of a finished task (#960, #1027): written from the task's own artifacts, a missing one said « not reported ».
// Bare, it is the Inbox's reader body (Mailbox.tsx gives the title and the time): no fold, the outcome and where it went first.
export function RecapView({ row, shotUrl = recapShotUrl, open = true, bare = false, onSeen, onFollowUp }: { row: RecapRow; shotUrl?: (row: RecapRow, name: string) => string; open?: boolean; bare?: boolean; onSeen?: (row: RecapRow) => void; onFollowUp?: (row: RecapRow) => void }) {
  const { recap } = row;
  const sent = recap.sentBack;
  const verdict = recap.qa;
  const outcome = recap.outcome ?? 'merged';
  const where = (
    <>
      <Pill tone={outcome === 'merged' ? 'good' : outcome === 'closed' ? 'warn' : 'dim'}>{OUTCOME[outcome]()}</Pill>
      <span className="recap-where">{recap.pr ? `PR #${recap.pr} → ${recap.base ?? t('recap.not_reported')}` : t('recap.no_pr')}</span>
    </>
  );
  const facts = (
    <>
      <dl className="recap-rows">
        <dt>{t('recap.links')}</dt>
        <dd>
          {recap.issue?.url ? <a href={recap.issue.url} target="_blank" rel="noreferrer">{`#${recap.issue.number}`}</a> : `#${row.number}`}
          {recap.prUrl ? <>{' · '}<a href={recap.prUrl} target="_blank" rel="noreferrer">{`PR #${recap.pr}`}</a></> : null}
        </dd>
        <dt>{t('recap.length')}</dt>
        <dd>{recap.seconds != null ? lengthOf(recap.seconds) : missing()}</dd>
        <dt>{t('recap.usage')}</dt>
        <dd>
          {recap.usage ? t('recap.usage.counts', { tokens: compactCount(tokensOf(recap.usage)), output: compactCount(recap.usage.output) }) + (recap.usage.costUsd != null ? ` · $${recap.usage.costUsd.toFixed(2)}` : '') : missing()}
        </dd>
        <dt>{t('recap.merged')}</dt>
        <dd>
          {recap.branch ? <code>{recap.branch}</code> : missing()}
          {recap.commit ? <code>{recap.commit}</code> : null}
        </dd>
        <dt>{t('recap.report')}</dt>
        <dd>{recap.summary ?? missing()}</dd>
        <dt>{t('recap.tests')}</dt>
        <dd>{testsLine(recap.tests)}</dd>
        <dt>{t('recap.sent_back')}</dt>
        <dd>{t('recap.sent_back.counts', { review: sent.review, qa: sent.qa, ci: sent.ci })}</dd>
        <dt>{t('recap.qa')}</dt>
        <dd>
          {verdict ? (
            <>
              <Pill tone={verdict.route === 'pass' ? 'good' : 'warn'}>{verdict.route}</Pill> {verdict.summary}
              {verdict.criteria.length ? (
                <ul className="recap-criteria">
                  {verdict.criteria.map((one, index) => (
                    <li key={index} className={one.status}>
                      <span className="recap-mark">{one.status === 'ok' ? '✓' : one.status === 'ko' ? '✗' : '?'}</span>
                      <span>
                        {one.criterion}
                        {one.proof ? <em>{one.proof}</em> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : (
            missing()
          )}
        </dd>
      </dl>
      {recap.shots.length ? (
        <div className="recap-shots" aria-label={tn('recap.shots', recap.shots.length)}>
          {recap.shots.map((name) => (
            <a key={name} href={shotUrl(row, name)} target="_blank" rel="noreferrer">
              <img src={shotUrl(row, name)} alt={name} loading="lazy" />
            </a>
          ))}
        </div>
      ) : null}
      <div className="recap-actions">
        {!row.seen && onSeen ? <Button tone="ghost" onClick={() => onSeen(row)}>{t('recap.seen')}</Button> : null}
        {onFollowUp ? <Button tone="ghost" onClick={() => onFollowUp(row)}>{t('recap.follow_up')}</Button> : null}
      </div>
      {recap.transcript && onSeen ? (
        <details className="recap-chat">
          <summary>{t('recap.transcript')}</summary>
          <Transcript row={row} />
        </details>
      ) : null}
    </>
  );
  if (bare)
    return (
      <div className="recap bare">
        <p className="recap-meta">{where}</p>
        {facts}
      </div>
    );
  return (
    <details className={`recap${row.seen ? '' : ' unseen'}`} open={open} onToggle={(event) => { if ((event.currentTarget as HTMLDetailsElement).open && !row.seen) onSeen?.(row); }}>
      <summary>
        <b>{`#${row.number}`}</b>
        {recap.issue?.title ? <span className="recap-title">{recap.issue.title}</span> : null}
        {where}
        <span className="recap-at">{clock(row.ts, language())}</span>
        {row.posted ? <Pill tone="dim">{t('recap.posted')}</Pill> : null}
      </summary>
      {facts}
    </details>
  );
}

export const seenOf = (row: RecapRow) => void markSeen({ root: row.root, number: row.number });

// Settings › Projects › the project › Merged: what finished in the project, most recent first, the one asked unfolded.
export function RecapList({ root, asked = 0 }: { root: string; asked?: number }) {
  const query = useRecapReads(root);
  const rows = query.data ?? (query.isError ? [] : null);
  if (rows === null) return null;
  return (
    <div className="panel">
      <h3>{t('recap.title')}</h3>
      {rows.length ? rows.map((row, index) => <RecapView key={row.number} row={row} open={asked ? row.number === asked : index === 0} onSeen={seenOf} onFollowUp={followUp} />) : <p className="none">{t('recap.none')}</p>}
    </div>
  );
}
