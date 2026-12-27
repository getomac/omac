import { t } from './i18n.ts';
import type { Pick } from './PickMenu.tsx';

export const isClaudeAccount = (id: string) => id === 'claude' || id.startsWith('claude-');

export const claudeAccountLabel = (id: string) => (id === 'claude' ? 'Claude' : `Claude ${id.slice('claude-'.length)}`);

// An account as the pool names it: Claude, Claude perso.
export const accountName = (id: string) => (isClaudeAccount(id) ? claudeAccountLabel(id) : id.startsWith('codex-') ? `Codex ${id.slice(6)}` : id.charAt(0).toUpperCase() + id.slice(1));

// The account an agent runs on: the one the pool gave it (claude-perso), else its agent's own (claude); '' without an agent.
// A task's agent column names its session (omac-1464, omac-free-…), not its agent (#1464): older tasks without an account used Claude.
export function accountId(agent: string | undefined, account: string | undefined): string {
  if (account && account !== '-') return account;
  if (!agent || agent === '-') return '';
  return isClaudeAccount(agent) || agent === 'codex' ? agent : 'claude';
}

export function accountLabel(agent: string | undefined, account: string | undefined): string {
  const id = accountId(agent, account);
  return id ? accountName(id) : '';
}

export type PoolOption = { id: string; agent: string; current: boolean; state: 'ok' | 'off' | 'signed-out' | 'window'; label: string; percent: number };
export type PoolOptions = { agent?: string; agents?: string[]; orchestrator: boolean; working: boolean; current: string; entries: PoolOption[] };

// The Agent line opens a menu only when there is another account to go to.
export const poolSwitchable = (options: PoolOptions | null | undefined): options is PoolOptions => !!options && options.entries.some((entry) => !entry.current);

// The accounts of the pool as the menu lists them: the account it runs on ticked, an account that cannot be chosen greyed with why
// (at its limit, signed out, switched off), all of them while the agent works; an orchestrator's says it restarts afresh.
export function poolPicks(options: PoolOptions): Pick[] {
  const group = options.orchestrator ? t('pool.menu_fresh') : undefined;
  const picks: Pick[] = options.entries.map((entry) => {
    const why = entry.current ? ''
      : options.working ? t('pool.menu_working')
      : entry.state === 'window' ? t('pool.menu_window', { label: entry.label, percent: entry.percent })
      : entry.state === 'signed-out' ? t('pool.menu_signed_out')
      : entry.state === 'off' ? t('pool.menu_off')
      : '';
    return { value: entry.id, label: accountName(entry.id), hint: why || undefined, disabled: entry.current || !!why, group };
  });
  if (options.current && !picks.some((pick) => pick.value === options.current)) picks.unshift({ value: options.current, label: accountName(options.current), disabled: true, group });
  return picks;
}
