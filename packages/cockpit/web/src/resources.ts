// What each workspace costs (#1689, the Machines view and the workspace's page): its agent sessions in this server's memory
// (GET /api/workers' sessions, packages/agents/core/sessionMemory.ts), its tasks by machine, the Claude account its agents
// run on and its companions asleep; and the server's memory cut by workspace. Read on every workspace's state (allDomains).

import { accountId } from './claudeAccounts.ts';
import { companionAsleepSince } from './model.ts';
import { isOrchestrator } from './orchestrators.ts';
import type { HealthGauge } from './panels.ts';
import type { Task } from './types.ts';
import { DEFAULT_WORKSPACE, type Workspaces, workspaceById, workspaceOfRoot } from './workspace.ts';

export type SessionMemory = { path: string; mb: number };
// machine: a worker's name, '' for this server.
export type WorkspaceResources = {
  id: string; name: string; color: number; sessions: number; mb: number;
  machines: { machine: string; tasks: number }[]; account: string; asleep: { project: string; since: string }[];
};
export type ServerMemory = { totalMb: number; usedMb: number; freeMb: number; shares: number[]; otherMb: number };

const MB = 1024 * 1024;
const within = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

// The project of a session: its task's, else the longest project root it lies in (a free session's subfolder).
function rootOf(path: string, tasks: Task[], roots: string[]): string {
  const own = tasks.find((task) => task.path === path)?.root;
  if (own) return own;
  return roots.filter((root) => within(path, root)).sort((a, b) => b.length - a.length)[0] ?? '';
}

const mostCommon = (values: string[]) => {
  const counts = new Map<string, number>();
  for (const value of values.filter(Boolean)) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};

export function workspaceResources(sessions: SessionMemory[], tasks: Task[], workspaces: Workspaces): WorkspaceResources[] {
  const list = workspaces.list.length ? [...workspaces.list].sort((a, b) => a.position - b.position) : [workspaceById(workspaces, DEFAULT_WORKSPACE)];
  const roots = [...new Set([...Object.keys(workspaces.projects), ...tasks.map((task) => task.root).filter(Boolean)])];
  const inWorkspace = (id: string) => (root: string) => !!root && workspaceOfRoot(workspaces, root) === id;
  return list.map((workspace) => {
    const mine = inWorkspace(workspace.id);
    const own = sessions.filter((session) => mine(rootOf(session.path, tasks, roots)));
    const rows = tasks.filter((task) => mine(task.root));
    const machines = new Map<string, number>();
    for (const task of rows.filter((row) => !isOrchestrator(row))) {
      const machine = task.worker && task.worker !== '-' ? task.worker : '';
      machines.set(machine, (machines.get(machine) ?? 0) + 1);
    }
    return {
      id: workspace.id, name: workspace.name, color: workspace.color,
      sessions: own.length, mb: own.reduce((sum, session) => sum + session.mb, 0),
      machines: [...machines].sort((a, b) => (a[0] === '' ? -1 : b[0] === '' ? 1 : a[0].localeCompare(b[0]))).map(([machine, count]) => ({ machine, tasks: count })),
      account: mostCommon(rows.map((task) => accountId(task.agent, task.account))),
      asleep: rows.filter((task) => companionAsleepSince(task)).map((task) => ({ project: task.project, since: companionAsleepSince(task) })),
    };
  });
}

// The server's memory as the bar cuts it: each workspace's share of what is used, scaled down together when their sum
// passes it (a resident size counts the pages processes share once per process), the rest of the server beside them.
export function serverMemory(memory: (HealthGauge & { availableMb: number }) | null | undefined, workspaces: { mb: number }[]): ServerMemory | null {
  if (!memory || !memory.total) return null;
  const totalMb = Math.round(memory.total / MB);
  const freeMb = Math.min(totalMb, memory.availableMb);
  const usedMb = totalMb - freeMb;
  const sum = workspaces.reduce((total, one) => total + one.mb, 0);
  const scale = sum > usedMb && sum > 0 ? usedMb / sum : 1;
  const shares = workspaces.map((one) => Math.round(one.mb * scale));
  return { totalMb, usedMb, freeMb, shares, otherMb: Math.max(0, usedMb - shares.reduce((total, one) => total + one, 0)) };
}
