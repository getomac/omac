import { clock } from '@omac/cockpit/web/Chat.tsx';
import { domains } from '@omac/cockpit/web/data.ts';
import { language, t, tn } from '@omac/cockpit/web/i18n.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { QaContract, QaVerdict } from '@omac/cockpit/web/types.ts';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import './Contract.css';
import { Glyph } from '@omac/cockpit/web/icons.tsx';

export const contractOf = (contracts: QaContract[], path: string) => contracts.find((contract) => contract.path === path) ?? null;

// The contract's state as one pill (#810): agreed, amended by the QA, waiting for its answer, or for you after a second amendment.
function contractPill(contract: QaContract) {
  if (contract.state === 'agreed') return { tone: 'good', text: t('contract.agreed') };
  if (contract.state === 'blocked') return { tone: 'bad', text: t('contract.for_you') };
  if (contract.answer?.outcome === 'amend') return { tone: 'warn', text: t('contract.amended', { count: contract.amends }) };
  return { tone: 'dim', text: t('contract.proposed') };
}

// In the chat, in place of the agent's omac report --status contract: its criteria, what the QA said, what comes next.
export function ContractCard({ path }: { path: string }) {
  const contract = useSelector(domains, (state) => contractOf(state.qaContracts, path));
  return contract ? <ContractView contract={contract} /> : null;
}

export function ContractView({ contract }: { contract: QaContract }) {
  const pill = contractPill(contract);
  const answered = contract.state !== 'agreed' && contract.answer ? contract.answer : null;
  const wrong = new Map((answered?.wrong ?? []).map((one) => [one.id, one.problem]));
  const added = new Set(answered?.added ?? []);
  const foot =
    contract.state === 'agreed' ? (
      <>
        <span>{`QA · ${clock(contract.answer?.at ?? contract.ts, language())}`}</span>
        {contract.answer?.summary || t('contract.frozen_hint')}
      </>
    ) : contract.state === 'blocked' ? (
      t('contract.blocked_hint')
    ) : answered ? (
      t('contract.amend_hint')
    ) : (
      t('contract.reading_hint')
    );
  return (
    <div className="plan-card">
      <div className="plan-head">
        <span className="plan-label">{t('contract.title')}</span>
        <span className="plan-title">
          {tn('contract.criteria', contract.criteria.length)}
          {added.size ? ` · ${tn('contract.added_count', added.size)}` : ''}
        </span>
        <Pill tone={pill.tone}>{pill.text}</Pill>
      </div>
      <ol className="contract-rows">
        {contract.criteria.map((one) => (
          <li key={one.id} className={wrong.has(one.id) ? 'wrong' : added.has(one.id) ? 'added' : undefined}>
            <span className="contract-id">{one.id}</span>
            <div>
              <b>
                {one.criterion}
                {added.has(one.id) ? <span className="contract-tag">{t('contract.added_by_qa')}</span> : null}
              </b>
              <p>{one.how}</p>
              {wrong.has(one.id) ? <p className="contract-why">{t('contract.wrong', { problem: wrong.get(one.id) ?? '' })}</p> : null}
            </div>
          </li>
        ))}
      </ol>
      <div className="contract-foot">{foot}</div>
    </div>
  );
}

// At the top of the QA view: the agreed contract, each criterion ticked by QA runs (passes), crossed when the last run failed it.
export function ContractChecks({ contract, verdict }: { contract: QaContract; verdict: QaVerdict | null }) {
  const lastRun = new Map((verdict?.criteria ?? []).flatMap((one) => (one.id ? [[one.id, one] as const] : [])));
  const passed = contract.criteria.filter((one) => one.passes).length;
  return (
    <>
      <div className="qa-head">
        {t('contract.title')}
        <span className="chip">{t('contract.passed', { passed, count: contract.criteria.length })}</span>
        {contract.state === 'agreed' ? <span className="contract-frozen">{t('contract.frozen_since', { time: clock(contract.answer?.at ?? contract.ts, language()) })}</span> : null}
      </div>
      <ol className="contract-rows flat">
        {contract.criteria.map((one) => {
          const run = lastRun.get(one.id);
          const failed = !one.passes && run?.status === 'ko';
          return (
            <li key={one.id}>
              <span className={`qa-mark ${one.passes ? 'good' : failed ? 'bad' : 'dim'}`}><Glyph name={one.passes ? 'check' : failed ? 'close' : 'dash'} /></span>
              <span className="contract-id">{one.id}</span>
              <div>
                <b>{one.criterion}</b>
                {failed && run?.proof.trim() ? <p className="contract-why">{t('contract.last_run', { proof: run.proof.trim() })}</p> : null}
                {!one.passes && !failed ? <p>{t('contract.not_run')}</p> : null}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
