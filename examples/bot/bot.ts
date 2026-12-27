// omac — examples/bot: a bot on the bricks cœur, agents, conversation and cockpit, without code (docs/BRICKS.md § 5).
//
//   node examples/bot/bot.ts FOLDER "PROMPT" [PORT]
//
// FOLDER is declared as the bot's project, a daily routine on it is kept, the cockpit's server is started on
// 127.0.0.1:PORT (OMAC_SERVE_BIN is bin/bot, which sources those bricks' bash and no other), then one agent is told
// PROMPT on FOLDER: its conversation shows in the cockpit, the routine's result lands in its inbox. The state is under
// BOT_STATE (~/.local/state/omac-bot by default), never omac's.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const HERE = import.meta.dirname;
const REPO = path.resolve(HERE, '..', '..');
const BIN = path.join(HERE, 'bin', 'bot');
const SERVER = path.join(REPO, 'packages', 'cockpit', 'core', 'server.ts');
const ROUTINE = { name: 'Daily digest', prompt: 'Say in three lines what changed in this folder since yesterday.', cron: '0 9 * * *' };

export type Bot = { url: string; token: string; folder: string; routine: number; server: ChildProcess; agent: ChildProcess; stop: () => Promise<void> };

function environment(stateHome: string): NodeJS.ProcessEnv {
  const state = path.join(stateHome, 'omac');
  fs.mkdirSync(state, { recursive: true, mode: 0o700 });
  const tokenFile = path.join(state, 'serve.token');
  if (!fs.existsSync(tokenFile)) fs.writeFileSync(tokenFile, randomBytes(24).toString('hex') + '\n', { mode: 0o600 });
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_STATE_HOME: stateHome, OMAC_SERVE_BIN: BIN, OMAC_SERVE_STATE: state, OMAC_SERVE_TOKEN_FILE: tokenFile };
  delete env.OMAC_SERVER_MODULES;
  delete env.OMAC_HOME;
  return env;
}

// The folder declared as a project and its routine kept, before the server opens omac.db: the bricks' own writers.
async function declare(env: NodeJS.ProcessEnv, folder: string): Promise<number> {
  Object.assign(process.env, env);
  const { db, now } = await import('@omac/base/state.ts');
  const { setProject } = await import('@omac/base/projectSettings.ts');
  const { listRoutines, saveRoutine } = await import('@omac/conversation/routines.ts');
  setProject(db(), { label: path.basename(folder), root: folder, settings: {} });
  const kept = listRoutines(db()).find((routine) => routine.root === folder && routine.name === ROUTINE.name);
  return saveRoutine(db(), { ...ROUTINE, id: kept?.id, root: folder }, now());
}

async function listening(server: ChildProcess): Promise<number> {
  let said = '';
  for await (const chunk of server.stdout!) {
    said += String(chunk);
    const port = /listening on [^:\s]+:(\d+)/.exec(said)?.[1];
    if (port) return Number(port);
  }
  throw new Error(`the cockpit did not start: ${said}`);
}

export async function startBot(folderGiven: string, prompt: string, port = 4180, stateHome = process.env.BOT_STATE ?? path.join(os.homedir(), '.local', 'state', 'omac-bot')): Promise<Bot> {
  const folder = fs.realpathSync(folderGiven);
  const env = environment(stateHome);
  const routine = await declare(env, folder);
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', SERVER, '127.0.0.1', String(port)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const url = `http://127.0.0.1:${await listening(server)}`;
  server.stdout!.resume();
  const agent = spawn(BIN, ['agent', folder, prompt], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  const token = fs.readFileSync(env.OMAC_SERVE_TOKEN_FILE!, 'utf8').trim();
  const stop = async () => {
    for (const child of [agent, server]) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      child.kill();
      await once(child, 'exit');
    }
  };
  return { url, token, folder, routine, server, agent, stop };
}

if (import.meta.main) {
  const [folder, prompt, port] = process.argv.slice(2);
  if (!folder || !prompt) {
    console.error('usage: node examples/bot/bot.ts FOLDER "PROMPT" [PORT]');
    process.exit(2);
  }
  if (spawnSync('claude', ['--version']).status !== 0) console.error('bot: there is no claude on the PATH: the agent and the routine will fail');
  const bot = await startBot(folder, prompt, port ? Number(port) : undefined);
  console.log(`bot: the cockpit is at ${bot.url}/#${bot.token}`);
  process.on('SIGINT', () => void bot.stop().then(() => process.exit(0)));
}
