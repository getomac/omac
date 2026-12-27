// omac — the stack of a worktree for any compose (docs/ENVIRONMENTS.md § 6): the services the .omac.yml says are
// per-worktree started again in a compose project `<stack>-<slug>` of their own, on the main stack's network and shared
// volumes, their published ports on 127.0.0.1; a data-copy service's database copied once; the copied .env files pointed at
// all of it. Pure functions: the bash gathers the compose config and runs docker (packages/code/lib/envstack.sh).
//
//   node packages/code/core/envstack.ts override FILE    reads {compose, stack, project, slug, worktree, root, ports, dotenv, memory} on
//                                          stdin: prints the override (YAML), or the refusals (exit 2)
//   node packages/code/core/envstack.ts plan FILE        same input: prints `up SERVICE`, `port SERVICE TARGET`, `clone SERVICE ENGINE
//                                          SOURCE TARGET` lines, the work the bash does before and after the override
//   node packages/code/core/envstack.ts rewrite ENVFILE  reads {ports: [[from, to]], databases: [[variable, from, to]]} on stdin and
//                                          rewrites the copied .env file in place

import fs from 'node:fs';
import { parseEnv } from 'node:util';
import { Document, isMap, isSeq } from 'yaml';
import { parseEnvironment, type Environment } from './environment.ts';
import { runAsCommand } from '@omac/base/main.ts';

type ComposePort = { target?: number | string; published?: number | string; host_ip?: string; protocol?: string };
type ComposeVolume = { type?: string; source?: string; target?: string };
type ComposeService = {
  ports?: ComposePort[];
  volumes?: ComposeVolume[];
  privileged?: boolean;
  network_mode?: string;
  pid?: string;
  networks?: Record<string, unknown> | string[];
  cap_add?: string[];
};
export type ComposeConfig = {
  name?: string;
  services?: Record<string, ComposeService>;
  volumes?: Record<string, { name?: string; external?: boolean } | null>;
  networks?: Record<string, { name?: string; external?: boolean } | null>;
};

export type StackInput = {
  compose: ComposeConfig;
  stack: string;
  project: string;
  slug: string;
  worktree: string;
  root: string;
  ports: Record<string, number>;
  dotenv: Record<string, string>;
  memory?: string;
  processPorts?: Record<string, number>;
};

export type Clone = { service: string; engine: 'mariadb' | 'mysql' | 'postgres'; source: string; target: string };

const TEMPLATE = /\{([^{}]*)\}/g;

export function perWorktree(environment: Environment): string[] {
  return Object.entries(environment.compose?.services ?? {}).filter(([, spec]) => spec.mode === 'per-worktree').map(([name]) => name);
}

export function publishedTargets(compose: ComposeConfig, service: string): number[] {
  return [...new Set((compose.services?.[service]?.ports ?? []).map((port) => Number(port.target)).filter((target) => target > 0))];
}

export function databaseSuffix(slug: string): string {
  return slug.replace(/-/g, '_');
}

function resolveTemplates(value: string, environment: Environment, input: StackInput, own: string): string | null {
  let failed = false;
  const services = environment.compose?.services ?? {};
  const servicePort = (name: string) => {
    const target = publishedTargets(input.compose, name)[0];
    return target === undefined ? undefined : input.ports[`${name}.${target}`];
  };
  const text = value.replace(TEMPLATE, (whole, inner: string) => {
    const [kind, ...rest] = inner.split(':');
    const target = rest.join(':');
    let out: string | number | undefined;
    if (kind === 'slug' && !target) out = input.slug;
    else if (kind === 'port') out = target ? (servicePort(target) ?? input.processPorts?.[target]) : servicePort(own);
    else if (kind === 'url') {
      const port = servicePort(target) ?? input.processPorts?.[target];
      out = port ? `http://127.0.0.1:${port}` : undefined;
    } else if (kind === 'env') out = input.dotenv[target];
    else if (kind === 'db') {
      const name = services[target]?.database?.name;
      const base = name === undefined ? null : resolveTemplates(name, environment, input, own);
      out = base ? `${base}_${databaseSuffix(input.slug)}` : undefined;
    }
    if (out === undefined || out === '') {
      failed = true;
      return whole;
    }
    return String(out);
  });
  return failed ? null : text;
}

