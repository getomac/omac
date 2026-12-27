// omac — the description of a project's environment (docs/ENVIRONMENTS.md § 3): the .omac.yml of its repository, validated
// here and only here, then projected for the bash as KEY<TAB>VALUE lines. Without a file, the description omac runs today,
// built from the project's settings (PROJECT_*, .omac). Nothing in a description is ever run by this module.
//
//   node packages/code/core/environment.ts check FILE          validates FILE, prints its errors (exit 1) or nothing
//   node packages/code/core/environment.ts show FILE           prints the validated description as YAML
//   node packages/code/core/environment.ts tsv FILE            prints the projection of FILE for the bash (exit 1 and nothing when invalid)
//   node packages/code/core/environment.ts legacy [--tsv]      reads the project's settings as JSON on stdin, prints the description they make
//   node packages/code/core/environment.ts show-json DRAFT    prints the description of a draft of packages/code/core/detect.ts (a JSON file) as YAML
//   node packages/code/core/environment.ts plan FILE           reads {ports, slug, dotenv} as JSON on stdin, prints each process as omac runs it

import fs from 'node:fs';
import { parseEnv } from 'node:util';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { runAsCommand } from '@omac/base/main.ts';

const NAME = /^[a-z][a-z0-9_-]{0,39}$/;
const SERVICE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,100}$/;
const URL_PATH = /^\/[A-Za-z0-9._~/?=&%#:+-]{0,200}$/;
const RELATIVE = /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[A-Za-z0-9._*/@+-]{1,200}$/;
const SIZE = /^[0-9]{1,6}[bkmg]?$/i;
const TEMPLATE = /\{([^{}]*)\}/g;

export const COMMAND_MAX = 300;

export function commandProblem(command: string): string | null {
  if (command.length === 0 || command.length > COMMAND_MAX) return `must be 1 to ${COMMAND_MAX} characters`;
  if (/[\n\r\t]/.test(command)) return 'must be on one line';
  if (/[`$;|<>\\]/.test(command)) return 'may not use `, $, ;, |, <, > or \\ (no substitution, pipe or redirection)';
  if (/(^|[^&])&([^&]|$)/.test(command)) return 'may chain with && only';
  return null;
}

const command = z.string().superRefine((value, ctx) => {
  const problem = commandProblem(value);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});
const plainValue = z.string().max(1000).regex(/^[^\n\r\t]*$/, 'must be on one line');
const envMap = z.record(z.string().regex(VARIABLE, 'not a variable name'), plainValue);

const portSpec = z.strictObject({
  env: z.string().regex(VARIABLE).optional(),
  arg: plainValue.optional(),
  main: z.number().int().min(1).max(65535).optional(),
});

const processSpec = z.strictObject({
  command,
  cwd: z.string().regex(RELATIVE, 'a path inside the repository').optional(),
  port: portSpec.optional(),
  url_path: z.string().regex(URL_PATH).optional(),
  ready: z.string().regex(URL_PATH).optional(),
  env: envMap.optional(),
});

const MODES = ['shared', 'per-worktree', 'data-copy'] as const;
const ENGINES = ['mariadb', 'mysql', 'postgres'] as const;

const serviceSpec = z.strictObject({
  mode: z.enum(MODES),
  database: z.strictObject({
    engine: z.enum(ENGINES),
    name: plainValue.min(1),
    env: z.array(z.string().regex(VARIABLE)).optional(),
  }).optional(),
  volumes: z.record(z.string().regex(SERVICE), z.enum(['shared', 'own'])).optional(),
  env: envMap.optional(),
  memory: z.string().regex(SIZE, 'a Docker size such as 768m').optional(),
  cpus: z.number().positive().max(64).optional(),
});

export const EnvironmentSchema = z.strictObject({
  version: z.literal(1),
  base: z.string().regex(BRANCH).optional(),
  processes: z.record(z.string().regex(NAME, 'a process name: a-z, 0-9, _ and -'), processSpec).optional(),
  compose: z.strictObject({
    files: z.array(z.string().regex(RELATIVE, 'a path inside the repository')).min(1).optional(),
    services: z.record(z.string().regex(SERVICE, 'a compose service name'), serviceSpec).optional(),
  }).optional(),
  copy: z.array(z.string().regex(RELATIVE, 'a path or glob inside the repository')).optional(),
  setup: command.optional(),
  seed: command.optional(),
  test: command.optional(),
  precheck: command.optional(),
  system: z.strictObject({
    bins: z.array(z.string().regex(/^[A-Za-z0-9._+-]{1,60}$/)).optional(),
    libs: z.array(z.string().regex(/^[A-Za-z0-9._+-]{1,100}$/)).optional(),
    images_login: z.array(z.string().regex(/^[a-z0-9.-]{1,100}(:[0-9]{1,5})?$/)).optional(),
  }).optional(),
});

export type Environment = z.infer<typeof EnvironmentSchema>;
export type Result = { ok: true; environment: Environment } | { ok: false; errors: string[] };

function where(path: PropertyKey[]): string {
  return path.length ? path.map(String).join('.') : '(file)';
}

// The templates of § 3.4 a value may use, each naming something the description has.
function templateErrors(environment: Environment): string[] {
  const errors: string[] = [];
  const processes = environment.processes ?? {};
  const services = environment.compose?.services ?? {};
  const ported = new Set([
    ...Object.entries(processes).filter(([, spec]) => spec.port).map(([name]) => name),
    ...Object.entries(services).filter(([, spec]) => spec.mode === 'per-worktree').map(([name]) => name),
  ]);
  const databases = new Set(Object.entries(services).filter(([, spec]) => spec.mode === 'data-copy').map(([name]) => name));
  const check = (at: string, value: string | undefined, hasPort: boolean) => {
    if (value === undefined) return;
    for (const [, inner] of value.matchAll(TEMPLATE)) {
      const [kind, ...rest] = inner.split(':');
      const target = rest.join(':');
      if ((kind === 'port' || kind === 'slug') && !target) {
        if (kind === 'port' && !hasPort) errors.push(`${at}: {port} has no port here`);
      } else if ((kind === 'port' || kind === 'url') && target) {
        if (!ported.has(target)) errors.push(`${at}: {${inner}} names no process with a port nor per-worktree service`);
      } else if (kind === 'db' && target) {
        if (!databases.has(target)) errors.push(`${at}: {${inner}} names no data-copy service`);
      } else if (kind === 'env' && VARIABLE.test(target)) {
        continue;
      } else {
        errors.push(`${at}: {${inner}} is not a template omac knows`);
      }
    }
  };
  for (const [name, spec] of Object.entries(processes)) {
    check(`processes.${name}.command`, spec.command, Boolean(spec.port));
    check(`processes.${name}.port.arg`, spec.port?.arg, true);
    for (const [key, value] of Object.entries(spec.env ?? {})) check(`processes.${name}.env.${key}`, value, Boolean(spec.port));
  }
  for (const [name, spec] of Object.entries(services)) {
    for (const [key, value] of Object.entries(spec.env ?? {})) check(`compose.services.${name}.env.${key}`, value, spec.mode === 'per-worktree');
    check(`compose.services.${name}.database.name`, spec.database?.name, false);
    if (spec.mode === 'data-copy' && !spec.database) errors.push(`compose.services.${name}: data-copy needs a database`);
    if (spec.mode !== 'data-copy' && spec.database) errors.push(`compose.services.${name}: only a data-copy service has a database`);
    if (spec.mode !== 'per-worktree' && (spec.volumes || spec.env || spec.memory || spec.cpus !== undefined)) {
      errors.push(`compose.services.${name}: volumes, env, memory and cpus are for a per-worktree service`);
    }
  }
  for (const key of ['setup', 'seed', 'test', 'precheck'] as const) check(key, environment[key], false);
  return errors;
}

export function validateEnvironment(value: unknown): Result {
  const parsed = EnvironmentSchema.safeParse(value);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((issue) => `${where(issue.path)}: ${issue.message}`) };
  const errors = templateErrors(parsed.data);
  return errors.length ? { ok: false, errors } : { ok: true, environment: parsed.data };
}

export function parseEnvironment(text: string): Result {
  let value: unknown;
  try {
    value = parse(text, { prettyErrors: false, uniqueKeys: true });
  } catch (error) {
    return { ok: false, errors: [`(file): not YAML: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`] };
  }
  return validateEnvironment(value);
}

// The process the board, the preview and the legacy PROJECT_DEV follow: the first with a page, else the first.
export function mainProcess(environment: Environment): [string, NonNullable<Environment['processes']>[string]] | null {
  const entries = Object.entries(environment.processes ?? {});
  return entries.find(([, spec]) => spec.url_path) ?? entries[0] ?? null;
}

// KEY<TAB>VALUE lines for the bash. The top lines are what project_load sets today (dev, url_path, docker, compose_files,
// setup, test, precheck, base); the rest describes each process, service and system need for the bash that comes next.
export function projectTsv(environment: Environment): string {
  const lines: string[] = [];
  const add = (...fields: (string | number)[]) => lines.push(fields.map(String).join('\t'));
  if (environment.base) add('base', environment.base);
  const main = mainProcess(environment);
  if (main && !main[1].cwd) add('dev', main[1].command);
  if (main?.[1].url_path) add('url_path', main[1].url_path);
  add('docker', environment.compose ? 1 : 0);
  if (environment.compose?.files) add('compose_files', environment.compose.files.join(':'));
  for (const key of ['setup', 'seed', 'test', 'precheck'] as const) if (environment[key]) add(key, environment[key]);
  for (const pattern of environment.copy ?? []) add('copy', pattern);
  for (const [name, spec] of Object.entries(environment.processes ?? {})) {
    add('process', name, 'command', spec.command);
    if (spec.cwd) add('process', name, 'cwd', spec.cwd);
    if (spec.port) {
      add('process', name, 'port_env', spec.port.env ?? 'PORT');
      if (spec.port.arg) add('process', name, 'port_arg', spec.port.arg);
      if (spec.port.main) add('process', name, 'port_main', spec.port.main);
    }
    if (spec.url_path) add('process', name, 'url_path', spec.url_path);
    if (spec.port) add('process', name, 'ready', spec.ready ?? spec.url_path ?? '/');
    for (const [key, value] of Object.entries(spec.env ?? {})) add('process', name, 'env', `${key}=${value}`);
  }
  for (const [name, spec] of Object.entries(environment.compose?.services ?? {})) {
    add('service', name, 'mode', spec.mode);
    if (spec.database) {
      add('service', name, 'engine', spec.database.engine);
      add('service', name, 'database', spec.database.name);
      for (const variable of spec.database.env ?? []) add('service', name, 'database_env', variable);
    }
    for (const [volume, use] of Object.entries(spec.volumes ?? {})) add('service', name, 'volume', `${volume}=${use}`);
    for (const [key, value] of Object.entries(spec.env ?? {})) add('service', name, 'env', `${key}=${value}`);
    if (spec.memory) add('service', name, 'memory', spec.memory);
    if (spec.cpus !== undefined) add('service', name, 'cpus', spec.cpus);
  }
  for (const bin of environment.system?.bins ?? []) add('system', 'bin', bin);
  for (const lib of environment.system?.libs ?? []) add('system', 'lib', lib);
  for (const registry of environment.system?.images_login ?? []) add('system', 'login', registry);
  return lines.length ? `${lines.join('\n')}\n` : '';
}

// What a project without .omac.yml runs today, once project_load has merged projects/NAME.sh, .omac and the compose files
// it found: the same dev command, page, stack and commands, as a description.
export type LegacySettings = {
  dev?: string;
  urlPath?: string;
  docker?: string;
  composeFile?: string;
  base?: string;
  setup?: string;
  test?: string;
  precheck?: string;
};

export function legacyEnvironment(settings: LegacySettings): Environment {
  const environment: Environment = { version: 1 };
  if (settings.base) environment.base = settings.base;
  if (settings.dev) {
    environment.processes = { web: { command: settings.dev, ...(settings.urlPath ? { url_path: settings.urlPath } : {}) } };
  }
  if (settings.docker === '1') {
    environment.compose = settings.composeFile ? { files: settings.composeFile.split(':').filter(Boolean) } : {};
  }
  if (settings.setup) environment.setup = settings.setup;
  if (settings.test) environment.test = settings.test;
  if (settings.precheck) environment.precheck = settings.precheck;
  return environment;
}

export function environmentYaml(environment: Environment): string {
  return stringify(environment, { lineWidth: 0 });
}

// Each process as omac runs it in a checkout (§ 5): its port (assigned in a worktree, port.main in the main checkout), the
// argument that puts it there, its variables with the templates of § 3.4 resolved. A variable whose template cannot be
// resolved (a port not assigned yet, a value missing from the .env) is left out and named in `missing`: the process then
// reads it from its own .env, as it does today.
export type PlanInput = { ports: Record<string, number>; slug: string; dotenv: Record<string, string> };
export type PlannedProcess = { name: string; cwd: string; port: number | null; command: string; env: Record<string, string>; missing: string[] };

export function processPlan(environment: Environment, input: PlanInput): PlannedProcess[] {
  const services = environment.compose?.services ?? {};
  const resolve = (value: string, own: number | null): { text: string; missing: string[] } => {
    const missing: string[] = [];
    const text = value.replace(TEMPLATE, (whole, inner: string) => {
      const [kind, ...rest] = inner.split(':');
      const target = rest.join(':');
      let out: string | number | undefined;
      if (kind === 'port' && !target) out = own ?? undefined;
      else if (kind === 'slug' && !target) out = input.slug;
      else if (kind === 'port') out = input.ports[target];
      else if (kind === 'url') out = input.ports[target] ? `http://127.0.0.1:${input.ports[target]}` : undefined;
      else if (kind === 'env') out = input.dotenv[target];
      else if (kind === 'db') {
        const name = services[target]?.database?.name;
        const base = name === undefined ? undefined : resolve(name, null);
        out = base && !base.missing.length && base.text ? `${base.text}_${input.slug.replace(/-/g, '_')}` : undefined;
      }
      if (out === undefined || out === '' || /[\n\r\t]/.test(String(out))) {
        missing.push(whole);
        return whole;
      }
      return String(out);
    });
    return { text, missing };
  };
  return Object.entries(environment.processes ?? {}).map(([name, spec]) => {
    const port = spec.port ? (input.ports[name] ?? spec.port.main ?? null) : null;
    const missing: string[] = [];
    const env: Record<string, string> = {};
    let command = resolve(spec.command, port);
    if (port !== null && spec.port) {
      env[spec.port.env ?? 'PORT'] = String(port);
      if (spec.port.arg) {
        const arg = resolve(spec.port.arg, port);
        const separator = /^npm run /.test(spec.command) && !/ -- /.test(spec.command) ? ' --' : '';
        command = { text: `${command.text}${separator} ${arg.text}`, missing: [...command.missing, ...arg.missing] };
      }
    }
    if (command.missing.length) missing.push(...command.missing.map((template) => `command: ${template}`));
    for (const [key, value] of Object.entries(spec.env ?? {})) {
      const resolved = resolve(value, port);
      if (resolved.missing.length) missing.push(`${key}: ${resolved.missing.join(' ')}`);
      else env[key] = resolved.text;
    }
    return { name, cwd: spec.cwd ?? '.', port, command: command.text, env, missing };
  });
}

if (runAsCommand(import.meta)) {
  const [action, argument] = process.argv.slice(2);
  const fail = (message: string, code = 1): never => {
    process.stderr.write(message.endsWith('\n') ? message : `${message}\n`);
    process.exit(code);
  };
  if (action === 'legacy') {
    const environment = legacyEnvironment(JSON.parse(fs.readFileSync(0, 'utf8') || '{}') as LegacySettings);
    process.stdout.write(argument === '--tsv' ? projectTsv(environment) : environmentYaml(environment));
  } else if (action === 'show-json' && argument) {
    const draft = JSON.parse(fs.readFileSync(argument, 'utf8')) as { environment?: unknown };
    process.stdout.write(environmentYaml((draft.environment ?? {}) as Environment));
  } else if (action === 'plan' && argument) {
    const result = parseEnvironment(fs.readFileSync(argument, 'utf8'));
    if (!result.ok) fail(result.errors.map((error) => `.omac.yml: ${error}`).join('\n'));
    else {
      const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}') as { ports?: Record<string, number>; slug?: string; dotenv?: string };
      let dotenv: Record<string, string> = {};
      try {
        if (input.dotenv) dotenv = parseEnv(fs.readFileSync(input.dotenv, 'utf8')) as Record<string, string>;
      } catch {
        dotenv = {};
      }
      for (const planned of processPlan(result.environment, { ports: input.ports ?? {}, slug: input.slug ?? '', dotenv })) {
        process.stdout.write(`process\t${planned.name}\t${planned.cwd}\t${planned.port ?? ''}\t${planned.command}\n`);
        for (const [key, value] of Object.entries(planned.env)) process.stdout.write(`env\t${planned.name}\t${key}\t${value}\n`);
        for (const missing of planned.missing) process.stdout.write(`missing\t${planned.name}\t${missing}\n`);
      }
    }
  } else if (['check', 'show', 'tsv'].includes(action ?? '') && argument) {
    let text = '';
    try {
      text = fs.readFileSync(argument, 'utf8');
    } catch (error) {
      fail(`omac env: ${error instanceof Error ? error.message : String(error)}`);
    }
    const result = parseEnvironment(text);
    if (!result.ok) fail(result.errors.map((error) => `.omac.yml: ${error}`).join('\n'));
    else if (action === 'show') process.stdout.write(environmentYaml(result.environment));
    else if (action === 'tsv') process.stdout.write(projectTsv(result.environment));
  } else {
    fail('usage: node packages/code/core/environment.ts check FILE | show FILE | tsv FILE | plan FILE < INPUT_JSON | legacy [--tsv] < SETTINGS_JSON', 2);
  }
}
