import { useQuery } from '@tanstack/react-query';
import { api } from './api.ts';
import { t } from './i18n.ts';
import { Pill } from './Pill.tsx';
import { queryKeys } from './query.ts';

type BudgetWindow = { label: string; percent: number; reserved: number; margin: number | null; low: number | null; high: number | null; covered: boolean };
export type Budget = {
  ok: boolean;
  state: string;
  vars: Record<string, string>;
  account: string;
  ageSeconds: number | null;
  wait: boolean;
  held: boolean;
  estimate: { source?: string; uncertainty?: string; at?: number; assumptions?: {agent?: string; model?: string; mode?: string; tests?: string}; costUsd?: {low: number; high: number} | null; quota?: Record<string, { low: number; high: number }>; tokens?: { low: number; high: number } | null } | null;
  windows: BudgetWindow[];
  reconciliation?: {covered: boolean; why: string; alone: boolean; scopeChanged: boolean; tokens: {input: number; output: number; cacheRead: number; cacheWrite: number; costUsd: number | null} | null} | null;
  admission: unknown;
};

const reason = (budget: Budget) => {
  const vars = { ...budget.vars, when: budget.vars.when ? new Date(budget.vars.when).toLocaleString() : '' };
  switch (budget.state) {
    case 'ok': return t('budget.state.ok', vars);
    case 'usage_limit': return t('budget.state.usage_limit', vars);
    case 'allowed': return t('budget.state.allowed', vars);
    case 'no_quota': return t('budget.state.no_quota', vars);
    case 'stale_quota': return t('budget.state.stale_quota', vars);
    case 'no_estimate': return t('budget.state.no_estimate', vars);
    case 'estimate_outdated': return t('budget.state.estimate_outdated', vars);
    case 'uncertain': return t('budget.state.uncertain', vars);
    case 'no_calibration': return t('budget.state.no_calibration', vars);
    case 'window_uncovered': return t('budget.state.window_uncovered', vars);
    case 'insufficient': return vars.when ? t('budget.state.insufficient', vars) : t('budget.state.insufficient_undated', vars);
    default: return t('budget.state.off', vars);
  }
};

export function useBudget(root: string, number: string, agent: string, mode: string) {
  const query = useQuery({
    queryKey: queryKeys.budget(root, number, agent, mode),
    queryFn: async () => {
      const result = await api<Budget>(`/api/budget?${new URLSearchParams({ root, number, agent, mode })}`);
      return result.ok ? result : null;
    },
    enabled: !!number,
    refetchInterval: 15000,
  });
  return number ? (query.data ?? null) : null;
}

const verdictOf = (state: string) =>
  state === 'ok' || state === 'allowed' ? { tone: 'good', text: t('budget.verdict.fits') }
  : state === 'insufficient' || state === 'usage_limit' ? { tone: 'bad', text: t('budget.verdict.short') }
  : state === 'off' || !state ? { tone: 'dim', text: t('budget.verdict.off') }
  : { tone: 'warn', text: t('budget.verdict.unsure') };

const meterTone = (percent: number) => (percent >= 90 ? 'bad' : percent >= 70 ? 'warn' : 'good');

export function BudgetNote({ budget, held }: { budget: Budget; held: boolean }) {
  const estimate = budget.estimate;
  const quotaRows = Object.entries(estimate?.quota ?? {});
  const verdict = verdictOf(budget.state);
  const facts = [
    budget.account ? t('budget.account', { account: budget.account }) : '',
    budget.ageSeconds === null ? t('budget.quota_unknown') : t('budget.quota_age', { age: Math.floor(budget.ageSeconds / 60) }),
    ...(estimate
      ? [
          t('budget.estimate', { source: estimate.source ?? '?', level: estimate.uncertainty ?? '?' }),
          t('budget.assumptions', { agent: estimate.assumptions?.agent || '?', model: estimate.assumptions?.model || '?', mode: estimate.assumptions?.mode || '?', tests: estimate.assumptions?.tests || '?' }),
          estimate.at ? t('budget.estimated_at', { date: new Date(estimate.at * 1000).toLocaleString() }) : '',
          estimate.costUsd ? t('budget.cost', { low: estimate.costUsd.low, high: estimate.costUsd.high }) : '',
          ...quotaRows.map(([kind, range]) => t('budget.estimate_quota', { label: kind, low: range.low, high: range.high })),
          estimate.tokens ? t('budget.estimate_tokens', { low: estimate.tokens.low, high: estimate.tokens.high }) : '',
        ]
      : [t('budget.estimate_none')]),
  ].filter(Boolean);
  return (
    <div className="budget-card" role="status">
      <div className="budget-verdict">
        <Pill tone={verdict.tone}>{verdict.text}</Pill>
        <p>{reason(budget)}</p>
      </div>
      {budget.windows.length ? (
        <ul className="budget-windows">
          {budget.windows.map((budgetWindow) => (
            <li key={budgetWindow.label}>
              <div className="budget-window-head">
                <span>{budgetWindow.label}</span>
                <span className="mono">{`${Math.floor(budgetWindow.percent)} %`}</span>
              </div>
              <span className={`budget-bar ${meterTone(budgetWindow.percent)}`}>
                <i style={{ width: `${Math.max(0, Math.min(100, budgetWindow.percent))}%` }} />
              </span>
              <p>
                {budgetWindow.covered
                  ? t('budget.window', { label: budgetWindow.label, percent: Math.floor(budgetWindow.percent), reserved: Math.ceil(budgetWindow.reserved), margin: Math.floor(budgetWindow.margin ?? 0) })
                  : t('budget.window_open', { label: budgetWindow.label, percent: Math.floor(budgetWindow.percent) })}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="budget-facts">
        {facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
        {budget.reconciliation ? (
          <li>
            {budget.reconciliation.tokens ? t('budget.observed', { input: budget.reconciliation.tokens.input, output: budget.reconciliation.tokens.output, cacheRead: budget.reconciliation.tokens.cacheRead, cacheWrite: budget.reconciliation.tokens.cacheWrite }) : t('budget.observed_unknown', { reason: budget.reconciliation.why })}
            {!budget.reconciliation.alone || budget.reconciliation.scopeChanged ? ` ${t('budget.observed_partial')}` : ''}
          </li>
        ) : null}
      </ul>
      <p className="budget-foot">
        {t('budget.limits')}
        {held ? ` ${t('budget.held')}` : ''}
      </p>
    </div>
  );
}
