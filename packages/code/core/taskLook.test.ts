import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { parseRawTable, type Row } from '@omac/base/store.ts';
import { IDLE_SECONDS, taskLook, type Look, type LookContext } from './taskLook.ts';

const NOW = 1_000_000;
const sample = (name: string) => fs.readFileSync(new URL(`../../../tests/samples/needs-you/${name}`, import.meta.url), 'utf8');
const SAMPLE = new Map(parseRawTable(sample('tasks.tsv')).map((row) => [row.path, row]));
const JOBS = new Set(sample('jobs-running').split('\n').filter(Boolean));

const base: Row = {
  path: '/w/a/1', root: '/w/a', stage: 'toi', agent_status: 'done', since: String(NOW - 60), pr: '-', ci: '-', asks: '-', orchestrator: '-', main: '-',
  held: '-', paused: '-', source: '-', issue: '1', attention: '-', attention_actor: '-', attention_ack: '-',
};
const you = (attention: string, more: Row = {}): Row => ({ attention, attention_actor: 'you', attention_ack: 'look', ...more });
const companion: Row = { path: '/w/a', orchestrator: '1', main: '1', issue: '-' };

type Case = { name: string; task: Row | string; ctx?: Partial<LookContext>; look: Partial<Look> };

// One line a state of a task: the sample of the menu bar's count (tests/samples/needs-you, by its path), then the
// states where the views' copies used to differ (#1708). Every notion of the look is checked on it.
const CASES: Case[] = [
  { name: 'a companion that only ended its turn is to read, not to decide', task: '/w/shop', look: { waits_on_you: '', bot: 'available', available: '1', lane: '', companion: '1' } },
  { name: 'a companion that asks waits on you', task: '/w/blog', look: { waits_on_you: '1', wait_kind: 'question', bot: 'waiting', companion: '1' } },
  { name: 'the main checkout at rest', task: '/w/shop-b', look: { waits_on_you: '', bot: 'available', companion: '1' } },
  { name: 'a plan to approve', task: '/w/shop/1', look: { waits_on_you: '1', wait_kind: 'plan', lane: 'waiting', bot: 'waiting' } },
  { name: 'a merge the loop makes', task: '/w/shop/2', look: { waits_on_you: '', lane: 'running', bot: 'available' } },
  { name: 'a merge left to you', task: '/w/shop/3', look: { waits_on_you: '1', wait_kind: 'merge', lane: 'waiting' } },
  { name: "a session a line of a checklist was handed to, its turn ended: its line tells it", task: { ...base, path: '/s/line', stage: 'idle', issue: '-', ...you('idle') }, ctx: { lines: new Set(['/s/line']) }, look: { waits_on_you: '', wait_kind: '', lane: 'running', bot: 'available' } },
  { name: 'the same taken back as it started, which reads as a start that failed', task: { ...base, path: '/s/line', issue: '-', held: 'start-stalled:its agent exited', asks: 'The agent did not start', ...you('setup', { attention_ack: 'answer' }) }, ctx: { lines: new Set(['/s/line']) }, look: { waits_on_you: '', wait_kind: '', lane: 'running' } },
  { name: 'the same with a question', task: { ...base, path: '/s/line', issue: '-', asks: 'Which one?', source: 'report', ...you('report', { attention_ack: 'answer' }) }, ctx: { lines: new Set(['/s/line']) }, look: { waits_on_you: '1', wait_kind: 'report', lane: 'waiting' } },
  { name: 'a task looked at (attention -)', task: '/w/shop/4', look: { waits_on_you: '', lane: 'running' } },
  { name: 'a task a job of omac runs on', task: '/w/shop/5', ctx: { busy: JOBS }, look: { waits_on_you: '', lane: 'running' } },
  { name: 'the same task once its job ended', task: '/w/shop/5', look: { waits_on_you: '1', wait_kind: 'finished' } },
  { name: "a report's question while its agent still works", task: '/w/shop/6', look: { waits_on_you: '1', wait_kind: 'report', bot: 'waiting', working: '' } },
  { name: 'a PR in review', task: '/w/shop/7', ctx: { busy: JOBS }, look: { waits_on_you: '', lane: 'running' } },
  { name: 'a PR whose CI runs', task: '/w/shop/8', look: { waits_on_you: '', lane: 'running' } },
  { name: 'a task cleaned up', task: '/w/shop/9', look: { waits_on_you: '', lane: 'done' } },
  { name: 'a task set aside', task: '/w/shop/10', look: { waits_on_you: '', lane: 'parked' } },
  { name: 'an agent at work', task: { stage: 'working', agent_status: 'working' }, look: { working: '1', bot: 'working', lane: 'running', available: '', idle: '' } },
  { name: 'a stage still at work whose agent stopped', task: { stage: 'working', agent_status: 'done' }, look: { working: '', bot: 'available', lane: 'running' } },
  { name: 'a blocked agent whose stage says working', task: { stage: 'working', agent_status: 'blocked' }, look: { waits_on_you: '1', wait_kind: 'blocked', bot: 'waiting', working: '' } },
  { name: 'a paused task that asks', task: you('question', { asks: 'Which?', paused: '1' }), look: { waits_on_you: '1', bot: 'paused', idle: '1' } },
  { name: 'a start under way', task: { stage: 'working', held: 'starting' }, look: { starting: '1', waits_on_you: '' } },
  { name: 'a start whose agent spoke', task: { stage: 'working', held: 'started' }, look: { starting: '1' } },
  { name: 'a start that stalled waits on you to set it up', task: you('setup', { held: 'start-stalled:exited' }), look: { waits_on_you: '1', wait_kind: 'setup', starting: '' } },
  { name: 'a task asleep', task: { stage: 'ship', held: 'asleep:500' }, look: { asleep_since: '500' } },
  { name: 'a companion asleep', task: { ...companion, stage: 'main', paused: '1', held: 'asleep:700' }, look: { asleep_since: '700', bot: 'paused', idle: '1' } },
  { name: 'a companion one of whose threads works, its main conversation at rest (#1992)', task: { ...companion, stage: 'main' }, ctx: { threads: new Set(['/w/a']) }, look: { bot: 'working', working: '', threads_working: '1', available: '', idle: '' } },
  { name: 'a companion paused by hand is not asleep', task: { ...companion, stage: 'main', paused: '1' }, look: { asleep_since: '', bot: 'paused' } },
  { name: 'nothing for a day: at rest', task: { stage: 'idle', since: String(NOW - IDLE_SECONDS - 1), attention_actor: '-' }, look: { idle: '1', waits_on_you: '' } },
  { name: 'at work for a day: not at rest', task: { stage: 'working', agent_status: 'working', since: String(NOW - IDLE_SECONDS - 1) }, look: { idle: '' } },
  { name: 'a main checkout without a companion at rest is a companion', task: { main: '1', stage: 'idle', attention: 'idle', attention_actor: 'you' }, look: { companion: '1', waits_on_you: '' } },
  { name: 'an older row without attention: the loop re-prompts its agent', task: { attention_actor: undefined as unknown as string }, ctx: { loop: [{ path: '/w/a/1', step: 'fixing', merge: '0' }] }, look: { waits_on_you: '', lane: 'running' } },
  { name: 'an older row: a merge the loop makes itself (merge auto)', task: { stage: 'merge', pr: '9', ci: 'pass', attention_actor: undefined as unknown as string }, ctx: { loop: [{ path: '/w/a/1', step: 'ready', merge: 'auto' }] }, look: { waits_on_you: '', lane: 'running' } },
  { name: 'an older row: a merge in a loop that does not merge stays yours', task: { stage: 'merge', pr: '9', ci: 'pass', attention_actor: undefined as unknown as string }, ctx: { loop: [{ path: '/w/a/1', step: 'ready', merge: '0' }] }, look: { waits_on_you: '1', wait_kind: 'merge' } },
  { name: 'an older row: the loop merged it and cleans, a stale question kept', task: { asks: 'Not on GitHub yet', attention_actor: undefined as unknown as string }, ctx: { loop: [{ path: '/w/a/1', step: 'merged' }] }, look: { waits_on_you: '', lane: 'running' } },
  { name: 'a branch pushed whole whose PR GitHub has not shown yet', task: { stage: 'review', pr: '-' }, look: { waits_on_you: '', lane: 'running' } },
  { name: 'a PR to review once its CI passed', task: you('review', { stage: 'review', pr: '7', ci: 'pass' }), look: { waits_on_you: '1', wait_kind: 'review', lane: 'waiting' } },
  { name: 'a PR whose agent works again', task: you('review', { stage: 'review', pr: '7', ci: 'pass', agent_status: 'working' }), look: { waits_on_you: '', lane: 'running', bot: 'working' } },
  { name: 'a PR whose CI failed', task: you('ci', { pr: '7', ci: 'fail' }), look: { waits_on_you: '1', wait_kind: 'ci' } },
  { name: 'an older row without attention, no loop', task: { attention_actor: undefined as unknown as string }, look: { waits_on_you: '1', wait_kind: 'finished' } },
];

