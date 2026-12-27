import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, beforeEach, mock, test } from 'node:test';
import { tempDir } from '@omac/base/tempdir.ts';
import type { Row } from '@omac/base/state.ts';
import type { ThreadExchange } from './threadView.ts';

// The threads pass at work (#1801, #1862): routeChat holds the chat's texts for their thread, passThreads starts, rests,
// closes and gives up the forks. Its omac is a stand-in: `config list` runs the threads apart, `prompts --text` names the
// prompt, `prim companion-fork` starts a fork (or fails, with answers/fork-fails), each call logged.
const state = tempDir('omac-threads-pass-');
const log = path.join(state, 'calls');
const answers = path.join(state, 'answers');
const bin = path.join(state, 'omac');
fs.writeFileSync(bin, `#!/bin/sh
echo "$*" >> '${log}'
case "$1 $2" in
  'config list') printf 'OMAC_COMPANION_THREADS\\tfork\\n' ;;
  'prompts --text') echo "<$3> {thread}" ;;
  'prim companion-fork')
    while [ -f '${answers}/fork-waits' ] && [ "$(cat '${answers}/fork-waits')" = "$4" ]; do read -r _ < '${answers}/fork-goes'; done
    if [ -f '${answers}/fork-fails' ]; then echo '{"ok":false,"error":"no conversation to fork"}'; exit 1; fi
    echo "{\\"ok\\":true,\\"result\\":{\\"tmux\\":\\"site-$4\\"}}" ;;
  'transcript --find') cat '${answers}/transcript' 2>/dev/null || : ;;
  'prim '*) echo '{"ok":true,"result":{}}' ;;
esac
`, { mode: 0o755 });
delete process.env.OMAC_HOME;
delete process.env.OMAC_COMPANION_THREADS;
process.env.OMAC_SERVE_BIN = bin;
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'token');
delete process.env.OMAC_SERVE_TAILSCALE_USERS;
fs.writeFileSync(process.env.OMAC_SERVE_TOKEN_FILE, 'a-test-token');
const { closeThread, companionExchanges, companionThreads, moveThread, reopenThread, forkMoved, forkNow, forksOf, forksStarting, giveTask, holdNotice, passThreads, routeChat, undoGive, wireThreads } = await import('./threadsPass.ts');
const { handle, tellProposals } = await import('@omac/cockpit/api.ts');
const { getProposal, propose, registerProposalKind } = await import('@omac/conversation/agentProposals.ts');
const { saveProject } = await import('@omac/base/projectSettings.ts');
const { db, snapshotOf } = await import('@omac/base/state.ts');
const { launchesOf, taskLaunching, taskThreads } = await import('./taskPilots.ts');
const { put } = await import('@omac/base/put.ts');
const { holdMessage } = await import('@omac/agents/held.ts');
const { COMPANION_OVER_CHANNELS } = await import('./companionChannels.ts');
const { threadsNow, companionsAtWork } = await import('./threadWork.ts');
const { ThreadsStream } = await import('@omac/conversation/chat.ts');
const { threadById, threadNamed, threadsOf, threadStanding, FORK_TRIES } = await import('./companionThreads.ts');

wireThreads();

const ROOT = '/w/site';
let clock = 100_000;
mock.timers.enable({ apis: ['Date'], now: clock * 1000 });
const at = (seconds: number) => {
  clock = seconds;
  mock.timers.setTime(seconds * 1000);
};
after(() => mock.timers.reset());

