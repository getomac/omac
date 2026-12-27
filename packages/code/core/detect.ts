// omac — what a project's environment looks like, read from the project as it is (docs/ENVIRONMENTS.md § 4): a pure function
// from what the primitive env-probe gathered (tracked files, manifests, the compose as `docker compose config` gives it) to a
// draft .omac.yml where each field says where it comes from and how sure omac is. Nothing in the project is changed, and no
// value of a .env ever reaches the draft: only the names of its variables and the ports.
//
//   node packages/code/core/detect.ts [--yaml|--settings]  reads the probe as JSON on stdin, prints the draft as JSON (or its
//                                    description as YAML, or the project's settings it fills, detectedSettings)

import fs from 'node:fs';
import { parse } from 'yaml';
import { environmentYaml, mainProcess, validateEnvironment, type Environment } from './environment.ts';
import { runAsCommand } from '@omac/base/main.ts';

export type Confidence = 'sure' | 'inferred' | 'unknown';
export type Note = { source: string; confidence: Confidence };

export type ComposePort = { target?: number | string; published?: number | string; host_ip?: string } | string | number;
export type ComposeVolume = { type?: string; source?: string; target?: string; read_only?: boolean } | string;
export type ComposeService = {
  image?: string;
  build?: unknown;
  ports?: ComposePort[];
  volumes?: ComposeVolume[];
  environment?: Record<string, string | number | boolean | null> | string[];
  container_name?: string;
  healthcheck?: unknown;
  depends_on?: unknown;
};
export type Compose = { services?: Record<string, ComposeService>; volumes?: Record<string, unknown>; networks?: Record<string, unknown> };

export type Probe = {
  root?: string;
  files: string[];
  manifests: Record<string, string>;
  compose?: Compose | null;
  composeFiles?: string[];
  composeSource?: 'docker' | 'yaml' | null;
  composeWarnings?: string[];
  envFiles?: string[];
  envPorts?: Record<string, Record<string, number>>;
};

export type Draft = {
  environment: Environment;
  notes: Record<string, Note>;
  install: { manager: string; command: string } | null;
  unknowns: string[];
  missingVariables: string[];
  blockers: string[];
  valid: boolean;
  errors: string[];
};

type PackageJson = { name?: string; scripts?: Record<string, string>; workspaces?: string[] | { packages?: string[] }; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
type ProcessSpec = NonNullable<Environment['processes']>[string];
type ServiceSpec = NonNullable<NonNullable<Environment['compose']>['services']>[string];

const LOCKFILES: [string, string, string][] = [
  ['pnpm-lock.yaml', 'pnpm', 'pnpm install'],
  ['package-lock.json', 'npm', 'npm install'],
  ['yarn.lock', 'yarn', 'yarn install'],
  ['bun.lock', 'bun', 'bun install'],
  ['bun.lockb', 'bun', 'bun install'],
  ['composer.lock', 'composer', 'composer install'],
  ['uv.lock', 'uv', 'uv sync'],
  ['poetry.lock', 'poetry', 'poetry install'],
  ['Gemfile.lock', 'bundler', 'bundle install'],
  ['requirements.txt', 'pip', 'pip install -r requirements.txt'],
];

const SHARED_IMAGES = ['redis', 'valkey', 'memcached', 'mailpit', 'mailhog', 'minio', 'elasticsearch', 'opensearch', 'meilisearch', 'rabbitmq'];
const DATABASE_IMAGES: [RegExp, 'mariadb' | 'mysql' | 'postgres'][] = [
  [/(^|\/)mariadb$/, 'mariadb'],
  [/(^|\/)mysql$/, 'mysql'],
  [/(^|\/)(postgres|postgis|pgvector)$/, 'postgres'],
];
const DATABASE_NAME_VARIABLES = ['MARIADB_DATABASE', 'MYSQL_DATABASE', 'POSTGRES_DB'];
const PRODUCTION_FILE = /(^|\/)\.env\.prod|\.pem$|\.key$/;

// How a dev tool takes its port (§ 4.3).
type Tool = { env?: string; arg?: string; main?: number; page: boolean; sure: boolean };
function toolOf(script: string, pkg: PackageJson): Tool | null {
  const words = script.trim().split(/\s+/);
  while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0] ?? '')) words.shift();
  if (words[0] === 'cross-env') { words.shift(); while (words.length && /=/.test(words[0] ?? '')) words.shift(); }
  if (words[0] === 'dotenv') { const end = words.indexOf('--'); words.splice(0, end >= 0 ? end + 1 : 1); }
  if (script.includes('&&') || script.includes('concurrently') || script.includes('npm-run-all')) return null;
  const [program, sub] = words;
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const fixed = Number((script.match(/(?:--port[ =]|-p\s+)(\d{2,5})/) ?? [])[1]) || undefined;
  switch (program) {
    case 'vite':
      return { arg: '--port {port} --strictPort', main: fixed ?? (deps['@tanstack/react-start'] ? 3000 : 5173), page: true, sure: true };
    case 'react-router': case 'remix':
      return { arg: '--port {port} --strictPort', main: fixed ?? 5173, page: true, sure: sub === 'dev' || program === 'remix' };
    case 'astro':
      return { arg: '--port {port}', main: fixed ?? 4321, page: true, sure: true };
    case 'next':
      return { env: 'PORT', ...(/\s-p\s/.test(script) ? { arg: '-p {port}' } : {}), main: fixed ?? 3000, page: true, sure: true };
    case 'nuxt': case 'nuxi':
      return { env: 'PORT', arg: '--port {port}', main: fixed ?? 3000, page: true, sure: true };
    case 'node': case 'tsx': case 'nodemon': case 'ts-node': case 'ts-node-dev':
      return { env: 'PORT', page: false, sure: true };
    default:
      return null;
  }
}

