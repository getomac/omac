import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandProblem, legacyEnvironment, parseEnvironment, processPlan, projectTsv } from './environment.ts';

const DEMO = `version: 1
base: main
processes:
  webapp:
    command: pnpm --filter @shop/webapp run dev
    port: { env: PORT, arg: "--port {port} --strictPort", main: 3000 }
    url_path: /
    env: { WP_INTERNAL_URL: "{url:wordpress}", WORDPRESS_INTERNAL_URL: "{url:wordpress}" }
  astro:
    command: pnpm --filter @shop/webapp-astro run dev
    port: { env: PORT, arg: "--port {port}", main: 3001 }
    url_path: /
    env: { WP_INTERNAL_URL: "{url:wordpress}" }
compose:
  files: [docker-compose.dev.yml]
  services:
    db:
      mode: data-copy
      database: { engine: mariadb, name: "{env:WORDPRESS_DB_NAME}", env: [WORDPRESS_DB_NAME] }
    redis: { mode: shared }
    wordpress:
      mode: per-worktree
      volumes: { wp_data: shared }
      env:
        WORDPRESS_DB_NAME: "{db:db}"
        WP_HOME: "{url:wordpress}"
        WORDPRESS_CONFIG_EXTRA: "define('WP_REDIS_PREFIX', '{slug}:');"
      memory: 768m
copy: [".env", "apps/*/.env"]
setup: pnpm --filter "./packages/*" run build
system: { images_login: [ghcr.io] }
`;

const LARAVEL = `version: 1
processes:
  app:
    command: php artisan serve --host=127.0.0.1 --port={port}
    port: { env: SERVER_PORT, main: 8000 }
    url_path: /
  vite:
    command: npm run dev
    port: { arg: "--port {port} --strictPort", main: 5173 }
compose:
  services:
    mysql:
      mode: data-copy
      database: { engine: mysql, name: "{env:DB_DATABASE}", env: [DB_DATABASE] }
    redis: { mode: shared }
copy: [".env"]
setup: composer install && php artisan key:generate --force
system: { bins: [php, composer] }
`;

function errors(text: string): string[] {
  const result = parseEnvironment(text);
  return result.ok ? [] : result.errors;
}

test('the examples of docs/ENVIRONMENTS.md § 3.5 are valid', () => {
  assert.deepEqual(errors(DEMO), []);
  assert.deepEqual(errors(LARAVEL), []);
  assert.deepEqual(errors('version: 1\nprocesses:\n  web:\n    command: npm run dev\n    port: { env: PORT, arg: "--port {port}", main: 4321 }\n    url_path: /\n'), []);
});

test('the demo monorepo projects to what project_load reads, then its processes and services', () => {
  const result = parseEnvironment(DEMO);
  assert.ok(result.ok);
  assert.equal(projectTsv(result.environment), [
    'base\tmain',
    'dev\tpnpm --filter @shop/webapp run dev',
    'url_path\t/',
    'docker\t1',
    'compose_files\tdocker-compose.dev.yml',
    'setup\tpnpm --filter "./packages/*" run build',
    'copy\t.env',
    'copy\tapps/*/.env',
    'process\twebapp\tcommand\tpnpm --filter @shop/webapp run dev',
    'process\twebapp\tport_env\tPORT',
    'process\twebapp\tport_arg\t--port {port} --strictPort',
    'process\twebapp\tport_main\t3000',
    'process\twebapp\turl_path\t/',
    'process\twebapp\tready\t/',
    'process\twebapp\tenv\tWP_INTERNAL_URL={url:wordpress}',
    'process\twebapp\tenv\tWORDPRESS_INTERNAL_URL={url:wordpress}',
    'process\tastro\tcommand\tpnpm --filter @shop/webapp-astro run dev',
    'process\tastro\tport_env\tPORT',
    'process\tastro\tport_arg\t--port {port}',
    'process\tastro\tport_main\t3001',
    'process\tastro\turl_path\t/',
    'process\tastro\tready\t/',
    'process\tastro\tenv\tWP_INTERNAL_URL={url:wordpress}',
    'service\tdb\tmode\tdata-copy',
    'service\tdb\tengine\tmariadb',
    'service\tdb\tdatabase\t{env:WORDPRESS_DB_NAME}',
    'service\tdb\tdatabase_env\tWORDPRESS_DB_NAME',
    'service\tredis\tmode\tshared',
    'service\twordpress\tmode\tper-worktree',
    'service\twordpress\tvolume\twp_data=shared',
    'service\twordpress\tenv\tWORDPRESS_DB_NAME={db:db}',
    'service\twordpress\tenv\tWP_HOME={url:wordpress}',
    "service\twordpress\tenv\tWORDPRESS_CONFIG_EXTRA=define('WP_REDIS_PREFIX', '{slug}:');",
    'service\twordpress\tmemory\t768m',
    'system\tlogin\tghcr.io',
    '',
  ].join('\n'));
});

