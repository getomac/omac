// omac — tests: Gmail and Google Calendar read through Claude's connectors (connectorCards.ts, #2130), on invented answers in
// the shape a real account gives: « nothing new » is only ever Google's own empty answer.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ConnectorError, TOOLS, readConnectors, repliesOf, type Call, type ClaudeCause, type ConnectorRead } from './connectorCards.ts';

const NOW = Date.parse('2026-12-28T10:00:00Z') / 1000;
const HOUR = 3600;
const iso = (at: number) => new Date(at * 1000).toISOString();

const init = (servers = [{ name: 'claude.ai Gmail', status: 'connected' }, { name: 'claude.ai Google Calendar', status: 'connected' }], tools: string[] = Object.values(TOOLS)) => ({ type: 'system', subtype: 'init', tools, mcp_servers: servers });
const END = { type: 'result', subtype: 'error_max_turns', is_error: true, usage: { input_tokens: 3000, cache_read_input_tokens: 500, output_tokens: 100 } };
const stream = (...lines: object[]) => lines.map((line) => JSON.stringify(line)).join('\n');
const use = (id: string, call: Call) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: call.tool, input: call.input }] } });
const result = (id: string, body: unknown) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: JSON.stringify(body) }] }, tool_use_result: { content: JSON.stringify(body), structuredContent: body } });
const refusal = (id: string, said: string) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: said }] }, tool_use_result: `Error: ${said}` });
const talk = (calls: Call[], answer: (call: Call) => object | string) => stream(init(), ...calls.map((call, at) => use(`t${at}`, call)), ...calls.map((call, at) => {
  const given = answer(call);
  return typeof given === 'string' ? refusal(`t${at}`, given) : result(`t${at}`, given);
}), END);

const ME = 'camille+work@initech.example';
const viewUrl = (id: string) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(ME)}#all/${id}`;
const thread = (id: string, at: number, more: object = {}) => ({
  id, messageCount: 2, viewUrl: viewUrl(id),
  messages: [{ id: `m-${id}`, threadId: id, viewUrl: viewUrl(id), historyId: '8812345', internalDate: String(at * 1000), sizeEstimate: 48_213, subject: `Subject ${id}`, sender: 'sam@acme.example', toRecipients: [ME], date: iso(at), labelIds: ['INBOX', 'Label_7'], snippet: 'See &amp; answer', addressDisplayNames: [{ emailAddress: 'sam@acme.example', displayName: 'Sam Doe' }], ...more }],
});
const LABELS = { labels: [{ labelId: 'INBOX', name: 'INBOX' }, { labelId: 'CATEGORY_SOCIAL', name: 'CATEGORY_SOCIAL' }, { labelId: 'Label_7', name: 'Clients/Acme' }] };
const mail = { spec: { name: 'gmail' as const, query: 'in:inbox' }, since: NOW - HOUR };
const agenda = { spec: { name: 'calendar' as const }, since: NOW - HOUR };
const ok = (read: unknown): ConnectorRead => {
  assert.ok(!(read instanceof ConnectorError), String(read));
  return read as ConnectorRead;
};

