// omac — whether a real start of a project may write in data others use (#2059, docs/ENVIRONMENTS.md § 10.2): its setup command
// (migrations, a seed) runs in each trial, and must not reach a shared or remote database without the user asking. Pure:
// what it reads is the environment's description, the compose, the .env files and the scripts of package.json. It says the
// kind and a name (a service, a variable), never a value. In doubt it says so, and the trial waits to be asked.
//
//   node packages/code/core/sharedData.ts ROOT DOCKER ENV_FILE SETUP < FILES    FILES: `tracked|untracked<TAB>PATH`, its .env files;
//                                                                   prints KIND<TAB>NAME, nothing when it is safe

import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { parse } from 'yaml';
import { runAsCommand } from '@omac/base/main.ts';
import { parseEnvironment, type Environment } from './environment.ts';
import { rewriteEnv } from './envstack.ts';

// service: a compose service every checkout uses; remote: a database out of the machine; local: one of the machine that is no
// copy; unsure: a sign of a database omac cannot place.
export type SharedKind = 'service' | 'remote' | 'local' | 'unsure';
export type Shared = { kind: SharedKind; name: string };
export type DataInput = {
  setup: string;
  environment: Environment | null;
  services: Record<string, { image?: string; volumes?: unknown[] }>;
  files: { tracked: boolean; values: Record<string, string> }[];
  scripts: Record<string, string>;
};

const DATABASE_IMAGE = /postgres|postgis|pgvector|timescale|mysql|mariadb|percona|mongo|mssql|sqlserver|cockroach|clickhouse|cassandra|scylla|neo4j|couch|influx|oracle|surreal|dynamodb|supabase|firebird|db2/i;
const DATABASE_NAME = /(^|[-_])(db|database|postgres|mysql|mariadb|mongo)([-_0-9]|$)/i;
// What a setup does not migrate: caches, mail catchers, consoles and proxies.
const HARMLESS_IMAGE = /redis|valkey|memcached|mailpit|mailhog|maildev|adminer|phpmyadmin|pgadmin|nginx|traefik|caddy/i;
const DATABASE_URL = /^(?:jdbc:)?(postgres(?:ql)?|mysql2?|mariadb|mongodb(?:\+srv)?|sqlserver|mssql|cockroachdb|libsql|prisma(?:\+postgres)?|oracle|clickhouse|neo4j(?:\+s{1,2}c?)?|bolt)(?:\+[a-z0-9]+)?:\/\//i;
const HOST_VARIABLE = /(^|_)(DB|DATABASE|PG|POSTGRES|POSTGRESQL|MYSQL|MARIADB|MONGO|MONGODB|MSSQL)_?(HOST|HOSTNAME|SERVER|ADDR|ADDRESS)$/i;
const URL_VARIABLE = /(^|_)(DB|DATABASE|PG|POSTGRES|POSTGRESQL|MYSQL|MARIADB|MONGO|MONGODB|MSSQL)_?(URL|URI|DSN|CONNECTION_STRING)$/i;
const HOSTED = /SUPABASE|TURSO|FIREBASE|FIRESTORE|PLANETSCALE|NEON_|CONVEX|DYNAMO|COSMOS/i;
const MIGRATES = /migrat|\bseed|prisma|drizzle|typeorm|sequelize|knex|artisan|manage\.py|alembic|\brails\b|\brake\b|flyway|liquibase|supabase|\bdb[:_-]|database/i;
const FILE_URL = /^(file|sqlite3?):/i;
const LOCAL = /^(localhost|127(\.\d+){3}|\[?::1\]?|0\.0\.0\.0|host\.docker\.internal)$/i;

