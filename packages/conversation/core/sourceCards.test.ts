import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  CURSOR_MARGIN_SECONDS, normalizeAsana, normalizeCalendar, normalizeDayEvents, normalizeGmail, normalizeSlack, readAsana, readCalendar, readDayEvents, readDueTasks, readGmail, readSlack, gmailLabelCounts, gmailLabelNames, asanaTaskOf, readMyTasks, searchAsanaProjects, setAsanaDone, type ReadInput,
} from './sourceCards.ts';

const sample = (name: string) => JSON.parse(fs.readFileSync(new URL(`./fixtures/sources/${name}`, import.meta.url), 'utf8'));
const NOW = 1_764_700_000;
const SINCE = NOW - 86_400;

function stub(answer: (url: URL) => [number, unknown]): typeof fetch & { urls: URL[] } {
  const urls: URL[] = [];
  const fetcher = (async (url: string | URL) => {
    const parsed = new URL(String(url));
    urls.push(parsed);
    const [status, body] = answer(parsed);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch & { urls: URL[] };
  fetcher.urls = urls;
  return fetcher;
}

const input = (fetcher: typeof fetch, cursor = '', spec: ReadInput['spec'] = { name: 'x' }): ReadInput => ({ token: 't', spec, cursor, since: SINCE, now: NOW, fetcher });

test('gmail: one item per thread on its last message, the user\'s own reply said as me, To and Cc read', () => {
  const items = normalizeGmail(sample('gmail-messages.json'), 'me@agency.example');
  assert.deepEqual(items.map((item) => [item.externalId, item.lastId, item.lastFrom, item.addressed, item.subject]), [
    ['18c1a0000000a000', '18c1a0000000a002', 'me', 'none', 'Re: Devis refonte'],
    ['18c1a0000000b000', '18c1a0000000b001', 'pm@agency.example', 'cc', 'Point hebdo'],
  ]);
  assert.equal(items[0].at, 1764693000);
  assert.match(items[0].link, /#all\/18c1a0000000a000$/);
  const first = normalizeGmail([sample('gmail-messages.json')[0]], 'me@agency.example')[0];
  assert.equal(first.addressed, 'to');
  assert.equal(first.text, "Bonjour, pouvez-vous valider le devis d'ici vendredi ? Merci & bonne journée");
});

test('calendar: each event on its last change, the cancelled one without a title left out, an invitation addressed to me', () => {
  const items = normalizeCalendar(sample('calendar-events.json').items);
  assert.deepEqual(items.map((item) => [item.externalId, item.lastId, item.lastFrom, item.addressed]), [
    ['evt001', '2026-12-02T14:10:00.000Z', 'claire@client.example', 'to'],
    ['evt002', '2026-12-02T09:00:00.000Z', 'me', 'none'],
  ]);
  assert.equal(items[0].subject, 'Atelier maquettes');
  assert.equal(items[0].text, '2026-12-04T10:00:00+01:00 → 2026-12-04T11:00:00+01:00 · Visio · Revue des écrans');
});

test('asana: each task on its modified_at, assigned to me said as addressed, its due date in the excerpt', () => {
  const items = normalizeAsana(sample('asana-tasks.json').data, '1100000000000001');
  assert.deepEqual(items.map((item) => [item.externalId, item.lastId, item.addressed, item.lastFrom, item.subject]), [
    ['1209000000000001', '2026-12-02T15:30:12.345Z', 'to', 'me', 'Livrer la maquette mobile'],
    ['1209000000000002', '2026-12-02T11:00:00.000Z', 'none', 'Alex Durand', 'done · Recette formulaire'],
  ]);
  assert.equal(items[0].text, 'due 2026-12-05 · Voir les retours du client');
});

test('slack: one item per thread on its latest message, a join left out, a mention addressed to me', () => {
  const items = normalizeSlack('C0CHAN001', sample('slack-history.json').messages, 'U0ME00001', false);
  assert.deepEqual(items.map((item) => [item.externalId, item.lastId, item.lastFrom, item.addressed]), [
    ['C0CHAN001:1764689400.000100', '1764689500.000200', 'me', 'none'],
    ['C0CHAN001:1764689700.000400', '1764689700.000400', 'U0AAA0002', 'none'],
  ]);
  const mention = normalizeSlack('C0CHAN001', [sample('slack-history.json').messages[0]], 'U0ME00001', false)[0];
  assert.equal(mention.addressed, 'to');
  assert.equal(mention.subject, '<@U0ME00001> tu peux relire la PR du formulaire ?');
  assert.equal(normalizeSlack('D0DM00001', [sample('slack-history.json').messages[3]], 'U0ME00001', true)[0].addressed, 'to');
});

const messages = sample('gmail-messages.json') as { id: string }[];
const gmailAnswer = (history: (url: URL) => [number, unknown]) => (url: URL): [number, unknown] => {
  if (url.pathname.endsWith('/profile')) return [200, { emailAddress: 'me@agency.example', historyId: '9002' }];
  if (url.pathname.endsWith('/history')) return history(url);
  if (url.pathname.endsWith('/messages')) return [200, { messages: messages.map((message) => ({ id: message.id })) }];
  return [200, messages.find((message) => url.pathname.endsWith(`/${message.id}`))];
};

test('gmail: the first read lists the query since a day, the next reads only what the history added, from the profile\'s historyId', async () => {
  const first = stub(gmailAnswer(() => [500, {}]));
  const read = await readGmail(input(first, '', { name: 'gmail', query: 'in:inbox' }));
  assert.equal(read.cursor, '9002');
  assert.equal(read.items.length, 2);
  assert.equal(first.urls.find((url) => url.pathname.endsWith('/messages'))!.searchParams.get('q'), `(in:inbox) after:${SINCE}`);
  assert.ok(!first.urls.some((url) => url.pathname.endsWith('/history')));

  const next = stub(gmailAnswer((url) => {
    assert.equal(url.searchParams.get('startHistoryId'), '9001');
    return [200, { history: [{ messagesAdded: [{ message: { id: '18c1a0000000b001', labelIds: ['INBOX'] } }, { message: { id: 'draft', labelIds: ['DRAFT'] } }] }], historyId: '9002' }];
  }));
  const again = await readGmail(input(next, '9001', { name: 'gmail', query: 'in:inbox' }));
  assert.deepEqual(again.items.map((item) => item.lastId), ['18c1a0000000b001']);
  assert.equal(next.urls.filter((url) => /\/messages\/[^/]+$/.test(url.pathname)).length, 1);

  const quiet = stub(gmailAnswer(() => [200, { historyId: '9002' }]));
  assert.deepEqual((await readGmail(input(quiet, '9002'))).items, []);
  assert.ok(!quiet.urls.some((url) => url.pathname.endsWith('/messages')));
});

// The user files a client's threads under a label (Clients/Name): it, not the sender's domain, tells the project (#1885).
const labelled = messages.map((message, index) => ({ ...message, labelIds: [...((message as { labelIds?: string[] }).labelIds ?? []), ...[['Label_1', 'Label_2'], [], ['Label_3']][index]] }));
const labelledAnswer = (labels: [number, unknown]) => (url: URL): [number, unknown] => {
  if (url.pathname.endsWith('/labels')) return labels;
  if (url.pathname.endsWith('/profile')) return [200, { emailAddress: 'me@agency.example', historyId: '9002' }];
  if (url.pathname.endsWith('/messages')) return [200, { messages: labelled.map((message) => ({ id: message.id })) }];
  return [200, labelled.find((message) => url.pathname.endsWith(`/${message.id}`))];
};

test('gmail: each thread keeps the names of the user labels its messages carry, read once; system labels are not kept', async () => {
  const fetcher = stub(labelledAnswer([200, { labels: [
    { id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'Label_1', name: 'Clients/Groupe Client', type: 'user' },
    { id: 'Label_2', name: 'Interne', type: 'user' }, { id: 'Label_3', name: 'Outils/Google', type: 'user' },
  ] }]));
  const read = await readGmail(input(fetcher, '', { name: 'gmail', query: 'in:inbox' }));
  assert.deepEqual(read.items.map((item) => [item.externalId, item.lastFrom, item.labels]), [
    ['18c1a0000000a000', 'me', ['Clients/Groupe Client', 'Interne']],
    ['18c1a0000000b000', 'pm@agency.example', ['Outils/Google']],
  ], "the user's own reply keeps the thread's labels");
  assert.equal(fetcher.urls.filter((url) => url.pathname.endsWith('/labels')).length, 1);
});

test('gmail: labels that cannot be read leave the items without labels, the read going on', async () => {
  for (const answer of [[500, { error: { message: 'Backend Error' } }], [403, { error: { message: 'Insufficient Permission' } }]] as [number, unknown][]) {
    const read = await readGmail(input(stub(labelledAnswer(answer)), '', { name: 'gmail', query: 'in:inbox' }));
    assert.deepEqual(read.items.map((item) => [item.externalId, item.labels]), [['18c1a0000000a000', []], ['18c1a0000000b000', []]]);
    assert.equal(read.cursor, '9002');
  }
});

test('gmail: a historyId Google no longer keeps reads again from the query', async () => {
  const fetcher = stub(gmailAnswer(() => [404, { error: { message: 'Requested entity was not found.' } }]));
  const read = await readGmail(input(fetcher, '12'));
  assert.equal(read.items.length, 2);
  assert.equal(read.cursor, '9002');
});

test('calendar: a sync token reads the changes; a token gone (410) syncs again and keeps what changed since a day', async () => {
  const events = sample('calendar-events.json');
  const fetcher = stub((url) => {
    const token = url.searchParams.get('syncToken');
    if (token === 'gone') return [410, { error: { message: 'Sync token is no longer valid' } }];
    if (token === 'live') return [200, { items: [events.items[0]], nextSyncToken: 'live-2' }];
    return [200, { items: [...events.items, { id: 'old', updated: '2020-01-01T00:00:00Z', summary: 'Ancien' }], nextSyncToken: 'fresh' }];
  });
  const incremental = await readCalendar(input(fetcher, JSON.stringify({ primary: 'live' })));
  assert.deepEqual(incremental.items.map((item) => item.externalId), ['evt001']);
  assert.deepEqual(JSON.parse(incremental.cursor), { primary: 'live-2' });
  const resync = await readCalendar(input(fetcher, JSON.stringify({ primary: 'gone' })));
  assert.deepEqual(resync.items.map((item) => item.externalId), ['evt001', 'evt002']);
  assert.deepEqual(JSON.parse(resync.cursor), { primary: 'fresh' });
});

test('asana and slack: modified since or oldest the cursor, the next cursor the read\'s start less a margin', async () => {
  const asana = stub((url) => (url.pathname.endsWith('/users/me') ? [200, { data: { gid: '1100000000000001', workspaces: [{ gid: 'W1' }] } }] : [200, sample('asana-tasks.json')]));
  const tasks = await readAsana(input(asana, '2026-12-02T10:00:00Z'));
  assert.equal(tasks.items.length, 2);
  const listed = asana.urls.find((url) => url.pathname.endsWith('/tasks'))!;
  assert.equal(listed.searchParams.get('modified_since'), '2026-12-02T10:00:00Z');
  assert.equal(listed.searchParams.get('workspace'), 'W1');
  assert.equal(Date.parse(tasks.cursor) / 1000, NOW - CURSOR_MARGIN_SECONDS);

  const slack = stub((url) => {
    if (url.pathname.endsWith('auth.test')) return [200, { ok: true, user_id: 'U0ME00001' }];
    if (url.pathname.endsWith('conversations.list')) return [200, { ok: true, channels: [{ id: 'D0DM00001' }] }];
    return [200, sample('slack-history.json')];
  });
  const read = await readSlack(input(slack, '1764689000.000000'));
  const history = slack.urls.find((url) => url.pathname.endsWith('conversations.history'))!;
  assert.equal(history.searchParams.get('channel'), 'D0DM00001');
  assert.equal(history.searchParams.get('oldest'), '1764689000.000000');
  assert.ok(read.items.every((item) => item.addressed === 'to'));
  assert.equal(read.cursor, (NOW - CURSOR_MARGIN_SECONDS).toFixed(6));
});

test('slack: a conversation Slack will not show (the one with Slackbot) is skipped, the others read', async () => {
  const slack = stub((url) => {
    if (url.pathname.endsWith('auth.test')) return [200, { ok: true, user_id: 'U0ME00001' }];
    if (url.pathname.endsWith('conversations.list')) return [200, { ok: true, channels: [{ id: 'D0SLACKBOT' }, { id: 'D0DM00001' }] }];
    if (url.searchParams.get('channel') === 'D0SLACKBOT') return [200, { ok: false, error: 'channel_not_found' }];
    return [200, sample('slack-history.json')];
  });
  const read = await readSlack(input(slack, '1764689000.000000'));
  assert.ok(read.items.length > 0);
  assert.ok(read.items.every((item) => item.externalId.startsWith('D0DM00001:')));
});

// A fake Slack without chosen channels: one DM, two searches (my mentions, my own messages), the threads' replies; NOISE
// is a channel message that mentions nobody, which no call made by the read can return.
function slackWithMentions(search: (query: string) => [number, unknown] | null = () => null) {
  const replies = sample('slack-replies.json') as Record<string, unknown[]>;
  return stub((url) => {
    const method = url.pathname.split('/').pop();
    if (method === 'auth.test') return [200, { ok: true, user_id: 'U0ME00001' }];
    if (method === 'conversations.list') return [200, { ok: true, channels: [{ id: 'D0DM00001' }] }];
    if (method === 'conversations.history') {
      const channel = url.searchParams.get('channel');
      if (channel === 'C0NOISE01') return [200, { ok: true, messages: [{ user: 'U0AAA0004', text: 'qui veut un café ?', ts: '1764695000.000100' }] }];
      if (channel === 'G0PRIV001') return [200, { ok: true, messages: [{ user: 'U0AAA0001', text: '<@U0ME00001> il me faudrait 4 accès : repo GitHub, jeton Packages, WordPress, Ahrefs', ts: '1764691000.000100' }] }];
      if (channel === 'C0GONE001') return [200, { ok: false, error: 'not_in_channel' }];
      if (channel === 'C0SCOPE01') return [200, { ok: false, error: 'missing_scope' }];
      return [200, { ok: true, messages: [{ user: 'U0AAA0001', text: '<@U0ME00001> salut, tu as deux minutes ?', ts: '1764690000.000100' }] }];
    }
    if (method === 'search.messages') {
      const query = url.searchParams.get('query')!;
      return search(query) ?? [200, sample(query.startsWith('from:') ? 'slack-search-mine.json' : 'slack-search-mentions.json')];
    }
    if (method === 'conversations.replies') return [200, { ok: true, messages: replies[`${url.searchParams.get('channel')}:${url.searchParams.get('ts')}`] ?? [] }];
    return [200, { ok: false, error: `unknown_method ${method}` }];
  });
}

const SLACK_CASES: { name: string; key: string; expect: [string, string, string] | null }[] = [
  { name: 'a mention in a private channel is one item addressed to me', key: 'G0PRIV001:1764691000.000100', expect: ['1764691000.000100', 'U0AAA0001', 'to'] },
  { name: 'a channel message that mentions nobody gives nothing', key: 'C0NOISE01:1764695000.000100', expect: null },
  { name: 'a direct message is read as before, and its mention is the same item', key: 'D0DM00001:1764690000.000100', expect: ['1764690000.000100', 'U0AAA0001', 'to'] },
  { name: 'a new reply in a thread where I was mentioned earlier is one item on that reply', key: 'C0CHAN001:1764600000.000100', expect: ['1764692000.000200', 'U0AAA0003', 'none'] },
  { name: 'a new reply in a thread where I wrote is one item on that reply', key: 'C0CHAN002:1764500000.000100', expect: ['1764693000.000300', 'U0AAA0002', 'none'] },
];

for (const one of SLACK_CASES) {
  test(`slack without chosen channels: ${one.name}`, async () => {
    const slack = slackWithMentions();
    const read = await readSlack(input(slack, '1764689000.000000'));
    const found = read.items.filter((item) => item.externalId === one.key);
    assert.deepEqual(found.map((item) => [item.lastId, item.lastFrom, item.addressed]), one.expect ? [one.expect] : []);
    assert.equal(read.warning, undefined);
    assert.equal(new Set(read.items.map((item) => item.externalId)).size, read.items.length);
    assert.ok(!slack.urls.some((url) => url.pathname.endsWith('conversations.history') && !url.searchParams.get('channel')!.startsWith('D')));
  });
}

test('slack without chosen channels: the searches cover the thread window by day, sorted by time', async () => {
  const slack = slackWithMentions();
  await readSlack(input(slack, '1764689000.000000'));
  const searches = slack.urls.filter((url) => url.pathname.endsWith('search.messages'));
  assert.deepEqual(searches.map((url) => url.searchParams.get('query')), ['<@U0ME00001> after:2025-11-24', 'from:<@U0ME00001> after:2025-11-24']);
  assert.ok(searches.every((url) => url.searchParams.get('sort') === 'timestamp'));
  const replies = slack.urls.filter((url) => url.pathname.endsWith('conversations.replies'));
  assert.ok(replies.every((url) => url.searchParams.get('oldest') === '1764689000.000000' && !url.searchParams.get('channel')!.startsWith('D')));
});

test('slack without chosen channels: a token without search:read keeps the direct messages and says the scope to add', async () => {
  const slack = slackWithMentions(() => [200, { ok: false, error: 'missing_scope', needed: 'search:read', provided: 'im:history,im:read' }]);
  const read = await readSlack(input(slack, '1764689000.000000'));
  assert.deepEqual(read.items.map((item) => item.externalId), ['D0DM00001:1764690000.000100']);
  assert.match(read.warning ?? '', /Slack: mentions in channels are not read: add the search:read scope/);
  assert.equal(read.cursor, (NOW - CURSOR_MARGIN_SECONDS).toFixed(6));
});

test('slack with chosen channels: the channels, the direct messages, the mentions and the threads in one read, each message once', async () => {
  const slack = slackWithMentions();
  const read = await readSlack(input(slack, '1764689000.000000', { name: 'slack', channels: ['C0NOISE01', 'G0PRIV001'] }));
  const keys = read.items.map((item) => item.externalId);
  for (const key of ['C0NOISE01:1764695000.000100', 'D0DM00001:1764690000.000100', 'G0PRIV001:1764691000.000100', 'C0CHAN001:1764600000.000100', 'C0CHAN002:1764500000.000100']) assert.ok(keys.includes(key), key);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(read.warning, undefined);
  const histories = slack.urls.filter((url) => url.pathname.endsWith('conversations.history'));
  assert.deepEqual(histories.map((url) => url.searchParams.get('channel')), ['D0DM00001', 'C0NOISE01', 'G0PRIV001']);
  assert.ok(histories.every((url) => url.searchParams.get('oldest') === '1764689000.000000'));
});

test('slack with chosen channels: a channel Slack will not show is named in the warning, the rest read', async () => {
  const slack = slackWithMentions();
  const read = await readSlack(input(slack, '1764689000.000000', { name: 'slack', channels: ['C0GONE001', 'C0SCOPE01', 'C0NOISE01'] }));
  const keys = read.items.map((item) => item.externalId);
  for (const key of ['C0NOISE01:1764695000.000100', 'D0DM00001:1764690000.000100', 'G0PRIV001:1764691000.000100']) assert.ok(keys.includes(key), key);
  assert.match(read.warning ?? '', /Slack: chosen channels not read: C0GONE001 \(not_in_channel\), C0SCOPE01 \(missing_scope\)/);
  assert.equal(read.cursor, (NOW - CURSOR_MARGIN_SECONDS).toFixed(6));
});

test('a refused credential and a quota say what to do', async () => {
  const refused = stub(() => [200, { ok: false, error: 'invalid_auth' }]);
  await assert.rejects(readSlack(input(refused)), /Slack: the credential was refused \(auth\.test: invalid_auth\).*Settings › Credentials/);
  const quota = stub(() => [429, { errors: [{ message: 'Rate limit' }] }]);
  await assert.rejects(readAsana(input(quota)), /Asana: quota reached \(Rate limit\)/);
});

test('the day\'s events: timed and all-day, a declined or cancelled one left out, the visio link and who it is with', () => {
  const events = normalizeDayEvents([
    { id: 'a', summary: 'Démo du Hub', start: { dateTime: '2026-12-16T14:00:00+01:00' }, end: { dateTime: '2026-12-16T14:45:00+01:00' }, htmlLink: 'https://cal/a', hangoutLink: 'https://meet.google.com/abc',
      organizer: { self: true }, attendees: [{ self: true }, { displayName: 'Jeanne Perrin', email: 'f@x.com' }, { email: 'victor@initech.example.com' }] },
    { id: 'b', summary: 'Congés', start: { date: '2026-12-16' }, end: { date: '2026-12-17' }, organizer: { displayName: 'RH', email: 'rh@x.com' } },
    { id: 'c', summary: 'Refusé', start: { dateTime: '2026-12-16T09:00:00Z' }, end: { dateTime: '2026-12-16T10:00:00Z' }, attendees: [{ self: true, responseStatus: 'declined' }] },
    { id: 'd', status: 'cancelled', summary: 'Annulé', start: { dateTime: '2026-12-16T09:00:00Z' }, end: { dateTime: '2026-12-16T10:00:00Z' } },
    { id: 'e', summary: 'Teams', location: 'https://teams.microsoft.com/l/meetup-join/x', start: { dateTime: '2026-12-16T10:00:00Z' }, end: { dateTime: '2026-12-16T10:30:00Z' }, organizer: { email: 'oscar@vandelay.example.com' } },
  ]);
  assert.deepEqual(events.map((event) => [event.id, event.allDay, event.visio, event.who]), [
    ['a', false, 'https://meet.google.com/abc', 'Jeanne Perrin, victor'],
    ['b', true, '', 'RH'],
    ['e', false, 'https://teams.microsoft.com/l/meetup-join/x', 'oscar'],
  ]);
  assert.equal(events[0].start, Date.parse('2026-12-16T13:00:00Z') / 1000);
  assert.equal(events[0].end - events[0].start, 45 * 60);
  assert.equal(events[1].day, '2026-12-16');
});

test('the day\'s events are read in one window, expanded and by start time, with GET only', async () => {
  const fetcher = stub(() => [200, { items: [{ id: 'a', summary: 'A', start: { dateTime: '2026-12-16T14:00:00Z' }, end: { dateTime: '2026-12-16T15:00:00Z' } }] }]);
  const events = await readDayEvents('t', 1_000, 2_000, [], fetcher);
  assert.deepEqual(events.map((event) => event.id), ['a']);
  const url = fetcher.urls[0];
  assert.match(url.pathname, /\/calendars\/primary\/events$/);
  assert.equal(url.searchParams.get('singleEvents'), 'true');
  assert.equal(url.searchParams.get('orderBy'), 'startTime');
  assert.equal(url.searchParams.get('timeMin'), new Date(1_000_000).toISOString());
  assert.equal(url.searchParams.get('timeMax'), new Date(2_000_000).toISOString());
});

test('the tasks due: open ones assigned to me, due on or before the day, with their Asana projects', async () => {
  const fetcher = stub((url) => {
    if (url.pathname.endsWith('/users/me')) return [200, { data: { gid: 'me', workspaces: [{ gid: 'w1' }] } }];
    return [200, { data: [
      { gid: '1', name: 'Bouton', due_on: '2026-12-15', permalink_url: 'https://app.asana.com/1', projects: [{ gid: 'p1', name: 'LBE' }] },
      { gid: '2', name: 'Plus tard', due_on: '2027-01-30', projects: [] },
      { gid: '3', name: 'Sans date', due_on: null },
      { gid: '4', name: 'Faite', due_on: '2026-12-15', completed: true },
      { gid: '5', name: 'Heure', due_at: '2026-12-14T16:00:00Z', due_on: '2026-12-14' },
    ] }];
  });
  const tasks = await readDueTasks('t', '2026-12-20', fetcher);
  assert.deepEqual(tasks.map((task) => [task.gid, task.due, task.project?.name ?? '']), [['1', '2026-12-15', 'LBE'], ['5', '2026-12-14', '']]);
  assert.equal(tasks[1].link, 'https://app.asana.com/0/0/5');
  const list = fetcher.urls.find((url) => url.pathname.endsWith('/tasks'))!;
  assert.equal(list.searchParams.get('assignee'), 'me');
  assert.equal(list.searchParams.get('workspace'), 'w1');
  assert.equal(list.searchParams.get('completed_since'), 'now');
});

test('my tasks: every one assigned to me, undated or done lately, a subtask with its parent\'s project', async () => {
  const fetcher = stub((url) => {
    if (url.pathname.endsWith('/users/me')) return [200, { data: { gid: 'me', workspaces: [{ gid: 'w1' }] } }];
    return [200, { data: [
      { gid: '1', name: 'Sans date', due_on: null, notes: 'Deux\nlignes ', projects: [{ gid: 'p1', name: 'Acme' }] },
      { gid: '2', name: 'Faite', completed: true, completed_at: '2026-12-15T10:00:00Z', projects: [], parent: { projects: [{ gid: 'p2', name: 'Initech' }] } },
    ] }];
  });
  const { tasks, more } = await readMyTasks('t', '2026-12-10T00:00:00Z', fetcher);
  assert.deepEqual(tasks.map((task) => [task.gid, task.due, task.note, task.done, task.doneAt, task.project?.gid]), [['1', '', 'Deux\nlignes', false, null, 'p1'], ['2', '', '', true, Date.parse('2026-12-15T10:00:00Z') / 1000, 'p2']]);
  assert.equal(more, false);
  assert.equal(fetcher.urls[1].searchParams.get('completed_since'), '2026-12-10T00:00:00Z');
});

test('a task is closed in Asana only once Asana says so', async () => {
  const sent: [string, string, string][] = [];
  const answering = (status: number, body: unknown) => (async (url: string, init: RequestInit) => {
    sent.push([String(init.method), new URL(url).pathname, String(init.body)]);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  await setAsanaDone('t', '42', true, answering(200, { data: { completed: true } }));
  assert.deepEqual(sent, [['PUT', '/api/1.0/tasks/42', '{"data":{"completed":true}}']]);
  await assert.rejects(setAsanaDone('t', '42', true, answering(200, { data: { completed: false } })), /still open/);
  await assert.rejects(setAsanaDone('t', '42', true, answering(200, {})), /still open/);
  await assert.rejects(setAsanaDone('t', '42', true, answering(403, { errors: [{ message: 'Forbidden' }] })), { status: 403 });
  assert.deepEqual(['https://app.asana.com/0/12/34/f', 'https://app.asana.com/1/9/project/12/task/34?focus=true', '34', 'https://app.asana.com/0/12', 'https://example.com/a'].map(asanaTaskOf), ['34', '34', '34', '', '']);
});

test('asana search: the projects named like the query in each workspace, once each, GET only', async () => {
  const fetcher = stub((url) => {
    if (url.pathname.endsWith('/users/me')) return [200, { data: { gid: 'me', workspaces: [{ gid: 'w1' }, { gid: 'w2' }] } }];
    if (url.pathname.includes('/workspaces/w1/')) return [200, { data: [{ gid: '11', name: 'Acme – Site' }, { gid: '12', name: 'Acme – Ads' }] }];
    return [200, { data: [{ gid: '11', name: 'Acme – Site' }] }];
  });
  const found = await searchAsanaProjects('t', 'acme', fetcher);
  assert.deepEqual(found, [{ gid: '11', name: 'Acme – Site', client: '' }, { gid: '12', name: 'Acme – Ads', client: '' }]);
  const search = fetcher.urls.find((url) => url.pathname.endsWith('/workspaces/w1/typeahead'))!;
  assert.equal(search.searchParams.get('resource_type'), 'project');
  assert.equal(search.searchParams.get('query'), 'acme');
  assert.deepEqual(await searchAsanaProjects('t', 'zzz', stub((url) => (url.pathname.endsWith('/users/me') ? [200, { data: { workspaces: [{ gid: 'w1' }] } }] : [200, { data: [] }]))), []);
});

test('asana search and gmail labels: a refused credential throws what to do, never an empty list', async () => {
  const refused = stub(() => [401, { errors: [{ message: 'Not Authorized' }] }]);
  await assert.rejects(searchAsanaProjects('t', 'acme', refused), /Asana: the credential was refused/);
  await assert.rejects(gmailLabelNames('t', refused), /Gmail: the credential was refused/);
});

test("gmail labels: the user labels' names, sorted, system labels left out", async () => {
  const fetcher = stub(() => [200, { labels: [
    { id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'Label_2', name: 'Clients/Globex', type: 'user' }, { id: 'Label_1', name: 'Clients/Acme', type: 'user' },
  ] }]);
  assert.deepEqual(await gmailLabelNames('t', fetcher), ['Clients/Acme', 'Clients/Globex']);
});

test('how many mails each label got since a date, a page at most, an unknown label left out (#1896)', async () => {
  const fetcher = (async (url: string | URL) => {
    const { pathname, searchParams } = new URL(String(url));
    if (pathname.endsWith('/labels')) return Response.json({ labels: [{ id: 'L1', name: 'Clients/Acme', type: 'user' }, { id: 'L2', name: 'Vertige', type: 'user' }] });
    assert.equal(searchParams.get('q'), 'after:1000');
    return Response.json(searchParams.get('labelIds') === 'L1' ? { messages: [{ id: 'a' }, { id: 'b' }], nextPageToken: 'n' } : {});
  }) as typeof fetch;
  assert.deepEqual(await gmailLabelCounts('t', ['Clients/Acme', 'Vertige', 'Gone'], 1000.5, fetcher), { 'Clients/Acme': { count: 2, more: true }, Vertige: { count: 0, more: false } });
});
