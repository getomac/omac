// omac — `node tests/serve/showcase/fill.ts WORK STATE_DIR AT`: the fictional company Acme (world.ts, repositories.ts,
// state/) written into the isolated omac of WORK as it stands at the epoch AT: git repositories and worktrees, the tasks, the
// conversations, the questions, the merge card and the threads. Run by isolated_acme (tests/serve/isolated.sh) before its
// cockpit starts, in its environment. No agent runs: the cockpit reads all of it from files and from its omac.db.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '@omac/base/db.ts';
import { propose } from '@omac/conversation/agentProposals.ts';
import { putArtifact } from '@omac/conversation/artifacts.ts';
import { saveWorkspace } from '@omac/base/workspaces.ts';
import { HERE } from '@omac/workers/workers.ts';
import { beginProof, endProof } from '@omac/code/envProof.ts';
import '@omac/code/mergeProposal.ts';
import { seed } from '../../seed.ts';
import { PROJECT_FILES, TASK_CHANGES, type Files } from './repositories.ts';
import { ACME, type Said } from './world.ts';

const [given, state, moment] = process.argv.slice(2);
if (!given || !state || !Number(moment)) throw new Error('usage: fill.ts WORK STATE_DIR AT');
const work = fs.realpathSync(given);
const at = Number(moment);
const here = import.meta.dirname;
const rootOf = (folder: string) => path.join(work, 'home', folder);
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const writeAll = (folder: string, files: Files) => {
  for (const [name, text] of Object.entries(files)) write(path.join(folder, name), text);
};

// A commit's date is part of its name: fixed, the shas are the same each time.
const git = (folder: string, ago: number, ...args: string[]) => {
  const date = `${at - ago} +0000`;
  return execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } }).trim();
};
const commit = (folder: string, ago: number, message: string) => {
  git(folder, ago, 'add', '-A');
  git(folder, ago, 'commit', '-qm', message);
};

const expand = (text: string) => text.replaceAll('@WORK@', work).replace(/@AGO(\d+)@/g, (_, ago) => String(at - Number(ago)));
const [columns, ...rows] = expand(fs.readFileSync(path.join(here, 'state/tasks.tsv'), 'utf8')).trimEnd().split('\n').map((line) => line.split('\t'));
const tasks = rows.map((row) => Object.fromEntries(columns.map((name, index) => [name, row[index]])));
const taskOf = (agent: string) => tasks.find((task) => task.agent === agent)!;

for (const { folder } of ACME.projects) {
  const root = rootOf(folder);
  fs.mkdirSync(root, { recursive: true });
  git(root, 0, 'init', '-q', '-b', 'main');
  writeAll(root, PROJECT_FILES[folder]);
  commit(root, 86400, 'Start the project');
}
for (const task of tasks) {
  if (task.merged_at !== '-') task.merged_at = new Date(Number(task.merged_at) * 1000).toISOString();
  if (task.main === '1') {
    git(task.root, 0, 'worktree', 'add', '-q', '--detach', task.path, 'main');
    task.head = git(task.path, 0, 'rev-parse', 'HEAD');
    continue;
  }
  git(task.root, 0, 'worktree', 'add', '-q', '-b', task.branch, task.path, 'main');
  const changes = TASK_CHANGES[task.agent] ?? [];
  changes.forEach(({ message, files }, index) => {
    writeAll(task.path, files);
    if (message) commit(task.path, 1200 - index * 300, message);
  });
  // The figures of the cards are those of the diff.
  task.head = git(task.path, 0, 'rev-parse', 'HEAD');
  if (task.pr !== '-') task.pr_head = task.head;
  task.ahead = git(task.path, 0, 'rev-list', '--count', 'main..HEAD');
  task.dirty = git(task.path, 0, 'status', '--porcelain') ? '1' : '0';
  git(task.path, 0, 'add', '-AN');
  const counts = git(task.path, 0, 'diff', '--numstat', 'main').split('\n').filter(Boolean).map((line) => line.split('\t').map(Number));
  task.added = String(counts.reduce((sum, [added]) => sum + added, 0));
  task.removed = String(counts.reduce((sum, [, removed]) => sum + removed, 0));
  git(task.path, 0, 'reset', '-q');
}

for (const { label, folder } of ACME.projects) {
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(here, '../../../packages/base/core/projectSettings.ts'), state, 'set'],
    { input: JSON.stringify({ label, root: rootOf(folder), settings: { PROJECT_DEV: 'npm run dev' } }), stdio: ['pipe', 'ignore', 'inherit'] });
}
for (const file of fs.readdirSync(path.join(here, 'state'))) write(path.join(state, file), expand(fs.readFileSync(path.join(here, 'state', file), 'utf8')));
write(path.join(state, 'tasks.tsv'), [columns, ...tasks.map((task) => columns.map((name) => task[name]))].map((row) => `${row.join('\t')}\n`).join(''));
seed(state);

