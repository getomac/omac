import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { detect, type Probe } from './detect.ts';
import { parseEnvironment, type Environment } from './environment.ts';
import { clones, override, refusals, rewriteEnv, rewriteTable, type ComposeConfig, type StackInput } from './envstack.ts';

const WORDPRESS_COMPOSE: ComposeConfig = {
  name: 'acme',
  services: {
    db: { ports: [{ target: 3306, published: '3306' }], volumes: [{ type: 'volume', source: 'db_data', target: '/var/lib/mysql' }] },
    redis: {},
    wordpress: {
      ports: [{ target: 80, published: '8080' }],
      volumes: [{ type: 'volume', source: 'wordpress_data', target: '/var/www/html' }, { type: 'bind', source: '/m/acme-524/wp-content/themes/acme', target: '/var/www/html/wp-content/themes/acme' }],
    },
  },
  volumes: { wordpress_data: { name: 'acme_wordpress_data' }, db_data: { name: 'acme_db_data' } },
  networks: { default: { name: 'acme_default' } },
};

function wordpressEnvironment(): Environment {
  const probe = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'detect', 'turbo-wordpress.probe.json'), 'utf8')) as Probe;
  const environment = detect(probe).environment;
  environment.compose!.services!.wordpress = { ...environment.compose!.services!.wordpress!, volumes: { wordpress_data: 'shared' } };
  return environment;
}

const input = (over: Partial<StackInput> = {}): StackInput => ({
  compose: WORDPRESS_COMPOSE, stack: 'acme', project: 'acme-524', slug: '524', worktree: '/m/acme-524', root: '/m/acme',
  ports: { 'wordpress.80': 18001 }, dotenv: { WORDPRESS_DB_NAME: 'acme' }, memory: '768m', ...over,
});

const WORDPRESS_OVERRIDE = `services:
  wordpress:
    depends_on: !reset {}
    ports: !override
      - "127.0.0.1:18001:80"
    restart: "no"
    mem_limit: '768m'
    environment:
      WORDPRESS_DB_NAME: 'acme_524'
      WP_HOME: 'http://127.0.0.1:18001'
      WP_SITEURL: 'http://127.0.0.1:18001'
      WORDPRESS_CONFIG_EXTRA: 'defined(''WP_REDIS_PREFIX'') || define(''WP_REDIS_PREFIX'', ''acme-524:'');'
networks:
  default:
    name: 'acme_default'
    external: true
volumes:
  wordpress_data:
    name: 'acme_wordpress_data'
    external: true
`;

test('the WordPress rule gives the override a worktree WordPress needs, labelled', () => {
  const generic = parse(override(wordpressEnvironment(), input()), { customTags: [{ tag: '!reset', collection: 'map', resolve: (v: unknown) => v }, { tag: '!override', collection: 'seq', resolve: (v: unknown) => v }] });
  const legacy = parse(WORDPRESS_OVERRIDE, { customTags: [{ tag: '!reset', collection: 'map', resolve: (v: unknown) => v }, { tag: '!override', collection: 'seq', resolve: (v: unknown) => v }] });
  const { labels, ...wordpress } = generic.services.wordpress;
  assert.deepEqual(labels, { 'omac.worktree': '/m/acme-524' });
  assert.equal(wordpress.environment.WORDPRESS_CONFIG_EXTRA, "defined('WP_REDIS_PREFIX') || define('WP_REDIS_PREFIX', '524:');");
  wordpress.environment.WORDPRESS_CONFIG_EXTRA = legacy.services.wordpress.environment.WORDPRESS_CONFIG_EXTRA;
  wordpress.environment.WP_HOME = legacy.services.wordpress.environment.WP_HOME;
  assert.deepEqual({ ...generic, services: { wordpress } }, legacy);
  assert.match(override(wordpressEnvironment(), input()), /depends_on: !reset \{\}\n {4}restart: "no"\n {4}ports: !override\n {6}- 127\.0\.0\.1:18001:80/);
});

