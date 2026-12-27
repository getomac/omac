import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { act, toast } from './api.ts';
import { Button } from './Button.tsx';
import { Composer } from './conversation/index.ts';
import { projectOrchestrator } from './dashboard.ts';
import { domains, link } from './data.ts';
import { language, t, tn } from './i18n.ts';
import { Glyph, type IconName } from './icons.tsx';
import { projectOf, replyWithReport, type InboxMessage } from './inbox.ts';
import { useWide } from './Items.tsx';
import { SearchField } from './Lines.tsx';
import { DetailEmpty, ListLabel, ListLoading, ListRow, useRowInSight } from './ListDetail.tsx';
import { type JournalDay, type MailItem, excerptOf, journalDays, mailWhen, mailbox, rowOf, shownMail, unreadRows } from './mailbox.ts';
import { AUTHOR_NAMES, MessageContent, archiveMessages, markMessages, messageHandlers } from './Messages.tsx';
import { READ_FOLDERS, type ReadFolder } from './places.ts';
import { PanelContent, PanelRow, PanelToggle } from './SidePanel.tsx';
import { useSelector } from './store.ts';
import { type TriageItem, type TriageVerdict, type TriageView, projectName, reclassify, sourceLink, sourceName, useTriage } from './TriageFolder.tsx';
import type { Task } from './types.ts';
import { openProject } from './ui.ts';
import { go, useShown } from './address.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import './Mailbox.css';

// To read (#1760, the Inbox before it, #1088, #1560), as docs/mockups/cockpit-iso-vues.html draws it (#2022): the list and
// the row picked of To do and Agents (ListDetail.tsx). Wide, its panel holds the search and the folders (#2010): the journal,
// then what the incoming triage kept to know and what it ignored (#1507); its bar says the unread and archives all. The
// list by day, the sends of one title on one day one row with their count. A journal message open: Archive, Unread, Open its
// project, its sender, the earlier sends folded, its Markdown, and the reply to its project's companion at the foot. A
// triage item: It was to handle, Ignore / Keep from now on, its source, its summary and why. A phone: the list, the folders
// and the search over it, a row opened in its place with « ← To read ».

type Folder = { id: ReadFolder; icon: IconName; name: () => string };
const FOLDERS: Folder[] = [
  { id: 'messages', icon: 'chat', name: () => t('read.folder.journal') },
  { id: 'informed', icon: 'check', name: () => t('read.folder.kept') },
  { id: 'ignored', icon: 'hidden', name: () => t('read.folder.ignored') },
];
const VERDICTS: Record<'informed' | 'ignored', 'inform' | 'ignore'> = { informed: 'inform', ignored: 'ignore' };

const sameDay = (left: number, right: number) => new Date(left * 1000).toDateString() === new Date(right * 1000).toDateString();
// When a message came: the hour today, « hier 15:32 » yesterday, else its date.
function whenOf(at: number, now: number): string {
  const time = new Date(at * 1000).toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' });
  if (sameDay(at, now)) return time;
  if (sameDay(at, now - 86_400)) return t('todo.age.yesterday', { time });
  return mailWhen(at, language(), now * 1000);
}
function dayName(when: JournalDay<MailItem>['when']): string {
  if (when === 'today') return t('read.day.today');
  if (when === 'yesterday') return t('read.day.yesterday');
  const name = new Date(when * 1000).toLocaleDateString(language() || [], { weekday: 'long', day: 'numeric', month: 'long' });
  return name.charAt(0).toLocaleUpperCase() + name.slice(1);
}

// A send of the journal, and an item of the triage, as rows of the same list.
type Send = MailItem & { message: InboxMessage; project: string; author: string };
type Kept = MailItem & { item: TriageItem; project: string };

