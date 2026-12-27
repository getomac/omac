import { language, t } from './i18n.ts';
import { usage } from './panels.ts';
import { DEFAULT_DAILY_SHARE, QUOTA_ACCOUNTS, poolPaces, worstPace, type QuotaRecord, type WeeklyPace } from './quota.ts';
import { claudeAccountLabel, isClaudeAccount } from './claudeAccounts.ts';
import { useSelector } from './store.ts';
import { useTick } from './hooks.ts';

const POINT_STEP = 1;

export function paceMessage(pace: WeeklyPace, account = ''): string {
  const reset = new Date(pace.resetsAt).toLocaleString(language() || [], { weekday: 'long', hour: '2-digit', minute: '2-digit' });
  const days = Math.abs(pace.gapDays).toFixed(1);
  const points = Math.round(Math.abs(pace.gap) / POINT_STEP);
  const values = { used: Math.round(pace.used), planned: Math.round(pace.planned), share: pace.dailyShare, points, days, reset };
  const gap = Math.round(pace.gap);
  const text = gap > 0 ? t('pace.ahead', values) : gap < 0 ? t('pace.behind', values) : t('pace.even', values);
  return (account ? `${account} · ` : '') + text;
}

// The pool's weekly paces, one per Claude account, for each account's tab (the worst is useWeeklyPace's).
export function useWeeklyPaces() {
  const agents = useSelector(usage, (state) => state.agents);
  useTick(60000);
  const claudes = agents.filter((agent) => isClaudeAccount(agent.id) && QUOTA_ACCOUNTS.includes(agent.id));
  return poolPaces(claudes as QuotaRecord[], Date.now(), DEFAULT_DAILY_SHARE);
}

export function useWeeklyPace() {
  const agents = useSelector(usage, (state) => state.agents);
  useTick(60000);
  const claudes = agents.filter((agent) => isClaudeAccount(agent.id) && QUOTA_ACCOUNTS.includes(agent.id));
  const found = worstPace(claudes as QuotaRecord[], Date.now(), DEFAULT_DAILY_SHARE);
  return found ? { pace: found.pace, message: paceMessage(found.pace, claudes.length > 1 ? claudeAccountLabel(found.id) : '') } : null;
}