test('a file without compose runs no stack, and a process outside the root is no legacy dev command', () => {
  const result = parseEnvironment('version: 1\nprocesses:\n  api:\n    command: npm run dev\n    cwd: apps/api\n');
  assert.ok(result.ok);
  assert.equal(projectTsv(result.environment), 'docker\t0\nprocess\tapi\tcommand\tnpm run dev\nprocess\tapi\tcwd\tapps/api\n');
});

test('a file outside the schema is refused, with where and why', () => {
  assert.match(errors('version: 2\n').join(), /version/);
  assert.match(errors('version: 1\nfront: npm run dev\n').join(), /front/);
  assert.match(errors('version: 1\nprocesses:\n  web:\n    command: npm run dev\n    colour: red\n').join(), /processes\.web.*colour/);
  assert.match(errors('version: 1\ncompose:\n  services:\n    db: { mode: copied }\n').join(), /compose\.services\.db\.mode/);
  assert.match(errors('version: 1\ncopy: ["../secrets/.env"]\n').join(), /copy\.0/);
  assert.match(errors('version: 1\ncopy: ["/etc/passwd"]\n').join(), /copy\.0/);
  assert.match(errors('version: 1\nprocesses:\n  Web:\n    command: npm run dev\n').join(), /processes\.Web/);
  assert.match(errors('version: 1\nbase: main\nbase: dev\n').join(), /not YAML/);
  assert.match(errors('version: [1\n').join(), /not YAML/);
  assert.match(errors('- 1\n').join(), /\(file\)/);
});

test('commands run no substitution, pipe, redirection nor background job', () => {
  for (const command of ['npm run dev $(whoami)', 'npm run `id`', 'npm run dev; rm -rf /', 'npm run dev | tee log', 'npm run dev > log',
    'npm run dev &', 'echo $HOME', 'a\nb', '']) {
    assert.ok(commandProblem(command), command);
  }
  for (const command of ['composer install && php artisan key:generate --force', 'pnpm --filter "./packages/*" run build',
    'python manage.py runserver 127.0.0.1:{port}']) {
    assert.equal(commandProblem(command), null, command);
  }
  assert.match(errors('version: 1\nsetup: "make; make install"\n').join(), /^setup: /);
});

test('templates name only what the description has', () => {
  const base = 'version: 1\nprocesses:\n  web:\n    command: npm run dev\n    port: { main: 3000 }\n';
  assert.deepEqual(errors(`${base}    env: { API: "{url:web}", SELF: "{port}", ID: "{slug}", KEY: "{env:APP_KEY}" }\n`), []);
  assert.match(errors(`${base}    env: { API: "{url:api}" }\n`).join(), /\{url:api\} names no process/);
  assert.match(errors(`${base}    env: { DB: "{db:db}" }\n`).join(), /\{db:db\} names no data-copy service/);
  assert.match(errors(`${base}    env: { X: "{home}" }\n`).join(), /\{home\} is not a template/);
  assert.match(errors(`${base}    env: { X: "{env:not-a-var}" }\n`).join(), /not a template/);
  assert.match(errors('version: 1\nprocesses:\n  watch:\n    command: npm run watch -- --port {port}\n').join(), /\{port\} has no port here/);
});

