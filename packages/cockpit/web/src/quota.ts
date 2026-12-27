export const QUOTA_ACCOUNTS = ['claude', 'claude-perso'];

const STALE_AFTER_MS = 15 * 60 * 1000;
const LOW_LEFT = 0.3;
const CRITICAL_LEFT = 0.1;

export type QuotaLimit = { title?: string; label?: string; percent: number | string; resetsAt?: string };
export type QuotaRecord = { id: string; limits?: QuotaLimit[]; limitsStale?: boolean; limitsFetchedAt?: number; updatedAt?: string; usageStatusText?: string };
export type QuotaWindow = { left: number; resetsAt: string };
export type Quota = { short: QuotaWindow | null; week: QuotaWindow | null; measuredAt: number | null; stale: boolean; asleep: boolean; status: string };

const isShort = (label: string) => /session|\b\d+-hour\b/i.test(label);
const isWeek = (label: string) => /weekly|7-day/i.test(label);

function shareOf(limits: QuotaLimit[]): (value: number | string) => number | null {
  const numbers = limits.map((limit) => (typeof limit.percent === 'number' ? limit.percent : Number.NaN)).filter((n) => Number.isFinite(n) && n >= 0);
  const asShare = numbers.length > 0 && numbers.every((n) => n <= 1);
  return (value) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
    return Math.min(1, asShare ? value : value / 100);
  };
}

function windowOf(limits: QuotaLimit[], match: (label: string) => boolean, share: (value: number | string) => number | null): QuotaWindow | null {
  const limit = limits.find((entry) => !entry.title && match(entry.label ?? ''));
  const used = limit ? share(limit.percent) : null;
  return limit && used !== null ? { left: 1 - used, resetsAt: limit.resetsAt ?? '' } : null;
}

export function quotaOf(agent: QuotaRecord | undefined, now: number): Quota {
  if (!agent) return { short: null, week: null, measuredAt: null, stale: false, asleep: false, status: '' };
  const limits = agent.limits ?? [];
  const share = shareOf(limits);
  const short = windowOf(limits, isShort, share);
  const week = windowOf(limits, isWeek, share);
  const fetched = Number(agent.limitsFetchedAt) || (agent.updatedAt ? Date.parse(agent.updatedAt) : 0);
  const measuredAt = Number.isFinite(fetched) && fetched > 0 ? fetched : null;
  const stale = !!agent.limitsStale || (measuredAt !== null && now - measuredAt > STALE_AFTER_MS);
  return { short, week, measuredAt, stale, asleep: !!short && short.left <= 0, status: agent.usageStatusText ?? '' };
}

export const toneOf = (left: number | null): 'unknown' | 'ok' | 'low' | 'critical' =>
  left === null ? 'unknown' : left <= CRITICAL_LEFT ? 'critical' : left <= LOW_LEFT ? 'low' : 'ok';

export const leftPercent = (window: QuotaWindow | null) => (window ? Math.round(window.left * 100) : null);

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_DAILY_SHARE = 14;
const AMBER_DAYS = 0.5;

export type WeeklyPace = { used: number; planned: number; gap: number; gapDays: number; dailyShare: number; resetsAt: string; level: 'good' | 'warn' | 'bad' };

export function weeklyPace(week: QuotaWindow | null, now: number, dailyShare: number = DEFAULT_DAILY_SHARE): WeeklyPace | null {
  if (!week || !(dailyShare > 0)) return null;
  const end = Date.parse(week.resetsAt);
  if (!Number.isFinite(end)) return null;
  const elapsedDays = Math.min(7, Math.max(0, (now - (end - 7 * DAY_MS)) / DAY_MS));
  const planned = Math.min(100, elapsedDays * dailyShare);
  const used = (1 - week.left) * 100;
  const gap = used - planned;
  const gapDays = gap / dailyShare;
  return { used, planned, gap, gapDays, dailyShare, resetsAt: week.resetsAt, level: gapDays <= 0 ? 'good' : gapDays <= AMBER_DAYS ? 'warn' : 'bad' };
}

// Each account's weekly pace, in the accounts' order (an account with no fresh week reading has none).
export function poolPaces(records: (QuotaRecord | undefined)[], now: number, dailyShare: number = DEFAULT_DAILY_SHARE): { id: string; pace: WeeklyPace }[] {
  return records.flatMap((record) => {
    if (!record) return [];
    const quota = quotaOf(record, now);
    const pace = quota.stale ? null : weeklyPace(quota.week, now, dailyShare);
    return pace ? [{ id: record.id, pace }] : [];
  });
}

export function worstPace(records: (QuotaRecord | undefined)[], now: number, dailyShare: number = DEFAULT_DAILY_SHARE): { id: string; pace: WeeklyPace } | null {
  return poolPaces(records, now, dailyShare).reduce<{ id: string; pace: WeeklyPace } | null>((worst, one) => (!worst || one.pace.gapDays > worst.pace.gapDays ? one : worst), null);
}

export type UsageLevel = 'ok' | 'warn' | 'bad';
const LEVEL_RANK: Record<UsageLevel, number> = { ok: 0, warn: 1, bad: 2 };

export function usageLevel(peak: number, pace?: WeeklyPace['level']): UsageLevel | null {
  const levels: UsageLevel[] = [];
  if (peak >= 0) levels.push(peak >= 0.9 ? 'bad' : peak >= 0.7 ? 'warn' : 'ok');
  if (pace) levels.push(pace === 'good' ? 'ok' : pace);
  return levels.reduce<UsageLevel | null>((worst, level) => (worst === null || LEVEL_RANK[level] > LEVEL_RANK[worst] ? level : worst), null);
}

export const poolAccountId = (agent: string, dir: string): string => {
  const trimmed = dir.trim().replace(/\/+$/, '');
  if (!trimmed || new RegExp(`(^|/)\\.${agent}$`).test(trimmed)) return agent;
  const name = (trimmed.split('/').pop() ?? '').replace(/^\./, '');
  return (name.startsWith(`${agent}-`) ? name : `${agent}-${name}`).replace(/[^A-Za-z0-9_-]/g, '-');
};

export function poolAccounts(pool: string): string[] {
  const ids: string[] = [];
  for (const raw of pool.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const colon = line.indexOf(':');
    const agent = (colon < 0 ? line : line.slice(0, colon)).trim();
    if (!/^[a-z][a-z0-9-]*$/.test(agent)) continue;
    const id = poolAccountId(agent, colon < 0 ? '' : line.slice(colon + 1));
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}