// What omac refuses to start for a worktree (§ 8.3): a service that could reach past the worktree.
export function refusals(environment: Environment, input: StackInput): string[] {
  const out: string[] = [];
  const allowed = [input.worktree, input.root].filter(Boolean);
  for (const name of perWorktree(environment)) {
    const service = input.compose.services?.[name];
    if (!service) {
      out.push(`${name}: no such service in the compose`);
      continue;
    }
    if (service.privileged) out.push(`${name}: privileged`);
    if (service.network_mode === 'host') out.push(`${name}: network_mode host`);
    if (service.pid === 'host') out.push(`${name}: pid host`);
    for (const volume of service.volumes ?? []) {
      const source = volume.source ?? '';
      if (volume.type !== 'bind') continue;
      if (/docker\.sock$/.test(source)) out.push(`${name}: mounts the Docker socket`);
      else if (!allowed.some((dir) => source === dir || source.startsWith(`${dir}/`))) out.push(`${name}: mounts ${source}, outside the worktree and the main checkout`);
    }
  }
  return out;
}

export function clones(environment: Environment, input: Pick<StackInput, 'slug' | 'dotenv'>): Clone[] {
  const out: Clone[] = [];
  for (const [name, spec] of Object.entries(environment.compose?.services ?? {})) {
    if (spec.mode !== 'data-copy' || !spec.database) continue;
    const source = spec.database.name.replace(TEMPLATE, (whole, inner: string) => inner.startsWith('env:') ? (input.dotenv[inner.slice(4)] ?? '') : whole);
    if (!source || /\{[^{}]*\}/.test(source)) continue;
    out.push({ service: name, engine: spec.database.engine, source, target: `${source}_${databaseSuffix(input.slug)}` });
  }
  return out;
}

// The compose override of the worktree's project (§ 6.2), with compose's own merge tags.
export function override(environment: Environment, input: StackInput): string {
  const services: Record<string, Record<string, unknown>> = {};
  const volumes: Record<string, unknown> = {};
  const networks: Record<string, unknown> = {};
  const mainName = (kind: 'volumes' | 'networks', key: string) => input.compose[kind]?.[key]?.name ?? `${input.stack}_${key}`;
  networks.default = { name: mainName('networks', 'default'), external: true };
  for (const name of perWorktree(environment)) {
    const spec = environment.compose?.services?.[name];
    const service = input.compose.services?.[name] ?? {};
    const entry: Record<string, unknown> = { depends_on: {}, restart: 'no' };
    const ports = publishedTargets(input.compose, name).map((target) => `127.0.0.1:${input.ports[`${name}.${target}`]}:${target}`);
    entry.ports = ports;
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(spec?.env ?? {})) {
      const resolved = resolveTemplates(value, environment, input, name);
      if (resolved !== null) env[key] = resolved;
    }
    if (Object.keys(env).length) entry.environment = env;
    const memory = spec?.memory ?? input.memory;
    if (memory) entry.mem_limit = memory;
    if (spec?.cpus !== undefined) entry.cpus = spec.cpus;
    entry.labels = { 'omac.worktree': input.worktree };
    for (const volume of service.volumes ?? []) {
      if (volume.type !== 'volume' || !volume.source) continue;
      if ((spec?.volumes?.[volume.source] ?? 'own') === 'shared') volumes[volume.source] = { name: mainName('volumes', volume.source), external: true };
    }
    const own = Array.isArray(service.networks) ? service.networks : Object.keys(service.networks ?? {});
    for (const network of own) if (network !== 'default') networks[network] = { name: mainName('networks', network), external: true };
    services[name] = entry;
  }
  const doc = new Document({ services, networks, ...(Object.keys(volumes).length ? { volumes } : {}) }, { version: '1.1' });
  for (const name of Object.keys(services)) {
    const dependsOn = doc.getIn(['services', name, 'depends_on'], true);
    if (isMap(dependsOn)) {
      dependsOn.tag = '!reset';
      dependsOn.flow = true;
    }
    const ports = doc.getIn(['services', name, 'ports'], true);
    if (isSeq(ports)) ports.tag = '!override';
  }
  return `# Written by omac for ${input.worktree}: its own ${Object.keys(services).join(', ')}, on the ${input.stack} stack.\n${doc.toString({ lineWidth: 0 })}`;
}

