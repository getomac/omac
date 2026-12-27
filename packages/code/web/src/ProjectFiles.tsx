// The files of a project's folder on its home page (#1691): a tree read one folder at a time as it unfolds (#1696), a path
// of crumbs to the current folder and a button to go up, a filter by name, a file opened beside it
// (a text edited in place and saved only once the server read it back, #1690; an image or a PDF shown; anything else
// downloaded), files dropped anywhere on the tile or picked uploaded with their progress, a menu per row (rename or move,
// download, delete). The folder's repos (dev/) and a project that is a repo are read only. FileOps does the calls: the
// server's (projectFileOps), or a demo's own.

import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { EmptyState } from '@omac/cockpit/web/EmptyState.tsx';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { SearchField } from '@omac/cockpit/web/Lines.tsx';
import { language, t, tn } from '@omac/cockpit/web/i18n.ts';
import { sizeText } from '@omac/cockpit/web/sizes.ts';
import { shortMoment } from '@omac/cockpit/web/routines.ts';
import { PageActions, TabTools } from './ProjectTabs.tsx';
import { SaveMark, type Saved } from '@omac/cockpit/web/SaveMark.tsx';
import { Skeleton } from '@omac/cockpit/web/Skeleton.tsx';
import { session, toast } from '@omac/cockpit/web/api.ts';
import { aboutDemo } from '@omac/cockpit/web/demo.ts';
import { lastAsked } from './lastAsked.ts';

export type FileEntry = { path: string; kind: 'file' | 'folder'; size: number; at: number; readOnly: boolean };
// One folder as the server reads it (GET /api/project/files?dir=…): its direct entries, the first TREE_MAX of TOTAL.
export type FolderListing = { entries: FileEntry[]; writable: boolean; truncated?: boolean; total?: number };
export type FileOps = {
  list: (folder: string) => Promise<FolderListing>;
  read: (path: string) => Promise<Blob>;
  save: (path: string, text: string) => Promise<{ size: number }>;
  upload: (path: string, file: File, progress: (done: number) => void) => Promise<{ path: string }>;
  folder: (path: string) => Promise<void>;
  move: (from: string, to: string) => Promise<void>;
  remove: (path: string) => Promise<void>;
  download: (path: string) => void;
};

const TEXT = /\.(md|markdown|txt|csv|tsv|json|ya?ml|toml|ini|log|html?|css|js|ts|tsx|jsx|py|sh|sql|xml)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const PDF = /\.pdf$/i;
const TEXT_MAX = 1_000_000;

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const joined = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
const HOUR = 3600;
const clockOf = (epoch: number) => new Date(epoch * 1000).toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' });

// When a file last changed, short (#1757): « il y a 2 h » within six hours, then « aujourd'hui 07:00 », « hier 18:12 »,
// « lun. 09:40 » within the week, else its date.
export function fileMoment(at: number, now: number): string {
  if (now - at < HOUR) return t('deck.ago.min', { n: String(Math.max(1, Math.round((now - at) / 60))) });
  if (now - at < 6 * HOUR) return t('deck.ago.h', { n: String(Math.round((now - at) / HOUR)) });
  const said = shortMoment(at, now, language());
  const day = new Date(at * 1000).toDateString();
  if (day === new Date(now * 1000).toDateString()) return `${t('routines.row.today')} ${clockOf(at)}`;
  return now - at < 7 * 24 * HOUR ? `${said} ${clockOf(at)}` : said;
}

// What the explorer knows of a folder: being read, read, or not readable.
export type Listing = { state: 'loading' } | { state: 'error'; message: string } | ({ state: 'ready' } & FolderListing);
export type Row =
  | { kind: 'entry'; entry: FileEntry; depth: number }
  | { kind: 'loading'; folder: string; depth: number }
  | { kind: 'error'; folder: string; depth: number; text: string }
  | { kind: 'more'; folder: string; depth: number; shown: number; total: number };

const byName = (a: FileEntry, b: FileEntry) => (a.kind === b.kind ? a.path.toLowerCase().localeCompare(b.path.toLowerCase()) : a.kind === 'folder' ? -1 : 1);

