// Codex scopes inline hooks to the app-server process. Only the exact handlers supplied
// by this launcher get a session trust hash. Never edit the user's config or trust a project hook.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { initialize } from '../core/codex.ts';

type Json = Record<string, any>;
const handlers = {
  PreToolUse: 'supervise permission',
  PermissionRequest: 'supervise permission',
  UserPromptSubmit: 'agent-hook checkpoint',
};
const quoted = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

export function hookHashes(bin: string, result: Json, verify: boolean) {
  const hooks: Json[] = result?.data?.[0]?.hooks ?? [];
  return Object.entries(handlers).map(([event, args]) => {
    const name = event[0].toLowerCase() + event.slice(1);
    const hook = hooks.find(h => h.source === 'sessionFlags' && h.eventName === name &&
      h.handlerType === 'command' && h.command === quoted(bin) + ' ' + args && h.enabled && !h.async &&
      (event === 'UserPromptSubmit' || h.matcher === '.*'));
    if (!hook || !/^sha256:[a-f0-9]{64}$/.test(hook.currentHash) || (verify && hook.trustStatus !== 'trusted')) {
      throw new Error(`Codex: OMAC ${event} unavailable. Check codex app-server and hooks/list.`);
    }
    return `${JSON.stringify(hook.key)}={trusted_hash="${hook.currentHash}"}`;
  });
}

// The omac MCP server Codex gets: only this omac's own `mcp` command, the same file even when one path goes through a
// symlink (~/.config/omac -> ~/.local/share/omac).
export function omacServer(bin: string, mcp: string) {
  const server = JSON.parse(mcp).mcpServers.omac;
  const same = (a: string, b: string) => { try { return fs.realpathSync(a) === fs.realpathSync(b); } catch { return false; } };
  if (typeof server?.command !== 'string' || !same(server.command, bin) || !Array.isArray(server.args) || server.args[0] !== 'mcp') throw new Error('Invalid OMAC MCP server');
  return `mcp_servers.omac={command=${JSON.stringify(bin)},args=${JSON.stringify(server.args)},env={OMAC_HOME=${JSON.stringify(path.dirname(path.dirname(bin)))}},env_vars=["XDG_STATE_HOME","XDG_CONFIG_HOME"],required=true}`;
}

export async function codexArgs(bin: string, mcp?: string) {
  const args = ['app-server', '--listen', 'stdio://'];
  for (const [event, action] of Object.entries(handlers)) {
    const command = JSON.stringify(quoted(bin) + ' ' + action);
    const matcher = event === 'UserPromptSubmit' ? '' : 'matcher=".*",';
    args.push('-c', `hooks.${event}=[{${matcher}hooks=[{type="command",command=${command},timeout=40}]}]`);
  }
  const probe = spawn('codex', args, { stdio: ['pipe', 'pipe', 'inherit'], timeout: 15000 });
  probe.stdin.on('error', () => {});
  probe.on('error', error => probe.stdout.destroy(error));
  const send = (message: Json) => probe.stdin.write(JSON.stringify(message) + '\n');
  try {
    send({ id: 1, method: 'initialize', params: initialize });
    for await (const line of readline.createInterface({ input: probe.stdout })) {
      const reply = JSON.parse(line);
      if (reply.error) throw new Error(reply.error.message);
      if (reply.id === 1) {
        send({ method: 'initialized' });
        send({ id: 2, method: 'hooks/list', params: {} });
      } else if (reply.id === 2) {
        const hashes = hookHashes(bin, reply.result, false);
        if (mcp) args.push('-c', omacServer(bin, mcp));
        return [...args, '-c', `hooks.state={${hashes.join(',')}}`];
      }
    }
    throw new Error('Codex ended before listing hooks');
  } finally {
    probe.kill();
  }
}