const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf-8').trim().split('\n').filter(Boolean) : []);
const forkCalls = () => calls().filter((line) => line.startsWith('prim companion-fork'));
const held = () => db().prepare('SELECT text, thread, state FROM held_messages ORDER BY at, rowid').all() as { text: string; thread: string; state: string }[];
// The fork of THREAD's bridge up (its pid alive), its agent STATUS since SINCE.
const forkRuns = (tmux: string, status: string, since: number) => {
  fs.mkdirSync(path.join(state, 'stream', tmux, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(state, 'stream', tmux, 'pid'), String(process.pid));
  fs.mkdirSync(path.join(state, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(state, 'agents', tmux), `${status} ${since}\n`);
};
// A pass, and the forks it started.
const pass = async () => {
  await passThreads();
  await forksStarting();
};
const say = async (text: string) => {
  const routed = await routeChat('feedback', [ROOT, text]);
  await pass();
  return routed;
};
// The texts the bridge of TMUX was given, in the order they came.
const given = (tmux: string): string[] => {
  const inbox = path.join(state, 'stream', tmux, 'inbox');
  const files = fs.existsSync(inbox) ? fs.readdirSync(inbox).filter((name) => name.endsWith('.json')) : [];
  return files.map((name) => String(JSON.parse(fs.readFileSync(path.join(inbox, name), 'utf-8')).text).split('\n\n[omac] <companion-thread>')[0]);
};
const tasksAre = (status: string, asks = '-') =>
  put(state, 'tasks', `root\tpath\tagent\torchestrator\tmain\tagent_status\tasks\n${ROOT}\t${ROOT}\tsite-orch\t1\t1\t${status}\t${asks}\n`, clock);

beforeEach(() => {
  at(100_000);
  for (const name of ['companion_threads', 'held_messages', 'task_pilots', 'task_launches', 'thread_places', 'main_threads_closed', 'agent_proposals', 'recaps']) db().prepare(`DELETE FROM ${name}`).run();
  for (const name of [log, answers, path.join(state, 'stream'), path.join(state, 'agents'), path.join(state, 'activity')]) fs.rmSync(name, { recursive: true, force: true });
  fs.mkdirSync(answers);
  tasksAre('idle');
});

test('a message opens its thread, a reply quoting it stays in it, a shell command goes to the main conversation', async () => {
  const first = await say('## Fix the footer\n\nIt is broken on mobile');
  const threads = threadsOf(db(), ROOT);
  assert.deepEqual([first?.output, threads.length, threads[0].title], ['opening', 1, 'Fix the footer']);
  assert.equal((await say('> Fix the footer\n\nand the header'))?.thread, first?.thread);
  assert.equal(await routeChat('feedback', [ROOT, '!ls']), null);
  assert.equal(await routeChat('feedback', ['/w/elsewhere', 'Hello']), null, 'not a companion');
  assert.deepEqual(held().map((one) => one.thread), [first?.thread, first?.thread]);
  assert.deepEqual([forkCalls().length, threadById(db(), String(first?.thread))?.state], [1, 'live'], 'its fork started once');
});

for (const [name, texts] of [['start the same', ['Oui', 'Oui pour le devis']], ['open on the same message', ['Oui', 'Oui']]] as const) {
  test(`two threads that ${name}: the reply the cockpit sends goes to the one it was written in (#2001)`, async () => {
    const threads: string[] = [];
    for (const text of texts) threads.push(String((await say(text))?.thread));
    const server = http.createServer(handle);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const reply = async (given: Record<string, unknown>) => {
      const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/act`, {
        method: 'POST', headers: { Authorization: 'Bearer a-test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ verb: 'feedback', args: [ROOT, '> Oui\n\nvas-y'], chat: true, ...given }),
      });
      return ((await answer.json()) as { thread?: string }).thread;
    };
    try {
      assert.deepEqual([await reply({ thread: threads[0] }), await reply({ thread: threads[1] })], threads);
      assert.equal(await reply({}), threads[1], 'a page of before, its quote alone: the latest');
      assert.deepEqual(threadsOf(db(), ROOT).map((one) => one.id), threads, 'no thread opened');
    } finally {
      await forksStarting();
      server.closeAllConnections();
      server.close();
    }
  });
}

test('a thread renamed by hand: nothing is sent in it, and a reply that quotes its first line still reaches it (#2034)', async () => {
  const thread = String((await say('Fix the footer'))?.thread);
  await say('Write the newsletter');
  const sent = held().length;
  assert.equal(threadNamed(db(), ROOT, thread, 'Pied de page'), true);
  assert.deepEqual([threadById(db(), thread)?.name, held().length], ['Pied de page', sent]);
  assert.equal((await say('> Fix the footer\n\nand the header'))?.thread, thread);
});

test('at most 3 forks at once: the fourth thread waits for a place', async () => {
  for (const text of ['One', 'Two', 'Three', 'Four']) await say(text);
  assert.deepEqual(threadsOf(db(), ROOT).map((one) => one.state), ['live', 'live', 'live', 'opening']);
  assert.equal(forkCalls().length, 3);
});

for (const [name, minutes, rests] of [['idle less than 20 minutes', 19, false], ['idle 20 minutes', 20, true]] as const) {
  test(`a fork ${name}: ${rests ? 'asked to write its notebook section' : 'left alone'}`, async () => {
    const thread = String((await say('Write the newsletter'))?.thread);
    const tmux = String(threadById(db(), thread)?.tmux);
    db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE thread = ?").run(clock, thread);
    forkRuns(tmux, 'idle', clock + 10);
    at(clock + minutes * 60 + 10);
    await pass();
    assert.equal(threadById(db(), thread)?.state, rests ? 'resting' : 'live');
    assert.equal(held().some((one) => one.thread === thread && one.text.includes('<companion-thread-rest>')), rests);
  });
}

test('a fork gone is closed once its start time passed, and nothing waits for it', async () => {
  const thread = String((await say('Write the newsletter'))?.thread);
  db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE thread = ?").run(clock, thread);
  at(clock + 60);
  await pass();
  assert.equal(threadById(db(), thread)?.state, 'live', 'its bridge may still come up');
  at(clock + 100);
  await pass();
  assert.deepEqual([threadById(db(), thread)?.state, forkCalls().length], ['closed', 1]);
});

for (const [name, fails] of [['its primitive fails', true], ['it has no bridge after its start time', false]] as const) {
  test(`a fork that never starts because ${name} is given up after ${FORK_TRIES} tries, its message back to the main conversation`, async () => {
    if (fails) fs.writeFileSync(path.join(answers, 'fork-fails'), '');
    const thread = String((await say('## Fix the footer\n\nIt is broken'))?.thread);
    if (fails) threadNamed(db(), ROOT, thread, 'Pied de page');
    for (let times = 0; times < FORK_TRIES + 2; times++) {
      at(clock + 200);
      await pass();
    }
    assert.equal(forkCalls().length, FORK_TRIES);
    assert.equal(threadById(db(), thread)?.state, 'closed');
    const [message] = held();
    assert.deepEqual([held().length, message.thread, message.state], [1, '', 'queued']);
    assert.equal(message.text, `## Fix the footer\n\nIt is broken\n\n[omac] <companion-thread-failed> ${fails ? 'Pied de page' : 'Fix the footer'}`);
    fs.rmSync(path.join(answers, 'fork-fails'), { force: true });
    await say('> Fix the footer\n\nstill there?');
    assert.equal(forkCalls().length, FORK_TRIES + 1, 'its next message tries a fork again');
  });
}

test('a fork that says it is ready is given its message at once, and its conversation is read (#1862)', async () => {
  const thread = String((await say('Write the newsletter'))?.thread);
  const tmux = String(threadById(db(), thread)?.tmux);
  forkRuns(tmux, 'idle', clock);
  const transcript = path.join(state, 'conv-1.jsonl');
  fs.writeFileSync(transcript, '');
  fs.mkdirSync(path.join(state, 'transcripts'), { recursive: true });
  fs.writeFileSync(path.join(state, 'transcripts', tmux), `${transcript}\n`);
  await forkMoved('shop-12');
  assert.deepEqual(given(tmux), [], "another agent's status moves no thread");
  await forkMoved(tmux);
  assert.deepEqual([given(tmux), threadById(db(), thread)?.session], [['Write the newsletter'], 'conv-1']);
});

test('a fork ready before its start is known is given its message as soon as it is', async () => {
  const routed = await routeChat('feedback', [ROOT, 'Write the newsletter']);
  const tmux = `site-${routed?.thread}`;
  forkRuns(tmux, 'idle', clock);
  await pass();
  assert.deepEqual(given(tmux), ['Write the newsletter']);
});

test('a fork slow to start holds its place but neither the other threads nor their messages (#1862)', async () => {
  const fifo = path.join(answers, 'fork-goes');
  execFileSync('mkfifo', [fifo]);
  const goes = fs.openSync(fifo, 'r+');
  const slow = String((await routeChat('feedback', [ROOT, 'One']))?.thread);
  fs.writeFileSync(path.join(answers, 'fork-waits'), slow);
  const others: string[] = [];
  try {
    void passThreads();
    for (const text of ['Two', 'Three', 'Four']) {
      const thread = String((await routeChat('feedback', [ROOT, text]))?.thread);
      others.push(thread);
      forkRuns(`site-${thread}`, 'idle', clock);
      void passThreads();
    }
    const until = performance.now() + 5000;
    while (performance.now() < until && held().filter((one) => one.state === 'delivered').length < 2) await new Promise((done) => setImmediate(done));
    assert.deepEqual([threadById(db(), slow)?.state, ...others.map((id) => threadById(db(), id)?.state)], ['opening', 'live', 'live', 'opening']);
    assert.deepEqual(others.map((id) => given(`site-${id}`)), [['Two'], ['Three'], []]);
    assert.equal(forkCalls().length, 3, 'the one starting counts among the 3');
  } finally {
    fs.rmSync(path.join(answers, 'fork-waits'));
    fs.writeSync(goes, '\n');
    await pass();
    fs.closeSync(goes);
  }
  assert.equal(threadById(db(), slow)?.state, 'live');
});

for (const [name, status, activity] of [
  ['asks a question', 'blocked', ''],
  ['is at work', 'working', 'tool'],
  ['waits on its background work', 'working', 'waiting'],
  ['just ended its turn', 'idle', ''],
] as const) {
  test(`a fork that ${name} is given your reply at once, as the companion is, a notice of omac at its next turn (#1862)`, async () => {
    const thread = String((await say('Fix the footer'))?.thread);
    const tmux = String(threadById(db(), thread)?.tmux);
    db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE thread = ?").run(clock, thread);
    forkRuns(tmux, status, clock);
    fs.mkdirSync(path.join(state, 'activity'), { recursive: true });
    if (activity) fs.writeFileSync(path.join(state, 'activity', tmux), JSON.stringify({ kind: activity, since: clock }));
    holdMessage(db(), ROOT, 'a notice of omac', clock, false, thread);
    const routed = await routeChat('feedback', [ROOT, '> Fix the footer\n\nyours']);
    assert.equal(routed?.output, 'sent');
    assert.deepEqual(given(tmux).map((text) => text.split('\n').at(-1)), ['yours']);
    assert.ok(held().some((one) => one.text === 'a notice of omac' && one.state === 'queued'), 'one message of the queue a turn');
  });
}

test('a fork whose turn ended on background work only is given what waits for it (#1862)', async () => {
  const thread = String((await say('Fix the footer'))?.thread);
  const tmux = String(threadById(db(), thread)?.tmux);
  db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE thread = ?").run(clock, thread);
  forkRuns(tmux, 'working', clock + 10);
  fs.mkdirSync(path.join(state, 'activity'), { recursive: true });
  fs.writeFileSync(path.join(state, 'activity', tmux), JSON.stringify({ kind: 'waiting', since: clock + 10 }));
  at(clock + 20);
  holdMessage(db(), ROOT, 'a notice of omac', clock, false, thread);
  await forkMoved(tmux);
  assert.deepEqual(given(tmux), ['a notice of omac']);
});

test('a message says what becomes of it: its thread starts, or waits for one of the 3 running to finish (#1862)', async () => {
  const outputs: unknown[] = [];
  for (const text of ['One', 'Two', 'Three', 'Four']) {
    const routed = await say(text);
    outputs.push(routed?.output);
    forkRuns(`site-${routed?.thread}`, 'working', clock);
  }
  assert.deepEqual(outputs, ['opening', 'opening', 'opening', 'full']);
});

test('while the companion asks something, a reply quoting a thread goes to that thread, any other to the companion (#1862)', async () => {
  const thread = (await say('Fix the footer'))?.thread;
  tasksAre('blocked', 'Which site?');
  assert.equal((await routeChat('reply', ['site-orch', '> Fix the footer\n\nand the header']))?.thread, thread);
  assert.equal(await routeChat('reply', ['site-orch', 'The second one']), null);
});

test('the answer to a question a thread asked by a report goes to that thread, and the question no longer waits', async () => {
  const thread = String((await say('Fix the footer'))?.thread);
  const other = String((await say('Write the newsletter'))?.thread);
  const asked = (by?: string) => {
    const folder = path.join(state, 'proof', ROOT.slice(1).replaceAll('/', '-'));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'report.json'), JSON.stringify({ at: clock, status: 'blocked', question: 'Which site?', ...(by && { thread: by }) }));
    put(state, 'tasks', `root\tpath\tagent\torchestrator\tmain\tagent_status\tasks\tsource\n${ROOT}\t${ROOT}\tsite-orch\t1\t1\tidle\tWhich site?\treport\n`, clock);
  };
  const dismissed = () => calls().filter((line) => line.startsWith('prim report-dismiss')).length;
  asked(thread);
  assert.equal((await routeChat('feedback', [ROOT, 'And the header'], undefined, other))?.thread, other);
  assert.equal(dismissed(), 0);
  assert.equal((await routeChat('reply', ['site-orch', 'The second one']))?.thread, thread);
  await pass();
  assert.equal(dismissed(), 1);
  assert.equal((await routeChat('reply', [ROOT, 'The first']))?.thread, thread, 'its main conversation asleep');
  asked();
  assert.equal(await routeChat('reply', ['site-orch', 'The second one']), null, 'asked by the main conversation');
});

test('a fork given up or gone with nothing waiting is stopped, one a message waits for is taken back (#1862)', async () => {
  const stops = () => calls().filter((line) => line.startsWith('prim agent-stop'));
  const thread = String((await say('Fix the footer'))?.thread);
  at(clock + 200);
  await pass();
  assert.deepEqual(stops(), [], 'its message waits: started again in its session');
  db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE thread = ?").run(clock, thread);
  at(clock + 200);
  await pass();
  assert.deepEqual([stops(), threadById(db(), thread)?.state], [[`prim agent-stop site-${thread}`], 'closed']);
});

// A line of a Claude transcript: a message of the user or a text of the agent, at SECONDS.
const line = (id: string, role: 'user' | 'assistant', text: string, seconds: number) =>
  JSON.stringify({ type: role, uuid: id, timestamp: new Date(seconds * 1000).toISOString(), message: { role, content: role === 'user' ? text : [{ type: 'text', text }] } });
const tool = (id: string, seconds: number) =>
  JSON.stringify({ type: 'assistant', uuid: id, timestamp: new Date(seconds * 1000).toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id: `call-${id}`, name: 'Bash', input: { command: 'ls' } }] } });