const API = `version: 1
processes:
  api:
    command: pnpm run dev
    port: { env: PORT, main: 4000 }
compose:
  services:
    postgres:
      mode: data-copy
      database: { engine: postgres, name: app, env: [DATABASE_URL] }
    redis: { mode: shared }
    worker:
      mode: per-worktree
      env: { DATABASE_URL: "postgres://app@postgres/{db:postgres}", API: "{url:api}", QUEUE: "jobs-{slug}" }
      volumes: { cache: own }
      cpus: 0.5
`;

test('a compose API + Postgres + Redis: only the per-worktree worker starts again, on the shared network, its database copied', () => {
  const result = parseEnvironment(API);
  assert.ok(result.ok);
  const compose: ComposeConfig = { name: 'shop', services: { postgres: {}, redis: {}, worker: { volumes: [{ type: 'volume', source: 'cache', target: '/cache' }, { type: 'bind', source: '/m/shop-7/src', target: '/app/src' }], networks: { default: null, jobs: null } } } };
  const stack = input({ compose, stack: 'shop', project: 'shop-7', slug: '7-queue', worktree: '/m/shop-7', root: '/m/shop', ports: {}, dotenv: {}, memory: undefined, processPorts: { api: 18020 } });
  assert.deepEqual(refusals(result.environment, stack), []);
  assert.deepEqual(parse(override(result.environment, stack).replace(/!reset |!override /g, '')), {
    services: {
      worker: {
        depends_on: {}, restart: 'no', ports: [],
        environment: { DATABASE_URL: 'postgres://app@postgres/app_7_queue', API: 'http://127.0.0.1:18020', QUEUE: 'jobs-7-queue' },
        cpus: 0.5, labels: { 'omac.worktree': '/m/shop-7' },
      },
    },
    networks: { default: { name: 'shop_default', external: true }, jobs: { name: 'shop_jobs', external: true } },
  });
  assert.deepEqual(clones(result.environment, stack), [{ service: 'postgres', engine: 'postgres', source: 'app', target: 'app_7_queue' }]);
});

test('a per-worktree service that could reach past the worktree is refused', () => {
  const result = parseEnvironment('version: 1\ncompose:\n  services:\n    app: { mode: per-worktree }\n    ghost: { mode: per-worktree }\n');
  assert.ok(result.ok);
  const compose: ComposeConfig = { services: { app: { privileged: true, network_mode: 'host', pid: 'host', volumes: [{ type: 'bind', source: '/var/run/docker.sock', target: '/var/run/docker.sock' }, { type: 'bind', source: '/etc', target: '/host-etc' }, { type: 'bind', source: '/m/acme-524/src', target: '/src' }] } } };
  assert.deepEqual(refusals(result.environment, input({ compose })), [
    'app: privileged', 'app: network_mode host', 'app: pid host', 'app: mounts the Docker socket',
    'app: mounts /etc, outside the worktree and the main checkout', 'ghost: no such service in the compose',
  ]);
});

test('a copied .env follows the worktree ports and databases; the rest, and the main .env, stay as they are', () => {
  const main = 'WP_HOME=http://localhost:8080\nWP_INTERNAL_URL=http://127.0.0.1:8080/\nOTHER=http://localhost:80800\nWORDPRESS_DB_NAME=acme\nDATABASE_URL="mysql://u:p@127.0.0.1:3306/acme?ssl=0"\nDB_HOST=db\nNOT_DB=acme\n';
  const environment = wordpressEnvironment();
  environment.compose!.services!.db!.database!.env = ['WORDPRESS_DB_NAME', 'DATABASE_URL'];
  const table = rewriteTable(environment, { ...input(), mainPorts: { 'wordpress.80': 8080 } });
  assert.deepEqual(table, { ports: [[8080, 18001]], databases: [['WORDPRESS_DB_NAME', 'acme', 'acme_524'], ['DATABASE_URL', 'acme', 'acme_524']] });
  assert.equal(rewriteEnv(main, table),
    'WP_HOME=http://localhost:18001\nWP_INTERNAL_URL=http://127.0.0.1:18001/\nOTHER=http://localhost:80800\nWORDPRESS_DB_NAME=acme_524\nDATABASE_URL="mysql://u:p@127.0.0.1:3306/acme_524?ssl=0"\nDB_HOST=db\nNOT_DB=acme\n');
  assert.equal(rewriteEnv(rewriteEnv(main, table), table), rewriteEnv(main, table));
});
