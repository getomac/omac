// examples/bot, offline (docs/BRICKS.md § 5): the bot starts its cockpit, its agent and its routine with the bricks
// cœur, agents, conversation and cockpit alone. claude is a stub on the PATH; the server gets no OMAC_SERVER_MODULES, and
// bin/bot sources no bash of code: a function of code that the routine's bash still called is said in its log.

import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';

const STUB_CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const prompt = process.argv[process.argv.length - 1];
const folder = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME, '.claude'), 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
fs.mkdirSync(folder, { recursive: true });
const at = new Date().toISOString();
const line = (type, content) => JSON.stringify({ type, isSidechain: false, timestamp: at, message: { role: type, content } });
fs.writeFileSync(path.join(folder, 'bot-session.jsonl'), [line('user', prompt), line('assistant', [{ type: 'text', text: 'Hello from the bot.' }])].join('\\n') + '\\n');
process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: 'Hello from the bot.' }));
`;

async function freePort(): Promise<number> {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as net.AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

async function until<T>(what: string, look: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const found = await look();
    if (found !== undefined) return found;
    await pause(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

test('the bot runs an agent, its conversation, a routine and the cockpit without the code brick', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-bot-'));
  const bin = path.join(home, 'bin');
  const folder = path.join(home, 'notes');
  fs.mkdirSync(bin);
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(bin, 'claude'), STUB_CLAUDE, { mode: 0o755 });
  for (const name of Object.keys(process.env)) if (/^(OMAC|PROJECT)_/.test(name) || name === 'CLAUDE_CONFIG_DIR') delete process.env[name];
  Object.assign(process.env, { HOME: home, PATH: `${bin}:${process.env.PATH}`, OMAC_SERVE_PORT_TRIES: '50', OMAC_ROUTINE_CMD: `printf '%s' '{"result":"Nothing changed.","is_error":false}'` });

  const { startBot } = await import('./bot.ts');
  const bot = await startBot(folder, 'Say hello', await freePort(), path.join(home, 'state'));
  t.after(async () => {
    await bot.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });
  const api = async (route: string, body?: unknown) => {
    const response = await fetch(bot.url + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${bot.token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: (await response.json()) as any };
  };

  const [code] = await once(bot.agent, 'exit');
  assert.equal(code, 0);
  const conversation = await until('the agent\'s conversation', async () => {
    const { status, data } = await api(`/api/transcript?path=${encodeURIComponent(bot.folder)}`);
    return status === 200 && data.messages?.length >= 2 ? data : undefined;
  });
  assert.match(JSON.stringify(conversation.messages), /Say hello/);
  assert.match(JSON.stringify(conversation.messages), /Hello from the bot\./);

  const { data: routines } = await api('/api/routines');
  assert.deepEqual(routines.routines.map((routine: any) => routine.root), [bot.folder]);
  assert.equal((await api('/api/routines/run', { id: bot.routine })).data.ok, true);
  const message = await until('the routine\'s message', async () => {
    const { data } = await api('/api/inbox');
    return data.messages?.find((one: any) => /Nothing changed\./.test(one.body ?? ''));
  });
  assert.equal(message.root, bot.folder);
  const log = fs.readFileSync(path.join(home, 'state', 'omac', 'scheduler', `routine-${bot.routine}.log`), 'utf8');
  assert.doesNotMatch(log, /command not found/);
});