test("a messaging app gets the last text of its thread's own turn, while the companion and another thread work (#1981)", async () => {
  tasksAre('working');
  forkRuns('site-orch', 'working', clock);
  const main = path.join(state, 'main.jsonl');
  fs.writeFileSync(main, `${line('m1', 'user', 'Une anomalie', clock - 9)}\n${line('m2', 'assistant', 'La cause se dessine…', clock + 3)}\n`);
  fs.writeFileSync(path.join(answers, 'transcript'), `claude\t${main}`);
  const since = clock;
  const talk = async (text: string, thread = '') => {
    const sent = await COMPANION_OVER_CHANNELS.send(ROOT, text, thread);
    await pass();
    return sent;
  };
  const answerOf = (text: string, sent: Awaited<ReturnType<typeof talk>>) => COMPANION_OVER_CHANNELS.answer(ROOT, text, since, sent);
  const [one, two] = [await talk('[Telegram] Test multi fil'), await talk('[Telegram] Autre sujet')];
  assert.notEqual(one.thread, two.thread);
  assert.equal(threadById(db(), one.thread)?.title, 'Test multi fil');
  assert.equal(await answerOf('[Telegram] Test multi fil', one), null, 'nothing before its fork took it');
  for (const [sent, text, said] of [[one, 'Test multi fil', 'Bien reçu.'], [two, 'Autre sujet', 'Noté.']] as const) {
    const tmux = `site-${sent.thread}`;
    const file = path.join(state, `${sent.thread}.jsonl`);
    fs.writeFileSync(file, `${[line(`${sent.thread}-1`, 'user', `[Telegram] ${text}`, clock + 1), line(`${sent.thread}-2`, 'assistant', 'Je regarde…', clock + 2), tool(`${sent.thread}-3`, clock + 3), line(`${sent.thread}-4`, 'assistant', said, clock + 4)].join('\n')}\n`);
    db().prepare('UPDATE companion_threads SET transcript = ? WHERE id = ?').run(file, sent.thread);
    forkRuns(tmux, sent === one ? 'done' : 'working', clock + 5);
  }
  assert.equal(await answerOf('[Telegram] Test multi fil', one), 'Bien reçu.');
  assert.equal(await answerOf('[Telegram] Autre sujet', two), null, 'its turn goes on');
  forkRuns(`site-${two.thread}`, 'done', clock + 5);
  assert.equal(await answerOf('[Telegram] Autre sujet', two), 'Noté.');
  assert.equal((await talk('[Telegram] Suite', one.thread)).thread, one.thread, 'the thread the app chose');
  assert.equal(threadsOf(db(), ROOT).length, 2);
});

