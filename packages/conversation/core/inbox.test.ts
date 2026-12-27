import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '@omac/base/db.ts';
import { warnExpiring } from '@omac/agents/tokens.ts';
import { archive, attachmentNames, attachmentPath, inboxNotify, inboxStamp, listMessages, markRead, postMessage } from './inbox.ts';

const memory = () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  return db;
};

test('a message is written, listed unread, read and archived', () => {
  const db = memory();
  const id = postMessage(db, { authorKind: 'task', author: 'claude', root: '/shop', path: '/w/12', number: 12, title: ' Found a bug ', body: '**x**', important: true }, 100);
  const [message] = listMessages(db);
  assert.equal(message.title, 'Found a bug');
  assert.deepEqual([message.read, message.archived, message.important, message.number], [false, false, true, 12]);
  const before = inboxStamp(db);
  markRead(db, [id], true, 200);
  assert.notEqual(inboxStamp(db), before);
  assert.equal(listMessages(db)[0].read, true);
  markRead(db, [id], false, 300);
  assert.equal(listMessages(db)[0].read, false);
  archive(db, [id], true, 400);
  assert.deepEqual([listMessages(db).length, listMessages(db, { archived: true }).length], [0, 1]);
});

test('a message says its importance and deadline; an important one without importance counts as 2, any other as 1', () => {
  const db = memory();
  postMessage(db, { authorKind: 'orchestrator', title: 'plain' }, 100);
  postMessage(db, { authorKind: 'orchestrator', title: 'important', important: true }, 101);
  postMessage(db, { authorKind: 'orchestrator', title: 'critical', important: true, importance: 3, dueAt: 5000 }, 102);
  const byTitle = Object.fromEntries(listMessages(db).map((message) => [message.title, [message.importance, message.dueAt]]));
  assert.deepEqual(byTitle, { plain: [1, null], important: [2, null], critical: [3, 5000] });
});

test('an empty title or an unknown author is refused and nothing is written', () => {
  const db = memory();
  assert.throws(() => postMessage(db, { authorKind: 'task', title: '  ' }, 1), /needs a title/);
  assert.throws(() => postMessage(db, { authorKind: 'stranger', title: 'x' }, 1), /unknown author/);
  assert.equal(listMessages(db).length, 0);
});

test('only an attachment the message lists is served', (t) => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-inbox-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const source = path.join(state, 'result.csv');
  fs.writeFileSync(source, 'a,b\n');
  const db = memory();
  const id = postMessage(db, { authorKind: 'task', title: 'r', files: [source] }, 1, state);
  assert.equal(attachmentPath(db, state, id, 'result.csv'), path.join(state, 'inbox', String(id), 'result.csv'));
  assert.equal(attachmentPath(db, state, id, '../omac.db'), null);
});

test('two attachments of the same name are both kept, under names of their own', (t) => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-inbox-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  for (const folder of ['a', 'b']) {
    fs.mkdirSync(path.join(state, folder));
    fs.writeFileSync(path.join(state, folder, 'bilan.pdf'), folder);
  }
  const db = memory();
  const id = postMessage(db, { authorKind: 'task', title: 'r', files: [path.join(state, 'a/bilan.pdf'), path.join(state, 'b/bilan.pdf')] }, 1, state);
  assert.deepEqual(listMessages(db)[0].files, [{ name: 'bilan.pdf' }, { name: 'bilan-2.pdf' }]);
  assert.deepEqual(['bilan.pdf', 'bilan-2.pdf'].map((name) => fs.readFileSync(attachmentPath(db, state, id, name)!, 'utf8')), ['a', 'b']);
  assert.deepEqual(attachmentNames(['x/notes', 'y/notes', 'z/notes-2']), ['notes', 'notes-2', 'notes-2-2']);
});

test('a message whose second attachment cannot be copied is not posted, and nothing is left behind', (t) => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'omac-inbox-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const first = path.join(state, 'first.csv');
  fs.writeFileSync(first, 'a,b\n');
  const db = memory();
  assert.throws(() => postMessage(db, { authorKind: 'task', title: 'r', files: [first, path.join(state, 'gone.csv')] }, 1, state), /ENOENT/);
  assert.equal(listMessages(db).length, 0);
  assert.deepEqual(fs.readdirSync(path.join(state, 'inbox')), []);
  const id = postMessage(db, { authorKind: 'task', title: 'r', files: [first] }, 2, state);
  assert.deepEqual([listMessages(db).length, fs.readdirSync(path.join(state, 'inbox'))], [1, [String(id)]]);
});

test('a message whose attachments do not read is still listed with its text', () => {
  const db = memory();
  const id = postMessage(db, { authorKind: 'task', title: 'kept', body: 'the text' }, 1);
  postMessage(db, { authorKind: 'task', title: 'other' }, 2);
  db.prepare('UPDATE inbox_messages SET files = ? WHERE id = ?').run('[{"name":"bil', id);
  const kept = listMessages(db).find((message) => message.id === id);
  assert.deepEqual([kept?.body, kept?.files, listMessages(db).length], ['the text', [], 2]);
  assert.equal(attachmentPath(db, '/nowhere', id, 'bil'), null);
});

test('a setup-token about to expire is an important message of omac, once per title, read or not', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const now = Date.parse('2026-11-20T12:00:00Z') / 1000;
  const tokens = [{ id: 'claude-perso', created: '2025-12-10' }];
  assert.equal(warnExpiring(tokens, now, inboxNotify(db, now)), 1);
  markRead(db, listMessages(db).map((message) => message.id), true, now);
  assert.equal(warnExpiring(tokens, now + 86_400, inboxNotify(db, now + 86_400)), 0);
  const [message] = listMessages(db);
  assert.deepEqual([message.authorKind, message.important, message.title], ['omac', true, 'The setup-token of claude-perso expires on 2026-12-10']);
});