// The copied .env files of a worktree pointed at its own ports and databases (§ 6.4): localhost or 127.0.0.1 on a main port
// moves to the worktree's, and a variable that carries a database name (or a URL ending with it) gets the worktree's.
export type Rewrite = { ports: [number, number][]; databases: [string, string, string][] };

export function rewriteEnv(text: string, table: Rewrite): string {
  let out = text;
  for (const [from, to] of table.ports) {
    if (from === to) continue;
    out = out.replace(new RegExp(`\\b(localhost|127\\.0\\.0\\.1):${from}(?![0-9])`, 'g'), `$1:${to}`);
  }
  for (const [variable, from, to] of table.databases) {
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`^((?:export\\s+)?${variable}=["']?)${escaped}(["']?\\s*)$`, 'gm'), `$1${to}$2`);
    out = out.replace(new RegExp(`^((?:export\\s+)?${variable}=["']?[a-z][a-z0-9+.-]*://[^\\s/]*/)${escaped}((?:\\?[^\\s"']*)?["']?\\s*)$`, 'gm'), `$1${to}$2`);
  }
  return out;
}

// The table for a worktree: each published port of a per-worktree service from the main one to the worktree's, and each
// database of a data-copy service in the variables its description names.
export function rewriteTable(environment: Environment, input: StackInput & { mainPorts: Record<string, number> }): Rewrite {
  const ports: [number, number][] = [];
  for (const name of perWorktree(environment)) {
    for (const target of publishedTargets(input.compose, name)) {
      const from = input.mainPorts[`${name}.${target}`];
      const to = input.ports[`${name}.${target}`];
      if (from && to) ports.push([from, to]);
    }
  }
  const databases: [string, string, string][] = [];
  for (const clone of clones(environment, input)) {
    for (const variable of environment.compose?.services?.[clone.service]?.database?.env ?? []) databases.push([variable, clone.source, clone.target]);
  }
  return { ports, databases };
}

if (runAsCommand(import.meta)) {
  const [action, file] = process.argv.slice(2);
  const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  if (action === 'rewrite' && file) {
    fs.writeFileSync(file, rewriteEnv(fs.readFileSync(file, 'utf8'), input as Rewrite));
  } else if ((action === 'override' || action === 'plan' || action === 'table') && file) {
    const result = parseEnvironment(fs.readFileSync(file, 'utf8'));
    if (!result.ok) {
      process.stderr.write(`${result.errors.join('\n')}\n`);
      process.exit(1);
    }
    const stackInput = input as StackInput & { dotenvFile?: string; mainPorts?: Record<string, number> };
    if (stackInput.dotenvFile) {
      try {
        stackInput.dotenv = parseEnv(fs.readFileSync(stackInput.dotenvFile, 'utf8')) as Record<string, string>;
      } catch {
        stackInput.dotenv = {};
      }
    }
    stackInput.dotenv ??= {};
    stackInput.ports ??= {};
    if (action === 'plan') {
      for (const name of perWorktree(result.environment)) {
        process.stdout.write(`up\t${name}\n`);
        for (const target of publishedTargets(stackInput.compose, name)) process.stdout.write(`port\t${name}\t${target}\n`);
      }
      for (const clone of clones(result.environment, stackInput)) process.stdout.write(`clone\t${clone.service}\t${clone.engine}\t${clone.source}\t${clone.target}\n`);
    } else if (action === 'table') {
      process.stdout.write(`${JSON.stringify(rewriteTable(result.environment, { ...stackInput, mainPorts: stackInput.mainPorts ?? {} }))}\n`);
    } else {
      const refused = refusals(result.environment, stackInput);
      if (refused.length) {
        process.stderr.write(`${refused.join('\n')}\n`);
        process.exit(2);
      }
      process.stdout.write(override(result.environment, stackInput));
    }
  } else {
    process.stderr.write('usage: node packages/code/core/envstack.ts override|plan|table FILE < INPUT_JSON | rewrite ENVFILE < TABLE_JSON\n');
    process.exit(2);
  }
}