test("the user's words keep the question they answer: their thread's own, or the main conversation's (#1995)", async () => {
  const { setDigest, withDigest } = await import('@omac/cockpit/api.ts');
  const main = path.join(state, 'main-question.jsonl');
  fs.writeFileSync(main, `${line('q1', 'user', 'Bonjour', clock - 60)}\n${line('q2', 'assistant', 'Je renvoie #1990 ?', clock - 50)}\n`);
  fs.writeFileSync(path.join(answers, 'transcript'), `claude\t${main}`);
  const asked = () => ({ ...db().prepare('SELECT text, asked FROM companion_said ORDER BY id DESC LIMIT 1').get() });
  const thread = String((await say('Le pied de page'))?.thread);
  assert.deepEqual(asked(), { text: 'Le pied de page', asked: '' }, 'a new thread answers nothing');
  const file = path.join(state, `${thread}-question.jsonl`);
  db().prepare('UPDATE companion_threads SET transcript = ? WHERE id = ?').run(file, thread);
  fs.copyFileSync(main, file);
  await say('> Le pied de page\n\nEt vite');
  assert.equal(asked().asked, '', "the main conversation's question, copied in the fork, is not the thread's");
  fs.appendFileSync(file, `${line('t1', 'user', 'Le pied de page', clock + 1)}\n${line('t2', 'assistant', 'Je relance #1988 ?', clock + 5)}\n`);
  at(clock + 10);
  await say('> Le pied de page\n\nOui');
  assert.equal(asked().asked, 'Je relance #1988 ?');
  setDigest((_tasks, _verb, target) => ({ root: target, line: '', sent: () => undefined }));
  await withDigest('feedback', [ROOT, 'Oui vas y'], true);
  assert.deepEqual(asked(), { text: 'Oui vas y', asked: 'Je renvoie #1990 ?' });
  fs.rmSync(main);
});

test('a message whose thread could not start is answered from the main conversation it went back to (#1981)', async () => {
  const sent = await COMPANION_OVER_CHANNELS.send(ROOT, '[Telegram] Bonjour', '');
  await pass();
  db().prepare("UPDATE held_messages SET thread = '' WHERE id = ?").run(sent.message);
  const main = path.join(state, 'main-2.jsonl');
  fs.writeFileSync(main, `${line('b1', 'user', '[Telegram] Bonjour', clock + 1)}\n${line('b2', 'assistant', 'Me voici.', clock + 2)}\n`);
  fs.writeFileSync(path.join(answers, 'transcript'), `claude\t${main}`);
  forkRuns('site-orch', 'done', clock + 3);
  assert.equal(await COMPANION_OVER_CHANNELS.answer(ROOT, '[Telegram] Bonjour', clock, sent), 'Me voici.');
});

// A thread of the companion whose first message went, its fork STATUS since then.
const openedThread = async (text: string, status: string) => {
  const thread = String((await say(text))?.thread);
  db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE thread = ?").run(clock, thread);
  forkRuns(`site-${thread}`, status, clock + 1);
  at(clock + 2);
  return thread;
};
const stateOf = (thread: string) => threadById(db(), thread)?.state;
const stopsOf = (thread: string) => calls().filter((line) => line === `prim agent-stop site-${thread}`).length;

test('closing an idle thread by hand rests it now, stops it once its section is written, and its place goes to the thread that waits (#1977)', async () => {
  const [first] = [await openedThread('One', 'idle'), await openedThread('Two', 'working'), await openedThread('Three', 'working')];
  assert.equal(await closeThread(ROOT, first), true);
  await pass();
  assert.deepEqual([stateOf(first), given(`site-${first}`)], ['resting', []], 'its rest is asked without its idle time');
  const waits = String((await say('Four'))?.thread);
  assert.equal(stateOf(waits), 'opening');
  db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE thread = ?").run(clock, first);
  forkRuns(`site-${first}`, 'idle', clock + 5);
  at(clock + 6);
  await forkMoved(`site-${first}`);
  await forksStarting();
  assert.deepEqual([stateOf(first), stopsOf(first), stateOf(waits)], ['closed', 1, 'live']);
});

test('a thread closed by hand at work ends its turn first; a message meanwhile calls the close off (#1977)', async () => {
  const thread = await openedThread('Fix the footer', 'working');
  await closeThread(ROOT, thread);
  await pass();
  assert.deepEqual([stateOf(thread), held().length, stopsOf(thread)], ['closing', 1, 0], 'nothing cut');
  await routeChat('feedback', [ROOT, '> Fix the footer\n\nand the header']);
  assert.equal(stateOf(thread), 'live');
  await closeThread(ROOT, thread);
  forkRuns(`site-${thread}`, 'idle', clock + 5);
  at(clock + 6);
  await forkMoved(`site-${thread}`);
  assert.equal(stateOf(thread), 'resting');
});

test('a message in a closed thread opens it again on its own conversation (#1977)', async () => {
  const thread = await openedThread('Fix the footer', 'idle');
  db().prepare("UPDATE companion_threads SET state = 'closed', tmux = '', session = 'conv-9' WHERE id = ?").run(thread);
  fs.rmSync(path.join(state, 'stream'), { recursive: true });
  await say('> Fix the footer\n\nand the header');
  assert.deepEqual([stateOf(thread), forkCalls().at(-1)], ['live', `prim companion-fork ${ROOT} ${thread} conv-9`]);
});

test('a thread that asks you something can be closed: its rest is the answer (#1977)', async () => {
  const thread = await openedThread('Fix the footer', 'blocked');
  await closeThread(ROOT, thread);
  await pass();
  assert.equal(stateOf(thread), 'resting');
  assert.match(given(`site-${thread}`).join(), /<companion-thread-rest>/);
});