// The rows shown (#1696): the root's entries, under each unfolded folder its own once read (a row while it is read, one
// when it could not be, one when it holds more than was given). With a FILTER, every entry read whose name holds it.
export function folderRows(listings: Record<string, Listing | undefined>, open: Set<string>, filter = ''): Row[] {
  const wanted = filter.trim().toLowerCase();
  if (wanted) {
    return Object.values(listings).flatMap((listing) => (listing?.state === 'ready' ? listing.entries : []))
      .filter((entry) => baseName(entry.path).toLowerCase().includes(wanted))
      .sort(byName).map((entry) => ({ kind: 'entry', entry, depth: 0 }));
  }
  const rows: Row[] = [];
  const walk = (folder: string, depth: number) => {
    const listing = listings[folder];
    if (!listing || listing.state === 'loading') return void rows.push({ kind: 'loading', folder, depth });
    if (listing.state === 'error') return void rows.push({ kind: 'error', folder, depth, text: listing.message });
    for (const entry of [...listing.entries].sort(byName)) {
      rows.push({ kind: 'entry', entry, depth });
      if (entry.kind === 'folder' && open.has(entry.path)) walk(entry.path, depth + 1);
    }
    if (listing.truncated) rows.push({ kind: 'more', folder, depth, shown: listing.entries.length, total: listing.total ?? listing.entries.length });
  };
  walk('', 0);
  return rows;
}

// The folders from the root to FOLDER, each a crumb: '' (the root), then a, a/b, a/b/c.
export const crumbsOf = (folder: string) => ['', ...folder.split('/').filter(Boolean).map((_, index, parts) => parts.slice(0, index + 1).join('/'))];

type Upload = { name: string; done: number; size: number; failed?: string };
type Opened = { path: string; kind: 'text' | 'image' | 'pdf' | 'other'; text?: string; url?: string; loading: boolean; error?: string };

function Preview({ opened, readOnly, onSave, onDownload, onClose }: { opened: Opened; readOnly: boolean; onSave: (text: string) => Promise<Saved>; onDownload: () => void; onClose: () => void }) {
  const [text, setText] = useState(opened.text ?? '');
  const [mark, setMark] = useState<Saved | null>(null);
  useEffect(() => {
    setText(opened.text ?? '');
    setMark(null);
  }, [opened.path, opened.text]);
  const dirty = opened.kind === 'text' && text !== (opened.text ?? '');
  const save = async () => {
    setMark({ state: 'busy' });
    setMark(await onSave(text));
  };
  return (
    <div className="files-preview">
      <div className="files-preview-head">
        <b title={opened.path}>{baseName(opened.path)}</b>
        <SaveMark mark={dirty && mark?.state !== 'busy' ? { state: 'dirty' } : mark} />
        <span className="files-preview-actions">
          {opened.kind === 'text' && !readOnly ? <Button tone="primary" disabled={!dirty || mark?.state === 'busy'} onClick={() => void save()}>{t('files.save')}</Button> : null}
          <Button tone="ghost" title={t('files.download')} aria-label={t('files.download')} onClick={onDownload}><Glyph name="download" /></Button>
          <Button tone="ghost" title={t('files.close')} aria-label={t('files.close')} onClick={onClose}><Glyph name="close" /></Button>
        </span>
      </div>
      {opened.loading ? <Skeleton label={t('files.loading')} rows={6} height="row" />
        : opened.error ? <p className="files-error">{opened.error}</p>
        : opened.kind === 'text' ? (
          <textarea
            className="files-editor" value={text} readOnly={readOnly} spellCheck={false} aria-label={opened.path}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 's') {
                event.preventDefault();
                if (dirty && !readOnly) void save();
              }
            }}
          />
        ) : opened.kind === 'image' ? <div className="files-image"><img src={opened.url} alt={opened.path} /></div>
        : opened.kind === 'pdf' ? <iframe className="files-pdf" src={opened.url} title={opened.path} />
        : <EmptyState icon="page" text={t('files.no_preview')} action={<Button onClick={onDownload}>{t('files.download')}</Button>} />}
    </div>
  );
}

function RowMenu({ entry, onRename, onDownload, onDelete, close }: { entry: FileEntry; onRename: () => void; onDownload: () => void; onDelete: () => void; close: () => void }) {
  useEffect(() => {
    const away = () => close();
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && close();
    window.addEventListener('click', away);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('click', away);
      window.removeEventListener('keydown', escape);
    };
  }, []);
  const item = (label: string, icon: Parameters<typeof Glyph>[0]['name'], run: () => void, danger = false) => (
    <button type="button" role="menuitem" className={danger ? 'danger' : undefined} onClick={(event) => { event.stopPropagation(); close(); run(); }}>
      <Glyph name={icon} />{label}
    </button>
  );
  return (
    <div className="more-menu files-menu" role="menu" onClick={(event) => event.stopPropagation()}>
      {entry.readOnly ? null : item(t('files.rename'), 'compose', onRename)}
      {entry.kind === 'file' ? item(t('files.download'), 'download', onDownload) : null}
      {entry.readOnly ? <p className="files-menu-note">{t('files.read_only')}</p> : item(t('files.delete'), 'trash', onDelete, true)}
    </div>
  );
}

