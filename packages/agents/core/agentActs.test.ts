import { tempDir } from '@omac/base/tempdir.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { domainText } from '@omac/base/store.ts';
import { openDatabase } from '@omac/base/db.ts';
import { agentAnswer, agentAsk, agentInterrupt, agentQuitScope, agentReply, agentSeen, agentStop } from './agentActs.ts';
import type { BridgeMessage } from './streamBridge.ts';
import type { PrimAnswer } from '@omac/base/prim.ts';

test('seen keeps one look per agent, the latest, and its file follows omac.db', () => {
  const dir = tempDir('omac-seen-');
  const db = openDatabase(path.join(dir, 'omac.db'));
  assert.deepEqual(agentSeen(db, dir, 'shop-12', 1792300000), { code: 0, out: '' });
  agentSeen(db, dir, 'shop-13', 1792300010);
  agentSeen(db, dir, 'shop-12', 1792300020.7);
  assert.equal(domainText(dir, 'agent-seen'), 'shop-13\t1792300010\nshop-12\t1792300020\n');
  db.close();
});

const answered = (outcome: PrimAnswer['outcome'], result: Record<string, unknown> = {}, error = ''): PrimAnswer => ({ outcome, result, error });

test('stop says what board_stop said: quit and told, gone, no agent, or the primitive\'s reason', async () => {
  const told: string[] = [];
  const tell = (message: string) => told.push(message);
  assert.deepEqual(await agentStop('shop-12', async () => answered('done'), tell), { code: 0, out: '' });
  assert.deepEqual(told, ['Quit shop-12']);
  assert.deepEqual(await agentStop('shop-12', async () => answered('done', { already: true, why: 'gone' }), tell), { code: 1, out: 'shop-12 is gone' });
  assert.deepEqual(await agentStop('shop-12', async () => answered('done', { already: true, why: 'no agent' }), tell), { code: 1, out: "No agent runs in shop-12's pane" });
  assert.deepEqual(await agentStop('shop-12', async () => answered('failed', {}, "Could not read what runs in shop-12's pane"), tell), { code: 1, out: "Could not read what runs in shop-12's pane" });
  assert.deepEqual(told, ['Quit shop-12']);
});

test('ask reads the stream bridge\'s menu (a worker\'s relayed too), else a hook\'s question, else nothing', () => {
  const dir = tempDir('omac-ask-');
  fs.mkdirSync(path.join(dir, 'stream', 'shop-7'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'stream', 'shop-7', 'ask'), 'question\tPlan ready?\nchoice\t1\tYes\t1\nchoice\t2\tNo\t2\n');
  assert.deepEqual(agentAsk(dir, 'shop-7'), { code: 0, out: 'question\tPlan ready?\nchoice\t1\tYes\t1\nchoice\t2\tNo\t2' });
  fs.writeFileSync(path.join(dir, 'agents', 'shop-8.ask'), 'wait\tpermission\nquestion\tRun it?\n');
  assert.deepEqual(agentAsk(dir, 'shop-8'), { code: 0, out: 'wait\tpermission\nquestion\tRun it?' });
  fs.writeFileSync(path.join(dir, 'agents', 'shop-9.ask'), 'wait\tplan\n');
  assert.deepEqual(agentAsk(dir, 'shop-9'), { code: 0, out: '' }, 'a wait without a question is no menu');
  assert.deepEqual(agentAsk(dir, '../shop-7'), { code: 0, out: '' });
});

const bridgeOf = (running: boolean, taken = true) => {
  const sent: BridgeMessage[] = [];
  return {
    sent,
    bridge: {
      running: () => running,
      send: (_dir: string, _target: string, message: BridgeMessage) => {
        if (!taken) throw new Error('no inbox');
        sent.push(message);
      },
    },
  };
};

test('keys and a plan go to the bridge that runs here, else to the primitive agent-answer, with its reason on a refusal', async () => {
  const asked: string[][] = [];
  const answer = (outcome: PrimAnswer['outcome'], error = '') => async (args: string[]) => (asked.push(args), answered(outcome, {}, error));
  const here = bridgeOf(true);
  assert.deepEqual(await agentAnswer('/s', 'shop-1', '2 enter', null, answer('done'), here.bridge), { code: 0, out: '' });
  assert.deepEqual(await agentAnswer('/s', 'shop-1', '1', 'The plan, edited', answer('done'), here.bridge), { code: 0, out: 'plan sent' });
  assert.deepEqual(here.sent, [{ kind: 'key', key: '2' }, { kind: 'key', key: 'enter' }, { kind: 'plan', key: '1', plan: 'The plan, edited' }]);
  assert.deepEqual(asked, []);
  assert.deepEqual(await agentAnswer('/s', 'shop-1', 'esc', null, answer('done'), bridgeOf(false).bridge), { code: 0, out: '' });
  assert.deepEqual(await agentAnswer('/s', 'shop-1', '1', 'P', answer('done'), bridgeOf(true, false).bridge), { code: 0, out: 'plan sent' });
  assert.deepEqual(await agentAnswer('/s', 'shop-1', 'esc', null, answer('refused', 'shop-1 is gone'), bridgeOf(false).bridge), { code: 1, out: 'shop-1 is gone' });
  assert.deepEqual(asked, [['shop-1', 'key', 'esc'], ['shop-1', 'plan', '1', 'P'], ['shop-1', 'key', 'esc']]);
});

