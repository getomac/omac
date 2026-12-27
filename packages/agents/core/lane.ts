// omac — the fast lane of one task (#1011, F23): what one agent said (its hook's status file, the question it asks)
// or what its report says, written into the task's row of omac.db at once, without the rebuild of every task of every
// project (`state_tasks`: git, tmux, GitHub caches). The rules are those of turnRead and taskStage (packages/code/core/observe.ts)
// for what does not need git: a task that waits on you is in `toi` whatever its git says, and one that works is
// `working`. Anything else (idle, done, a held or parked task) is left to the rebuild, which runs right after and
// settles it. The row is patched with its collection sequence moved up (patchRow), so a rebuild that was reading
// before the patch is refused rather than writing the old row back.

import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '@omac/base/db.ts';
import { domainLines, patchRow, tableRows, type Row } from '@omac/base/store.ts';
import { runAsCommand } from '@omac/base/main.ts';

const present = (value: string | undefined) => value !== undefined && value !== '' && value !== '-';

// What a hook said of an agent: its status, the question it asks, if any, and the kind it waits on (`wait`, #1357).
export type Said = { status: string; question: string; wait?: string; session?: string; turn?: string; seq?: number };

export const WAIT_KINDS = ['plan', 'permission', 'question'];

// The attention a patched row gets (taskAttention and waitKind of packages/code/core/observe.ts compute the same for a rebuild): what a
// blocked agent waits on as its hook wrote it (plan, permission, question), else question when it asks one, blocked when
// its kind is unknown; a question its report asks is `report`. Closed by your answer.
export function attentionFor(kind: string, question: string): Row {
  const known = WAIT_KINDS.includes(kind) || kind === 'report';
  return { attention: known ? kind : question ? 'question' : 'blocked', attention_actor: 'you', attention_ack: 'answer' };
}

// The fields to set on TASK for what its agent said, or null when the rebuild has to decide.
export function fieldsForAgent(task: Row, said: Said): Row | null {
  if (present(task.held) || task.stage === 'parked' || task.stage === 'cleanup') return null;
  const who = { session: said.session || '-', turn: said.turn || '-' };
  if (said.status === 'blocked') {
    const asks = said.question || (task.source === 'screen' && present(task.asks) ? task.asks : '');
    return { agent_status: 'blocked', source: 'screen', asks: asks || '-', stage: 'toi', ...who, ...attentionFor(said.wait ?? '', asks) };
  }
  if (said.status === 'working') {
    const reportAsks = task.source === 'report' && present(task.asks);
    if (reportAsks) return { agent_status: 'working', stage: 'toi', ...who, ...attentionFor('report', task.asks) };
    return { agent_status: 'working', source: task.source === 'screen' ? '-' : task.source, asks: task.source === 'screen' ? '-' : task.asks, stage: 'working', ...who, attention: '-', attention_actor: '-', attention_ack: '-' };
  }
  return null;
}

// When the agent was last prompted (agents/NAME.prompt) and its turn began (agent-since): what makes a report fresh.
export type Freshness = { prompt?: number; turn?: number };

// A report written since the agent's last prompt, or during its turn: rasks of turnRead (packages/code/core/observe.ts).
export const reportFresh = (at: number | undefined, { prompt, turn }: Freshness = {}) =>
  !!at && ((!!prompt && at >= prompt) || (!!turn && at + 10 >= turn));

// The fields for a report just written: a blocked one that asks a question puts the task in front of you (attention
// report). For an agent already blocked, what its screen waits on comes first, as waitKind in packages/code/core/observe.ts (#1359): the
// kind its hook wrote (WAIT), else report only for a report as fresh as T_RASKS asks (FRESH), else the screen's attention.
// One set aside (`dismissed`, #1093) takes its question off at once, the rebuild settles the stage from its git.
export function fieldsForReport(task: Row, report: { status?: string; question?: string; at?: number }, wait = '', fresh: Freshness = {}): Row | null {
  if (present(task.held) || task.stage === 'parked' || task.stage === 'cleanup') return null;
  const screenFirst = task.agent_status === 'blocked' && (WAIT_KINDS.includes(wait) || !reportFresh(Number(report.at) || 0, fresh));
  if (report.status === 'blocked' && report.question) return { source: 'report', report: 'blocked', asks: report.question, stage: 'toi', ...(screenFirst ? {} : attentionFor('report', report.question)) };
  if (report.status === 'dismissed' && task.source === 'report') return { source: '-', report: 'dismissed', asks: '-', attention: '-', attention_actor: '-', attention_ack: '-' };
  return null;
}