// The explorer itself: OPS for every call (a folder read as it unfolds), CHANGED once a write landed (the folders shown
// are read again), OPENPATH a file opened as it shows (an artifact just copied, #1728).
export function ProjectFilesView({ name = '', ops, onChanged, openPath }: { name?: string; ops: FileOps; onChanged?: () => void; openPath?: string }) {
  const [listings, setListings] = useState<Record<string, Listing>>({});
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [folder, setFolder] = useState('');
  const [filter, setFilter] = useState('');
  const [opened, setOpened] = useState<Opened | null>(null);
  const reads = useMemo(lastAsked, []);
  const [menu, setMenu] = useState('');
  const [renaming, setRenaming] = useState<{ path: string; value: string } | null>(null);
  const [making, setMaking] = useState<{ kind: 'file' | 'folder'; value: string } | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const treeBox = useRef<HTMLDivElement>(null);
  const top = listings[''];
  const writable = top?.state === 'ready' && top.writable;
  const rows = useMemo(() => folderRows(listings, open, filter), [listings, open, filter]);
  const load = async (path: string, quiet = false) => {
    if (!quiet) setListings((now) => ({ ...now, [path]: { state: 'loading' } }));
    try {
      const listing = await ops.list(path);
      setListings((now) => ({ ...now, [path]: { state: 'ready', ...listing } }));
    } catch (failure) {
      setListings((now) => ({ ...now, [path]: { state: 'error', message: (failure as Error).message || t('files.unreadable') } }));
    }
  };
  useEffect(() => {
    setListings({});
    setOpen(new Set());
    setFolder('');
    void load('');
  }, [ops]);
  // After a write, the root and every unfolded folder read again, without a skeleton.
  const refresh = () => {
    for (const path of ['', ...open]) void load(path, true);
    onChanged?.();
  };
  const unfold = (paths: string[]) => {
    setOpen((now) => new Set([...now, ...paths.filter(Boolean)]));
    for (const path of paths) if (path && !listings[path]) void load(path);
  };
  // FOLDER made the current one: its folders above unfolded, the ones below it folded, its row brought into view.
  const goTo = (target: string) => {
    setFilter('');
    setFolder(target);
    setOpen((now) => new Set([...now].filter((path) => !path.startsWith(`${target}/`))));
    unfold(crumbsOf(target));
    requestAnimationFrame(() => {
      const row = treeBox.current?.querySelector(`[data-path="${CSS.escape(target)}"]`);
      if (row) row.scrollIntoView({ block: 'nearest' });
      else treeBox.current?.scrollTo({ top: 0 });
    });
  };
  const inRepos = folder === 'dev' || folder.startsWith('dev/');
  const canWrite = writable && !inRepos;
  useEffect(() => () => {
    if (opened?.url) URL.revokeObjectURL(opened.url);
  }, [opened?.url]);

  // A file opened while another still loads: the older one's answer, even if it comes last, is dropped.
  const openFile = async (entry: FileEntry) => {
    const ticket = reads.ask();
    setFolder(parentOf(entry.path));
    const kind = TEXT.test(entry.path) ? 'text' : IMAGE.test(entry.path) ? 'image' : PDF.test(entry.path) ? 'pdf' : 'other';
    if (kind === 'other') return setOpened({ path: entry.path, kind, loading: false });
    if (kind === 'text' && entry.size > TEXT_MAX) return setOpened({ path: entry.path, kind: 'other', loading: false });
    setOpened({ path: entry.path, kind, loading: true });
    try {
      const blob = await ops.read(entry.path);
      const text = kind === 'text' ? await blob.text() : '';
      if (!reads.current(ticket)) return;
      setOpened(kind === 'text' ? { path: entry.path, kind, text, loading: false } : { path: entry.path, kind, url: URL.createObjectURL(blob), loading: false });
    } catch (failure) {
      if (reads.current(ticket)) setOpened({ path: entry.path, kind, loading: false, error: (failure as Error).message });
    }
  };
  useEffect(() => {
    if (!openPath) return;
    unfold(crumbsOf(parentOf(openPath)));
    void openFile({ path: openPath, kind: 'file', size: 0, at: 0, readOnly: false });
  }, [ops, openPath]);
  // A click on a folder unfolds it and makes it the current one; on an unfolded folder, folds it (and what it holds).
  const pick = (entry: FileEntry) => {
    if (entry.kind === 'file') return void openFile(entry);
    if (open.has(entry.path)) {
      setOpen((now) => new Set([...now].filter((path) => path !== entry.path && !path.startsWith(`${entry.path}/`))));
      setFolder(parentOf(entry.path));
      return;
    }
    if (filter) return goTo(entry.path);
    setFolder(entry.path);
    unfold([entry.path]);
  };
  const attempt = async (run: () => Promise<unknown>) => {
    try {
      await run();
      refresh();
      return true;
    } catch (failure) {
      toast((failure as Error).message, true);
      return false;
    }
  };
  const save = async (text: string): Promise<Saved> => {
    if (!opened) return { state: 'failed' };
    try {
      const written = await ops.save(opened.path, text);
      if (written.size !== new Blob([text]).size) return { state: 'failed', reason: t('files.not_read_back') };
      setOpened({ ...opened, text });
      refresh();
      return { state: 'saved' };
    } catch (failure) {
      return { state: 'failed', reason: (failure as Error).message };
    }
  };
  const uploadAll = async (files: File[]) => {
    if (!files.length) return;
    if (!canWrite) return toast(writable ? t('files.read_only') : t('files.repo_project'), true);
    const into = folder || 'files';
    setUploads(files.map((file) => ({ name: file.name, done: 0, size: file.size })));
    for (const [index, file] of files.entries()) {
      const mark = (change: Partial<Upload>) => setUploads((now) => now.map((one, at) => (at === index ? { ...one, ...change } : one)));
      try {
        await ops.upload(joined(into, file.name), file, (done) => mark({ done }));
        mark({ done: file.size });
      } catch (failure) {
        mark({ failed: (failure as Error).message });
      }
    }
    unfold(crumbsOf(into));
    refresh();
    setTimeout(() => setUploads((now) => now.filter((one) => one.failed)), 2500);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void uploadAll([...event.dataTransfer.files]);
  };
  const commitRename = async () => {
    if (!renaming) return;
    const to = renaming.value.trim().replace(/^\/+/, '');
    setRenaming(null);
    if (to && to !== renaming.path) await attempt(() => ops.move(renaming.path, to));
  };
  const commitNew = async () => {
    if (!making) return;
    const name = making.value.trim();
    const kind = making.kind;
    setMaking(null);
    if (!name) return;
    const path = joined(folder || 'files', name);
    if (kind === 'folder') {
      if (await attempt(() => ops.folder(path))) unfold(crumbsOf(folder || 'files'));
    } else if (await attempt(() => ops.save(path, ''))) {
      unfold(crumbsOf(folder || 'files'));
      setOpened({ path, kind: TEXT.test(path) ? 'text' : 'other', text: '', loading: false });
    }
  };
  const remove = async (entry: FileEntry) => {
    if (!window.confirm((entry.kind === 'folder' ? t('files.delete_folder_confirm', { name: entry.path }) : t('files.delete_confirm', { name: entry.path })))) return;
    if (await attempt(() => ops.remove(entry.path)) && opened && (opened.path === entry.path || opened.path.startsWith(`${entry.path}/`))) setOpened(null);
  };

  return (
    <div
      className={`files${dragging ? ' dragging' : ''}${opened ? ' with-preview' : ''}`}
      onDragOver={(event) => {
        if (!canWrite || !event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={drop}
    >
      <TabTools>
        <nav className="files-crumbs" aria-label={t('files.where')}>
          <ol>
            {crumbsOf(folder).map((crumb, index, all) => (
              <li key={crumb || '/'}>
                <button type="button" aria-current={index === all.length - 1 ? 'location' : undefined} title={crumb || t('files.root')} onClick={() => goTo(crumb)}>
                  {crumb ? baseName(crumb) : name || t('files.root')}
                </button>
              </li>
            ))}
          </ol>
          {folder ? null : <span className="files-crumb-end" aria-hidden="true">/</span>}
        </nav>
        <SearchField value={filter} placeholder={t('files.filter')} onChange={setFilter} />
        {writable ? (
          <PageActions>
            <Button tone="ghost" disabled={!canWrite} onClick={() => setMaking({ kind: 'file', value: '' })}><Glyph name="plus" />{t('files.new_file')}</Button>
            <Button tone="ghost" disabled={!canWrite} title={t('files.new_folder')} aria-label={t('files.new_folder')} onClick={() => setMaking({ kind: 'folder', value: '' })}><Glyph name="folder" /></Button>
            <Button disabled={!canWrite} onClick={() => picker.current?.click()}><Glyph name="upload" />{t('files.upload')}</Button>
            <input ref={picker} type="file" multiple hidden onChange={(event) => { void uploadAll([...(event.target.files ?? [])]); event.target.value = ''; }} />
          </PageActions>
        ) : null}
      </TabTools>
      {top?.state === 'ready' && !writable ? <p className="files-note">{t('files.repo_project')}</p> : null}
      {uploads.length ? (
        <ul className="files-uploads" aria-live="polite">
          {uploads.map((one) => (
            <li key={one.name} className={one.failed ? 'failed' : undefined}>
              <span className="files-upload-name">{one.name}</span>
              {one.failed ? <span className="files-error">{one.failed}</span> : <span className="files-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((one.done / Math.max(one.size, 1)) * 100)}><i style={{ width: `${(one.done / Math.max(one.size, 1)) * 100}%` }} /></span>}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="files-body">
        <div className="files-tree" role="tree" aria-label={t('files.title')} ref={treeBox}>
          {making ? (
            <form className="files-new" onSubmit={(event) => { event.preventDefault(); void commitNew(); }}>
              <Glyph name={making.kind === 'folder' ? 'folder' : 'page'} />
              <input autoFocus value={making.value} placeholder={making.kind === 'folder' ? t('files.folder_name') : t('files.file_name')} onChange={(event) => setMaking({ ...making, value: event.target.value })} onBlur={() => void commitNew()} onKeyDown={(event) => event.key === 'Escape' && setMaking(null)} />
            </form>
          ) : null}
          {!top || top.state === 'loading' ? <Skeleton label={t('files.loading')} rows={7} height="row" />
            : top.state === 'error' ? <p className="files-error" role="alert">{top.message}</p>
            : !top.entries.length ? <EmptyState icon="folder" text={writable ? t('files.empty') : t('files.empty_repo')} action={writable ? <Button onClick={() => picker.current?.click()}>{t('files.upload')}</Button> : undefined} />
            : filter && !rows.length ? <EmptyState icon="search" text={t('files.filter_none', { filter })} />
            : rows.map((row) => {
              const indent = { paddingLeft: `calc(var(--space-8) + ${row.depth} * 20px)` };
              if (row.kind === 'loading') return <div key={`loading:${row.folder}`} className="files-sub" style={indent}><span className="files-spinner" aria-hidden="true" />{t('files.loading')}</div>;
              if (row.kind === 'error') return <div key={`error:${row.folder}`} className="files-sub files-error" role="alert" style={indent}>{row.text}<Button tone="ghost" onClick={() => void load(row.folder)}>{t('files.retry')}</Button></div>;
              if (row.kind === 'more') return <div key={`more:${row.folder}`} className="files-sub files-more-note" style={indent}><Glyph name="info" />{t('files.truncated_count', { shown: row.shown.toLocaleString(), total: row.total.toLocaleString() })}</div>;
              const { entry } = row;
              const unfolded = open.has(entry.path);
              const current = entry.kind === 'folder' && entry.path === folder;
              const listed = listings[entry.path];
              const count = entry.kind === 'folder' && listed?.state === 'ready' ? (listed.total ?? listed.entries.length) : null;
              return (
                <div key={entry.path} data-path={entry.path} className={`pt-row files-row${opened?.path === entry.path ? ' on' : ''}${current ? ' current' : ''}${entry.readOnly ? ' read-only' : ''}`} role="treeitem" aria-expanded={entry.kind === 'folder' && !filter ? unfolded : undefined} aria-selected={current || opened?.path === entry.path} style={indent}
                  onClick={(event) => { if (!(event.target as HTMLElement).closest('button, form, .more-menu')) pick(entry); }}
                  onContextMenu={(event) => { event.preventDefault(); setMenu(entry.path); }}>
                  <span className="pt-chev">{entry.kind === 'folder' && !filter ? <Glyph name="forward" className={unfolded ? 'unfolded' : undefined} /> : null}</span>
                  <span className="pt-ic"><Glyph name={entry.kind === 'folder' ? 'folder' : IMAGE.test(entry.path) ? 'image' : 'page'} /></span>
                  {renaming?.path === entry.path ? (
                    <form className="files-new" onSubmit={(event) => { event.preventDefault(); void commitRename(); }}>
                      <input autoFocus value={renaming.value} aria-label={t('files.rename')} onChange={(event) => setRenaming({ ...renaming, value: event.target.value })} onBlur={() => void commitRename()} onKeyDown={(event) => event.key === 'Escape' && setRenaming(null)} />
                    </form>
                  ) : (
                    <button type="button" className="pt-name files-line" onClick={() => pick(entry)} title={entry.path}>
                      {baseName(entry.path)}{filter && parentOf(entry.path) ? <small className="files-in">{parentOf(entry.path)}</small> : null}
                    </button>
                  )}
                  <span className="pt-meta">{entry.at ? fileMoment(entry.at, Date.now() / 1000) : ''}</span>
                  <span className="pt-num">{entry.kind === 'file' ? sizeText(entry.size) : count !== null ? tn('files.count', count) : ''}</span>
                  <span className="pt-more-wrap">
                    <button type="button" className="pt-more files-more" aria-label={t('files.menu', { name: baseName(entry.path) })} aria-haspopup="menu" onClick={(event) => { event.stopPropagation(); setMenu(menu === entry.path ? '' : entry.path); }}>
                      <Glyph name="more" />
                    </button>
                    {menu === entry.path ? (
                      <RowMenu entry={entry} close={() => setMenu('')} onDownload={() => ops.download(entry.path)} onDelete={() => void remove(entry)} onRename={() => setRenaming({ path: entry.path, value: entry.path })} />
                    ) : null}
                  </span>
                </div>
              );
            })}
        </div>
        {opened ? (
          <Preview opened={opened} readOnly={!writable || opened.path.startsWith('dev/')} onSave={save} onDownload={() => ops.download(opened.path)} onClose={() => setOpened(null)} />
        ) : null}
      </div>
      {dragging ? <div className="files-drop" aria-hidden="true"><Glyph name="attach" /><span>{t('files.drop', { folder: folder || 'files' })}</span></div> : null}
    </div>
  );
}

// The server's calls for the project ROOT (packages/code/core/routes.ts, /api/project/file…).
export function projectFileOps(root: string): FileOps {
  const query = (path: string) => `root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`;
  const headers = () => ({ Authorization: `Bearer ${session.get().token}` });
  const failed = async (response: Response) => {
    const body = await response.json().catch(() => ({}));
    return new Error(body.output || body.error || `${response.status}`);
  };
  const post = async (url: string, body: unknown) => {
    if (aboutDemo(root)) throw new Error(t('files.demo'));
    const response = await fetch(url, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ root, ...(body as object) }) });
    if (!response.ok) throw await failed(response);
    return response.json();
  };
  return {
    list: async (folder) => {
      const response = await fetch(`/api/project/files?root=${encodeURIComponent(root)}&dir=${encodeURIComponent(folder)}`, { headers: headers(), cache: 'no-store' });
      if (!response.ok) throw await failed(response);
      return response.json();
    },
    read: async (path) => {
      const response = await fetch(`/api/project/file?${query(path)}`, { headers: headers(), cache: 'no-store' });
      if (!response.ok) throw await failed(response);
      return response.blob();
    },
    save: (path, text) => post('/api/project/file', { path, text }),
    folder: async (path) => void (await post('/api/project/files/folder', { path })),
    move: async (from, to) => void (await post('/api/project/files/move', { from, to })),
    remove: async (path) => void (await post('/api/project/files/delete', { path })),
    upload: (path, file, progress) => new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('POST', `/api/project/files/upload?${query(path)}`);
      request.setRequestHeader('Authorization', headers().Authorization);
      request.setRequestHeader('Content-Type', 'application/octet-stream');
      request.upload.onprogress = (event) => progress(event.loaded);
      request.onload = () => {
        let body: { ok?: boolean; path?: string; output?: string; error?: string } = {};
        try {
          body = JSON.parse(request.responseText);
        } catch {}
        if (request.status === 200 && body.path) resolve({ path: body.path });
        else reject(new Error(body.output || body.error || `${request.status}`));
      };
      request.onerror = () => reject(new Error(t('files.upload_failed')));
      request.send(file);
    }),
    download: async (path) => {
      try {
        const response = await fetch(`/api/project/file?${query(path)}&download=1`, { headers: headers() });
        if (!response.ok) throw await failed(response);
        const url = URL.createObjectURL(await response.blob());
        const link = Object.assign(document.createElement('a'), { href: url, download: baseName(path) });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (failure) {
        toast((failure as Error).message, true);
      }
    },
  };
}