test('reply goes to the bridge that runs here, else to agent-send, and says answered, queued or sent as board_reply did', async () => {
  const asked: string[][] = [];
  const send = (outcome: PrimAnswer['outcome'], error = '') => async (args: string[]) => (asked.push(args), answered(outcome, {}, error));
  const here = bridgeOf(true);
  assert.deepEqual(await agentReply('/s', 'shop-1', 'Yes, push it', 'blocked', send('done'), here.bridge), { code: 0, out: 'answered' });
  assert.deepEqual(here.sent, [{ kind: 'prompt', text: 'Yes, push it' }]);
  assert.deepEqual(await agentReply('/s', 'shop-1', 'And the footer', 'working', send('done'), bridgeOf(false).bridge), { code: 0, out: 'queued' });
  assert.deepEqual(await agentReply('/s', 'shop-1', 'Hi', 'idle', send('done'), bridgeOf(false).bridge), { code: 0, out: 'sent' });
  assert.deepEqual(await agentReply('/s', 'shop-1', 'Hi', undefined, send('refused', 'shop-1 is gone'), bridgeOf(false).bridge), { code: 1, out: 'shop-1 is gone' });
  assert.deepEqual(asked, [['shop-1', 'And the footer'], ['shop-1', 'Hi'], ['shop-1', 'Hi']]);
});

// #1870: Stop and Quit reach the agent's scope through the kernel's files, no shell nor tmux, frozen agent or not.
function scoped(state: string) {
  const kernel = { cgroups: path.join(state, 'cgroup'), proc: path.join(state, 'proc') };
  const group = '/user.slice/user-1000.slice/user@1000.service/omac.slice/omac-agents.slice/run-r1.scope';
  const scope = path.join(kernel.cgroups, group);
  fs.mkdirSync(scope, { recursive: true });
  const procs: [number, number][] = [[500, 400], [501, 400], [600, 600], [601, 600]]; // bridge, Claude; a command, its node
  fs.writeFileSync(path.join(scope, 'cgroup.procs'), procs.map(([pid]) => pid).join('\n'));
  for (const [pid, sid] of procs) {
    fs.mkdirSync(path.join(kernel.proc, String(pid)), { recursive: true });
    fs.writeFileSync(path.join(kernel.proc, String(pid), 'cgroup'), `0::${group}\n`);
    fs.writeFileSync(path.join(kernel.proc, String(pid), 'stat'), `${pid} (node) S 1 ${sid} ${sid} 0`);
  }
  fs.mkdirSync(path.join(state, 'stream', 'shop-12'), { recursive: true });
  fs.writeFileSync(path.join(state, 'stream', 'shop-12', 'pid'), '500\n');
  return { kernel, scope };
}

test('Stop kills the commands the agent runs, never when esc declines a question it asks', () => {
  const state = tempDir('omac-interrupt-');
  const { kernel } = scoped(state);
  const killed: number[] = [];
  assert.equal(agentInterrupt(state, 'shop-12', kernel, (pid) => killed.push(pid)), 2);
  assert.deepEqual(killed, [600, 601]);
  fs.writeFileSync(path.join(state, 'stream', 'shop-12', 'ask'), 'wait\tplan\nquestion\tApprove?\n');
  assert.equal(agentInterrupt(state, 'shop-12', kernel, (pid) => killed.push(pid)), 0);
  assert.equal(agentInterrupt(state, 'shop-13', kernel, (pid) => killed.push(pid)), 0);
});

test('Quit: the bridge asked to end, then its whole scope killed by the kernel; none here, the primitive as before', async () => {
  const state = tempDir('omac-quit-');
  const { kernel, scope } = scoped(state);
  const signals: string[] = [];
  let polls = 0;
  const alive = () => polls++ < 2;
  assert.equal(await agentQuitScope(state, 'shop-12', kernel, (pid, name) => signals.push(`${pid} ${name}`), async () => undefined, alive), true);
  assert.deepEqual(signals, ['500 SIGTERM']);
  assert.equal(fs.readFileSync(path.join(scope, 'cgroup.kill'), 'utf8'), '1\n');
  assert.equal(await agentQuitScope(state, 'shop-13', kernel, (pid, name) => signals.push(`${pid} ${name}`)), false);
  assert.deepEqual(signals, ['500 SIGTERM']);
});

test("Quit with the scope killed answers at once: the primitive only tidies up, a slow or failed one changes nothing", async () => {
  const told: string[] = [];
  let tidied = 0;
  const slow = async () => { tidied++; return answered('failed', {}, 'omac did not answer in time'); };
  assert.deepEqual(await agentStop('shop-12', slow, (message) => told.push(message), async () => true), { code: 0, out: '' });
  assert.deepEqual(told, ['Quit shop-12']);
  assert.equal(tidied, 1);
});
