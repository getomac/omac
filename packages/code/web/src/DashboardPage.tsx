import { useCallback, useEffect, useState } from 'react';
import { api } from '@omac/cockpit/web/api.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { accountName } from '@omac/cockpit/web/claudeAccounts.ts';
import { useWide } from '@omac/cockpit/web/Items.tsx';
import { taskState } from '@omac/cockpit/web/taskState.ts';
import { primeKeyboard } from '@omac/cockpit/web/viewport.ts';
import { domains, jobs, knownProjects } from '@omac/cockpit/web/data.ts';
import { usePoll, useTick } from '@omac/cockpit/web/hooks.ts';
import { go } from '@omac/cockpit/web/address.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { machines as machinesStore, loadMachines, tasksByMachine } from '@omac/cockpit/web/Machines.tsx';
import { health, loadHealth, loadUsage, usage } from '@omac/cockpit/web/panels.ts';
import { quotaOf, weeklyPace } from '@omac/cockpit/web/quota.ts';
import { createStore, useSelector } from '@omac/cockpit/web/store.ts';
import { present, type Task } from '@omac/cockpit/web/types.ts';
import { select } from '@omac/cockpit/web/ui.ts';
import { DashboardHome } from './Dashboard.tsx';
import { look } from './optimistic.ts';
import { agentName, useAgentList } from './Agents.tsx';
import type { AgentRow } from './agentList.ts';
import { type Alert, alertsOf } from './controlCenter.ts';
import { SystemPanel } from '@omac/cockpit/web/System.tsx';
import { type FleetAccount, type FleetAlert, type FleetLive, type FleetMachine, FleetDashboardView, type LaunchKind } from './FleetDashboard.tsx';
import { type FleetAnswer, type FleetPeriod, rootNamer } from './fleetDashboard.ts';
import { useTodoCount } from '@omac/cockpit/web/Todo.tsx';
import { homeIssue } from './homeIssue.ts';
import './DashboardPage.css';

// The Dashboard (#1439, #1768), the mockup's page wired to the state (FleetDashboard.tsx): the period's activity
// (/api/activity/fleet), the worst alert (controlCenter.ts), the To-do count, who works (the Agents view's list,
// agentList.ts), the Claude accounts (/api/usage), the machines (/api/workers and /api/health). Start opens the
// Dashboard's start box (Dashboard.tsx's home: an issue or a new task, as an issue sent to it does), or the Agents view's
// Start an agent.

// The start box's state: open from + Start › A task (LaunchBand).
export const dashboardUi = createStore({ launch: false });

const MACHINES_MS = 15000;

// This server, then each paired worker: its processor's load, online or not, its agents.
function useMachineCards(tasks: Task[]): FleetMachine[] {
  const workers = useSelector(machinesStore, (state) => state.data);
  const here = useSelector(health, (state) => state.data);
  const vpsLabel = useSelector(domains, (state) => state.vpsLabel);
  const workersOn = useSelector(domains, (state) => state.workers);
  usePoll(async () => Promise.all([loadHealth(), workersOn ? loadMachines() : null]), MACHINES_MS);
  const byMachine = tasksByMachine(tasks);
  const agents = (machine: string) => (byMachine[machine] ?? []).length;
  const ratio = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  return [
    { name: '', label: vpsLabel || t('machines.here'), load: ratio(here?.cpu?.ratio), online: true, agents: agents('') },
    ...(workers?.workers ?? []).map((worker) => ({ name: worker.name, label: worker.name, online: worker.online, agents: agents(worker.name), load: ratio(worker.inventory.health?.cpu) })),
  ];
}

// Each Claude account: what is left of its 5-hour window and of its week, its weekly pace.
function useAccounts(): FleetAccount[] {
  const agents = useSelector(usage, (state) => state.agents);
  const loaded = useSelector(usage, (state) => state.loaded);
  useEffect(() => {
    if (!loaded) void loadUsage(false);
  }, [loaded]);
  const now = Date.now();
  return agents.filter((agent) => agent.limits?.length).map((agent) => {
    const quota = quotaOf(agent, now);
    const pace = quota.stale ? null : weeklyPace(quota.week, now);
    return { id: agent.id, name: accountName(agent.id), shortLeft: quota.short?.left ?? null, weekLeft: quota.week?.left ?? null, paceGap: pace ? pace.gap : null };
  });
}

// The Dashboard's activity of the period (GET /api/activity/fleet), read again each minute and when a task's agent, PR or
// stage moves; the period is the bar's. Unread, the page keeps what it last read and says so; the next pass tries again.
function useFleetActivity(tasks: Task[], period: FleetPeriod): { answer: FleetAnswer | null; error: boolean } {
  const [answer, setAnswer] = useState<FleetAnswer | null>(null);
  const [error, setError] = useState(false);
  const moved = tasks.map((task) => `${task.agent_status}${task.pr}${task.stage}`).join();
  const load = useCallback(async () => {
    try {
      const read = await api<{ ok: boolean } & FleetAnswer>(`/api/activity/fleet?${new URLSearchParams({ period })}`);
      if (read.ok && read.period === period) {
        setAnswer({ period: read.period, buckets: read.buckets ?? [], previous: read.previous ?? { turns: 0, deliveries: 0, merges: 0 }, merged: read.merged ?? [] });
        setError(false);
      }
    } catch {
      setError(true);
    }
  }, [period, moved]);
  useEffect(() => setAnswer(null), [period]);
  usePoll(load, 60000);
  return { answer: answer?.period === period ? answer : null, error };
}


