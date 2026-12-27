// omac — the fictional company of the captures is valid: its tasks, conversations and cards hold together. Offline, no
// browser: taking the captures stays a command (tests/serve/capture.sh --showcase).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TASK_COLUMNS } from '../../../packages/code/core/observe.ts';
import { PROJECT_ICONS } from '../../../packages/base/core/projectIcons.ts';
import { PROJECT_FILES, TASK_CHANGES } from './repositories.ts';
import { ACME } from './world.ts';

const here = import.meta.dirname;
const [columns, ...rows] = fs.readFileSync(path.join(here, 'state/tasks.tsv'), 'utf8').trimEnd().split('\n').map((line) => line.split('\t'));
const all = rows.map((row) => Object.fromEntries(columns.map((name, at) => [name, row[at]])));
const tasks = all.filter((row) => row.main !== '1');
const taskOf = (agent: string) => tasks.find((row) => row.agent === agent);
const last = (agent: string) => ACME.conversations[agent].at(-1)!;

test('three projects and six to eight tasks, one at each stage the scenes need', () => {
  assert.deepEqual(columns, TASK_COLUMNS);
  assert.ok(rows.every((row) => row.length === columns.length));
  assert.deepEqual([...new Set(all.map((row) => row.project))].sort(), ACME.projects.map((project) => project.label).sort());
  assert.ok(ACME.projects.every((project) => (PROJECT_ICONS as readonly string[]).includes(project.icon) && PROJECT_FILES[project.folder]));
  assert.ok(tasks.length >= 6 && tasks.length <= 8, `${tasks.length} tasks`);
  assert.ok(tasks.filter((row) => row.stage === 'working').length >= 2);
  for (const [stage, attention] of [['toi', 'question'], ['toi', 'plan'], ['merge', 'merge'], ['cleanup', '-']]) {
    assert.ok(tasks.some((row) => row.stage === stage && row.attention === attention), `${stage} ${attention}`);
  }
});

test('each agent is one task, and has a conversation that goes forward in time', () => {
  const agents = all.map((row) => row.agent);
  assert.equal(new Set(agents).size, agents.length);
  assert.deepEqual(Object.keys(ACME.conversations).sort(), [...agents].sort());
  for (const [agent, said] of Object.entries(ACME.conversations)) {
    assert.ok('you' in said[0], agent);
    said.forEach((one, at) => assert.ok(one.ago > 0 && (at === 0 || one.ago <= said[at - 1].ago), `${agent}, message ${at + 1}`));
  }
});

test('a question, a plan, a report, a change and the merge card each belong to a task that waits on it', () => {
  for (const [agent, ask] of Object.entries(ACME.asks)) {
    assert.equal(taskOf(agent)?.asks, ask.question);
    const call = last(agent);
    assert.ok('tool' in call && call.result === undefined, agent);
    if (call.tool === 'AskUserQuestion') {
      const [question] = call.input.questions as { question: string; options: { label: string }[] }[];
      assert.equal(question.question, ask.question);
      assert.deepEqual(question.options.map((option) => option.label), ask.choices);
    } else assert.equal(call.tool, 'ExitPlanMode');
  }
  for (const agent of [...Object.keys(ACME.reports), ...Object.keys(TASK_CHANGES), ACME.merge.agent, ACME.browser.agent]) assert.ok(taskOf(agent), agent);
  assert.equal(taskOf(ACME.merge.agent)?.stage, 'merge');
  for (const image of [ACME.browser.shot, ...Object.values(ACME.reports).flatMap((report) => report.files)]) assert.ok(fs.existsSync(path.join(here, 'shots', image)), image);
});

test('each thread of the companion is opened by a message, and a task it launched exists', () => {
  const said = ACME.conversations[ACME.threads.companion];
  assert.deepEqual(said.flatMap((one) => ('you' in one && one.id ? [one.id] : [])).sort(), [...ACME.threads.ids].sort());
  for (const one of Object.values(ACME.conversations).flat()) {
    if ('tool' in one && one.tool === 'mcp__omac__start') assert.ok(tasks.some((row) => row.issue === String(one.input.number)), String(one.input.number));
  }
});

test('every link leads to an example or to this machine', () => {
  const texts = [JSON.stringify([ACME, PROJECT_FILES, TASK_CHANGES]), ...fs.readdirSync(path.join(here, 'state')).map((file) => fs.readFileSync(path.join(here, 'state', file), 'utf8'))];
  for (const [link] of texts.join('\n').matchAll(/https?:\/\/[^\s"'\\)]+/g)) assert.match(link, /^(https:\/\/github\.com\/example\/|http:\/\/localhost[:/])/);
});