test('a thread closed by hand stays out of the list on a notice answered `[rien]`, and is back on one answered with a text (#1986)', async () => {
  const thread = await openedThread('Fix the footer', 'working');
  const file = path.join(state, `${thread}.jsonl`);
  const lines = [line('t1', 'user', 'Fix the footer', clock)];
  db().prepare('UPDATE companion_threads SET transcript = ? WHERE id = ?').run(file, thread);
  const standing = async () => {
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    const [fork] = await forksOf(ROOT);
    return threadStanding(fork.thread, fork.messages, { busy: forkNow(fork.thread)?.status === 'working', waits: false }).archived;
  };
  // Its turn on what it was given last ends, SAYING that.
  const answers = async (saying: string) => {
    at(clock + 60);
    lines.push(line(`a${clock}`, 'assistant', saying, clock - 1));
    forkRuns(`site-${thread}`, saying === '[rien]' ? 'idle' : 'done', clock);
    await forkMoved(`site-${thread}`);
  };
  const noticed = async (text: string) => {
    at(clock + 60);
    holdMessage(db(), ROOT, `[omac] ${text}`, clock, false, thread);
    // At rest, its fork is started again first.
    await pass();
    await forkMoved(`site-${thread}`);
    assert.ok(given(`site-${thread}`).some((one) => one.includes(text)), `${text} given`);
    lines.push(line(`n${clock}`, 'user', `[omac] ${text}`, clock + 1));
  };
  await closeThread(ROOT, thread);
  assert.equal(await standing(), false, 'at work: it ends its turn first');
  await answers('Fixed.');
  assert.deepEqual([await standing(), stateOf(thread), threadById(db(), thread)?.rest_text], [true, 'resting', '<companion-thread-rest> {thread}'], 'the end of that turn');
  lines.push(line('rest', 'user', '[omac] <companion-thread-rest> {thread}', clock + 1));
  await answers('My notebook is written.');
  assert.equal(await standing(), true, 'its rest');
  await noticed('Card 12 accepted');
  assert.equal(await standing(), true, 'a notice given');
  await answers('[rien]');
  assert.equal(await standing(), true, 'nothing to say');
  assert.equal(stateOf(thread), 'closed');
  await noticed('#12 merged');
  assert.deepEqual([stateOf(thread), await standing()], ['live', true], 'its fork started again for it');
  await answers('The footer is live.');
  assert.equal(await standing(), false, 'something new to read');
});

test('no thread to close: one not started, or of another companion (#1977)', async () => {
  const thread = await openedThread('Fix the footer', 'idle');
  assert.equal(await closeThread('/w/elsewhere', thread), false);
  assert.equal(await closeThread(ROOT, 'none'), false);
  db().prepare("UPDATE companion_threads SET state = 'opening' WHERE id = ?").run(thread);
  assert.equal(await closeThread(ROOT, thread), false);
});

test('a thread of the main conversation is closed by the message that opened it, with no session to stop', async () => {
  const main = path.join(state, 'main-close.jsonl');
  fs.writeFileSync(main, `${line('o1', 'user', 'An old question', clock - 60)}\n${line('o2', 'assistant', 'Its answer', clock - 50)}\n`);
  fs.writeFileSync(path.join(answers, 'transcript'), `claude\t${main}`);
  const old = async () => {
    const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
    const one = (await companionExchanges(tasks[0], tasks)).o1 as ThreadExchange;
    return [one.closable, one.archived];
  };
  assert.deepEqual(await old(), [true, false]);
  assert.deepEqual([await closeThread(ROOT, 'o2'), await closeThread('/w/elsewhere', 'o1')], [false, false], 'only one that opened a thread, of this companion');
  assert.equal(await closeThread(ROOT, 'o1'), true);
  assert.deepEqual(await old(), [false, true]);
  assert.equal(await closeThread(ROOT, 'o1'), false, 'closed already');
  assert.deepEqual([reopenThread(ROOT, 'o1'), await old(), reopenThread(ROOT, 'o1')], [true, [true, false], false], 'taken back');
  assert.equal(await closeThread(ROOT, 'o1'), true);
  assert.deepEqual(calls().filter((call) => call.startsWith('prim agent-stop')), []);
  fs.appendFileSync(main, `${line('o3', 'user', '> An old question\n\nAnd now?', clock + 5)}\n`);
  assert.deepEqual(await old(), [true, false], 'back once you write in it');
  fs.rmSync(main);
});

test("the chat's stream says each thread at work, from your message to its turn's end, and what each does, the main conversation at rest (#1992)", async () => {
  const activity = (tmux: string, now: object | null) => {
    fs.mkdirSync(path.join(state, 'activity'), { recursive: true });
    const file = path.join(state, 'activity', tmux);
    if (now) fs.writeFileSync(file, JSON.stringify(now));
    else fs.rmSync(file);
  };
  const stream = new ThreadsStream(() => threadsNow(db(), state, ROOT));
  let tick = 0;
  const next = () => stream.next(tick += 1).map(([name, data]) => (name === 'threads' ? data.working : [data.thread, (data.now as { text?: string; append?: string } | null)?.append ?? (data.now as { text?: string } | null)?.text]));
  assert.deepEqual(next(), [], 'no thread');
  const one = String((await routeChat('feedback', [ROOT, 'Fix the footer']))?.thread);
  assert.deepEqual([next(), [...companionsAtWork(db(), state)]], [[[one]], [ROOT]], 'its fork starts');
  await pass();
  const other = await openedThread('Write the newsletter', 'working');
  db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ?").run(clock);
  forkRuns(`site-${one}`, 'working', clock);
  activity(`site-${one}`, { kind: 'text', text: 'The footer', since: clock });
  assert.deepEqual(next(), [[one, other], [one, 'The footer']], 'two at work');
  activity(`site-${one}`, { kind: 'text', text: 'The footer is fixed', since: clock });
  activity(`site-${other}`, { kind: 'text', text: 'Dear', since: clock });
  assert.deepEqual(next(), [[one, ' is fixed'], [other, 'Dear']], 'each its own text');
  activity(`site-${one}`, null);
  forkRuns(`site-${one}`, 'done', clock);
  assert.deepEqual(stream.next(tick + 0.05), [['threads', { working: [other] }]], 'its turn over: said at once');
  activity(`site-${other}`, { kind: 'waiting', since: clock });
  assert.deepEqual([next(), companionsAtWork(db(), state).size], [[[]], 0], 'only its work in the background is left');
});

test('the reply Claude predicts in a thread is told to the chat, kept when the thread rests, gone once you write', async () => {
  const thread = await openedThread('Fix the footer', 'done');
  const suggest = (text: string) => fs.writeFileSync(path.join(state, 'stream', `site-${thread}`, 'suggestion'), JSON.stringify({ text, at: clock }));
  const stream = new ThreadsStream(() => threadsNow(db(), state, ROOT));
  const told = (tick: number) => stream.next(tick).some(([name]) => name === 'thread-suggest');
  assert.equal(told(1), false);
  suggest('Yes, push');
  assert.deepEqual([told(2), told(3)], [true, false]);
  assert.equal(await closeThread(ROOT, thread), true);
  await pass();
  assert.deepEqual([threadById(db(), thread)?.state, threadById(db(), thread)?.suggestion], ['resting', 'Yes, push']);
  assert.deepEqual([reopenThread('/w/other', thread), reopenThread(ROOT, thread), threadById(db(), thread)?.state], [false, true, 'live']);
});