test('the look of a task: every notion of each state, on one table', () => {
  for (const one of CASES) {
    const row = typeof one.task === 'string' ? SAMPLE.get(one.task)! : { ...base, ...one.task };
    assert.ok(row, one.name);
    const look = taskLook(row, { loop: [], busy: new Set(), now: NOW, ...one.ctx });
    assert.deepEqual(Object.fromEntries(Object.keys(one.look).map((key) => [key, look[key as keyof Look]])), one.look, one.name);
  }
});

// The menu bar, the Work badge, the Agents count and « N t'attendent » all count the tasks that wait on you, and the
// reviews asked of you: on the sample, the count tests/fixtures/watch/needs-you expects of the menu bar.
test('the sample counts what the menu bar counts', () => {
  const expected = fs.readFileSync(new URL('../../../tests/fixtures/watch/needs-you.expected', import.meta.url), 'utf8');
  const count = (busy: Set<string>) =>
    [...SAMPLE.values()].filter((row) => taskLook(row, { loop: [], busy, now: NOW }).waits_on_you === '1').length +
    parseRawTable(sample('reviews.tsv')).filter((review) => review.requested === '1').length;
  assert.equal(`count ${count(JOBS)}`, /^count \d+$/m.exec(expected)?.[0]);
  assert.equal(String(count(new Set())), expected.split('\n')[2]);
});
