import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SourceError, type DayEvent, type DueTask } from '@omac/conversation/sourceCards.ts';
import { CredentialUnavailable } from '@omac/conversation/credentials.ts';
import type { Item } from '@omac/conversation/triage.ts';
import { agendaOf, behind, dayMode, groupAsana, groupMails, keptEvents, live, projectMatcher, senderName } from './home.ts';

const PARIS = 'Europe/Paris';
const at = (iso: string) => Date.parse(iso) / 1000;

test('the hour rule: Bonjour and the day before 17 h, Bonsoir and tomorrow from 17 h, the morning again at midnight', () => {
  const cases: [string, 'morning' | 'evening', string, string][] = [
    ['2026-12-15T16:59:00+01:00', 'morning', '2026-12-15', '2026-12-15'],
    ['2026-12-15T17:00:00+01:00', 'evening', '2026-12-15', '2026-12-16'],
    ['2026-12-15T23:59:00+01:00', 'evening', '2026-12-15', '2026-12-16'],
    ['2026-12-16T00:00:00+01:00', 'morning', '2026-12-16', '2026-12-16'],
  ];
  for (const [instant, part, today, focus] of cases) {
    const mode = dayMode(at(instant), PARIS);
    assert.deepEqual([mode.part, mode.today, mode.focus], [part, today, focus], instant);
  }
});

test('the hour rule reads the given time zone, not the server\'s, and its days start at local midnight', () => {
  const mode = dayMode(at('2026-12-15T16:30:00Z'), PARIS);
  assert.equal(mode.part, 'evening');
  assert.equal(mode.todayStart, at('2026-12-15T00:00:00+01:00'));
  assert.equal(mode.tomorrowStart, at('2026-12-16T00:00:00+01:00'));
  assert.equal(mode.dayAfterStart, at('2026-12-17T00:00:00+01:00'));
  assert.equal(mode.tomorrow, '2026-12-16');
  assert.equal(mode.weekEnd, '2026-12-20');
  assert.equal(dayMode(at('2026-03-29T12:00:00+02:00'), PARIS).tomorrowStart - dayMode(at('2026-03-29T12:00:00+02:00'), PARIS).todayStart, 23 * 3600);
  assert.equal(dayMode(at('2026-12-15T16:30:00Z'), 'Not/AZone').timeZone, 'UTC');
});

const task = (gid: string, due: string, project = ''): DueTask => ({ gid, name: `t${gid}`, due, link: `https://app.asana.com/0/0/${gid}`, project: project ? { gid: project, name: `P${project}` } : null });
const TASKS = [task('1', '2026-12-15', 'a'), task('2', '2026-12-16', 'b'), task('3', '2026-12-18', 'a'), task('4', '2026-12-10', 'a'), task('5', '2026-12-14'), task('6', '2026-12-15', 'b'), task('7', '2026-12-15', 'a')];

test('Asana by due date: today, this week and late in the morning; tomorrow, still today and late in the evening', () => {
  const tiles = (gid: string) => (gid === 'a' ? 'LBE' : '');
  const cases: [string, [string, string[]][]][] = [
    ['2026-12-15T09:00:00+01:00', [['today', ['1', '7', '6']], ['week', ['2', '3']], ['late', ['4', '5']]]],
    ['2026-12-15T18:00:00+01:00', [['tomorrow', ['2']], ['today', ['1', '7', '6']], ['late', ['4', '5']]]],
  ];
  for (const [instant, expected] of cases) {
    const groups = groupAsana(TASKS, dayMode(at(instant), PARIS), tiles);
    assert.deepEqual(groups.map((group) => [group.key, group.projects.flatMap((project) => project.tasks.map((one) => one.gid))]), expected, instant);
  }
  const today = groupAsana(TASKS, dayMode(at('2026-12-15T09:00:00+01:00'), PARIS), tiles)[0];
  assert.deepEqual(today.projects.map((project) => [project.name, project.tile]), [['Pa', 'LBE'], ['Pb', '']]);
  assert.equal(today.count, 3);
});

const mail = (id: number, verdict: Item['verdict'], when: string, source = 'gmail'): Item => ({
  id, root: '/r', source, externalId: `x${id}`, lastId: `l${id}`, link: '', subject: `s${id}`, lastFrom: `"Nom ${id}" <n${id}@x.com>`, addressed: 'to', summary: '', at: at(when),
  verdict, confidence: 1, category: '', importance: 1, dueAt: null, reason: '', state: 'new', settledBy: 'poll', created: 0, updated: 0,
});

test('the day\'s mails by state: to handle, for information, the ignored ones only counted; yesterday and other sources left out', () => {
  const items = [
    mail(1, 'decide', '2026-12-15T08:55:00+01:00'), mail(2, 'inform', '2026-12-15T10:58:00+01:00'), mail(3, 'ignore', '2026-12-15T11:00:00+01:00'),
    mail(4, 'decide', '2026-12-15T10:15:00+01:00'), mail(5, 'decide', '2026-12-14T22:00:00+01:00'), mail(6, 'inform', '2026-12-15T09:00:00+01:00', 'slack'),
  ];
  const cases: string[] = ['2026-12-15T14:30:00+01:00', '2026-12-15T18:10:00+01:00'];
  for (const instant of cases) {
    const mails = groupMails(items, dayMode(at(instant), PARIS));
    assert.deepEqual([mails.toHandle.map((one) => one.id), mails.info.map((one) => one.id), mails.ignored, mails.total], [[4, 1], [2], 1, 4], instant);
  }
});