// Tasks given to a thread by hand (#2040).
const FREE = '/w/site-wt/a-font';
const withTasks = () => put(state, 'tasks', ['root\tpath\tagent\torchestrator\tmain\tagent_status\tasks\tissue\ttitle\tpr',
  `${ROOT}\t${ROOT}\tsite-orch\t1\t1\tidle\t-\t-\t-\t-`, `${ROOT}\t/w/site-wt/12\ta12\t0\t0\tworking\t-\t12\tNight tests\t-`,
  `${ROOT}\t${FREE}\tafree\t0\t0\tworking\t-\t-\tA font\t-`, '/w/other\t/w/other-wt/3\ta3\t0\t0\tworking\t-\t3\tElsewhere\t-', ''].join('\n'), clock);
const waiting = () => (db().prepare("SELECT text, thread, quiet FROM held_messages WHERE state = 'queued' ORDER BY at, rowid").all() as { text: string; thread: string; quiet: number }[]).map((one) => [/companion-thread-[a-z]+/.exec(one.text)?.[0] ?? one.text, one.thread, one.quiet]);
// The thread omac's news of the task at TASKPATH are held for.
const news = async (taskPath: string) => holdNotice(ROOT, `[omac] What moved: ${path.basename(taskPath)}`, clock, taskThreads(db(), (await snapshotOf(['tasks'])).tasks as Row[])(taskPath));
const given12 = async (to: string) => {
  const gave = await giveTask(ROOT, '/w/site-wt/12', to);
  assert.ok('given' in gave, JSON.stringify(gave));
  await pass();
  return gave;
};
// A thread whose fork took its first message, at rest since.
const restingThread = async (text: string) => {
  const id = String((await say(text))?.thread);
  const file = path.join(state, `${id}.jsonl`);
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', uuid: `u-${id}`, timestamp: new Date((clock + 1) * 1000).toISOString(), message: { role: 'user', content: text } })}\n`);
  db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE thread = ?").run(clock, id);
  db().prepare("UPDATE companion_threads SET state = 'closed', tmux = '', session = 'conv', transcript = ? WHERE id = ?").run(file, id);
  return id;
};
const linesOf = async (id: string) => (await forksOf(ROOT)).find((fork) => fork.thread.id === id)?.messages.filter((message) => message.pilot).map((message) => [message.pilot.said, message.pilot.number, message.pilot.to]) ?? [];

test('a task given to a thread at rest opens it again and brings it its notices; the one it leaves is told once, without a turn (#2040)', async () => {
  withTasks();
  const [one, other] = [await restingThread('Colours'), await restingThread('First start')];
  at(100_010);
  await given12(one);
  assert.deepEqual([waiting(), threadById(db(), one)?.state], [[['companion-thread-given', one, 0]], 'live'], 'its fork started again');
  assert.equal(await news('/w/site-wt/12'), one, "omac's notices come to it");
  db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE state = 'queued'").run(clock);
  at(100_020);
  await given12(other);
  assert.deepEqual(waiting(), [['companion-thread-taken', one, 1], ['companion-thread-given', other, 0]]);
  assert.deepEqual([await linesOf(one), await linesOf(other)], [[['given', '#12', undefined], ['moved', '#12', 'First start']], [['given', '#12', undefined]]]);
  assert.equal(await news('/w/site-wt/12'), other);
  const rows = (await snapshotOf(['tasks'])).tasks as Row[];
  assert.deepEqual(['/w/site-wt/12', FREE, '/w/other-wt/3'].map((one) => taskThreads(db(), rows)(one)), [other, '', '']);
  assert.equal(taskThreads(db(), rows.filter((row) => row.issue !== '12'))('/w/site-wt/12'), other, 'its end too, once it is gone');
  // Merged, then cleaned up by itself (#2046): no row, no folder, its recap alone.
  const left = rows.filter((row) => row.issue !== '12');
  const recap = JSON.stringify({ outcome: 'merged', issue: { title: 'Night tests' }, summary: 'The nights are green', pr: '90', mergedAt: clock });
  db().prepare("INSERT INTO recaps (root, number, project, pr, base, ts, recap) VALUES (?, 12, 'site', '90', 'main', ?, ?)").run(ROOT, clock, recap);
  const kept = Object.values(await companionExchanges(left.find((row) => row.path === ROOT)!, left)) as ThreadExchange[];
  const over = Object.fromEntries(kept.filter((exchange) => exchange.thread).map((exchange) => [exchange.thread, exchange.items.map((item) => [item.label, item.state, item.open])]));
  assert.deepEqual(over, { [one]: [], [other]: [['Night tests', 'merged', { root: ROOT, issue: 12, recap: true }]] }, 'done, in its pilot alone, open on its recap');
  await given12('');
  assert.equal(await news('/w/site-wt/12'), '', 'taken out: the main conversation');
  assert.ok(!held().some((row) => row.text.includes('/w/site-wt/12') && row.thread === ''), 'its agent is told nothing');
});

test("a thread's quiet notices go with its next text, once (#2040)", async () => {
  withTasks();
  const id = String((await say('Colours'))?.thread);
  const { tmux } = threadById(db(), id)!;
  holdMessage(db(), ROOT, 'the task left', clock, true, id);
  forkRuns(tmux, 'idle', clock);
  at(clock + 5);
  await forkMoved(tmux);
  assert.match(given(tmux)[0], /Colours/);
  const inbox = path.join(state, 'stream', tmux, 'inbox');
  assert.match(fs.readdirSync(inbox).map((name) => fs.readFileSync(path.join(inbox, name), 'utf-8')).join(''), /nothing to do: the task left/);
  assert.ok(!waiting().some(([, , quiet]) => quiet));
});

test('a task given is taken back as if never given while its thread has not read it, else the thread learns it lost it (#2040)', async () => {
  withTasks();
  const [one, other] = [await restingThread('Colours'), await restingThread('First start')];
  const first = await given12(one);
  assert.equal(await undoGive(ROOT, first.given), true);
  assert.deepEqual([waiting(), await linesOf(one)], [[], []]);
  at(clock + 5);
  await given12(one);
  db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE state = 'queued'").run(clock);
  const second = await given12(other);
  db().prepare("UPDATE held_messages SET state = 'delivered', sent_at = ? WHERE state = 'queued' AND quiet = 0").run(clock);
  at(clock + 5);
  assert.equal(await undoGive(ROOT, second.given), true);
  assert.deepEqual(waiting(), [['companion-thread-taken', other, 1]], 'the first one is told nothing: it never knew');
  assert.deepEqual([await linesOf(one), await linesOf(other)], [[['given', '#12', undefined]], [['given', '#12', undefined], ['out', '#12', undefined]]]);
  assert.equal(await news('/w/site-wt/12'), one, 'back to the first');
  assert.equal(await undoGive(ROOT, second.given), false, 'once');
});

test('a task given again before its thread read it: that thread is told nothing, and is told once it is given back (#2040)', async () => {
  withTasks();
  const [one, other] = [await restingThread('Colours'), await restingThread('First start')];
  await given12(one);
  const moved = await given12(other);
  assert.deepEqual(waiting(), [['companion-thread-given', other, 0]]);
  await undoGive(ROOT, moved.given);
  assert.deepEqual(waiting(), [['companion-thread-given', one, 0]]);
});