test('service options fit their mode', () => {
  assert.match(errors('version: 1\ncompose:\n  services:\n    db: { mode: data-copy }\n').join(), /data-copy needs a database/);
  assert.match(errors('version: 1\ncompose:\n  services:\n    redis: { mode: shared, memory: 256m }\n').join(), /for a per-worktree service/);
  assert.match(errors('version: 1\ncompose:\n  services:\n    app: { mode: per-worktree, memory: lots }\n').join(), /memory/);
});

test('without .omac.yml, the description is what the project settings run today', () => {
  assert.deepEqual(legacyEnvironment({ dev: 'bin/omac serve --dev', docker: '0', test: 'tests/run.sh --changed' }), {
    version: 1,
    processes: { web: { command: 'bin/omac serve --dev' } },
    test: 'tests/run.sh --changed',
  });
  const demo = legacyEnvironment({ dev: 'pnpm run dev', urlPath: '/fr', docker: '1', composeFile: 'docker-compose.dev.yml:docker-compose.override.yml', base: 'development', setup: 'pnpm build:packages' });
  assert.deepEqual(demo, {
    version: 1,
    base: 'development',
    processes: { web: { command: 'pnpm run dev', url_path: '/fr' } },
    compose: { files: ['docker-compose.dev.yml', 'docker-compose.override.yml'] },
    setup: 'pnpm build:packages',
  });
  assert.equal(projectTsv(demo), [
    'base\tdevelopment', 'dev\tpnpm run dev', 'url_path\t/fr', 'docker\t1',
    'compose_files\tdocker-compose.dev.yml:docker-compose.override.yml', 'setup\tpnpm build:packages',
    'process\tweb\tcommand\tpnpm run dev', 'process\tweb\turl_path\t/fr', '',
  ].join('\n'));
  assert.deepEqual(legacyEnvironment({ dev: 'pnpm run dev', docker: '1' }).compose, {});
});

test('each process runs on its own port, with its argument and its variables resolved', () => {
  const result = parseEnvironment(DEMO);
  assert.ok(result.ok);
  const plan = processPlan(result.environment, { ports: { webapp: 18010, astro: 18011, wordpress: 18001 }, slug: '524-cart', dotenv: { WORDPRESS_DB_NAME: 'acme' } });
  assert.deepEqual(plan, [
    { name: 'webapp', cwd: '.', port: 18010, command: 'pnpm --filter @shop/webapp run dev --port 18010 --strictPort',
      env: { PORT: '18010', WP_INTERNAL_URL: 'http://127.0.0.1:18001', WORDPRESS_INTERNAL_URL: 'http://127.0.0.1:18001' }, missing: [] },
    { name: 'astro', cwd: '.', port: 18011, command: 'pnpm --filter @shop/webapp-astro run dev --port 18011',
      env: { PORT: '18011', WP_INTERNAL_URL: 'http://127.0.0.1:18001' }, missing: [] },
  ]);
});

test('in the main checkout a process keeps its own port, and what cannot be resolved is left to its .env', () => {
  const result = parseEnvironment(`version: 1
processes:
  web:
    command: npm run dev
    port: { arg: "--port {port}", main: 5173 }
    env: { API: "{url:api}", DB: "{db:pg}", KEY: "{env:APP_KEY}" }
  api:
    command: node server.js
    port: { env: PORT }
compose:
  services:
    pg: { mode: data-copy, database: { engine: postgres, name: "{env:PG_DB}" } }
`);
  assert.ok(result.ok);
  const [web, api] = processPlan(result.environment, { ports: {}, slug: '7', dotenv: { PG_DB: 'shop', APP_KEY: 'k' } });
  assert.equal(web?.command, 'npm run dev -- --port 5173');
  assert.deepEqual(web?.env, { PORT: '5173', DB: 'shop_7', KEY: 'k' });
  assert.deepEqual(web?.missing, ['API: {url:api}']);
  assert.deepEqual(api, { name: 'api', cwd: '.', port: null, command: 'node server.js', env: {}, missing: [] });
});