function json<T>(text: string | undefined): T | null {
  if (text === undefined) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

// JSON with comments and trailing commas, as devcontainer.json allows.
function jsonc<T>(text: string | undefined): T | null {
  if (text === undefined) return null;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      out += text.slice(start, i + 1);
    } else if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (char === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else {
      out += char;
    }
  }
  return json<T>(out.replace(/,(\s*[}\]])/g, '$1'));
}

function globRegex(glob: string): RegExp {
  const body = glob.replace(/\/+$/, '').split('/').map((part) => part === '**' ? '.*' : part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('/');
  return new RegExp(`^${body}$`);
}

function processName(text: string, taken: Set<string>): string {
  let name = text.replace(/^@[^/]+\//, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 40) || 'app';
  const base = name;
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 37)}-${n}`;
  taken.add(name);
  return name;
}

function runScript(manager: string, script: string, pkg?: string): string {
  if (!pkg) return manager === 'npm' ? `npm run ${script}` : `${manager} run ${script}`;
  if (manager === 'pnpm') return `pnpm --filter ${pkg} run ${script}`;
  if (manager === 'yarn') return `yarn workspace ${pkg} run ${script}`;
  if (manager === 'bun') return `bun --filter ${pkg} run ${script}`;
  return `npm run ${script} -w ${pkg}`;
}

function execTool(manager: string, tool: string): string {
  return { pnpm: `pnpm exec ${tool}`, yarn: `yarn ${tool}`, bun: `bunx ${tool}`, npm: `npx ${tool}` }[manager] ?? `npx ${tool}`;
}

function variableOf(value: unknown): string | null {
  const match = String(value ?? '').match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)(?:[:?-][^}]*)?\}$|^\$([A-Za-z_][A-Za-z0-9_]*)$/);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

function environmentOf(service: ComposeService): Record<string, string> {
  const env: Record<string, string> = {};
  if (Array.isArray(service.environment)) {
    for (const line of service.environment) {
      const at = line.indexOf('=');
      if (at > 0) env[line.slice(0, at)] = line.slice(at + 1);
    }
  } else {
    for (const [key, value] of Object.entries(service.environment ?? {})) env[key] = value === null ? '' : String(value);
  }
  return env;
}

type Mount = { kind: 'bind' | 'volume'; source: string; target: string };
function mountsOf(service: ComposeService, root: string): Mount[] {
  return (service.volumes ?? []).flatMap((volume): Mount[] => {
    if (typeof volume === 'string') {
      const [source = '', target = ''] = volume.split(':');
      if (!target) return [];
      return [{ kind: /^[./~]/.test(source) ? 'bind' : 'volume', source, target }];
    }
    if (!volume.target || !volume.source) return [];
    let source = volume.source;
    if (root && (source === root || source.startsWith(`${root}/`))) source = `.${source.slice(root.length)}`;
    return [{ kind: volume.type === 'bind' ? 'bind' : 'volume', source, target: volume.target }];
  });
}

function insideRepo(mount: Mount): boolean {
  return mount.kind === 'bind' && (mount.source === '.' || mount.source.startsWith('./') || !mount.source.startsWith('/') && !mount.source.startsWith('~'));
}

function imageName(image: string | undefined): string {
  return (image ?? '').replace(/@.*$/, '').replace(/:[^/:]*$/, '').replace(/^docker\.io\//, '').replace(/^library\//, '');
}

export function detect(probe: Probe): Draft {
  const notes: Record<string, Note> = {};
  const unknowns: string[] = [];
  const blockers: string[] = [];
  const note = (path: string, source: string, confidence: Confidence) => { notes[path] = { source, confidence }; };
  const files = new Set(probe.files);
  const environment: Environment = { version: 1 };
  const root = probe.root ?? '';

  const lock = LOCKFILES.find(([file]) => files.has(file));
  const rootPackage = json<PackageJson>(probe.manifests['package.json']);
  const manager = lock && ['pnpm', 'npm', 'yarn', 'bun'].includes(lock[1]) ? lock[1] : rootPackage ? 'npm' : '';
  const install = lock ? { manager: lock[1], command: lock[2] } : rootPackage ? { manager: 'npm', command: 'npm install' } : null;
  if (install) note('install', lock ? lock[0] : 'package.json', lock ? 'sure' : 'inferred');

  const processes: Record<string, ProcessSpec> = {};
  const taken = new Set<string>();
  const addProcess = (label: string, spec: ProcessSpec, source: string, tool: Tool | null, sure: boolean) => {
    const name = processName(label, taken);
    processes[name] = spec;
    note(`processes.${name}`, source, sure ? 'sure' : 'inferred');
    if (tool && tool.main === undefined && spec.port) {
      note(`processes.${name}.port.main`, source, 'unknown');
      unknowns.push(`processes.${name}.port.main: the port the main checkout's ${name} listens on`);
    }
    if (!tool) {
      note(`processes.${name}.port`, source, 'unknown');
      unknowns.push(`processes.${name}.port: how ${name} takes its port`);
    }
    return name;
  };
  const nodeProcess = (label: string, script: string, pkg: PackageJson, dir: string, command: string, source: string) => {
    const tool = toolOf(script, pkg);
    const spec: ProcessSpec = { command };
    if (tool) {
      const envPort = Object.values(probe.envPorts?.[dir ? `${dir}/.env` : '.env'] ?? {})[0];
      const main = tool.main ?? envPort;
      spec.port = { ...(tool.env ? { env: tool.env } : {}), ...(tool.arg ? { arg: tool.arg } : {}), ...(main ? { main } : {}) };
      if (tool.page) spec.url_path = '/';
      addProcess(label, spec, source, { ...tool, main }, tool.sure);
    } else {
      addProcess(label, spec, source, null, false);
    }
  };

  // Workspaces: one process per package with a dev script, launched the way the manager launches it (§ 5.2).
  const workspaceGlobs = [
    ...(Array.isArray(rootPackage?.workspaces) ? rootPackage.workspaces : rootPackage?.workspaces?.packages ?? []),
    ...((parse(probe.manifests['pnpm-workspace.yaml'] ?? '') as { packages?: string[] } | null)?.packages ?? []),
  ].filter((glob) => !glob.startsWith('!'));
  const workspaceDirs = workspaceGlobs.length
    ? probe.files.filter((file) => file.endsWith('/package.json')).map((file) => file.slice(0, -'/package.json'.length))
      .filter((dir) => workspaceGlobs.some((glob) => globRegex(glob).test(dir))).sort()
    : [];
  const workspaceSource = probe.manifests['pnpm-workspace.yaml'] !== undefined ? 'pnpm-workspace.yaml' : 'package.json workspaces';
  for (const dir of workspaceDirs) {
    const pkg = json<PackageJson>(probe.manifests[`${dir}/package.json`]);
    const script = pkg?.scripts?.dev;
    if (!pkg || !script || !pkg.name) continue;
    nodeProcess(dir.split('/').pop() ?? dir, script, pkg, dir, runScript(manager || 'npm', 'dev', pkg.name), `${dir}/package.json`);
  }
  const workspaceProcesses = Object.keys(processes).length;
  if (workspaceDirs.length && workspaceProcesses) note('processes', workspaceSource, 'sure');
  const turbo = json<{ tasks?: Record<string, { dependsOn?: string[] }>; pipeline?: Record<string, { dependsOn?: string[] }> }>(probe.manifests['turbo.json']);
  const turboDev = turbo?.tasks?.dev ?? turbo?.pipeline?.dev;
  if (Object.keys(processes).length && turboDev?.dependsOn?.includes('^build')) {
    environment.setup = `${execTool(manager || 'npm', 'turbo')} run build`;
    note('setup', 'turbo.json', 'inferred');
  }

  const python = files.has('uv.lock') ? 'uv run python' : files.has('poetry.lock') ? 'poetry run python' : 'python';
  if (files.has('artisan')) {
    addProcess('app', { command: 'php artisan serve --host=127.0.0.1 --port={port}', port: { env: 'SERVER_PORT', main: 8000 }, url_path: '/' }, 'artisan', { page: true, sure: true, main: 8000 }, true);
  } else if (files.has('manage.py')) {
    addProcess('app', { command: `${python} manage.py runserver 127.0.0.1:{port}`, port: { main: 8000 }, url_path: '/' }, 'manage.py', { page: true, sure: true, main: 8000 }, true);
  } else if (files.has('bin/rails')) {
    addProcess('app', { command: 'bin/rails server -b 127.0.0.1 -p {port}', port: { env: 'PORT', main: 3000 }, url_path: '/' }, 'bin/rails', { page: true, sure: true, main: 3000 }, true);
  }
  // A single app: its dev script, else start or serve.
  const framework = Object.keys(processes).length > 0;
  if (!workspaceProcesses && rootPackage?.scripts) {
    const script = ['dev', 'start', 'serve'].find((key) => rootPackage.scripts?.[key]);
    const label = framework ? (rootPackage.scripts[script ?? '']?.trim().split(/\s+/)[0] ?? 'assets') : 'web';
    if (script) nodeProcess(label, rootPackage.scripts[script] ?? '', rootPackage, '', runScript(manager || 'npm', script), 'package.json');
  }
  if (!Object.keys(processes).length && probe.manifests['Procfile.dev'] !== undefined) {
    for (const line of probe.manifests['Procfile.dev'].split('\n')) {
      const match = line.match(/^([A-Za-z0-9_-]+):\s*(.+)$/);
      if (match?.[1] && match[2]) addProcess(match[1], { command: match[2].trim() }, 'Procfile.dev', null, false);
    }
  }
  if (!Object.keys(processes).length && probe.manifests.Makefile !== undefined) {
    const target = ['dev', 'run', 'up'].find((name) => new RegExp(`^${name}:`, 'm').test(probe.manifests.Makefile ?? ''));
    if (target) addProcess(target, { command: `make ${target}` }, 'Makefile', null, false);
  }

  // devcontainer.json (§ 4.2, first): the app's service, its ports, its setup.
  const devcontainerPath = ['.devcontainer/devcontainer.json', '.devcontainer.json'].find((file) => probe.manifests[file] !== undefined);
  const devcontainer = devcontainerPath ? jsonc<{ service?: string; forwardPorts?: (number | string)[]; postCreateCommand?: unknown; dockerComposeFile?: string | string[] }>(probe.manifests[devcontainerPath]) : null;
  if (devcontainer && typeof devcontainer.postCreateCommand === 'string' && !environment.setup) {
    environment.setup = devcontainer.postCreateCommand;
    note('setup', devcontainerPath ?? '', 'inferred');
  }

  // The compose: every service classified (§ 6.1), WordPress by its rule (§ 6.5).
  let compose = probe.compose ?? null;
  if (!compose && probe.composeSource === 'yaml') {
    const merged: Compose = { services: {} };
    for (const file of probe.composeFiles ?? []) {
      const parsed = parse(probe.manifests[file] ?? '') as Compose | null;
      for (const [name, service] of Object.entries(parsed?.services ?? {})) merged.services![name] = { ...merged.services![name], ...service };
    }
    compose = merged;
  }
  const composeSource = probe.composeSource === 'docker' ? 'docker compose config' : 'compose (read without Docker)';
  const composeConfidence: Confidence = probe.composeSource === 'docker' ? 'sure' : 'inferred';
  const services = compose?.services ?? {};
  if (Object.keys(services).length) {
    const specs: Record<string, ServiceSpec> = {};
    const dbs: Record<string, 'mariadb' | 'mysql' | 'postgres'> = {};
    for (const [name, service] of Object.entries(services)) {
      const engine = DATABASE_IMAGES.find(([pattern]) => pattern.test(imageName(service.image)))?.[1];
      if (engine) dbs[name] = engine;
    }
    const wordpress = Object.entries(services).find(([name, service]) => (/(^|\/)wordpress$/.test(imageName(service.image)) || name === 'wordpress') && environmentOf(service).WORDPRESS_DB_NAME !== undefined);
    const wordpressDb = wordpress ? (Object.keys(dbs).find((name) => name === 'db') ?? Object.keys(dbs)[0]) : undefined;
    for (const [name, service] of Object.entries(services)) {
      const image = imageName(service.image);
      const env = environmentOf(service);
      const mounts = mountsOf(service, root);
      const at = `compose.services.${name}`;
      if (service.container_name) blockers.push(`${name}: container_name ${service.container_name} is fixed, so two worktrees cannot both run it`);
      if (dbs[name]) {
        const engine = dbs[name];
        let databaseName = '';
        let databaseEnv: string[] = [];
        const ownVariable = DATABASE_NAME_VARIABLES.find((key) => env[key] !== undefined);
        const fromWordpress = wordpress && name === wordpressDb ? variableOf(environmentOf(wordpress[1]).WORDPRESS_DB_NAME) : null;
        const variable = fromWordpress ?? (ownVariable ? variableOf(env[ownVariable]) : null);
        if (variable) {
          databaseName = `{env:${variable}}`;
          databaseEnv = [variable];
        } else if (ownVariable && env[ownVariable]) {
          databaseName = env[ownVariable] ?? '';
        }
        if (databaseName) {
          specs[name] = { mode: 'data-copy', database: { engine, name: databaseName, ...(databaseEnv.length ? { env: databaseEnv } : {}) } };
          note(at, composeSource, composeConfidence);
          if (!databaseEnv.length) {
            note(`${at}.database.env`, composeSource, 'unknown');
            unknowns.push(`${at}.database.env: the variables of the copied .env files that carry the database name`);
          }
        } else {
          specs[name] = { mode: 'shared' };
          note(at, composeSource, 'unknown');
          unknowns.push(`${at}: the name of the database a worktree copies (no ${DATABASE_NAME_VARIABLES.join(', ')})`);
        }
      } else if (wordpress && name === wordpress[0] && wordpressDb) {
        const htmlVolume = mounts.find((mount) => mount.kind === 'volume' && mount.target === '/var/www/html');
        specs[name] = {
          mode: 'per-worktree',
          ...(htmlVolume ? { volumes: { [htmlVolume.source]: 'shared' as const } } : {}),
          env: {
            WORDPRESS_DB_NAME: `{db:${wordpressDb}}`,
            WP_HOME: `{url:${name}}`,
            WP_SITEURL: `{url:${name}}`,
            WORDPRESS_CONFIG_EXTRA: "defined('WP_REDIS_PREFIX') || define('WP_REDIS_PREFIX', '{slug}:');",
          },
        };
        note(at, 'the WordPress rule', 'sure');
      } else if (devcontainer?.service === name) {
        specs[name] = { mode: 'per-worktree' };
        note(at, devcontainerPath ?? 'devcontainer.json', 'sure');
      } else if (SHARED_IMAGES.some((known) => image === known || image.endsWith(`/${known}`))) {
        specs[name] = { mode: 'shared' };
        note(at, composeSource, composeConfidence);
      } else if (mounts.some(insideRepo)) {
        specs[name] = { mode: 'per-worktree' };
        note(at, `${composeSource}: mounts the repository`, composeConfidence);
      } else if (service.build !== undefined) {
        specs[name] = { mode: 'per-worktree' };
        note(at, `${composeSource}: built locally`, 'inferred');
      } else {
        specs[name] = { mode: 'shared' };
        note(at, composeSource, 'inferred');
      }
      const spec = specs[name];
      if (spec?.mode === 'per-worktree' && !spec.volumes) {
        const named = mounts.filter((mount) => mount.kind === 'volume');
        if (named.length) spec.volumes = Object.fromEntries(named.map((mount) => [mount.source, 'own' as const]));
      }
    }
    const perWorktree = Object.keys(specs).filter((name) => specs[name]?.mode === 'per-worktree');
    for (const [name, spec] of Object.entries(specs)) {
      if (spec.mode === 'per-worktree') continue;
      for (const [key, value] of Object.entries(environmentOf(services[name] ?? {}))) {
        const called = perWorktree.find((target) => new RegExp(`(^|[^A-Za-z0-9_-])${target}([^A-Za-z0-9_-]|$)`).test(value));
        if (called) blockers.push(`${name}: ${key} calls ${called} by its name, which every worktree's ${called} answers too`);
      }
    }
    environment.compose = { services: specs };
    const defaults = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'];
    const used = probe.composeFiles ?? [];
    if (used.length && !(used.length <= 2 && defaults.includes(used[0] ?? '') && (used.length === 1 || /override\.ya?ml$/.test(used[1] ?? '')))) {
      environment.compose = { files: used, services: specs };
      note('compose.files', 'compose files', 'sure');
    }
    if (wordpress && wordpressDb) {
      for (const spec of Object.values(processes)) {
        spec.env = { ...spec.env, WP_INTERNAL_URL: `{url:${wordpress[0]}}`, WORDPRESS_INTERNAL_URL: `{url:${wordpress[0]}}` };
      }
    }
  }

  if (Object.keys(processes).length) environment.processes = processes;

  const copy = (probe.envFiles ?? []).filter((file) => !PRODUCTION_FILE.test(file)).sort();
  if (copy.length) {
    environment.copy = copy;
    note('copy', 'untracked .env files of the main checkout', 'sure');
  }
  if (rootPackage?.scripts?.test && !/no test specified/.test(rootPackage.scripts.test)) {
    environment.test = runScript(manager || 'npm', 'test');
    note('test', 'package.json', 'inferred');
  }
  const bins = [
    ...(files.has('artisan') || files.has('composer.json') ? ['php'] : []),
    ...(files.has('composer.json') ? ['composer'] : []),
    ...(files.has('manage.py') && !files.has('uv.lock') && !files.has('poetry.lock') ? ['python'] : []),
    ...(files.has('uv.lock') ? ['uv'] : []),
    ...(files.has('poetry.lock') ? ['poetry'] : []),
    ...(files.has('Gemfile') ? ['ruby', 'bundle'] : []),
    ...(manager && manager !== 'npm' ? [manager] : []),
  ];
  if (bins.length) {
    environment.system = { bins };
    note('system.bins', 'lockfiles and scripts', 'sure');
  }
  const missingVariables = [...new Set((probe.composeWarnings ?? []).flatMap((line) => [...line.matchAll(/The \\?"([A-Za-z_][A-Za-z0-9_]*)\\?" variable is not set/g)].map((match) => match[1] ?? '')))].filter(Boolean);
  const result = validateEnvironment(environment);
  return { environment, notes, install, unknowns, missingVariables, blockers, valid: result.ok, errors: result.ok ? [] : result.errors };
}