test('one run reads both services; each mail as the Gmail API would give it', async () => {
  const runs: Call[][] = [];
  const { read, tokens } = await readConnectors('/p', [mail, agenda], NOW, async (_root, calls) => {
    runs.push(calls);
    return { code: 0, out: talk(calls, ({ tool }) => {
      if (tool === TOOLS.labels) return LABELS;
      if (tool === TOOLS.events) return { accessRole: 'owner', defaultReminders: [{ method: 'popup', minutes: 10 }], summary: ME, timeZone: 'Europe/Paris', updated: iso(NOW - 60), events: [
        { id: 'e1', summary: 'Kickoff', updated: iso(NOW - 60), status: 'confirmed', start: { dateTime: iso(NOW + HOUR) }, end: { dateTime: iso(NOW + 2 * HOUR) }, htmlLink: 'https://cal/e1', organizer: { email: 'sam@acme.example' }, attendees: [{ email: ME, self: true, responseStatus: 'needsAction' }], conferenceData: { videoEntryPoint: { uri: 'https://meet.google.com/abc' } } },
        { id: 'e2', summary: 'Old', updated: iso(NOW - 40 * HOUR), start: { date: '2026-12-29' }, end: { date: '2026-12-30' }, organizer: { self: true } },
      ] };
      return { threads: [thread('a', NOW - 60), thread('b', NOW - 120, { sender: ME, toRecipients: ['sam@acme.example'], labelIds: [] }), thread('old', NOW - 5 * HOUR)], nextPageToken: 'p2', resultCountEstimate: '41' };
    }) };
  });
  assert.equal(runs.length, 1, 'the page goes back before the last read: no other is asked');
  assert.equal(tokens, 3600);
  const gmail = ok(read.get('gmail'));
  assert.deepEqual([gmail.account, gmail.labels], [ME, ['Clients/Acme']]);
  assert.deepEqual(gmail.items.map((item) => [item.externalId, item.lastId, item.subject, item.lastFrom, item.addressed, item.at, item.text, item.labels]), [
    ['a', 'm-a', 'Subject a', 'Sam Doe <sam@acme.example>', 'to', NOW - 60, 'See & answer', ['Clients/Acme']], ['b', 'm-b', 'Subject b', 'me', 'none', NOW - 120, 'See & answer', []],
  ]);
  const calendar = ok(read.get('calendar'));
  assert.deepEqual(calendar.items.map((item) => [item.externalId, item.addressed]), [['e1', 'to']]);
  assert.deepEqual(calendar.events.map((event) => [event.id, event.allDay, event.visio]), [['e1', false, 'https://meet.google.com/abc'], ['e2', true, '']]);
});

test('an empty answer of Google is nothing new; every other silence is a failure with its cause', async () => {
  const read = async (out: (calls: Call[]) => string, code = 0) => (await readConnectors('/p', [{ ...mail, account: ME }], NOW, async (_root, calls) => ({ code, out: out(calls) }))).read.get('gmail')!;
  const inbox = (answer: object | string) => (calls: Call[]) => talk(calls, ({ tool }) => (tool === TOOLS.labels ? LABELS : answer));
  for (const empty of [{}, { threads: [] }, { resultCountEstimate: '0' }]) assert.deepEqual(ok(await read(inbox(empty))).items, []);
  const cases: [string, ClaudeCause, (calls: Call[]) => string, number?][] = [
    ['the connector refuses', 'claude_refused', inbox('Needs authentication')],
    ['Google fails', 'claude_silent', inbox('Internal error')],
    ['an answer of another shape', 'claude_silent', inbox({ messages: [{ id: 'm' }] })],
    ['a thread without a date', 'claude_silent', inbox({ threads: [{ id: 'a', messages: [{ id: 'm' }] }] })],
    ['the connector removed', 'claude_refused', () => stream(init([], []), { type: 'assistant', message: { content: [{ type: 'text', text: 'no such tool' }] } }, { type: 'result', subtype: 'success', result: 'no such tool' })],
    ['a sign-in to do again', 'claude_refused', () => stream(init([{ name: 'claude.ai Gmail', status: 'needs-auth' }], []), { type: 'assistant', message: { content: [] } }, END)],
    ['still connecting', 'claude_silent', () => stream(init([{ name: 'claude.ai Gmail', status: 'pending' }], []), { type: 'assistant', message: { content: [] } }, END)],
    ['Claude called nothing', 'claude_silent', () => stream(init(), { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } }, { type: 'result', subtype: 'success', result: 'done' })],
    ['other arguments', 'claude_silent', (calls) => talk(calls.map((call) => ({ ...call, input: { ...call.input, query: 'in:spam' } })), () => ({}))],
    ['the usage limit', 'claude_limit', () => stream(init(), { type: 'assistant', message: { content: [] } }, { type: 'result', subtype: 'success', is_error: true, result: 'Claude usage limit reached' })],
    ['held by the budget', 'claude_limit', () => 'the account is at 96 %', 75],
    ['no Claude', 'claude_silent', () => '', 1],
    ['cut short', 'claude_silent', (calls) => stream(init(), ...calls.map((call, at) => use(`t${at}`, call)))],
  ];
  for (const [name, cause, out, code] of cases) {
    const failed = await read(out, code);
    assert.ok(failed instanceof ConnectorError, name);
    assert.equal(failed.cause, cause, `${name}: ${failed.message}`);
  }
});

