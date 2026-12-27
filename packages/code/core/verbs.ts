// omac — the board's verbs of omac (the catalogue the core brick checks requests against, @omac/base/actions.ts), the
// issues written from the cockpit, and the Settings verbs answered here: the look, the Claude permissions, the accounts'
// tokens. Registered by packages/code/core/register.ts.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkedRoot, checkedText, registerSettingsPart, registerSettingVerb, registerVerbs, text } from '@omac/base/actions.ts';
import { prim } from '@omac/base/prim.ts';
import { repoCheckout, resourcesOf } from '@omac/base/projectResources.ts';
import { declaredProjects } from '@omac/base/projectSettings.ts';
import { readOmap } from '@omac/base/projectSuggestions.ts';
import { asanaLookup, gmailLookup, lookupOf } from '@omac/conversation/projectLookups.ts';
import { EFFORTS } from '@omac/base/settings.ts';
import { Refused, STATE, db, omac } from '@omac/base/state.ts';
import { ITEM_OPS, itemRefusal } from './batches.ts';
import { changePermission, readPermissions, Refused as RuleRefused } from '@omac/agents/claudeShared.ts';
import { coreAct } from './coreActs.ts';
import { GroupNumbers, groupOf } from './issueGroups.ts';
import { testAccountOf } from './testAccount.ts';
import { lookProblem } from '@omac/cockpit/look.ts';
import { tokenExpires, tokenState } from '@omac/agents/tokens.ts';

// A trailing "?" marks an optional argument.
const VERBS: Record<string, string[]> = {
  ask: ['target'],
  seen: ['target'],
  stop: ['target'],
  keys: ['target', 'keys'],
  plan: ['target', 'keys', 'text'],
  reply: ['target', 'text'],
  feedback: ['path', 'text?'],
  shell: ['path', 'text'],
  ship: ['worktree'],
  push: ['path'],
  commit: ['path', 'text'],
  deliver: ['path', 'epoch?'],
  'batch-advance': ['path', 'epoch?'],
  dismiss: ['path'],
  test: ['path'],
  draft: ['worktree'],
  diff: ['path'],
  previews: ['path'],
  activity: ['path'],
  'commit-proposal': ['path'],
  checkpoints: ['path'],
  'turn-diff': ['path', 'epoch'],
  'turn-files': ['path', 'epoch'],
  'commit-diff': ['path', 'sha'],
  'checkpoint-restore': ['path', 'epoch'],
  'agent-switch': ['path', 'agent', 'interrupt?'],
  'pool-options': ['path'],
  'pool-switch': ['path', 'poolid'],
  logs: ['path'],
  'front-urls': ['path'],
  'front-hops': ['path'],
  wake: ['path'],
  'restart-front': ['path', 'env?'],
  proof: ['path', 'capture?'],
  'proof-summary': ['path'],
  commands: ['path'],
  'orchestrator-fresh': ['path'],
  'orchestrator-pause': ['path'],
  'orchestrator-resume': ['path'],
  'stack-hold': ['worktree', 'choice'],
  'worker-lost': ['worktree', 'move', 'machine?'],
  clean: ['worktree', 'force?'],
  discard: ['worktree', 'note?', 'keep?'],
  park: ['worktree'],
  unpark: ['worktree'],
  merge: ['root', 'number', 'method?', 'head?'],
  review: ['root', 'number'],
  takeover: ['root', 'number', 'text?', 'env?', 'agent?'],
  details: ['root', 'kind', 'number'],
  'start-options': ['root', 'number?'],
  'free-start': ['root', 'prompt', 'agent?', 'env?', 'metier?', 'model?', 'machine?'],
  start: ['root', 'number', 'env?', 'agent?', 'base?', 'mode?', 'chrome?', 'auto?', 'budget?', 'change?', 'stack?', 'effort?', 'model?', 'machine?'],
  'group-start': ['root', 'numbers', 'env?', 'agent?', 'base?', 'mode?', 'chrome?', 'auto?', 'budget?', 'change?', 'stack?', 'effort?', 'model?'],
  'batch-start': ['root', 'numbers', 'after?', 'env?', 'agent?', 'base?', 'budget?', 'stack?', 'effort?', 'model?', 'machine?'],
  'batch-item': ['root', 'number', 'number', 'op', 'text?'],
  edit: ['root', 'number', 'title', 'file'],
  close: ['root', 'number', 'reason?'],
  assign: ['root', 'number'],
  unassign: ['root', 'number'],
  place: ['root', 'number', 'column'],
  pin: ['root', 'number'],
  move: ['root', 'number', 'direction'],
  sync: ['root'],
  'loop-start': ['root', 'numbers', 'parallel', 'merge', 'name?', 'profile?', 'review?', 'budget?', 'agent?', 'mode?', 'env?', 'autopilot?'],
  'loop-stop': ['root'],
  'loop-clear': ['root'],
  'loop-approve': ['worktree'],
  'loop-retry': ['root', 'number'],
  'loop-autopilot': ['root', 'number'],
  qa: ['worktree'],
  'agent-update': ['update'],
};
const CHOICES: Record<string, string[]> = {
  method: ['', 'merge', 'squash', 'rebase'],
  column: ['next', 'mine', 'rest'],
  kind: ['pr', 'issue'],
  interrupt: ['interrupt'],
  force: ['', 'force'],
  capture: ['', 'capture'],
  reason: ['', 'completed', 'not planned'],
  direction: ['-1', '1'],
  decision: ['show', 'start', 'fix', 'cancel'],
  choice: ['show', 'retry', 'start', 'cancel'],
  move: ['wait', 'resume', 'abandon'],
  chrome: ['', '-', 'headless', 'on', 'off'],
  auto: ['', '-', 'on', 'off'],
  budget: ['', '-', 'wait', 'off', 'allow'],
  change: ['', '-'],
  stack: ['', '-', 'on', 'off', 'bg'],
  effort: ['', '-', 'default', ...EFFORTS],
  parallel: ['-', '1', '2', '3', '4', '5', '6', '7', '8'],
  merge: ['0', '1'],
  profile: ['', '-', 'auto', 'serial', 'dependent'],
  review: ['', '-', 'ai', 'off'],
  op: [...ITEM_OPS],
};

