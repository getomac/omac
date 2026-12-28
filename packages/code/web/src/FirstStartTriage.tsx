// omac — her first triage in the guided first start (#1896, #2100): what the
// Core counts (packages/code/core/firstTriage.ts), never a progress made up. The mails are sorted by batches of 50 at
// most: the figures move by steps, the answers prepared one by one. She may go on to the last step at any time.
import type { CSSProperties } from 'react';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { Missing, type Drafts, type DraftsHandlers } from './FirstStartDrafts.tsx';
import { ServiceRow, clientColor } from './FirstStartParts.tsx';

type Verdict = 'decide' | 'inform' | 'ignore';
export type TriageProgress = {
  phase: 'reading' | 'sorting' | 'preparing' | 'held' | 'done' | 'empty' | 'failed';
  cause: '' | 'refused' | 'quota' | 'unreachable' | 'claude_refused' | 'claude_limit' | 'claude_silent' | 'absent' | 'stopped';
  mails: boolean; total: number; sorted: number; tally: Record<Verdict, number>;
  toPrepare: number; prepared: number; unprepared: number; decisions: number;
  latest: { id: number; client: number | null; title: string; verdict: Verdict }[];
};
export type TriageHandlers = DraftsHandlers & { retryTriage: () => void; accounts: () => void; onward: () => void; home: () => void };

export const triageEnded = (triage: TriageProgress | null | undefined) => !!triage && ['done', 'empty', 'failed'].includes(triage.phase);

function verdictWord(verdict: Verdict) {
  if (verdict === 'decide') return t('first.triage.decide');
  return verdict === 'inform' ? t('first.triage.inform') : t('first.triage.ignored');
}

function title({ phase }: TriageProgress) {
  if (phase === 'done') return t('first.triage.done');
  if (phase === 'held') return t('first.triage.held');
  return phase === 'reading' ? t('first.triage.reading') : t('first.triage.sorting');
}

const counted = ({ mails, sorted, total }: TriageProgress) => (mails ? t('first.triage.mails', { n: sorted, total }) : t('first.triage.messages', { n: sorted, total }));

function Progress({ triage }: { triage: TriageProgress }) {
  const { phase, total, sorted, tally, prepared, toPrepare, latest } = triage;
  const reading = phase === 'reading';
  return (
    <>
      {reading ? null : (
        <div className="fs-tally">
          <div className={tally.decide || phase !== 'done' ? 'w' : 'calm'}><b>{tally.decide}</b><span>{t('first.triage.decide')}</span></div>
          <div><b>{tally.inform}</b><span>{t('first.triage.inform')}</span></div>
          <div><b>{tally.ignore}</b><span>{t('first.triage.ignore')}</span></div>
        </div>
      )}
      <div className="fs-prog">
        {reading ? null : <div><i style={{ transform: `scaleX(${total ? sorted / total : 1})` }} /></div>}
        <p>
          <span role="status">{phase === 'done' ? <Glyph name="check" /> : phase === 'held' ? <Glyph name="pause" /> : <i className="fs-spin" />}{title(triage)}</span>
          {reading ? null : <span>{counted(triage)}</span>}
        </p>
        {toPrepare ? <p>{phase === 'done' && prepared === toPrepare ? tn('first.triage.prepared', prepared) : t('first.triage.preparing', { n: prepared, total: toPrepare })}</p> : null}
      </div>
      {latest.length ? (
        <div className="fs-feed">
          {latest.map((one) => (
            <div key={one.id} className={`fs-in ${one.verdict}`}>
              <i style={{ '--c': one.client !== null ? clientColor(one.client) : 'var(--line-strong)' } as CSSProperties} /><em title={one.title}>{one.title}</em><small>{verdictWord(one.verdict)}</small>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

// Why is said beside (firstStartSpeech.ts): here, what is kept and the way on.
function Failed({ triage, on }: { triage: TriageProgress; on: TriageHandlers }) {
  const { cause, sorted, total } = triage;
  const further = <button type="button" className={cause === 'absent' ? 'primary' : 'ghost'} onClick={on.onward}>{cause === 'absent' ? t('first.next') : t('first.triage.not_now')}</button>;
  if (cause === 'absent') return <div className="fs-acts fs-in">{further}<button type="button" className="secondary" onClick={on.accounts}>{t('first.triage.connect')}</button></div>;
  const none = () => undefined;
  return (
    <div className="fs-in">
      <div className="fs-box">
        {cause === 'stopped'
          ? <ServiceRow logos={['claude']} name={t('first.triage.kept', { n: sorted, total })} sub={tn('first.triage.left', total - sorted)} state="ko" onConnect={none} />
          : <ServiceRow logos={['gmail']} name={t('first.triage.your_mails')} sub={t('first.triage.untouched')} state="ko" onConnect={none} />}
      </div>
      <div className="fs-acts fs-foot">
        {cause === 'refused' ? <button type="button" className="primary" onClick={on.accounts}>{t('first.triage.reconnect')}</button>
          : cause === 'claude_refused' ? <button type="button" className="primary" onClick={on.accounts}>{t('first.triage.give_back')}</button>
          : <button type="button" className="primary" onClick={on.retryTriage}>{cause === 'stopped' ? t('first.triage.resume') : t('first.svc.retry')}</button>}
        {further}
      </div>
    </div>
  );
}

const Reading = () => <p className="fs-wait" role="status"><i className="fs-spin" />{t('first.triage.reading')}</p>;

export function Triage({ triage, drafts, on }: { triage: TriageProgress | null; drafts: Drafts; on: TriageHandlers }) {
  if (!triage) return <Reading />;
  const { phase, decisions } = triage;
  if (phase === 'failed') return <Failed triage={triage} on={on} />;
  const ended = phase === 'done' || phase === 'empty';
  return (
    <>
      {phase === 'empty' ? null : <Progress triage={triage} />}
      <div className="fs-acts fs-foot">
        {ended ? <button type="button" className="primary" onClick={on.onward}>{t('first.next')}</button> : null}
        <button type="button" className="ghost" onClick={on.home}>{t('first.triage.home_now')}</button>
        {ended ? null : <><button type="button" className="ghost" onClick={on.onward}>{t('first.next')}</button><small>{t('first.triage.goes_on')}</small></>}
      </div>
      {ended && (drafts === 'absent' || drafts === 'skip') ? <Missing on={on}><p><b>{decisions ? t('first.drafts.remind') : t('first.drafts.remind_none')}</b></p></Missing> : null}
    </>
  );
}
