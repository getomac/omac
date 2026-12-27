import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachRouter, go, heard, shown, strayed } from './address.ts';

const HOME = '/agents?item=home%3Ashop';
const TASK = '/agents?task=%2Fw%2Fc';

// A router whose browser steps back ($steps) or not: a page gone through in a frame is in the same history, and takes the step.
function cockpit(steps: boolean) {
  const did: string[] = [];
  const at = (href: string) => ({ pathname: href.split('?')[0], searchStr: `?${href.split('?')[1]}` });
  const router = {
    latestLocation: at(HOME),
    history: { back: () => { did.push('back'); if (steps) { router.latestLocation = at(HOME); heard(HOME); } } },
    navigate: ({ search, replace }: { search: Record<string, string>; replace: boolean }) => {
      did.push(replace ? 'replace' : 'push');
      router.latestLocation = at(`/agents?${new URLSearchParams(search)}`);
    },
  };
  heard('/home');
  heard(HOME);
  attachRouter(router as never);
  go({ task: '/w/c', item: null });
  return { did, close: () => go({ task: '', item: { kind: 'home', id: 'shop' } }, 'close') };
}
const settle = () => new Promise<void>((done) => setImmediate(done));

test('a task closes with a step back, and a step a frame took is made good', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  for (const steps of [true, false]) {
    const { did, close } = cockpit(steps);
    await settle();
    assert.equal(shown().task, '/w/c');
    close();
    await settle();
    context.mock.timers.tick(1000);
    assert.equal(shown().task, '', TASK);
    assert.deepEqual(did, steps ? ['push', 'back'] : ['push', 'back', 'replace']);
  }
});

test("a task closes at once, without a step back, after the browser's pages were gone through over it", async () => {
  const { did, close } = cockpit(false);
  await settle();
  strayed();
  close();
  await settle();
  assert.equal(shown().task, '');
  assert.deepEqual(did, ['push', 'replace']);
});

test('closing again a task that stayed open closes it', async () => {
  const { did, close } = cockpit(false);
  await settle();
  close();
  await settle();
  assert.equal(shown().task, '/w/c');
  close();
  await settle();
  assert.equal(shown().task, '');
  assert.deepEqual(did, ['push', 'back', 'replace']);
});