function checkVerb(verb: string, values: string[]) {
  if ((verb === 'group-start' || verb === 'batch-start') && !GroupNumbers.safeParse(values[1].split(' ')).success) throw new Refused(`${verb === 'batch-start' ? 'batch' : 'group'}: choose 2 to 50 distinct issue numbers`);
  if (verb === 'batch-item') {
    const [root, primary, number, op, value = ''] = values;
    const batch = groupOf(db(), root, primary);
    if (!batch.length || batch[0].kind !== 'batch') throw new Refused(`#${primary} is not in a batch`);
    const refused = itemRefusal(batch, number, op, value);
    if (refused) throw new Refused(refused);
  }
  if (verb === 'start') {
    const group = groupOf(db(), values[0], values[1]);
    if (group.length && !group[0].path && values[1] !== group[0].primary_number) throw new Refused(`group: start issue #${group[0].primary_number} to resume all its issues`);
  }
}

export function registerOmacVerbs() {
  registerVerbs(VERBS, CHOICES, checkVerb);
  registerSettingVerb(['look'], (_verb, args) => saveLook(args));
  registerSettingVerb(['claude-permissions', 'claude-permission-add', 'claude-permission-remove'], claudePermissions);
  registerSettingsPart(accountTokens);
  registerSettingVerb(['project-asana-search', 'project-gmail-labels'], projectLookup);
  registerSettingVerb(['project-test-account'], testAccount);
}

// A project's test account as its settings show it (testAccount.ts, #2060), without its password: args [root].
async function testAccount(_verb: string, args: unknown) {
  const root = await checkedRoot(Array.isArray(args) ? args[0] : '');
  const { code, out, stdout } = await omac(['dashboard', '--project-env-read', root, '@qa'], { timeout: 30 });
  return code === 0 ? { ok: true, account: testAccountOf(stdout ?? '') } : { ok: false, output: out };
}

// What Settings › Projects looks up live (#1915, packages/conversation/core/projectLookups.ts): the Asana projects named
// like what is typed (args [root, query]) and the Gmail labels (args [root]), with the project's credential or the common one.
function projectLookup(verb: string, args: unknown) {
  const [rawRoot, query = ''] = Array.isArray(args) ? args.map(text) : [];
  const project = declaredProjects(db()).find((one) => one.root === rawRoot);
  const root = project?.root ?? '';
  const lookup = lookupOf({ db: db(), stateDir: STATE }, root);
  if (verb === 'project-asana-search') return asanaLookup(lookup, query.slice(0, 100), readOmap().projects);
  const clients = root ? resourcesOf(db(), root).filter((one) => one.kind === 'client').map((one) => one.ref) : [];
  return gmailLookup(lookup, [project?.label ?? '', root ? path.basename(root) : '', ...clients].filter(Boolean));
}

