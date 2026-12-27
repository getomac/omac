// omac — tests: the GitHub repositories of the guided first start (packages/code/core/firstStartRepos.ts, #2096), cloned
// by a stand-in: no network, no real state.
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { tempDir } from '@omac/base/tempdir.ts';

const state = tempDir('omac-first-repos-');
delete process.env.OMAC_HOME;
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_BIN = path.join(state, 'omac');
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
const { askRepos, firstStartOf, setRoot } = await import('./firstStart.ts');
const { cloneRepos, parseRepos, reposSettled } = await import('./firstStartRepos.ts');

const begun = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  setRoot(db, '/home/camille/Projets/mes-clients', 1);
  return { db, stand: () => firstStartOf(db)!.repos.map((one) => [one.repo, one.state, one.root || one.error]) };
};

test('her repositories are cloned one after the other; one that fails says why and the next goes on', async () => {
  const { db, stand } = begun();
  const asked: string[] = [];
  let atOnce = 0;
  const clone = async (repo: string) => {
    asked.push(repo);
    assert.equal(++atOnce, 1, 'never two at once');
    if (repo === 'acme/shop') askRepos(db, ['acme/late'], 3);
    await Promise.resolve();
    atOnce--;
    return repo === 'acme/docs' ? { code: 1, out: 'Could not clone acme/docs: fatal: no network\n' } : { code: 0, out: `Cloning…\n/home/camille/Dev/${repo.split('/')[1]}\n` };
  };
  askRepos(db, ['acme/shop', 'acme/docs'], 2);
  await Promise.all([cloneRepos({ db: () => db, clone }), cloneRepos({ db: () => db, clone })]);
  assert.deepEqual(asked, ['acme/shop', 'acme/docs', 'acme/late'], 'a second click starts nothing more; one added meanwhile is taken');
  assert.deepEqual(stand(), [['acme/shop', 'done', '/home/camille/Dev/shop'], ['acme/docs', 'failed', 'Could not clone acme/docs: fatal: no network'], ['acme/late', 'done', '/home/camille/Dev/late']]);
});

test('a clone omac stopped in is said failed at the next look, never under way for ever', async () => {
  const { db, stand } = begun();
  askRepos(db, ['acme/shop'], 2);
  let end = () => {};
  const clone = () => new Promise<{ code: number; out: string }>((resolve) => (end = () => resolve({ code: 0, out: '/home/camille/Dev/shop' })));
  const running = cloneRepos({ db: () => db, clone });
  reposSettled(db);
  assert.equal(stand()[0][1], 'cloning', 'under way in this server');
  end();
  await running;
  askRepos(db, ['acme/docs'], 3);
  reposSettled(db);
  assert.deepEqual(stand(), [['acme/shop', 'done', '/home/camille/Dev/shop'], ['acme/docs', 'failed', '']]);
});

test('what gh lists, one line per repository', () => {
  assert.deepEqual(parseRepos('acme/shop\tBoutique\t2026-12-24T10:00:00Z\nacme/empty\t\t\n\n'), [
    { repo: 'acme/shop', about: 'Boutique', pushed: Date.parse('2026-12-24T10:00:00Z') / 1000 }, { repo: 'acme/empty', about: '', pushed: 0 },
  ]);
});