const sendOf = (message: InboxMessage, tasks: Task[]): Send => {
  const author = `${AUTHOR_NAMES[message.authorKind]()}${message.number ? ` #${message.number}` : ''}`;
  const project = projectOf(message, tasks);
  return {
    key: `messages:${message.id}`, source: 'messages', from: [project, author].filter(Boolean).join(' · '), title: message.title, excerpt: excerptOf(message.body, 200),
    at: message.at, unread: !message.read, message, project, author,
  };
};
const keptOf = (item: TriageItem, tasks: Task[]): Kept => ({
  key: `triage:${item.id}`, source: item.source, from: item.lastFrom === 'me' ? t('triage.from_me') : item.lastFrom || sourceName(item.source), title: item.subject || item.summary || t('triage.no_subject'),
  excerpt: item.summary, at: item.at, unread: false, item, project: projectName(item.root, tasks),
});

const hourOf = (at: number) => new Date(at * 1000).toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' });

// What stands before a row and a sender: its project's icon, else a letter's.
const Lead = ({ project, size }: { project: string; size: number }) => (project ? <ProjectIcon name={project} size={size} labelled /> : <Glyph name="messages" />);

// The head of what is open: its actions, its title, who sent it, for which project and when.
function Head({ actions, title, sender, project, note, at, now }: { actions: ReactNode; title: string; sender: string; project: string; note?: string; at: number; now: number }) {
  return (
    <header className="lire-head">
      <div className="lire-acts">{actions}</div>
      <h2 className="ld-heading">{title}</h2>
      <div className="lire-sender">
        <Lead project={project} size={24} />
        <span className="lire-sender-text"><b>{sender}</b><small>{[project, note].filter(Boolean).join(' · ')}</small></span>
        <time>{whenOf(at, now)}</time>
      </div>
    </header>
  );
}

const EARLIER: Record<string, (n: number) => string> = { today: (n) => tn('read.earlier.today', n), yesterday: (n) => tn('read.earlier.yesterday', n) };

// A journal message open: Archive, Unread, Open its project, ⋯; the earlier sends of its row folded; its Markdown; the
// reply to its project's companion.
function JournalDetail({ latest, earlier, tasks, now, mark, archive }: { latest: Send; earlier: Send[]; tasks: Task[]; now: number; mark: (ids: number[], read: boolean) => void; archive: (ids: number[]) => void }) {
  const [text, setText] = useState('');
  const message = latest.message;
  const companion = projectOrchestrator(tasks, message.root);
  const sends = [latest, ...earlier];
  const day = sameDay(latest.at, now) ? 'today' : sameDay(latest.at, now - 86_400) ? 'yesterday' : 'other';
  const reply = (said: string) => {
    if (!companion || !said.trim()) return;
    void act('feedback', [companion.path, replyWithReport(message, said)], t('messages.reply_sent'), { chat: true });
    setText('');
  };
  const more = (
    <details className="lire-more">
      <summary className="sp-tool" aria-label={t('read.more')} title={t('read.more')}><Glyph name="more" /></summary>
      <div className="more-menu lire-menu" role="menu">
        {message.authorKind === 'task' ? <button type="button" role="menuitem" onClick={() => messageHandlers.onOpenTask(message)}>{t('messages.open_task')}</button> : null}
        {messageHandlers.onTask ? <button type="button" role="menuitem" onClick={() => messageHandlers.onTask?.(message)}>{t('messages.make_task')}</button> : null}
        <button type="button" role="menuitem" onClick={() => mark(sends.map((one) => one.message.id), true)}>{t('messages.mark_read')}</button>
      </div>
    </details>
  );
  return (
    <>
      <div className="lire-scroll"><div>
      <Head
        title={message.title} sender={latest.author} project={latest.project} at={latest.at} now={now}
        actions={(
          <>
            <Button tone="ghost" onClick={() => archive(sends.map((one) => one.message.id))}><Glyph name="archive" />{t('messages.archive')}</Button>
            <Button tone="ghost" onClick={() => mark([message.id], false)}><Glyph name="unread" />{t('mail.unread_one')}</Button>
            {latest.project ? <Button tone="ghost" className="lire-open" onClick={() => openProject(latest.project)}><Glyph name="folder" />{t('read.open_project', { project: latest.project })}</Button> : null}
            {more}
          </>
        )}
      />
      {earlier.length ? (
        <details className="lire-older">
          <summary><Glyph name="chevron" />{(EARLIER[day] ?? ((n: number) => tn('read.earlier.day', n)))(earlier.length)}</summary>
          {earlier.map((one) => <div key={one.key} className="lire-old"><time>{hourOf(one.at)}</time>{excerptOf(one.message.body, 120)}</div>)}
        </details>
      ) : null}
      <div className="lire-md"><MessageContent message={message} handlers={messageHandlers} /></div>
      </div></div>
      <div className="lire-comp">
        <Composer value={text} onChange={setText} onSend={(said) => reply(said)}
          placeholder={companion ? t('read.reply_to', { project: latest.project }) : t('read.no_companion')}
          labels={{ send: t('messages.reply'), sendLabel: t('messages.reply'), sendTitle: t('messages.reply'), sendIcon: <Glyph name="send" /> }} />
      </div>
    </>
  );
}