test('a sender is its display name, else the address before @', () => {
  const cases: [string, string][] = [['"Victor Delmas" <r@p.fr>', 'Victor Delmas'], ['Bitwarden <no-reply@bitwarden.com>', 'Bitwarden'], ['jeanne@example.com', 'jeanne'], ['', '']];
  for (const [from, name] of cases) assert.equal(senderName(from), name, from);
});

const event = (id: string, start: string, end: string, title = id): DayEvent => ({ id, title, start: at(start), end: at(end), allDay: false, day: '', link: '', visio: '', who: '' });
const EVENTS = [
  event('a', '2026-12-15T09:45:00+01:00', '2026-12-15T11:15:00+01:00', 'Hébergements Vandelay'),
  event('b', '2026-12-15T10:30:00+01:00', '2026-12-15T11:00:00+01:00'),
  event('c', '2026-12-15T19:30:00+01:00', '2026-12-15T22:30:00+01:00'),
  event('d', '2026-12-16T14:00:00+01:00', '2026-12-16T14:45:00+01:00', 'Démo Initech'),
];

test('the agenda: the day with what is past and the next one, tomorrow in one line; the evening leads with tonight and shows tomorrow', () => {
  const projects = projectMatcher([{ label: 'Vandelay', names: ['Vandelay'] }, { label: 'Initech', names: ['initech'] }]);
  const morning = agendaOf(EVENTS, dayMode(at('2026-12-15T14:30:00+01:00'), PARIS), at('2026-12-15T14:30:00+01:00'), projects);
  assert.deepEqual(morning.events.map((one) => [one.id, one.past, one.lane]), [['a', true, 0], ['b', true, 1], ['c', false, 0]]);
  assert.deepEqual([morning.next?.id, morning.remaining, morning.total, morning.tomorrow?.first?.id, morning.tomorrow?.count, morning.tonight.length], ['c', 1, 3, 'd', 1, 0]);
  assert.equal(morning.events[0].project, 'Vandelay');
  const evening = agendaOf(EVENTS, dayMode(at('2026-12-15T18:10:00+01:00'), PARIS), at('2026-12-15T18:10:00+01:00'), projects);
  assert.deepEqual([evening.day, evening.events.map((one) => one.id), evening.next?.id, evening.tonight.map((one) => one.id), evening.remaining, evening.tomorrow], ['2026-12-16', ['d'], 'd', ['c'], 1, null]);
  assert.equal(evening.next?.project, 'Initech');
});

test('a service that fails says why in one word: its key refused, asked to wait, or no answer (#1896)', async () => {
  const failing = (error: Error) => live(async () => {
    throw error;
  });
  const cause = async (error: Error) => {
    const read = await failing(error);
    return read.state === 'error' ? read.cause : read.state;
  };
  assert.equal(await cause(new SourceError('Asana: the credential was refused', 401)), 'refused');
  assert.equal(await cause(new SourceError('Asana: quota reached', 429)), 'quota');
  assert.equal(await cause(new SourceError('Asana: HTTP 503', 503)), 'unreachable');
  assert.equal(await cause(new TypeError('fetch failed')), 'unreachable');
  assert.equal(await cause(new CredentialUnavailable('none')), 'absent');
});

test('the agenda Claude gave is shown as its last read left it; an access gone, or a silence that lasts, says so (#2130)', async () => {
  const now = at('2026-12-15T14:30:00+01:00');
  const mode = dayMode(now, PARIS);
  const events = [event('before', '2026-12-14T09:00:00+01:00', '2026-12-14T10:00:00+01:00'), ...EVENTS, event('later', '2026-12-20T09:00:00+01:00', '2026-12-20T10:00:00+01:00')];
  const shown = async (cause: '' | 'claude_refused' | 'claude_silent', readAt: number | null) => {
    const read = await live(async () => ({ ids: keptEvents({ cause, error: 'x', readAt, events }, mode, now)?.map((one) => one.id) ?? null }));
    return read.state === 'ok' ? read.ids : read.state === 'error' ? read.cause : read.state;
  };
  assert.deepEqual(await shown('', now - 1800), ['a', 'b', 'c', 'd']);
  assert.deepEqual(await shown('claude_silent', now - 1800), ['a', 'b', 'c', 'd'], 'one pass missed');
  assert.equal(await shown('claude_silent', now - 4 * 3600), 'claude_silent');
  assert.equal(await shown('claude_refused', now - 1800), 'claude_refused');
  assert.equal(await shown('claude_silent', null), 'claude_silent');
  assert.equal(await shown('', null), null);
  const mails = (cause: '' | 'claude_refused' | 'claude_silent', ago: number) => behind({ cause, error: 'x', readAt: now - ago }, now)?.cause ?? null;
  assert.deepEqual([mails('', 9 * 3600), mails('claude_refused', 60), mails('claude_silent', 60), mails('claude_silent', 4 * 3600)], [null, 'claude_refused', null, 'claude_silent'], 'the mails say it too');
});