// What a project's arrival keeps of the draft (#1388): the project's settings it fills, outside the repository, for the user
// to review in the Projects view. The main process's command and page (one run from a subfolder is left to a .omac.yml),
// the compose stack, and the setup, test and precheck commands.
export function detectedSettings(environment: Environment): Record<string, string> {
  const settings: Record<string, string> = {};
  const main = mainProcess(environment);
  if (main && !main[1].cwd) settings.PROJECT_DEV = main[1].command;
  if (main?.[1].url_path) settings.PROJECT_URL_PATH = main[1].url_path;
  if (environment.compose) settings.PROJECT_DOCKER = '1';
  if (environment.setup) settings.PROJECT_WORKTREE_SETUP = environment.setup;
  if (environment.test) settings.PROJECT_TEST = environment.test;
  if (environment.precheck) settings.PROJECT_PRECHECK = environment.precheck;
  return settings;
}

if (runAsCommand(import.meta)) {
  const probe = JSON.parse(fs.readFileSync(0, 'utf8')) as Probe;
  const draft = detect(probe);
  const mode = process.argv[2];
  process.stdout.write(mode === '--yaml' ? environmentYaml(draft.environment) : mode === '--settings' ? `${JSON.stringify(detectedSettings(draft.environment))}\n` : `${JSON.stringify(draft, null, 2)}\n`);
}
