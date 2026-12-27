// omac — tests: a phone linked from the cockpit (packages/cockpit/core/phoneLink.ts, #2096), with a stand-in omac, clock
// and push: no Tailscale, no real state.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { migrate } from '@omac/base/db.ts';
import { tempDir } from '@omac/base/tempdir.ts';

const state = tempDir('omac-phone-link-');
delete process.env.OMAC_HOME;
process.env.OMAC_SERVE_STATE = state;
process.env.OMAC_SERVE_BIN = path.join(state, 'omac');
process.env.OMAC_SERVE_TOKEN_FILE = path.join(state, 'serve.token');
const { phoneLinks } = await import('./phoneLink.ts');

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const tokenOf = (url: string) => url.split('#token=')[1];

function world() {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const w = {
    db, at: 1000, status: 'state\taddress', address: 'state\tready\nurl\thttps://mac.example.ts.net/\nsecure\t1', serveUrl: 'https://mac.example.ts.net/#token=x',
    devices: new Map([['default', hash('mine')]]), subscribed: new Set<string>(), pushed: [] as [string, Record<string, string>][], calls: [] as string[], reached: (_ok: boolean) => {},
  };
  let made = 0;
  const links = phoneLinks({
    db: () => db, now: () => w.at, paired: () => new Set(w.devices.values()), names: () => [...w.devices.keys()], address: () => w.serveUrl,
    subscribed: (device) => w.subscribed.has(device), reach: () => new Promise((resolve) => (w.reached = resolve)),
    push: async (device, payload) => (w.pushed.push([device, payload as Record<string, string>]), ''),
    omac: async (args) => {
      w.calls.push(args.join(' '));
      if (args[1] === '--phone-status') return { code: 0, out: w.status };
      if (args[1] === '--phone-address') return { code: 0, out: w.address };
      if (args[1] === '--revoke') return w.devices.delete(args[2]), { code: 0, out: 'revoked' };
      if (args[1] !== '--pair') return { code: 0, out: '' };
      const token = `abc${++made}`;
      w.devices.set(args[2], hash(token));
      return { code: 0, out: `https://mac.example.ts.net/#token=${token}\nShown this once` };
    },
  });
  return { w, links, settled: () => new Promise((resolve) => setImmediate(resolve)) };
}

test('the phone is linked only when its own page says so with its own token', async () => {
  const { w, links } = world();
  const { url } = await links.code();
  assert.equal(links.phone()!.arrivedAt, null);
  assert.deepEqual(links.hello(hash('mine'), 'Mac'), { linked: false, subscribed: false }, 'the computer itself is no phone');
  assert.equal(links.phone()!.arrivedAt, null);
  w.at = 1030;
  assert.equal(links.hello(hash(tokenOf(url)), 'iPhone').linked, true);
  w.at = 1090;
  links.hello(hash(tokenOf(url)), 'iPhone');
  assert.deepEqual([links.phone()!.label, links.phone()!.arrivedAt], ['iPhone', 1030], 'its first arrival is kept');
  assert.ok(!JSON.stringify(w.db.prepare('SELECT * FROM phone_links').all()).includes(tokenOf(url)), 'the token is in no table');
});

test('a code nobody scanned is revoked by the next one, on leaving, or once no page shows it; a linked phone stays', async () => {
  const { w, links } = world();
  await links.code();
  const { url } = await links.code();
  assert.deepEqual([...w.devices.keys()], ['default', 'Mobile'], 'the first one is gone, its name free again');
  links.hello(hash(tokenOf(url)), 'iPhone');
  await links.close();
  await Promise.all([links.code(), links.code()]);
  assert.deepEqual([...w.devices.keys()], ['default', 'Mobile', 'Mobile 2'], 'a second phone beside the first; two clicks make one code');
  w.at += 500;
  links.phone();
  w.at += 500;
  await links.pass();
  assert.ok(w.devices.has('Mobile 2'), 'still on a page');
  w.at += 601;
  await links.pass();
  assert.deepEqual([...w.devices.keys()], ['default', 'Mobile']);
  assert.equal(links.phone()!.label, 'iPhone');
  w.devices.delete('Mobile');
  assert.equal(links.phone(), null, 'revoked in the settings: no longer linked');
  await links.pass();
  assert.equal(w.db.prepare('SELECT count(*) AS n FROM phone_links').get()!.n, 0, 'and forgotten');
});

test('the notification tried is received only when that phone gives its id back', async () => {
  const { w, links } = world();
  const { url } = await links.code();
  const phone = hash(tokenOf(url));
  links.hello(phone, 'iPhone');
  await assert.rejects(() => links.test({ title: 'omac', body: '' }), /does not take notifications/);
  w.subscribed.add(phone);
  await links.test({ title: 'omac', body: 'hi' });
  const [device, { receipt }] = w.pushed[0];
  assert.equal(device, phone);
  assert.equal(links.phone()!.testReceivedAt, null, 'sent is not received');
  assert.deepEqual([links.received(hash('mine'), receipt), links.received(phone, 'another'), links.received(phone, '')], [false, false, false]);
  assert.equal(links.received(phone, receipt), true);
  assert.equal(links.phone()!.testReceivedAt, w.at);
  await links.test({ title: 'omac', body: 'hi' });
  assert.equal(links.phone()!.testReceivedAt, null, 'a new try waits again');
  assert.equal(links.received(phone, receipt), false, 'the late receipt of the one before counts for nothing');
});

test('the address is ready once it answers; a refusal and the page to open are remembered until the state moves', async () => {
  const { w, links, settled } = world();
  assert.equal((await links.computer()).state, 'address');
  w.status = 'state\tconsent';
  w.address = 'state\tconsent\npage\thttps://login.tailscale.com/f/serve?node=n1';
  await links.address();
  assert.equal((await links.computer()).page, 'https://login.tailscale.com/f/serve?node=n1');
  w.status = 'state\taddress';
  assert.deepEqual([(await links.computer()).state, (await links.computer()).page], ['address', ''], 'the consent is given');
  w.address = 'state\tdenied\ncommand\tsudo tailscale serve …';
  await links.address();
  assert.deepEqual([(await links.computer()).state, (await links.computer()).command], ['denied', 'sudo tailscale serve …']);
  w.address = w.status = 'state\tready\nurl\thttps://mac.example.ts.net/\nsecure\t1';
  assert.equal((await links.computer()).state, 'ready', 'an admin made it: nothing to wait for');
  await Promise.all([links.address(), links.address()]);
  assert.equal(w.calls.filter((call) => call.endsWith('--phone-address')).length, 3, 'two clicks ask once');
  assert.equal((await links.computer()).state, 'opening');
  w.reached(false);
  await settled();
  assert.equal((await links.computer()).state, 'unanswered');
  await links.address();
  w.reached(true);
  await settled();
  assert.equal((await links.computer()).state, 'ready');
  w.address = 'state\tconsent\npage\thttps://evil.example/x';
  w.status = 'state\tconsent';
  assert.equal((await links.address()).page, '', 'only a page of Tailscale is ever opened');
});

test('omac started before Tailscale reads its address again while a phone is linked, and never otherwise', async () => {
  const { w, links } = world();
  w.serveUrl = 'http://127.0.0.1:7685/#token=x';
  await links.pass();
  assert.deepEqual(w.calls, []);
  links.hello(hash(tokenOf((await links.code()).url)), 'iPhone');
  await links.pass();
  assert.equal(w.calls.at(-1), 'serve --url');
  w.serveUrl = 'https://mac.example.ts.net/#token=x';
  w.calls.length = 0;
  await links.pass();
  assert.deepEqual(w.calls, []);
});