// agents/NAME ("status epoch session turn seq source", #1012) and agents/NAME.ask (`wait\tKIND`, `question\tTEXT`), as the
// hook wrote them, else the kind its stream bridge wrote in stream/NAME/ask. A status of another session than the one the agent's hooks announced last (agents/NAME.session) is an
// old conversation's word and is not read.
export function readSaid(dir: string, name: string): Said | null {
  let status: string;
  let session = '';
  let turn = '';
  let seq = 0;
  try {
    const fields = fs.readFileSync(path.join(dir, 'agents', name), 'utf-8').trim().split(/\s+/);
    status = fields[0] ?? '';
    session = fields[2] && fields[2] !== '-' ? fields[2] : '';
    turn = fields[3] && fields[3] !== '-' ? fields[3] : '';
    seq = Number(fields[4]) || 0;
  } catch {
    return null;
  }
  try {
    const pinned = fs.readFileSync(path.join(dir, 'agents', `${name}.session`), 'utf-8').trim();
    if (pinned && session && pinned !== session) return null;
  } catch {}
  const line = (rows: string[], kind: string) => (rows.find((row) => row.startsWith(`${kind}\t`)) ?? '').slice(kind.length + 1);
  const rowsOf = (file: string) => {
    try {
      return fs.readFileSync(file, 'utf-8').split('\n');
    } catch {
      return [];
    }
  };
  const asked = rowsOf(path.join(dir, 'agents', `${name}.ask`));
  const question = line(asked, 'question');
  const wait = line(asked, 'wait') || line(rowsOf(path.join(dir, 'stream', name, 'ask')), 'wait');
  return { status, question, wait: WAIT_KINDS.includes(wait) ? wait : '', session, turn, seq };
}

function publish(dir: string, work: (db: ReturnType<typeof openDatabase>) => boolean): boolean {
  if (!fs.existsSync(path.join(dir, 'omac.db'))) return false;
  const db = openDatabase(path.join(dir, 'omac.db'));
  try {
    const changed = work(db);
    if (changed) fs.writeFileSync(path.join(dir, 'tasks.changed'), '');
    return changed;
  } finally {
    db.close();
  }
}

// The agent NAME of a task spoke: its row, found by its session (agent or pane), patched; the server reads it at once (tasks.changed).
export function laneAgent(dir: string, name: string, at = Date.now() / 1000): boolean {
  const said = readSaid(dir, name);
  if (!said) return false;
  return publish(dir, (db) => {
    const task = tableRows(db, 'tasks').find((row) => row.agent === name || row.pane === name);
    const fields = task && fieldsForAgent(task, said);
    return task && fields ? patchRow(db, 'tasks', task.path, fields, 'lane', at) : false;
  });
}

// The prompt and turn of agent NAME, as state_tasks reads them (agents/NAME.prompt, agent-since's turn).
export function freshnessOf(dir: string, name: string): Freshness {
  const read = (file: string) => {
    try {
      return fs.readFileSync(file, 'utf-8');
    } catch {
      return '';
    }
  };
  const prompt = Number(read(path.join(dir, 'agents', `${name}.prompt`)).trim()) || undefined;
  const since = domainLines(dir, 'agent-since').map((line) => line.split('\t')).find((fields) => fields[0] === name);
  const turn = Number(since?.[3]) || undefined;
  return { prompt, turn };
}

// The report of the task at PATH, as proof_report wrote it.
export function laneReport(dir: string, taskPath: string, report: { status?: string; question?: string; at?: number }, at = Date.now() / 1000): boolean {
  return publish(dir, (db) => {
    const task = tableRows(db, 'tasks').find((row) => row.path === taskPath);
    const agent = task && (present(task.agent) ? task.agent : task.pane);
    const known = present(agent) ? agent! : '';
    const fields = task && fieldsForReport(task, report, known ? (readSaid(dir, known)?.wait ?? '') : '', known ? freshnessOf(dir, known) : {});
    return task && fields ? patchRow(db, 'tasks', task.path, fields, 'lane', at) : false;
  });
}

// node packages/agents/core/lane.ts report STATE_DIR PATH REPORT_JSON | agent STATE_DIR NAME
if (runAsCommand(import.meta)) {
  const [kind, dir, subject, file] = process.argv.slice(2);
  try {
    if (kind === 'report' && dir && subject && file) laneReport(dir, subject, JSON.parse(fs.readFileSync(file, 'utf-8')));
    else if (kind === 'agent' && dir && subject) laneAgent(dir, subject);
    else process.exitCode = 2;
  } catch (error) {
    console.error(`lane.ts: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
