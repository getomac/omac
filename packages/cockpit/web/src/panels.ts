import { act, api, noAnswer, session, toast, usageHeard } from './api.ts';
import { addJob, domains, jobs } from './data.ts';
import { t } from './i18n.ts';
import { createStore } from './store.ts';
import type { Job, Update } from './types.ts';

export type UsageLimit = { title?: string; label?: string; percent: number | string; resetsAt: string };
export type UsageAgent = {
  id: string;
  name: string;
  tierLabel?: string;
  usageStatusText?: string;
  authHelpText?: string;
  limits?: UsageLimit[];
  recentDays?: { date: string; messageCount: number }[];
  modelUsage?: Record<string, { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number }>;
  costUsd?: { today: number; week: number };
  todayPrompts?: number;
  todaySessions?: number;
  updatedAt?: string;
};

export type UsageAuditRow = { project: string; role: string; sessions: number; calls: number; tokens: number };

export const usage = createStore({ agents: [] as UsageAgent[], audit: [] as UsageAuditRow[], collector: false, error: '', loaded: false, loading: false, pick: '' });

const showUsage = (data: any) =>
  usage.set({ agents: data?.agents ?? [], audit: data?.audit ?? [], collector: !!data?.collector, error: data?.error ?? '', loaded: true });
usageHeard.add(showUsage);

export async function loadUsage(refresh: boolean) {
  if (usage.get().loading) return;
  usage.set({ loading: true });
  try {
    const data = refresh ? await api('/api/usage/refresh', {}) : await api('/api/usage');
    showUsage(data);
  } catch (error) {
    if ((error as Error).message !== 'token') usage.set({ error: noAnswer(error) });
  }
  usage.set({ loading: false });
}

export type HealthLevel = 'ok' | 'warn' | 'bad';
export type HealthGauge = { used: number; total: number; ratio: number; level: HealthLevel };
export type HealthData = {
  cpu: (HealthGauge & { load: number[]; cores: number; quota?: number | null }) | null;
  machine?: HealthGauge | null;
  memory: (HealthGauge & { availableMb: number }) | null;
  swap: HealthGauge | null;
  disks: (HealthGauge & { path: string })[];
  uptime: number | null;
  host: string;
  os: string;
  agents: number | null;
  docker: number | null;
  stacks?: number | null;
  builds?: number | null;
  worst: { key: string; ratio: number; level: HealthLevel } | null;
};

export const health = createStore({ data: null as HealthData | null });

export async function loadHealth() {
  try {
    health.set({ data: await api('/api/health') });
  } catch {}
}

export const usagePeak = (agents: UsageAgent[]) =>
  agents.reduce((peak, agent) => (agent.limits ?? []).reduce((best, limit) => Math.max(best, Number(limit.percent)), peak), -1);

export async function jobCall(path: string) {
  try {
    const result = await api(path, {});
    if (!result.ok) toast(result.output || t('api.refused'), true);
    else if (result.job) addJob(result.job);
  } catch (error) {
    if ((error as Error).message !== 'token') toast(noAnswer(error), true);
  }
}

const UPDATE_PATIENCE_MS = 120000;
const UPDATE_POLL_MS = 1500;

export const updating = createStore({ job: '', error: '', output: '', boot: '', since: 0 });

export const pendingAgents = (update: Update | null) => (update?.agents && Array.isArray(update.agents) ? update.agents : []);

// OMAC's own update (#557): commits to pull or a restart; the agents' CLIs are the Agents panel's.
export const pendingUpdate = (update: Update | null) =>
  update && (Number(update.behind) > 0 || Number(update.restart) > 0) ? update : null;

export const updateJobOf = (list: Job[], id: string) => (id ? (list.find((job) => job.id === id) ?? null) : null);

export function followUpdate() {
  const { list } = jobs.get();
  const state = updating.get();
  const job = state.job ? updateJobOf(list, state.job) : pendingUpdate(domains.get().update) && list.find((known) => known.kind === 'update');
  if (!job || job.state !== 'failed') return;
  if (state.error === (job.reason || t('update.failed')) && !state.job) return;
  updating.set({ error: job.reason || t('update.failed'), output: job.output ?? '', job: '' });
}

function reloadPage() {
  const asked = 'serviceWorker' in navigator
    ? navigator.serviceWorker.getRegistration().then((registration) => registration?.update()).catch(() => {})
    : Promise.resolve();
  void Promise.race([asked, new Promise((resolve) => setTimeout(resolve, 3000))]).then(() => location.reload());
}

function waitForServer() {
  if (!updating.get().job) return;
  if (Date.now() - updating.get().since > UPDATE_PATIENCE_MS) {
    updating.set({ job: '', error: t('update.no_return') });
    return;
  }
  fetch('/api/state', { headers: { Authorization: `Bearer ${session.get().token}` }, cache: 'no-store', signal: AbortSignal.timeout(10000) })
    .then((response) => (response.ok ? response.json() : null))
    .then(
      (state) => {
        const { job, boot } = updating.get();
        if (job && state?.boot && state.boot !== boot) {
          updating.set({ job: '' });
          reloadPage();
        } else setTimeout(waitForServer, UPDATE_POLL_MS);
      },
      () => setTimeout(waitForServer, UPDATE_POLL_MS),
    );
}

// This server's update and restart (#1292, the Machines view): workers, every worker follows it once the server is back;
// rollback, back on the commit before the last update.
export async function startUpdate(options: { workers?: boolean; rollback?: boolean } = {}) {
  if (updating.get().job) return;
  updating.set({ error: '', output: '' });
  try {
    const result = await api('/api/update', options);
    if (!result.ok) return updating.set({ error: result.output || t('api.refused') });
    updating.set({ job: result.job.id, boot: domains.get().boot, since: Date.now() });
    addJob(result.job);
    waitForServer();
  } catch (error) {
    if ((error as Error).message !== 'token') updating.set({ error: noAnswer(error) });
  }
}

export const updateAgent = (name: string) => act('agent-update', [name]);