test('a new thread is born of a task given, named after it; taken back at once, it goes with its fork (#2040)', async () => {
  withTasks();
  const gave = await given12('new');
  const born = threadById(db(), gave.thread)!;
  assert.deepEqual([born.title, born.state, waiting()], ['Night tests', 'live', [['companion-thread-given', born.id, 0]]]);
  const [companion, tasks] = [{ root: ROOT, path: ROOT, orchestrator: '1' }, [{ root: ROOT, path: '/w/site-wt/12', issue: '12', title: 'Night tests', main: '0' }]];
  const exchange = (await companionExchanges(companion, tasks))[gave.head!] as ThreadExchange;
  assert.deepEqual([exchange.thread, exchange.title, exchange.items.map((item) => item.label)], [born.id, 'Night tests', ['Night tests']], 'it shows before its fork wrote anything');
  await undoGive(ROOT, gave.given);
  assert.equal(threadById(db(), born.id), null);
  assert.ok(calls().includes(`prim agent-stop ${born.tmux}`), calls().join('\n'));
  fs.writeFileSync(path.join(answers, 'fork-waits'), '');
  execFileSync('mkfifo', [path.join(answers, 'fork-goes')]);
  const slow = await giveTask(ROOT, FREE, 'new') as { given: number; thread: string };
  fs.writeFileSync(path.join(answers, 'fork-waits'), slow.thread);
  await passThreads();
  await undoGive(ROOT, slow.given);
  fs.rmSync(path.join(answers, 'fork-waits'));
  const reader = fs.openSync(path.join(answers, 'fork-goes'), 'r+');
  fs.writeSync(reader, 'go\n');
  await forksStarting();
  fs.closeSync(reader);
  assert.ok(calls().includes(`prim agent-stop site-${slow.thread}`), 'a fork that was starting is stopped too');
});

test('a task goes to an open thread of its own project only (#2040)', async () => {
  withTasks();
  const id = await restingThread('Colours');
  const refused = async (task: string, to: string, companion = ROOT) => 'refused' in await giveTask(companion, task, to);
  assert.deepEqual([await refused('/w/other-wt/3', id), await refused('/w/gone', id), await refused(ROOT, id), await refused('/w/site-wt/12', 'nope'), await refused('/w/site-wt/12', '')], [true, true, true, true, true]);
  db().prepare('UPDATE companion_threads SET ended_at = ? WHERE id = ?').run(clock + 2, id);
  assert.equal(await refused('/w/site-wt/12', id), true, 'closed by hand, out of the list');
  db().prepare('UPDATE companion_threads SET ended_at = NULL WHERE id = ?').run(id);
  assert.equal(await refused(FREE, id), false, 'a free session too');
  assert.equal(await refused(FREE, id), true, 'already its own');
});

// Each news in its thread (#2073). The tools a thread's fork called, in its transcript.
const called = (id: string, seconds: number, name: string, input: object) =>
  JSON.stringify({ type: 'assistant', uuid: id, timestamp: new Date(seconds * 1000).toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id: `call-${id}`, name, input }] } })
  + `\n${JSON.stringify({ type: 'user', uuid: `${id}-r`, timestamp: new Date(seconds * 1000).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `call-${id}`, content: 'started' }] } })}`;
const adds = (thread: string, lines: string[]) => fs.appendFileSync(path.join(state, `${thread}.jsonl`), `${lines.join('\n')}\n`);
const taskItems = async () => {
  const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
  const found = await companionExchanges(tasks.find((row) => row.path === ROOT)!, tasks);
  return Object.fromEntries((Object.values(found) as ThreadExchange[]).filter((one) => one.thread).map((one) => [one.thread, one.items.filter((item) => item.kind === 'task').map((item) => item.label)]));
};
registerProposalKind('stub', { title: 'stub', fields: { what: { label: 'What' } }, run: async () => ({ ok: true, result: 'done' }) });
const card = (what: string, thread: string | null, state = 'refused') => {
  const id = propose(db(), { kind: 'stub', fields: { what }, why: 'w', root: ROOT, thread }, clock);
  db().prepare('UPDATE agent_proposals SET state = ? WHERE id = ?').run(state, id);
  return getProposal(db(), id)!;
};
const apartAs = (mode: string) => {
  db().prepare('DELETE FROM project_settings WHERE root = ?').run(ROOT);
  saveProject(db(), { label: 'Site', root: ROOT, settings: { PROJECT_COMPANION_THREADS: mode } });
};

test("a card's result goes to the thread that made it, at rest too; to the main conversation when none did, or its threads run together again (#2073)", async () => {
  const id = await restingThread('Colours');
  await tellProposals([card('in a thread', id), card('in the main one', ''), card('from before', null), card('in one gone', 'nope')]);
  assert.deepEqual(waiting().map(([, thread]) => thread), [id, '', '', '']);
  await pass();
  assert.equal(threadById(db(), id)?.state, 'live', 'it opens again for it');
  apartAs('one');
  try {
    await tellProposals([card('answered later', id)]);
    assert.equal(waiting().at(-1)?.[1], '', 'where your messages go now');
  } finally {
    apartAs('fork');
  }
});

test('a task launched in a thread is its from before it starts: its first news go there, whoever opens it again (#2073)', async () => {
  const [one, other] = [await restingThread('Colours'), await restingThread('First start')];
  const launching = (thread: string, number = '12') => taskLaunching(db(), { root: ROOT, checkout: ROOT, number, thread }, clock);
  launching(one);
  withTasks();
  assert.equal(await news('/w/site-wt/12'), one, 'no pass of the threads yet');
  launching(other);
  adds(other, [called('s', clock + 3, 'mcp__omac__start', { root: ROOT, number: 12 })]);
  await pass();
  assert.deepEqual([await news('/w/site-wt/12'), await taskItems()], [one, { [one]: ['Night tests'], [other]: [] }], 'it runs already: only opened again');
  const rows = ((await snapshotOf(['tasks'])).tasks as Row[]).filter((row) => row.issue !== '12');
  assert.equal(taskThreads(db(), rows)('/w/site-wt/12'), one, 'gone, by its folder');
  tasksAre('idle');
  db().prepare("INSERT INTO actions (id, verb, key, started) VALUES ('s12', 'start', ?, ?)").run(`${ROOT}#12`, clock - 5);
  launching(other);
  assert.equal(launchesOf(db(), ROOT)[0].thread, one, 'one starting already');
  db().prepare("UPDATE actions SET code = 0 WHERE id = 's12'").run();
  launching(other);
  withTasks();
  assert.equal(await news('/w/site-wt/12'), other, 'over, then launched in another: that one');
});