test('the pages are followed back to the last read, no further; one that fails leaves nothing half read; a silence is asked again once', async () => {
  const pages = async (of: (token: string) => object | string) => {
    const tokens: string[] = [];
    const { read } = await readConnectors('/p', [{ ...mail, account: ME }], NOW, async (_root, calls) => ({ code: 0, out: talk(calls, ({ tool, input }) => {
      if (tool === TOOLS.labels) return LABELS;
      tokens.push(String(input.pageToken ?? ''));
      return of(String(input.pageToken ?? ''));
    }) }));
    return { tokens, gmail: read.get('gmail')! };
  };
  const two = await pages((token) => (token ? { threads: [thread('b', NOW - 90), thread('c', NOW - 9 * HOUR)], nextPageToken: 'p3' } : { threads: [thread('a', NOW - 60)], nextPageToken: 'p2' }));
  assert.deepEqual([two.tokens, ok(two.gmail).items.map((item) => item.externalId)], [['', 'p2'], ['a', 'b']]);
  const broken = await pages((token) => (token ? 'Internal error' : { threads: [thread('a', NOW - 60)], nextPageToken: 'p2' }));
  assert.deepEqual([broken.tokens, broken.gmail instanceof ConnectorError], [['', 'p2', 'p2'], true]);
  const endless = await pages((token) => ({ threads: [thread(`t${token}`, NOW - 60)], nextPageToken: `${token}x` }));
  assert.equal(endless.tokens.length, 8);
  assert.match(ok(endless.gmail).warning, /more than 200 threads/);
});

test('the user is the account Google opens the threads with, never a correspondent who wrote last', async () => {
  // Bob answered a thread of the user's: its latest message is his, without SENT.
  const bob = thread('t', NOW - 60, { sender: 'bob@client.example', labelIds: ['INBOX'], addressDisplayNames: [{ emailAddress: 'bob@client.example', displayName: 'Bob' }] });
  const calls: Call[] = [];
  const { read } = await readConnectors('/p', [{ ...mail, account: 'bob@client.example' }], NOW, async (_root, asked) => {
    calls.push(...asked);
    return { code: 0, out: talk(asked, ({ tool }) => (tool === TOOLS.labels ? LABELS : { threads: [bob, thread('mine', NOW - 90, { sender: ME, toRecipients: ['bob@client.example'], labelIds: ['SENT'] })], resultCountEstimate: '2' })) };
  });
  const gmail = ok(read.get('gmail'));
  assert.equal(gmail.account, ME, 'a wrong address kept before is put right');
  assert.deepEqual(gmail.items.map((item) => [item.lastFrom, item.addressed, item.link]), [['Bob <bob@client.example>', 'to', viewUrl('t')], ['me', 'none', viewUrl('mine')]]);
  assert.ok(!calls.some((call) => String(call.input.query).includes('in:sent')));
});

test('labels that do not read take no mail away; without the address of the user, who is written to is not said', async () => {
  const { read } = await readConnectors('/p', [mail], NOW, async (_root, calls) => ({ code: 0, out: talk(calls, ({ tool }) => (tool === TOOLS.labels ? 'Internal error' : { threads: [{ ...thread('a', NOW - 60), viewUrl: 'https://mail.google.com/mail/u/0/#inbox/a' }] })) }));
  const gmail = ok(read.get('gmail'));
  assert.deepEqual([gmail.labels, gmail.account], [null, '']);
  assert.deepEqual(gmail.items.map((item) => [item.addressed, item.link]), [['', 'https://mail.google.com/mail/u/0/#inbox/a']]);
});

test('an answer is read from the text of its blocks too, and one Claude Code cut is taken whole', () => {
  const call: Call = { tool: TOOLS.threads, input: { query: 'x' } };
  const blocks = [{ type: 'text', text: '{"threads":[]}' }];
  const cut = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: '<persisted-output>…' }] }, tool_use_result: blocks };
  assert.deepEqual(repliesOf(stream(init(), use('t', call), cut), [call]), [{ threads: [] }]);
  assert.deepEqual(repliesOf(stream(init(), use('t', call), { ...cut, message: { content: [{ type: 'tool_result', tool_use_id: 't', content: blocks }] }, tool_use_result: undefined }), [call]), [{ threads: [] }]);
});