const ALERT_KINDS: Record<Alert['kind'], () => string> = {
  ci: () => t('cc.alert.ci'), conflict: () => t('cc.alert.conflict'), quota: () => t('cc.alert.quota'),
};

// The start box under the bar: open from + Start › A task, or when an issue is sent to it (startInHome); closed once
// started or by its ×.
function LaunchBand() {
  const open = useSelector(dashboardUi, (state) => state.launch);
  const issue = useSelector(homeIssue, (state) => state.issue);
  const wide = useWide();
  if (!open && !issue) return null;
  const close = () => {
    dashboardUi.set({ launch: false });
    homeIssue.set({ issue: null });
  };
  return (
    <section className="dash-top cc-launch" aria-label={t('dashboard.title')}>
      <DashboardHome compact={!wide} onStarted={close} />
      <Button tone="ghost" className="cc-launch-close" aria-label={t('cc.launch.close')} title={t('cc.launch.close')} onClick={close}><Glyph name="close" /></Button>
    </section>
  );
}

const PERIOD_KEY = 'omac.dashboard.period';
const readPeriod = (): FleetPeriod => {
  try {
    const saved = localStorage.getItem(PERIOD_KEY);
    return saved === '1h' || saved === '7d' || saved === '30d' ? saved : 'today';
  } catch {
    return 'today';
  }
};

export function DashboardView() {
  const tasks = useSelector(domains, (state) => state.tasks);
  const projects = useSelector(domains, (state) => state.projects);
  useSelector(jobs, (state) => state.list.length);
  useTick(30000);
  const now = Date.now() / 1000;
  const machines = useMachineCards(tasks);
  const accounts = useAccounts();
  const todoCount = useTodoCount();
  const [period, setPeriod] = useState<FleetPeriod>(readPeriod);
  const { answer, error } = useFleetActivity(tasks, period);
  const vpsLabel = useSelector(domains, (state) => state.vpsLabel);
  const pick = (task: Task) => {
    primeKeyboard(taskState(task).kind);
    look(task);
    select(task.path);
  };
  const list = useAgentList([], false);
  // Who works: an agent at work.
  const working = [...list.mine, ...list.recent].filter((row) => row.state === 'working');
  const machineOf = (row: AgentRow) => {
    const task = row.task ?? tasks.find((one) => one.path === row.path);
    return task && present(task.worker) ? task.worker : '';
  };
  const machineLabel = (name: string) => machines.find((machine) => machine.name === name)?.label ?? (name || vpsLabel || t('machines.here'));
  const openRow = (row: AgentRow) => {
    const task = row.task ?? tasks.find((one) => one.path === row.path);
    if (task) pick(task);
  };
  const fleetLive: FleetLive[] = working.map((row) => {
    const issue = row.task?.issue;
    const title = present(issue) && row.title ? `#${issue} · ${row.title}` : row.title || agentName(row);
    return { key: row.key, project: row.project, title, since: row.at, machine: machineLabel(machineOf(row)), onOpen: () => openRow(row) };
  });
  const usedQuotas = accounts.map((account) => ({ id: account.id, name: account.name, short: account.shortLeft === null ? null : 1 - account.shortLeft }));
  const worst: Alert | undefined = alertsOf({ tasks, quotas: usedQuotas })[0];
  const alert: FleetAlert | null = worst ? {
    kind: ALERT_KINDS[worst.kind](), subject: worst.subject, project: worst.project,
    onOpen: worst.path ? () => { const task = tasks.find((one) => one.path === worst.path); if (task) pick(task); } : () => go({ view: 'quota', task: '', item: null }),
  } : null;
  const nameOf = rootNamer(knownProjects(), projects);
  const choosePeriod = (next: FleetPeriod) => {
    setPeriod(next);
    try {
      localStorage.setItem(PERIOD_KEY, next);
    } catch {}
  };
  const launch = (kind: LaunchKind) => {
    if (kind === 'task') return dashboardUi.set({ launch: true });
    go({ view: 'agents', task: '', item: { kind: 'agent', id: 'new' } });
  };
  return (
    <div className="dashboard-page">
      <SystemPanel />
      <div className="dashboard-main">
        <FleetDashboardView
          period={period} onPeriod={choosePeriod} answer={answer} error={error} now={now} nameOf={nameOf} alert={alert}
          todo={{ count: todoCount, onOpen: () => go({ view: 'todo', task: '', item: null }) }} live={fleetLive} machines={machines} accounts={accounts}
          onLaunch={launch} launch={<LaunchBand />}
          onJournal={() => go({ view: 'journal', task: '', item: null })} onAgents={() => go({ view: 'agents', task: '', item: null })}
        />
      </div>
    </div>
  );
}