test('the tasks launched before omac wrote it are read in the conversations, once, and kept when they scroll out (#2073)', async () => {
  withTasks();
  const [one, other] = [await restingThread('Colours'), await restingThread('First start')];
  adds(one, [called('s1', clock + 2, 'mcp__omac__start', { root: ROOT, number: 12 })]);
  adds(other, [called('s2', clock + 4, 'mcp__omac__start', { root: ROOT, number: 12 })]);
  await pass();
  assert.deepEqual(launchesOf(db(), ROOT).map(({ task, task_path, thread }) => [task, task_path, thread]), [[`${ROOT}#12`, '/w/site-wt/12', one]]);
  adds(one, Array.from({ length: 900 }, (_, index) => line(`m${index}`, 'assistant', `step ${index}`, clock + 5)));
  assert.deepEqual([await news('/w/site-wt/12'), await taskItems()], [one, { [one]: ['Night tests'], [other]: [] }]);
  db().prepare("INSERT INTO recaps (root, number, project, pr, base, ts, recap) VALUES (?, 12, 'site', '90', 'main', ?, ?)").run(ROOT, clock + 3, JSON.stringify({ outcome: 'merged', mergedAt: clock + 3 }));
  await pass();
  assert.equal(launchesOf(db(), ROOT)[0].thread, other, 'started again in another thread once it had ended');
});

test('two tasks of two threads: each thread gets its own lines, the same number in two repos too (#2073)', async () => {
  const { eventsPass } = await import('./events.ts');
  apartAs('fork');
  db().prepare("INSERT INTO project_resources (root, kind, ref, label, position) VALUES (?, 'repo', '/w/site-api', 'api', 1)").run(ROOT);
  const [one, other] = [await restingThread('Colours'), await restingThread('First start')];
  taskLaunching(db(), { root: ROOT, checkout: ROOT, number: '12', thread: one }, clock);
  taskLaunching(db(), { root: ROOT, checkout: '/w/site-api', number: '12', thread: other }, clock);
  put(state, 'tasks', ['root\tpath\tagent\torchestrator\tmain\tissue', `${ROOT}\t${ROOT}\tsite-orch\t1\t1\t-`, `${ROOT}\t/w/site-wt/12\ta\t0\t0\t12`, `/w/site-api\t/w/api-wt/12\tb\t0\t0\t12`, ''].join('\n'), clock);
  const rows = (await snapshotOf(['tasks'])).tasks as Row[];
  const event = (taskPath: string) => ({ id: `pr:${taskPath}`, root: ROOT, path: taskPath, number: 12, kind: 'pr', pr: 5, title: taskPath, ci: '' });
  const { summaries } = eventsPass(db(), [event('/w/site-wt/12'), event('/w/api-wt/12')] as Parameters<typeof eventsPass>[1], rows, clock, { enabled: true, delay: 0, threadOf: taskThreads(db(), rows) });
  assert.deepEqual(summaries.map((summary) => [summary.thread, summary.lines]), [[one, '- #12 opened PR #5 “/w/site-wt/12”'], [other, '- #12 opened PR #5 “/w/api-wt/12”']]);
});

test('a message for a thread that cannot open again waits, or goes to the main conversation, woken for it (#2073)', async () => {
  const id = await restingThread('Colours');
  const busy = [];
  for (const text of ['one', 'two', 'three']) busy.push(await openedThread(text, 'working'));
  await tellProposals([card('while three run', id)]);
  await pass();
  assert.deepEqual([waiting().map(([, thread]) => thread), threadById(db(), id)?.state], [[id], 'closed'], 'no place: it waits');
  for (const other of busy) db().prepare("UPDATE companion_threads SET state = 'closed', tmux = '' WHERE id = ?").run(other);
  fs.writeFileSync(path.join(answers, 'fork-fails'), '');
  put(state, 'tasks', `root\tpath\tagent\torchestrator\tmain\n${ROOT}\t${ROOT}\t-\t1\t1\n`, clock);
  for (let round = 0; round <= FORK_TRIES; round += 1) {
    at(clock + 200);
    await pass();
  }
  assert.deepEqual(waiting().map(([, thread]) => thread), ['']);
  assert.ok(calls().includes(`orchestrator --wake-asleep ${ROOT}`), 'asleep, it is woken');
});

test('a thread born of a task taken back leaves its news to the main conversation (#2073)', async () => {
  withTasks();
  const gave = await given12('new');
  assert.equal(await news('/w/site-wt/12'), gave.thread);
  await undoGive(ROOT, gave.given);
  assert.deepEqual(waiting().map(([text, thread]) => [text, thread]), [['[omac] What moved: 12', '']]);
});

test('a thread read without its first message keeps its id in the chat and its title, and shows while its conversation cannot be read (#2073)', async () => {
  const id = await restingThread('Colours of the footer');
  await pass();
  const seen = async () => {
    const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
    return Object.entries(await companionExchanges(tasks[0], tasks)).filter(([, one]) => 'thread' in one).map(([head, one]) => [head, (one as ThreadExchange).title]);
  };
  assert.deepEqual(await seen(), [[`u-${id}`, 'Colours of the footer']]);
  adds(id, [...Array.from({ length: 900 }, (_, index) => line(`m${index}`, 'assistant', `step ${index}`, clock + 5)), line('later', 'user', 'And the header?', clock + 6)]);
  assert.deepEqual(await seen(), [[`u-${id}`, 'Colours of the footer']]);
  fs.rmSync(path.join(state, `${id}.jsonl`));
  assert.deepEqual(await seen(), [[`u-${id}`, 'Colours of the footer']]);
});

test('the threads keep their order whatever happens in them, a new one on top; only a move changes it, kept (#2073)', async () => {
  const thread = async (text: string, seconds: number) => {
    at(seconds);
    return restingThread(text);
  };
  const [one, two, three] = [await thread('one', clock + 10), await thread('two', clock + 20), await thread('three', clock + 30)];
  adds(one, [line('late', 'assistant', 'news', clock + 50)]);
  const seen = async () => {
    const tasks = (await snapshotOf(['tasks'])).tasks as Row[];
    const { exchanges, threads, partial } = await companionThreads(tasks[0], tasks);
    assert.deepEqual([threads, partial], [threadsOf(db(), ROOT).map((one) => one.id), false]);
    return (Object.values(exchanges) as ThreadExchange[]).filter((exchange) => exchange.thread).sort((a, b) => a.place! - b.place!).map((exchange) => exchange.thread);
  };
  assert.deepEqual(await seen(), [one, three, two], 'the last to move first, as they were listed');
  adds(two, [line('later', 'user', 'And you?', clock + 60), called('w', clock + 61, 'mcp__omac__start', { root: ROOT, number: 12 })]);
  assert.deepEqual(await seen(), [one, three, two]);
  const four = await thread('four', clock + 100);
  assert.deepEqual(await seen(), [four, one, three, two]);
  assert.equal(await moveThread(ROOT, two, one), true);
  assert.deepEqual(await seen(), [four, two, one, three]);
  assert.equal(await moveThread(ROOT, four, ''), true);
  db().prepare('UPDATE companion_threads SET ended_at = ? WHERE id = ?').run(clock, two);
  assert.deepEqual(await seen(), [two, one, three, four], 'closed, it keeps its place for when it opens again');
  assert.deepEqual([await moveThread(ROOT, 'nope', one), await moveThread(ROOT, one, 'nope'), await moveThread('/w/none', one, '')], [false, false, false]);
});
