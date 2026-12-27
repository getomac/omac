// omac — `node tests/loop-core.ts REQUESTS ANSWERS`: the Core of a fixture of tests/fixtures/loop/ (tests/run/loop.sh) in one
// node process for the whole fixture, instead of one node for each state_put and each tick of the loop (#1493).
// The runner writes one request per line on the REQUESTS fifo, tab-separated: OP OUT ARG…, and reads its exit code
// on the ANSWERS fifo, one line; what the request prints is appended to the file OUT:
//   put OUT DOMAIN DIR INPUT       put.ts DOMAIN DIR < INPUT (packages/base/core/put.ts)
//   pass OUT NOW ENV               loopPass.ts NOW (packages/code/core/loopPass.ts) under the environment ENV (env -0)
//   repos OUT DB ROOT GITHUB       the project's repo in omac.db when GITHUB is 1, none otherwise
//   inbox OUT DB                   the inbox printed, then emptied
//   pr OUT DB ROOT NUMBER STATE    what the snapshot says of PR NUMBER
//   qa-head OUT DB PATH HEAD       the head the stored QA verdicts of PATH were given on
//   qa OUT DB PATH NUMBER ROUTE AT HEAD   a QA verdict stored with its route
// `node tests/loop-core.ts --once OP OUT ARG…` serves one request, its exit code the request's.
// The tests' tool only: omac itself never runs it.

import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import readline from 'node:readline';
import { openDatabase } from '@omac/base/db.ts';
import { put } from '@omac/base/put.ts';

const served = { ...process.env };

// A pass is over when the processes it spawned are, as the node of loopPass.ts only exits once their pipes close: an
// omac it did not wait for (a notice) still says its line in this tick.
let running = 0;
let settled: (() => void) | null = null;
const spawn = childProcess.spawn;
childProcess.spawn = ((...args: Parameters<typeof spawn>) => {
  const child = spawn(...args);
  running++;
  child.on('close', () => {
    running--;
    if (!running) settled?.();
  });
  return child;
}) as typeof spawn;
syncBuiltinESMExports();
const allClosed = () => (running ? new Promise<void>((resolve) => (settled = resolve)) : Promise.resolve());

async function within(out: string, run: () => unknown): Promise<number> {
  const write = (chunk: string | Uint8Array, ...rest: unknown[]) => {
    fs.appendFileSync(out, chunk);
    const done = rest.find((arg) => typeof arg === 'function') as (() => void) | undefined;
    done?.();
    return true;
  };
  const stdout = process.stdout.write;
  const stderr = process.stderr.write;
  process.stdout.write = write as typeof process.stdout.write;
  process.stderr.write = write as typeof process.stderr.write;
  try {
    const code = await run();
    return typeof code === 'number' ? code : 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  } finally {
    process.stdout.write = stdout;
    process.stderr.write = stderr;
  }
}

function withEnv(file: string) {
  const env = Object.fromEntries(fs.readFileSync(file, 'utf-8').split('\0').filter(Boolean).map((pair) => {
    const at = pair.indexOf('=');
    return [pair.slice(0, at), pair.slice(at + 1)];
  }));
  for (const name of Object.keys(process.env)) if (!(name in env) && !name.startsWith('OMAC_SERVE_')) delete process.env[name];
  Object.assign(process.env, env, Object.fromEntries(Object.entries(served).filter(([name]) => name.startsWith('OMAC_SERVE_'))));
}