function hostOf(url: string): string {
  const authority = url.slice(url.indexOf('://') + 3).split(/[/?#;]/)[0];
  const host = authority.slice(authority.lastIndexOf('@') + 1);
  return host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(/[:,]/)[0];
}

// The setup and the package.json scripts it runs, those they run too.
function commandText(setup: string, scripts: Record<string, string>): string {
  const seen = new Set<string>();
  let text = setup;
  for (let from = setup, depth = 0; depth < 5 && from; depth++) {
    const next = Object.keys(scripts).filter((name) => !seen.has(name) && from.split(/[\s"'&|;()]+/).includes(name));
    for (const name of next) seen.add(name);
    from = next.map((name) => `${name} ${scripts[name]}`).join(' ');
    text += ` ${from}`;
  }
  return text;
}

export function sharedData({ setup, environment, services, files, scripts }: DataInput): Shared | null {
  if (!setup.trim()) return null;
  const found: Shared[] = [];
  const say = (kind: SharedKind, name: string) => void found.push({ kind, name });
  const specs = environment?.compose?.services ?? {};
  const values = Object.assign({}, ...files.map((file) => file.values)) as Record<string, string>;
  // The databases copied for the trial, by the variables its .env has rewritten to the copy (envstack.ts).
  const copied: [string, string, string][] = Object.values(specs).filter((spec) => spec.mode === 'data-copy' && spec.database).flatMap((spec) => {
    const name = spec.database!.name.replace(/\{env:([^}]+)\}/g, (_, variable: string) => values[variable] ?? '');
    return name ? (spec.database!.env ?? []).map((variable): [string, string, string] => [variable, name, `${name}_copy`]) : [];
  });
  const isCopied = (tracked: boolean, name: string, value: string) => !tracked && rewriteEnv(`${name}=${value}`, { ports: [], databases: copied }) !== `${name}=${value}`;
  let own = files.some((file) => Object.entries(file.values).some(([name, value]) => isCopied(file.tracked, name, value)));

  for (const [name, service] of Object.entries(services)) {
    const spec = specs[name];
    const image = service.image ?? '';
    const database = DATABASE_IMAGE.test(image) || (!image && DATABASE_NAME.test(name));
    const shares = !spec || spec.mode === 'shared' || (spec.mode === 'per-worktree' && Object.values(spec.volumes ?? {}).includes('shared'));
    if (database && shares) say('service', name);
    else if (database && spec?.mode === 'data-copy' && !own) say('service', name);
    else if (database) own = true;
    else if (shares && !HARMLESS_IMAGE.test(image) && image && (service.volumes ?? []).length) say('unsure', name);
  }
  // A shared database the description names without its compose being read.
  for (const [name, spec] of Object.entries(specs)) if (!services[name] && spec.mode !== 'per-worktree' && (spec.database || DATABASE_NAME.test(name)) && !own) say('service', name);

  for (const { tracked, values: read } of files) for (const [name, value] of Object.entries(read)) {
    if (!value) continue;
    const place = (host: string) => {
      if (!host || host.includes('$')) return say('unsure', name);
      if (LOCAL.test(host)) return DATABASE_URL.test(value) ? void (isCopied(tracked, name, value) || say('local', name)) : void (own || say('local', name));
      if (!(host in services) && !(host in specs)) say('remote', name);
      else if (DATABASE_URL.test(value) && specs[host]?.mode === 'data-copy' && !isCopied(tracked, name, value)) say('service', host);
    };
    if (DATABASE_URL.test(value)) place(hostOf(value));
    else if (HOST_VARIABLE.test(name)) value.startsWith('/') ? own || say('local', name) : place(value.split(':')[0]);
    else if (HOSTED.test(name) && /(URL|HOST|ENDPOINT|PROJECT_ID|DEPLOYMENT)$/i.test(name)) /^https?:\/\//.test(value) && LOCAL.test(hostOf(value)) ? say('local', name) : say('remote', name);
    else if (URL_VARIABLE.test(name)) {
      const file = FILE_URL.test(value) ? value.replace(/^[a-z0-9]+:(\/\/)?/i, '').replace(/^\/(?=\.)/, '') : '';
      if (file && !file.startsWith('/')) own = true;
      else say('unsure', name);
    }
  }
  if (!found.length && !own && MIGRATES.test(commandText(setup, scripts))) say('unsure', '');
  const order: SharedKind[] = ['remote', 'service', 'local', 'unsure'];
  return found.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))[0] ?? null;
}

if (runAsCommand(import.meta)) {
  const [root, docker, envFile, setup] = process.argv.slice(2);
  const read = (file: string) => {
    try {
      return fs.readFileSync(file, 'utf-8');
    } catch {
      return '';
    }
  };
  const parsed = envFile ? parseEnvironment(read(envFile)) : null;
  const environment = parsed?.ok ? parsed.environment : null;
  const services: DataInput['services'] = {};
  let unread = false;
  if (docker === '1') {
    const named = environment?.compose?.files ?? ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml', 'docker-compose.dev.yml', 'docker-compose.override.yml', 'compose.override.yml'];
    for (const file of named) {
      const text = read(path.join(root, file));
      if (!text) continue;
      try {
        const compose = parse(text) as { services?: Record<string, { image?: string; volumes?: unknown[] } | null>; include?: unknown } | null;
        for (const [name, service] of Object.entries(compose?.services ?? {})) services[name] = { ...services[name], ...(service ?? {}) };
        if (compose?.include) unread = true;
      } catch {
        unread = true;
      }
    }
    if (!Object.keys(services).length) unread = true;
  }
  const files = fs.readFileSync(0, 'utf-8').split('\n').filter(Boolean).map((line) => line.split('\t'))
    .map(([kind, file]) => ({ tracked: kind === 'tracked', values: parseEnv(read(path.join(root, file))) as Record<string, string> }));
  let scripts: Record<string, string> = {};
  try {
    scripts = (JSON.parse(read(path.join(root, 'package.json')) || '{}') as { scripts?: Record<string, string> }).scripts ?? {};
  } catch {}
  const shared = sharedData({ setup: setup ?? '', environment, services, files, scripts }) ?? (unread && setup?.trim() ? { kind: 'unsure' as const, name: '' } : null);
  if (shared) process.stdout.write(`${shared.kind}\t${shared.name}\n`);
}