const MOVES: Record<'inform' | 'ignore', { to: TriageVerdict; label: () => string }> = {
  inform: { to: 'ignore', label: () => t('read.ignore_now') },
  ignore: { to: 'inform', label: () => t('read.keep_now') },
};
const WHY: Record<'inform' | 'ignore', () => string> = { inform: () => t('read.why.inform'), ignore: () => t('read.why.ignore') };

// A triage item open: It was to handle, Ignore (or Keep) from now on, its source; its summary; why it was put there.
function TriageDetail({ entry, verdict, now }: { entry: Kept; verdict: 'inform' | 'ignore'; now: number }) {
  const [busy, setBusy] = useState(false);
  const { item } = entry;
  const move = (to: TriageVerdict) => {
    setBusy(true);
    reclassify(item, to).catch((error: Error) => toast(error.message, true)).finally(() => setBusy(false));
  };
  const link = sourceLink(item.link);
  return (
    <div className="lire-scroll"><div>
      <Head
        title={entry.title} sender={entry.from} project={entry.project} note={t('read.triage_note')} at={entry.at} now={now}
        actions={(
          <>
            <Button tone="ghost" disabled={busy} onClick={() => move('decide')}><Glyph name="inbox" />{t('read.was_decide')}</Button>
            <Button tone="ghost" disabled={busy} onClick={() => move(MOVES[verdict].to)}><Glyph name={verdict === 'ignore' ? 'check' : 'hidden'} />{MOVES[verdict].label()}</Button>
            {link ? <a className="lire-out" href={link} target="_blank" rel="noopener noreferrer">{sourceName(item.source)}<Glyph name="external" /></a> : null}
          </>
        )}
      />
      {item.summary ? <div className="lire-md"><div className="md"><p>{item.summary}</p></div></div> : null}
      {item.reason ? <div className="lire-why"><small>{WHY[verdict]()}</small><p>{item.reason}</p></div> : null}
    </div></div>
  );
}

const EMPTY: Record<ReadFolder, { title: () => string; note: () => string }> = {
  messages: { title: () => t('read.empty.journal'), note: () => t('read.empty.journal_note') },
  informed: { title: () => t('read.empty.kept'), note: () => t('read.empty.kept_note') },
  ignored: { title: () => t('read.empty.ignored'), note: () => t('read.empty.ignored_note') },
};

type ListRow = { key: string; entry: Send | Kept; earlier: Send[]; unread: boolean };

// What the view reads and where it goes: the Core and the address by default, a demo's own (Messages.demo.tsx).
export type ReadData = { inbox: InboxMessage[]; tasks: Task[]; triage: TriageView; loading?: boolean; mark?: (ids: number[], read: boolean) => void; archive?: (ids: number[]) => void };
export type ReadNav = { source: string; mail: string; go: (to: { source?: ReadFolder; mail: string }) => void };