// A conversation as Claude Code keeps it. The ids are the same each time: a thread's is in the address of its page.
function transcript(agent: string, said: Said[]): string {
  return said.flatMap((one, index) => {
    const id = `${agent}-${index + 1}`;
    const line = (type: string, uuid: string, ago: number, content: unknown) =>
      JSON.stringify({ type, uuid, timestamp: new Date((at - ago) * 1000).toISOString(), isSidechain: false, sessionId: agent, message: { role: type, ...(type === 'assistant' && { model: 'claude-opus-5-5' }), content } });
    if ('you' in one) return [line('user', one.id ?? id, one.ago, one.you)];
    if ('says' in one) return [line('assistant', id, one.ago, [{ type: 'text', text: one.says }])];
    // A call takes a few seconds, never past what comes next.
    const took = Math.min(3, one.ago - (said[index + 1]?.ago ?? 0));
    const input = JSON.parse(JSON.stringify(one.input).replaceAll('@SHOP@', rootOf('acme-shop')).replaceAll('@MOBILE@', rootOf('acme-mobile')).replaceAll('@DOCS@', rootOf('acme-docs')));
    return [
      line('assistant', id, one.ago, [{ type: 'tool_use', id: `toolu_${id}`, name: one.tool, input }]),
      ...(one.result === undefined ? [] : [line('user', `${id}-result`, one.ago - took, [{ type: 'tool_result', tool_use_id: `toolu_${id}`, is_error: false, content: one.result }])]),
    ];
  }).map((line) => `${line}\n`).join('');
}
for (const [agent, said] of Object.entries(ACME.conversations)) {
  const folder = path.join(process.env.CLAUDE_CONFIG_DIR!, 'projects', taskOf(agent).path.replace(/[^A-Za-z0-9]/g, '-'));
  write(path.join(folder, `${agent}.jsonl`), transcript(agent, said));
}

for (const [agent, { question, choices }] of Object.entries(ACME.asks)) {
  write(path.join(state, 'agents', agent), `blocked ${taskOf(agent).since}\n`);
  write(path.join(state, 'agents', `${agent}.ask`), [['wait', 'question'], ['question', question], ...choices.map((label, index) => ['choice', index + 1, label, index + 1])].map((line) => `${line.join('\t')}\n`).join(''));
}
const proofOf = (agent: string) => path.join(state, 'proof', taskOf(agent).path.replace(/^\/+/, '').replace(/[/:]/g, '-'));
for (const [agent, { ago, summary, files }] of Object.entries(ACME.reports)) {
  const kept = files.map((name, index) => ({ file: `file-${at - ago}-${index}-${name}`, name }));
  write(path.join(proofOf(agent), 'report.json'), JSON.stringify({ at: at - ago, status: 'done', summary, files: kept }));
  for (const { file, name } of kept) fs.copyFileSync(path.join(here, 'shots', name), path.join(proofOf(agent), file));
}

const db = openDatabase(path.join(state, 'omac.db'));
for (const { folder, icon, slot } of ACME.projects) {
  db.prepare('INSERT INTO project_colors (project, slot, icon) VALUES (?, ?, ?) ON CONFLICT (project) DO UPDATE SET slot = excluded.slot, icon = excluded.icon').run(rootOf(folder), slot, icon);
}
for (const task of tasks.filter((one) => one.pr !== '-')) {
  const merged = task.merged_at !== '-';
  db.prepare('INSERT INTO prs (root, number, state, title, branch, review, mergeable, url, head, merged_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(task.root, Number(task.pr), merged ? 'merged' : 'open', task.title, task.branch, task.review, task.mergeable, task.pr_url, task.head, merged ? task.merged_at : '', at);
}
const { merge, decided, artifact, threads } = ACME;
const ready = taskOf(merge.agent);
// Through the Core's own check, so a card the cockpit would refuse stops here.
propose(db, {
  kind: 'merge', root: ready.root, path: taskOf(merge.companion).path, why: merge.why, importance: 2,
  fields: { ...merge.fields, project: ready.root, pr: ready.pr, pr_url: ready.pr_url, issue: ready.issue, title: ready.title, head: ready.head },
}, at - merge.ago);
const answered = propose(db, { kind: 'merge', root: ready.root, path: taskOf(merge.companion).path, why: decided.why, fields: { ...decided.fields, project: ready.root } }, at - decided.ago - 600);
db.prepare("UPDATE agent_proposals SET state = 'done', by = 'you', result = ?, answered = ?, ran_at = ? WHERE id = ?").run(decided.result, at - decided.ago, at - decided.ago, answered);
putArtifact(db, state, { root: ready.root, path: taskOf(merge.companion).path, name: artifact.name, content: artifact.content }, at - artifact.ago);
saveWorkspace(db, { id: 'work', name: 'Acme' });
for (const { folder } of ACME.projects) {
  beginProof(db, rootOf(folder), HERE, { key: '', order: 'acme', auto: true, now: at - 7206 });
  endProof(db, state, rootOf(folder), HERE, 'acme', { ok: true, http: 200, page: '/', seconds: 6 }, null, at - 7200);
}
threads.ids.forEach((id, place) => db.prepare('INSERT INTO thread_places (path, thread, place) VALUES (?, ?, ?)').run(taskOf(threads.companion).path, id, place));
db.close();

write(path.join(state, 'watch.beat'), '');
fs.utimesSync(path.join(state, 'watch.beat'), at, at);
