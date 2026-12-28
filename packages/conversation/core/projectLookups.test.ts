import assert from 'node:assert/strict';
import test from 'node:test';
import { CredentialUnavailable } from './credentials.ts';
import { asanaLookup, gmailLookup, type Lookup } from './projectLookups.ts';

const answering = (answer: (url: URL) => [number, unknown]): typeof fetch => (async (url: string | URL) => {
  const [status, body] = answer(new URL(String(url)));
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

const asanaAnswer = answering((url) => {
  if (url.pathname.endsWith('/users/me')) return [200, { data: { workspaces: [{ gid: 'w1' }] } }];
  return [200, { data: [{ gid: '11', name: 'Acme – Site' }] }];
});
const gmailAnswer = answering(() => [200, { labels: [
  { id: 'L1', name: 'Interne', type: 'user' }, { id: 'L2', name: 'Clients/Acme', type: 'user' }, { id: 'L3', name: 'Clients/Globex', type: 'user' },
] }]);
const refused = answering(() => [401, { errors: [{ message: 'Not Authorized' }] }]);
const connected = (fetcher: typeof fetch): Lookup => ({ token: async () => 't', fetcher });
const absent: Lookup = { token: async (type) => { throw new CredentialUnavailable(`no ${type} credential for all projects`); }, fetcher: refused };

const OMAP = [{ gid: '11', name: 'Acme – Site', client: 'acme' }, { gid: '12', name: 'Acme – Black Friday', client: 'acme' }, { gid: '21', name: 'Globex', client: 'globex' }];

test('asana lookup, without OMAP and with it, connected or not', async () => {
  const cases: [string, Lookup, typeof OMAP, unknown][] = [
    ['no OMAP: the account alone', connected(asanaAnswer), [], { ok: true, projects: [{ gid: '11', name: 'Acme – Site', client: '' }] }],
    ['OMAP there: its client added, its other matches after', connected(asanaAnswer), OMAP, { ok: true, projects: [
      { gid: '11', name: 'Acme – Site', client: 'acme' }, { gid: '12', name: 'Acme – Black Friday', client: 'acme' },
    ] }],
    ['no account, no OMAP: absent', absent, [], { ok: false, state: 'absent', output: 'no asana credential for all projects' }],
    ['no account, OMAP there: OMAP answers', absent, OMAP, { ok: true, projects: OMAP.slice(0, 2) }],
    ['refused: failed, with what to do', connected(refused), OMAP, { ok: false, state: 'failed', output: 'Asana: the credential was refused (Not Authorized): test or reconnect it in Settings › Credentials' }],
  ];
  for (const [name, lookup, omap, expected] of cases) assert.deepEqual(await asanaLookup(lookup, 'acme', omap), expected, name);
});

test("gmail lookup: the account's labels, the client's first; absent or failed said", async () => {
  const cases: [string, Lookup, string[], unknown][] = [
    ['named like the client: first and suggested', connected(gmailAnswer), ['shop-v2', 'acme'], { ok: true, labels: [
      { name: 'Clients/Acme', suggested: true }, { name: 'Clients/Globex', suggested: false }, { name: 'Interne', suggested: false },
    ] }],
    ['read through Claude: the labels of its last read', { ...absent, labels: ['Clients/Acme', 'Interne'] }, ['acme'], { ok: true, labels: [{ name: 'Clients/Acme', suggested: true }, { name: 'Interne', suggested: false }] }],
    ['no account', absent, ['acme'], { ok: false, state: 'absent', output: 'no google credential for all projects' }],
    ['refused', connected(refused), ['acme'], { ok: false, state: 'failed', output: 'Gmail: the credential was refused (Not Authorized): test or reconnect it in Settings › Credentials' }],
  ];
  for (const [name, lookup, names, expected] of cases) assert.deepEqual(await gmailLookup(lookup, names), expected, name);
});