function CoreRead() {
  const data = { inbox: useSelector(domains, (state) => state.inbox), tasks: useSelector(domains, (state) => state.tasks), triage: useTriage(), loading: !useSelector(link, (state) => state.loaded) };
  const shown = useShown();
  return <ReadView data={data} nav={{ source: shown.source, mail: shown.mail, go }} />;
}

// The view on the Core's data, or on a demo's (DATA, NAV) without any /api route.
export function MailboxList(props: { wide?: boolean; now?: number; data?: ReadData; nav?: ReadNav } = {}) {
  return props.data && props.nav ? <ReadView {...props} data={props.data} nav={props.nav} /> : <CoreRead />;
}

function ReadView({ wide: asked, now: given, data, nav }: { wide?: boolean; now?: number; data: ReadData; nav: ReadNav }) {
  const query = useSelector(mailbox, (state) => state.query);
  const source: ReadFolder = (READ_FOLDERS as string[]).includes(nav.source) ? (nav.source as ReadFolder) : 'messages';
  const open = nav.mail;
  const screenWide = useWide();
  const wide = asked ?? screenWide;
  const { inbox, tasks, triage } = data;
  const mark = data.mark ?? markMessages;
  const archive = data.archive ?? ((ids: number[]) => archiveMessages(ids, true));
  const now = given ?? Date.now() / 1000;
  const detail = useRef<HTMLElement>(null);
  const [arrive, setArrive] = useState(0);
  const sends = inbox.map((message) => sendOf(message, tasks));
  const journal = journalDays(sends, now * 1000);
  const kept = { informed: (triage.items.inform ?? []).map((item) => keptOf(item, tasks)), ignored: (triage.items.ignore ?? []).map((item) => keptOf(item, tasks)) };
  const counts: Record<ReadFolder, number> = { messages: journal.reduce((sum, day) => sum + day.rows.length, 0), informed: kept.informed.length, ignored: kept.ignored.length };
  const unread = unreadRows(journal);
  const days: JournalDay<Send | Kept>[] = source === 'messages'
    ? journalDays(shownMail(sends, { query, unread: false }), now * 1000)
    : journalDays(shownMail(kept[source], { query, unread: false }), now * 1000).map((day) => ({ ...day, rows: day.rows.flatMap(({ latest, earlier }) => [latest, ...earlier].map((one) => ({ latest: one, earlier: [], unread: false }))) }));
  const rows: ListRow[] = days.flatMap((day) => day.rows.map((row) => ({ key: row.latest.key, entry: row.latest, earlier: row.earlier as Send[], unread: row.unread })));
  const openAsked = open ? rowOf(days, open) : undefined;
  const openRow = openAsked ? rows.find((row) => row.key === openAsked.latest.key) : wide ? rows[0] : undefined;
  const picked = openRow?.key ?? '';
  const list = useRowInSight(wide ? picked : '');
  // Opening a row marks its sends read: the counts and the rail's badge follow.
  useEffect(() => {
    if (!openRow || openRow.entry.source !== 'messages') return;
    const ids = [openRow.entry as Send, ...openRow.earlier].filter((one) => one.unread).map((one) => one.message.id);
    if (ids.length) mark(ids, true);
  }, [picked]);
  useEffect(() => { detail.current?.querySelector('.lire-scroll')?.scrollTo?.({ top: 0 }); }, [picked]);
  const pick = (key: string) => {
    if (key === picked && wide) return;
    setArrive((n) => n + 1);
    nav.go({ mail: key });
  };
  const nextAfterArchive = () => {
    const at = rows.findIndex((row) => row.key === picked);
    nav.go({ mail: rows[at + 1]?.key ?? rows[at - 1]?.key ?? '' });
  };
  const folder = source in VERDICTS ? VERDICTS[source as 'informed' | 'ignored'] : null;
  const opened = openRow ? (
    <article key={`${picked}:${arrive}`} className={`lire-detail${arrive ? ' arrive' : ''}`}>
      {folder ? <TriageDetail entry={openRow.entry as Kept} verdict={folder} now={now} /> : <JournalDetail latest={openRow.entry as Send} earlier={openRow.earlier} tasks={tasks} now={now} mark={mark} archive={(ids) => { archive(ids); nextAfterArchive(); }} />}
    </article>
  ) : null;
  const empty = <DetailEmpty title={query ? t('mail.none_found') : EMPTY[source].title()} note={query ? undefined : EMPTY[source].note()} />;
  const archivable = source === 'messages' ? sends.filter((one) => shownMail([one], { query, unread: false }).length) : [];
  const openFolder = (id: ReadFolder) => { setArrive((n) => n + 1); nav.go({ source: id, mail: '' }); };
  const search = <SearchField value={query} placeholder={t('read.search')} label={t('mail.search')} onChange={(next) => mailbox.set({ query: next })} />;
  const bar = (
    <div className="view-bar ld-bar lire-bar">
      {wide ? <PanelToggle /> : null}
      <h1>{t('view.messages')}</h1>
      <span className="lire-sum">{source === 'messages' ? `${unread} ${tn('read.unread_word', unread)}` : FOLDERS.find((one) => one.id === source)?.name()}</span>
      {source === 'messages' ? <Button className="lire-all" disabled={!archivable.length} onClick={() => archive(archivable.map((one) => one.message.id))}><Glyph name="archive" />{t('read.archive_all')}</Button> : null}
      {wide ? null : (
        <div className="lire-seg" role="tablist" aria-label={t('mail.folders')}>
          {FOLDERS.map((one) => (
            <button key={one.id} type="button" role="tab" data-source={one.id} aria-selected={source === one.id} className={source === one.id ? 'on' : undefined} onClick={() => openFolder(one.id)}>
              {one.name()} <small>{counts[one.id]}</small>
            </button>
          ))}
        </div>
      )}
      {wide ? null : search}
    </div>
  );
  const rowsShown = (
    <aside ref={list} className="ld-list" aria-label={FOLDERS.find((one) => one.id === source)?.name()}>
      {days.map((day) => (
        <Fragment key={String(day.when)}>
          <ListLabel label={dayName(day.when)} />
          {day.rows.map(({ latest, earlier, unread: isUnread }) => (
            <ListRow key={latest.key} id={latest.key} cut lead={<Lead project={latest.project} size={20} />} title={latest.title} excerpt={latest.excerpt} meta={folder ? [latest.project, latest.from].filter(Boolean).join(' · ') : latest.from} quiet={!isUnread}
              end={<><time>{hourOf(latest.at)}</time>{earlier.length ? <span>×{1 + earlier.length}</span> : null}{isUnread ? <i className="ld-unread" role="img" aria-label={t('mail.unread_one')} /> : null}</>}
              on={wide && latest.key === picked} onOpen={() => pick(latest.key)} />
          ))}
        </Fragment>
      ))}
      {data.loading && !rows.length ? <ListLoading label={t('view.messages')} /> : rows.length || wide ? null : empty}
    </aside>
  );
  if (!wide) {
    return (
      <div className="lire-frame">
        <div className="lire">
          {opened ? (
            <section ref={detail} className="lire-reader">
              <button type="button" className="mail-back lire-back" onClick={() => nav.go({ mail: '' })}><Glyph name="back" />{t('view.messages')}</button>
              {opened}
            </section>
          ) : (
            <>
              {bar}
              {rowsShown}
            </>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="lire-frame">
      <PanelContent title={t('view.messages')}>
        {search}
        {FOLDERS.map((one) => <PanelRow key={one.id} icon={one.icon} label={one.name()} count={counts[one.id] || undefined} on={source === one.id} onClick={() => openFolder(one.id)} />)}
      </PanelContent>
      <div className="lire wide">
        {bar}
        <div className="ld-body">
          {rowsShown}
          <section ref={detail} className="lire-reader">{opened ?? (rows.length || data.loading ? null : empty)}</section>
        </div>
      </div>
    </div>
  );
}
