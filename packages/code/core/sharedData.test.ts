import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sharedData, type DataInput } from './sharedData.ts';

const POSTGRES = { image: 'postgres:16', volumes: ['pg:/var/lib/postgresql/data'] };
const env = (values: Record<string, string>, tracked = false) => ({ tracked, values });
const compose = (services: NonNullable<NonNullable<DataInput['environment']>['compose']>['services']) => ({ version: 1 as const, compose: { services } });
const COPY = compose({ db: { mode: 'data-copy', database: { engine: 'postgres', name: 'app', env: ['DATABASE_URL'] } } });
const of = (input: Partial<DataInput>) => {
  const shared = sharedData({ setup: 'pnpm run db:migrate', environment: null, services: {}, files: [], scripts: {}, ...input });
  return shared ? `${shared.kind} ${shared.name}`.trim() : '';
};

test('a setup that may write in a shared database waits to be asked; without a setup, or on a copy, it does not', () => {
  const local = env({ DATABASE_URL: 'postgres://u:p@localhost:5432/app' });
  assert.equal(of({ services: { db: POSTGRES }, environment: compose({ db: { mode: 'shared' } }) }), 'service db');
  assert.equal(of({ services: { db: POSTGRES } }), 'service db', 'a compose nobody described is the main checkout’s, shared');
  assert.equal(of({ setup: '', services: { db: POSTGRES }, environment: compose({ db: { mode: 'shared' } }), files: [local] }), '');
  assert.equal(of({ services: { db: POSTGRES }, environment: COPY, files: [local] }), '');
  assert.equal(of({ services: { db: POSTGRES }, environment: compose({ db: { mode: 'per-worktree' } }) }), '');
  assert.equal(of({ services: { db: POSTGRES }, environment: compose({ db: { mode: 'per-worktree', volumes: { pg: 'shared' } } }) }), 'service db');
});

test('a data-copy counts only for a variable its .env has rewritten to the copy', () => {
  const services = { db: POSTGRES };
  assert.equal(of({ services, environment: COPY, files: [env({ DATABASE_URL: 'postgres://u:p@localhost:5432/other' })] }), 'service db');
  assert.equal(of({ services, environment: COPY, files: [env({ DATABASE_URL: 'postgres://u:p@localhost:5432/app' }, true)] }), 'service db', 'a tracked .env is not rewritten');
  assert.equal(of({ services, environment: COPY, files: [env({ DATABASE_URL: 'postgres://u:p@localhost:5432/app', DIRECT_URL: 'postgres://u:p@localhost:5432/app' })] }), 'local DIRECT_URL');
  assert.equal(of({ services, environment: COPY, files: [env({ DATABASE_URL: 'postgres://u:p@localhost:5432/app', REPORTS_URL: 'postgres://u:p@db.acme.com/r' })] }), 'remote REPORTS_URL');
});

test('a database out of the machine is seen by its address, whatever its password; its value is never said', () => {
  for (const url of ['postgresql://u:p%40ss@ep-x.eu.aws.neon.tech/app?sslmode=require', 'mysql://u:p@10.0.0.4:3306/app', 'mongodb+srv://u:p@cluster.mongodb.net/app', 'jdbc:postgresql://db.acme.com/app']) {
    assert.equal(of({ setup: 'pnpm build', files: [env({ DATABASE_URL: url })] }), 'remote DATABASE_URL', url);
  }
  assert.equal(of({ files: [env({ DB_HOST: 'db.acme.com' })] }), 'remote DB_HOST');
  assert.equal(of({ files: [env({ NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co' })] }), 'remote NEXT_PUBLIC_SUPABASE_URL');
  assert.equal(of({ files: [env({ DB_HOST: '127.0.0.1' })] }), 'local DB_HOST');
});

test('in doubt it waits: an address it cannot read, a setup that migrates with no database seen, even behind a script', () => {
  assert.equal(of({ files: [env({ DATABASE_URL: 'postgres://${DB_USER}@${DB_HOSTNAME}/app' })] }), 'unsure DATABASE_URL');
  assert.equal(of({ files: [env({ DATABASE_URL: 'whatever' })] }), 'unsure DATABASE_URL');
  assert.equal(of({}), 'unsure');
  assert.equal(of({ setup: 'pnpm run prepare:all', scripts: { 'prepare:all': 'pnpm run two', two: 'prisma migrate deploy' } }), 'unsure');
});

test('a build with no database, a cache beside it, a SQLite file of the checkout: tried by itself', () => {
  assert.equal(of({ setup: 'pnpm --filter "./packages/*" run build' }), '');
  assert.equal(of({ setup: 'pnpm run build', services: { redis: { image: 'redis:7', volumes: ['r:/data'] } }, files: [env({ REDIS_URL: 'redis://localhost:6379', API_URL: 'https://api.acme.com', DATABASE_URL: '' })] }), '');
  assert.equal(of({ files: [env({ DATABASE_URL: 'file:./dev.db' })] }), '');
  assert.equal(of({ files: [env({ DATABASE_URL: 'file:/srv/data/app.db' })] }), 'unsure DATABASE_URL');
});
