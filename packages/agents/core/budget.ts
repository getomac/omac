import fs from 'node:fs';
import { runAsCommand } from '@omac/base/main.ts';

export type Range = { low: number; high: number };
type Estimate = {
  quota?: Record<string, Range>;
  tokens?: Range | null;
  uncertainty?: string;
  titleHash?: string;
  assumptions?: { agent?: string; mode?: string; model?: string };
};
type Other = { root: string; number: string; high?: Record<string, number> | null };
type Input = {
  task: { wait?: boolean; allow?: boolean; held?: boolean; estimate?: Estimate | null; admission?: unknown; reconciliation?: unknown };
  record: { limitsFetchedAt?: number; limitsStale?: boolean; limits?: {label: string; percent: number; resetsAt?: string}[] } | null;
  others: Other[];
  calib: Record<string, {n: number; lowPerMtok: number; highPerMtok: number}>;
  cfg: {now: number; account: string; agent: string; mode: string; model?: string; titleHash: string; maxAge: number; margin: number; minSamples: number; maxUncertainty: string; preview?: boolean; stop?: number};
};

const levels: Record<string, number> = {low: 1, medium: 2, high: 3};
const validRange = (range?: Range | null): range is Range => !!range && Number.isFinite(range.low) && Number.isFinite(range.high) && range.low >= 0 && range.high >= range.low;

export function decideBudget({task, record, others, calib, cfg}: Input) {
  const estimate = task.estimate ?? null;
  const fetched = record?.limitsFetchedAt ?? 0;
  const age = cfg.now - fetched / 1000;
  const limits = record?.limits ?? [];
  const windows = limits.map((limit) => {
    const kind = /^session/i.test(limit.label) ? 'session' : /^weekly/i.test(limit.label) ? 'weekly' : limit.label;
    const direct = estimate?.quota?.[kind];
    const sample = calib[kind];
    const tokens = estimate?.tokens;
    const calibrated = validRange(tokens) && sample && sample.n >= cfg.minSamples;
    const need = validRange(direct) ? {...direct, via: 'quota'} : calibrated ? {
      low: tokens.low / 1000000 * sample.lowPerMtok,
      high: tokens.high / 1000000 * sample.highPerMtok,
      via: 'calibration',
    } : null;
    const percent = limit.percent * 100;
    const reserved = others.reduce((sum, other) => {
      const high = other.high?.[kind];
      return sum + (high !== undefined && Number.isFinite(high) && high >= 0 ? high : 100);
    }, 0);
    const resets = limit.resetsAt ? Date.parse(limit.resetsAt) / 1000 : null;
    return {label: limit.label, kind, percent, resets: resets !== null && Number.isFinite(resets) ? resets : null,
      covered: need !== null, via: need?.via ?? null, low: need?.low ?? null, high: need?.high ?? null,
      reserved, assumed: others.filter((other) => other.high?.[kind] === undefined).length,
      margin: need ? 100 - percent - reserved - need.high : null};
  });
  const uncovered = windows.find((window) => !window.covered);
  const shorts = windows.filter((window) => window.margin !== null && window.margin < cfg.margin);
  const short = [...shorts].sort((a, b) => a.margin! - b.margin!)[0];
  const retry = shorts.length && shorts.every((w) => w.resets !== null && w.resets > cfg.now && w.reserved === 0 && w.high! + cfg.margin <= 100)
    ? Math.max(...shorts.map((w) => w.resets!)) : null;
  let state = 'ok';
  let vars: Record<string, string> = {margin: String(Math.floor(Math.min(...windows.map((w) => w.margin ?? 0))))};
  const verdict = (name: string, values: Record<string, string> = {}) => {state = name; vars = values;};
  if (!task.wait && !cfg.preview) verdict('off');
  else if (limits.some((w) => Number.isFinite(w.percent) && w.percent * 100 >= (cfg.stop ?? 95))) verdict('usage_limit', {account: cfg.account, percent: String(cfg.stop ?? 95)});
  else if (task.allow) verdict('allowed');
  else if (!windows.length) verdict('no_quota', {account: cfg.account});
  else if (!fetched || age < 0 || age > cfg.maxAge || record?.limitsStale || windows.some((w) => w.resets !== null && w.resets <= cfg.now)
    || limits.some((w) => !Number.isFinite(w.percent) || w.percent < 0 || w.percent > 1)) {
    verdict('stale_quota', {account: cfg.account, age: fetched ? String(Math.floor(age / 60)) : '?', max: String(Math.floor(cfg.maxAge / 60))});
  } else if (!windows.some((w) => w.kind === 'session') || !windows.some((w) => w.kind === 'weekly')) verdict('no_quota', {account: cfg.account});
  else if (!estimate) verdict('no_estimate');
  else if (estimate.titleHash !== cfg.titleHash) verdict('estimate_outdated', {what: 'requirement'});
  else if (estimate.assumptions?.mode && cfg.mode && estimate.assumptions.mode !== cfg.mode) verdict('estimate_outdated', {what: 'mode'});
  else if (estimate.assumptions?.agent && estimate.assumptions.agent !== cfg.agent) verdict('estimate_outdated', {what: 'agent'});
  else if (estimate.assumptions?.model && cfg.model && estimate.assumptions.model !== cfg.model) verdict('estimate_outdated', {what: 'model'});
  else if ((levels[estimate.uncertainty ?? 'high'] ?? 3) > (levels[cfg.maxUncertainty] ?? 2)) verdict('uncertain', {level: estimate.uncertainty ?? 'high', max: cfg.maxUncertainty});
  else if (uncovered) {
    if (estimate.tokens && !estimate.quota?.[uncovered.kind]) verdict('no_calibration', {account: cfg.account, label: uncovered.label, have: String(calib[uncovered.kind]?.n ?? 0), need: String(cfg.minSamples)});
    else verdict('window_uncovered', {label: uncovered.label});
  } else if (short) verdict('insufficient', {account: cfg.account, label: short.label, percent: String(Math.floor(short.percent)), reserved: String(Math.ceil(short.reserved)),
    need: String(Math.ceil(short.high!)), short: String(Math.ceil(cfg.margin - short.margin!)), when: retry === null ? '' : new Date(retry * 1000).toISOString().replace('.000Z', 'Z')});
  return {state, vars, account: cfg.account, ageSeconds: fetched ? Math.floor(age) : null, maxAgeSeconds: cfg.maxAge, marginPoints: cfg.margin,
    retryAt: state === 'insufficient' ? retry : null, windows, estimate, wait: task.wait === true, held: task.held === true,
    others: others.map(({root, number}) => ({root, number})), admission: task.admission ?? null, reconciliation: task.reconciliation ?? null};
}

if (runAsCommand(import.meta)) process.stdout.write(JSON.stringify(decideBudget(JSON.parse(fs.readFileSync(0, 'utf8')))) + '\n');
