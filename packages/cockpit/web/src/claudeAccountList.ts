// Settings › Accounts › Claude accounts (#1765): the pool, its workers' tokens, its usage and the workspaces that prefer an
// account, as one list. Each line of the pool is an account, in the pool's order: what is left of its session, the
// workspaces on it, its workers' token and when it runs out, whether it is connected, on or paused.
import { poolAccountId, quotaOf, leftPercent, type QuotaRecord } from './quota.ts';

export type PoolEntry = { agent: string; dir: string; active: boolean };

// The pool's lines (OMAC_AGENT_POOL): `agent:folder`, a `!` in front for an entry switched off.
export function parsePool(text: string): PoolEntry[] {
  return text.split('\n').map((raw) => raw.trim()).filter((line) => line && !line.startsWith('#')).map((raw) => {
    const active = !raw.startsWith('!');
    const line = active ? raw : raw.slice(1).trim();
    const colon = line.indexOf(':');
    return { agent: (colon < 0 ? line : line.slice(0, colon)).trim(), dir: colon < 0 ? '' : line.slice(colon + 1).trim(), active };
  });
}

export const poolText = (entries: PoolEntry[]) => entries.map((entry) => `${entry.active ? '' : '!'}${entry.agent}:${entry.dir}`).join('\n');

export type AccountToken = { id: string; kept: boolean; created: string; expires: string; state: 'none' | 'ok' | 'expiring' | 'expired'; signin?: '' | 'ok' | 'out'; dir?: string };
export type WorkspaceUse = { name: string; settings: Record<string, string> };

export type ClaudeAccountLine = {
  at: number;
  id: string;
  entry: PoolEntry;
  session: number | null;
  workspaces: string[];
  token: AccountToken | null;
  state: 'connected' | 'signed-out' | 'paused';
};

const sameDir = (left: string, right: string) => left.trim().replace(/\/+$/, '') === right.trim().replace(/\/+$/, '');

// The workspaces on an account: those that name its folder (PROJECT_CLAUDE_CONFIG_DIR) or list it in their pool; those
// that name none run on the pool, so on every account on that no workspace keeps for itself.
export function workspacesOn(entries: PoolEntry[], workspaces: WorkspaceUse[]): string[][] {
  const pinned = (workspace: WorkspaceUse, entry: PoolEntry) => {
    const dir = workspace.settings.PROJECT_CLAUDE_CONFIG_DIR ?? '';
    const pool = workspace.settings.PROJECT_AGENT_POOL ?? '';
    return (!!dir && sameDir(dir, entry.dir)) || (!!pool && pool.split('\n').some((line) => sameDir(line.replace(/^!/, '').split(':').slice(1).join(':'), entry.dir)));
  };
  const choosing = (workspace: WorkspaceUse) => !!(workspace.settings.PROJECT_CLAUDE_CONFIG_DIR || workspace.settings.PROJECT_AGENT_POOL);
  const kept = entries.map((entry) => workspaces.some((workspace) => choosing(workspace) && pinned(workspace, entry)));
  return entries.map((entry, at) => workspaces.filter((workspace) => (choosing(workspace) ? pinned(workspace, entry) : entry.active && !kept[at])).map((workspace) => workspace.name));
}

export function claudeAccountLines(entries: PoolEntry[], tokens: AccountToken[], records: QuotaRecord[], workspaces: WorkspaceUse[], now: number): ClaudeAccountLine[] {
  const on = workspacesOn(entries, workspaces);
  return entries.map((entry, at) => {
    const id = poolAccountId(entry.agent, entry.dir);
    const token = tokens.find((one) => one.id === id) ?? tokens.find((one) => !!one.dir && !!entry.dir && sameDir(one.dir, entry.dir)) ?? null;
    const record = records.find((one) => one.id === id);
    const session = record ? leftPercent(quotaOf(record, now).short) : null;
    const state = !entry.active ? 'paused' : token?.signin === 'out' ? 'signed-out' : 'connected';
    return { at, id, entry, session, workspaces: on[at], token, state };
  });
}

// The pool's lines with FROM moved to TO.
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || to < 0 || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