const ops: Record<string, (...args: string[]) => unknown> = {
  put: (domain, dir, input) => {
    put(dir!, domain!, fs.readFileSync(input!, 'utf-8'), Date.now() / 1000);
  },
  pass: async (now, env) => {
    withEnv(env!);
    const { loopPass } = await passModules();
    try {
      return await loopPass(process.env.OMAC_SERVE_STATE!, Number(now));
    } catch (error) {
      console.error(`omac loop: ${(error as Error).message}`);
      return 1;
    } finally {
      await allClosed();
    }
  },
  repos: (file, root, github) => {
    const db = openDatabase(file!);
    db.prepare('DELETE FROM repos WHERE root = ?').run(root!);
    if (github === '1') db.prepare('INSERT INTO repos (root, slug, label, repo) VALUES (?, ?, ?, ?)').run(root!, 'proj', 'proj', 'o/r');
    db.close();
  },
  inbox: (file) => {
    const db = openDatabase(file!);
    for (const row of db.prepare('SELECT author_kind, author, title, body FROM inbox_messages ORDER BY id').all() as Record<string, string>[])
      process.stdout.write(`inbox from ${row.author_kind} ${row.author}: ${row.title}\n${row.body}`.split('\n').map((line) => '  ' + line).join('\n') + '\n');
    db.prepare('DELETE FROM inbox_messages').run();
    db.close();
  },
  pr: (file, root, number, state) => {
    const db = openDatabase(file!);
    db.prepare('INSERT OR REPLACE INTO prs (root, number, state, branch, seen_at) VALUES (?, ?, ?, ?, ?)').run(root!, Number(number), state!, 'b' + number, 0);
    db.close();
  },
  'qa-head': (file, path, head) => {
    const db = openDatabase(file!);
    db.prepare('UPDATE qa_verdicts SET head = ? WHERE path = ?').run(head!, path!);
    db.close();
  },
  qa: async (file, path, number, route, at, head) => {
    const { decideQa } = await import('../packages/code/core/qa.ts');
    const criteria = route === 'back' ? [{ criterion: 'the form saves', status: 'ko', proof: 'nothing saved after submit' }] : [];
    const verdict: Record<string, unknown> = { number: Number(number), criteria, question: route === 'unclear' ? 'Is an empty list expected?' : '', summary: route };
    const reasons: Record<string, string> = { pass: 'fixed with high confidence', back: 'not fixed, with proof', unclear: 'low confidence', ignore: 'timeout after 1800 s' };
    if (route === 'account') Object.assign(verdict, { verdict: 'unclear', confidence: 'high', proofs: [], question: 'I cannot log in', needs_account: ['QA_LOGIN', 'QA_PASSWORD'] });
    const decided = route === 'account' ? decideQa(verdict as Parameters<typeof decideQa>[0], Number(number)) : { route: route!, reason: reasons[route!] };
    const db = openDatabase(file!);
    db.prepare('INSERT INTO qa_verdicts (root, number, path, head, verdict, route, reason, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('-', Number(number), path!, head!, JSON.stringify(verdict), decided.route, decided.reason, Number(at));
    db.close();
  },
};

// The pass's modules, loaded once: from the start of a fixture (below), while its shell writes its first rows.
let loading: Promise<typeof import('../packages/code/core/loopPass.ts')> | null = null;
const passModules = () => (loading ??= import('../packages/code/core/loopPass.ts').then(async (pass) => {
  await import('../packages/code/core/register.ts');
  // This server's load, never read here: full when the fixture says so (world LOOP_TEST_FULL=1).
  const places = await import('../packages/code/core/machinePlaces.ts');
  places.localLoadWith(async () => (process.env.LOOP_TEST_FULL === '1' ? { full: true, why: 'only 500 MB of memory available' } : null));
  // A worker (world OMAC_WORKERS=on LOOP_TEST_WORKER=mac, #1204): connected at each pass, on this server's omac, with 18 GB
  // free; a start there says so and answers as its worker would, without one.
  const workers = await import('@omac/workers/workers.ts');
  const room = (machine: string, availableMb: number) => ({ machine, state: 'free' as const, why: '', availableMb, totalMb: 32768, agents: 0, limit: null });
  places.roomsWith((db, at) => {
    const worker = process.env.LOOP_TEST_WORKER;
    if (!worker) return [room(workers.HERE, 4096)];
    workers.heartbeat(db, worker, { omac: workers.omacVersion() }, at);
    return [room(workers.HERE, 4096), room(worker, 18432)];
  });
  const flows = await import('../packages/code/core/flows.ts');
  const { prim } = await import('@omac/base/prim.ts');
  flows.runPrimitivesWith(async (name, args, env, timeout) => {
    if (name === 'issue-branch') return { outcome: 'done', result: { branch: `${args[1]}-issue`, repo: 'o/r', prompt: 'brief', account: '' }, error: '' };
    if (name === 'task-start') {
      console.error(`  start #${args[0].split('#')[1]} on ${String(workers.leaseOf((await import('@omac/base/state.ts')).db(), args[0])?.worker)}`);
      return { outcome: 'done', result: { path: `/${args[0]}` }, error: '' };
    }
    return prim(name, args, env, timeout);
  });
  return pass;
}));

// The fixture's omac.db: a copy of the run's first one, migrated once (TEMPLATE), and held open for the whole fixture so
// that no other connection is its last, whose close checkpoints the WAL and waits for the disk.
function holdDatabase(file: string, template?: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (template && !fs.existsSync(file) && fs.existsSync(template)) fs.copyFileSync(template, file);
  const db = openDatabase(file);
  if (template && !fs.existsSync(template)) {
    const fresh = `${template}.${process.pid}`;
    db.prepare('VACUUM INTO ?').run(fresh);
    fs.renameSync(fresh, template);
  }
  return db;
}

const serve = (op: string, out: string, args: string[]) => (Object.hasOwn(ops, op) ? within(out, () => ops[op]!(...args)) : Promise.resolve(2));

if (process.argv[2] === '--once') {
  const [op, out, ...args] = process.argv.slice(3);
  process.exitCode = await serve(op!, out!, args);
} else {
  const [requests, answers] = process.argv.slice(2);
  holdDatabase(path.join(process.env.OMAC_SERVE_STATE!, 'omac.db'), process.env.LOOP_CORE_TEMPLATE);
  passModules().catch(() => {});
  const answer = fs.createWriteStream(answers!);
  for await (const line of readline.createInterface({ input: fs.createReadStream(requests!) })) {
    const [op, out, ...args] = line.split('\t');
    answer.write(`${await serve(op!, out!, args)}\n`);
  }
  answer.end();
}
