import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { act, api, session, toast } from './api.ts';
import { clock } from './Chat.tsx';
import { Button } from './Button.tsx';
import { inlineImage } from './attachmentLink.ts';
import { ImageStrip } from './ImageViewer.tsx';
import { EXTENSION } from './extend.tsx';
import { Markdown } from './conversation/index.ts';
import { domains } from './data.ts';
import { language, t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { LessonDecision } from './Lessons.tsx';
import { journalDays, unreadRows } from './mailbox.ts';
import { projectOf, replyAction, replyTarget, type AuthorKind, type InboxMessage } from './inbox.ts';
import { Pill } from './Pill.tsx';
import { queryClient } from './query.ts';
import { useSelector } from './store.ts';
import type { Task } from './types.ts';
import { leaveFor, select } from './ui.ts';
import './Messages.css';

export const AUTHOR_NAMES: Record<AuthorKind, () => string> = { task: () => t('messages.author.task'), orchestrator: () => t('messages.author.orchestrator'), routine: () => t('messages.author.routine'), omac: () => 'omac' };

const fileUrl = (message: InboxMessage, name: string) => `/api/inbox/file?id=${message.id}&name=${encodeURIComponent(name)}&token=${encodeURIComponent(session.get().token)}`;

export type MessageHandlers = {
  onRead: (message: InboxMessage, read: boolean) => void;
  onArchive: (message: InboxMessage, archived: boolean) => void;
  onReply: (message: InboxMessage, text: string) => void;
  onTask?: (message: InboxMessage) => void;
  onOpenTask: (message: InboxMessage) => void;
  onCards?: (message: InboxMessage) => void;
  fileUrl?: (message: InboxMessage, name: string) => string;
};

// What a message holds, without what can be done with it (To read draws its own bar and composer, #1760): the lesson it
// asks about, its Markdown, its images (thumbnails that open the viewer), its other files, the cards of To do it created.
export function MessageContent({ message, handlers }: { message: InboxMessage; handlers: MessageHandlers }) {
  const files = handlers.fileUrl ?? fileUrl;
  const images = message.files.filter(({ name }) => inlineImage(name));
  const others = message.files.filter(({ name }) => !inlineImage(name));
  return (
    <>
      {message.lesson ? <LessonDecision key={message.lesson.id} lesson={message.lesson} /> : null}
      <div className="message-body">{message.body ? EXTENSION.messageBody(message.root, <Markdown text={message.body} />) : <p className="none">{t('messages.no_body')}</p>}</div>
      <ImageStrip label={t('chat.files')} images={images.map(({ name }) => ({ url: files(message, name), name }))} />
      {others.length ? (
        <ul className="message-files">
          {others.map(({ name }) => (
            <li key={name}><a href={files(message, name)} target="_blank" rel="noreferrer">{name}</a></li>
          ))}
        </ul>
      ) : null}
      {message.cards && handlers.onCards ? <button className="message-cards" onClick={() => handlers.onCards?.(message)}><Glyph name="inbox" />{tn('read.cards', message.cards)}<Glyph name="chevron" /></button> : null}
    </>
  );
}

// What a message says and what can be done with it: its Markdown, its images (thumbnails that open the viewer), its other
// files, the cards of To do it created (#1560), the actions, the reply to its task's agent or its project's companion.
export function MessageBody({ message, tasks, handlers }: { message: InboxMessage; tasks: Task[]; handlers: MessageHandlers }) {
  const [text, setText] = useState('');
  const target = replyTarget(message, tasks);
  const toCompanion = !!target && message.authorKind !== 'task';
  return (
    <>
      <MessageContent message={message} handlers={handlers} />
      <div className="message-actions">
        {target ? <Button tone="ghost" onClick={() => handlers.onOpenTask(message)}>{t('messages.open_task')}</Button> : null}
        <Button tone="ghost" onClick={() => handlers.onRead(message, !message.read)}>{message.read ? t('messages.mark_unread') : t('messages.mark_read')}</Button>
        <Button tone="ghost" onClick={() => handlers.onArchive(message, !message.archived)}>{message.archived ? t('messages.unarchive') : t('messages.archive')}</Button>
        {handlers.onTask ? <Button tone="ghost" onClick={() => handlers.onTask?.(message)}>{t('messages.make_task')}</Button> : null}
      </div>
      <form className="message-reply" onSubmit={(event) => { event.preventDefault(); if (replyAction(message, tasks, text)) { handlers.onReply(message, text); setText(''); } }}>
        <textarea value={text} rows={2} disabled={!target} placeholder={target ? (toCompanion ? t('read.reply_companion_placeholder') : t('messages.reply_placeholder')) : t('messages.no_one_to_reply')} onChange={(event) => setText(event.target.value)} />
        <Button type="submit" disabled={!target || !text.trim()}>{toCompanion ? t('read.reply_companion') : t('messages.reply')}</Button>
      </form>
    </>
  );
}

export const messageFrom = (message: InboxMessage, tasks: Task[]) =>
  [projectOf(message, tasks), AUTHOR_NAMES[message.authorKind](), message.number ? `#${message.number}` : ''].filter(Boolean).join(' · ');

export function MessageCard({ message, tasks, open = false, handlers }: { message: InboxMessage; tasks: Task[]; open?: boolean; handlers: MessageHandlers }) {
  return (
    <details className={`message${message.read ? '' : ' unread'}`} open={open} onToggle={(event) => { if ((event.currentTarget as HTMLDetailsElement).open && !message.read) handlers.onRead(message, true); }}>
      <summary>
        {message.error ? <Pill tone="bad">{t('messages.error')}</Pill> : null}
        {message.important ? <Pill tone="warn">{t('messages.important')}</Pill> : null}
        <span className="message-title">{message.title}</span>
        <span className="message-from">{messageFrom(message, tasks)}</span>
        <span className="message-at">{clock(message.at, language())}</span>
      </summary>
      <MessageBody message={message} tasks={tasks} handlers={handlers} />
    </details>
  );
}

const post = (route: string, body: object) => api(route, body).then(() => queryClient.invalidateQueries({ queryKey: ['inbox'] }));

// Several messages at once, from To read's selection and its Archive all.
export const markMessages = (ids: number[], read: boolean) => void post('/api/inbox/read', { ids, read });
export const archiveMessages = (ids: number[], archived: boolean) => void post('/api/inbox/archive', { ids, archived });

export const messageHandlers: MessageHandlers = {
  onRead: (message, read) => void post('/api/inbox/read', { ids: [message.id], read }),
  onArchive: (message, archived) => void post('/api/inbox/archive', { ids: [message.id], archived }),
  onReply: (message, text) => {
    const action = replyAction(message, domains.get().tasks, text);
    if (action) void act(action.verb, action.args, t('messages.reply_sent'), { chat: action.chat });
  },
  onCards: () => leaveFor('todo'),
  // What the product makes of a message (extend.tsx, messageTask: omac's issue drafted from it).
  get onTask() {
    return EXTENSION.messageTask ?? undefined;
  },
  onOpenTask: (message) => {
    const target = replyTarget(message, domains.get().tasks);
    if (!target) return toast(t('messages.no_one_to_reply'), true);
    leaveFor('agents');
    select(target.path);
  },
};

export function useArchivedMessages(on: boolean) {
  return useQuery({
    queryKey: ['inbox', 'archived'],
    queryFn: async () => (await api<{ ok: boolean; messages: InboxMessage[] }>('/api/inbox?archived=1')).messages ?? [],
    enabled: on,
    refetchInterval: 15000,
  });
}

// The unread rows of To read's journal (#1760), for the navigation's count: the live `inbox` domain holds what is not
// archived, the sends of one title on one day are one row.
export const messageItem = (message: InboxMessage) => ({ key: `messages:${message.id}`, source: 'messages', from: '', title: message.title, excerpt: '', at: message.at, unread: !message.read && !message.archived });
export const useUnreadMessages = () => unreadRows(journalDays(useSelector(domains, (state) => state.inbox).map(messageItem)));