// ── Issues ──────────────────────────────────────────────────────────────────

// The issue as written, then the backlog synced so that it shows at once.
// A project root without a repo named (repo: its role, #1526) creates it in the project's main repo.
export async function issueCreate(data: Record<string, any>) {
  let root = await checkedRoot(data.root);
  try {
    root = repoCheckout(db(), root, typeof data.repo === 'string' ? data.repo.trim() : '');
  } catch (error) {
    throw new Refused((error as Error).message);
  }
  const title = checkedText(data.title, 200, true).trim();
  const body = checkedText(data.body, 60000);
  if (!title) throw new Refused('the issue needs a title');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-issue-'));
  const file = path.join(folder, 'issue.md');
  let answer;
  try {
    fs.writeFileSync(file, body, { mode: 0o600 });
    answer = await omac(['dashboard', '--create', root, title, file], { timeout: 120, data: true });
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
  const number = answer.code === 0 ? answer.out.split('\n').at(-1)!.trim() : '';
  if (!/^[0-9]+$/.test(number)) return { ok: false, output: answer.out || 'GitHub did not create the issue' };
  await prim('backlog-sync', [root], {}, 120);
  return { ok: true, number };
}

export async function issueEdit(data: Record<string, any>) {
  const root = await checkedRoot(data.root);
  const number = text(data.number);
  if (!/^[0-9]+$/.test(number)) throw new Refused(`not a number: ${number}`);
  const title = checkedText(data.title, 200, true).trim();
  const body = checkedText(data.body, 60000);
  if (!title) throw new Refused('the issue needs a title');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-issue-'));
  const file = path.join(folder, 'issue.md');
  let answer;
  try {
    fs.writeFileSync(file, body, { mode: 0o600 });
    answer = (await coreAct('edit', [root, number, title, file], (name, given) => prim(name, given, {}, 120)))!;
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
  if (answer.code !== 0) return { ok: false, output: answer.out || `GitHub refused the edit of #${number}` };
  return { ok: true };
}

// ── Settings ────────────────────────────────────────────────────────────────

// The shared Claude folder (#994): the permissions of its settings.json, for every account at once.
const sharedDir = () => process.env.OMAC_CLAUDE_SHARED_DIR || path.join(os.homedir(), '.claude-shared');

function claudePermissions(verb: string, args: unknown) {
  const shared = sharedDir();
  if (verb === 'claude-permissions') return { ok: true, shared: shared.replace(os.homedir(), '~'), ...readPermissions(shared) };
  if (!Array.isArray(args) || args.length !== 2 || !args.every((arg) => typeof arg === 'string')) throw new Refused(`${verb} takes allow|deny and a rule`);
  try {
    return { ok: true, shared: shared.replace(os.homedir(), '~'), ...changePermission(shared, verb === 'claude-permission-add' ? 'add' : 'remove', args[0], args[1]) };
  } catch (error) {
    if (error instanceof RuleRefused) throw new Refused(error.message);
    throw error;
  }
}

function saveLook(args: unknown) {
  if (!Array.isArray(args) || args.length !== 2) throw new Refused('look takes name value');
  const [name, value] = args;
  const problem = lookProblem(name, value);
  if (problem) throw new Refused(problem);
  db().prepare('INSERT INTO look (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value').run(name, value);
  return { ok: true };
}

// The setup-token of each Claude account of the pool, its date and when it runs out (Settings › Agents).
async function accountTokens(answer: (args: string[], timeout: number) => Promise<string>) {
  const tsv = (value: string) => value.split('\n').filter((line) => line.trim()).map((line) => line.split('\t'));
  const field = (row: string[], i: number) => row[i] ?? '';
  const accountTokens = await answer(['pool', 'tokens'], 30);
  return {
    account_tokens: tsv(accountTokens).map((row) => {
      const created = field(row, 1);
      const expires = tokenExpires(created);
      return { id: row[0], kept: created !== '', created: created === 'unknown' ? '' : created, expires: expires ? new Date(expires * 1000).toISOString().slice(0, 10) : '', state: created ? tokenState(created, Date.now() / 1000) : 'none', signin: field(row, 2), dir: field(row, 3) };
    }),
  };
}
