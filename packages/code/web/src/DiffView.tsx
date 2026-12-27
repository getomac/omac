import { type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import { toast } from '@omac/cockpit/web/api.ts';
import { confirmed } from '@omac/cockpit/web/Ask.tsx';
import { copyText } from '@omac/cockpit/web/conversation/index.ts';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { type Block, type DiffFile, type Part, parseDiff } from './diffView.ts';
import { type DiffComment, commentOn, keptComments, lineLabel, placeOf, rowsBetween } from './diffComments.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import { totals } from '@omac/cockpit/web/turnFiles.ts';
import './DiffView.css';

// A diff as a code review reads it (the task's diff, a turn's diff): over it, how many files and lines changed, a
// switch to wrap the long lines and one to fold every file; then a card per file, its header kept in sight while its
// lines scroll, folded by a click, with its path, a button to copy it and its own lines added and removed. Under it the
// lines numbered in a gutter, added in green and removed in red with a bar at the left, the words that changed in a
// line lit brighter, and between two hunks the count of lines git left out. A file of more lines than FOLD_ABOVE starts
// folded, so a big generated file does not bury the rest.
//
// LISTED (the task's panel, #2027): the files are the lines of a list, every one folded but those you commented, its name over
// its folder; its two switches are icons beside TOOLS.
//
// Given a review (the task's diff), a click or a tap on a line opens a field under it to comment on it; a shift-click,
// or a tap on another line while the field is empty, takes in the lines between. The comments wait under their lines,
// marked not sent, until Send gives them all to the agent in one message; then they stay marked sent as long as the
// diff shows the same lines there (diffComments.ts).

export type Review = { comments: DiffComment[]; set: (comments: DiffComment[]) => void; send: () => void; sending?: boolean };
type Selection = { path: string; anchor: number; focus: number };

const FOLD_ABOVE = 400;

const statusLabel = (status: DiffFile['status']) => (status === 'added' ? t('diff.added') : status === 'deleted' ? t('diff.deleted') : t('diff.renamed'));

const Count = ({ added, removed }: { added: number; removed: number }) => (
  <span className="dv-count">
    {added ? <span className="add">+{added}</span> : null}
    {removed ? <span className="del">−{removed}</span> : null}
  </span>
);

const Text = ({ parts }: { parts: Part[] }) => <>{parts.map((part, index) => (part.mark ? <mark key={index}>{part.text}</mark> : part.text))}</>;

function Line({ block, picked, onPick }: { block: Block; picked?: boolean; onPick?: (event: MouseEvent) => void }) {
  if (block.kind === 'gap') return <div className="dv-gap">{tn('diff.unmodified', block.lines)}</div>;
  return (
    <div className={`dv-row ${block.kind}${onPick ? ' can' : ''}${picked ? ' picked' : ''}`} onClick={onPick} title={onPick ? t('diff.comment_line') : undefined}>
      <span className="dv-num" aria-hidden="true">{block.kind === 'del' ? block.old : block.new}</span>
      <span className="dv-code"><Text parts={block.parts} /></span>
    </div>
  );
}

const oldWords = () => ({ old: t('diff.comments_old') });

function CommentNote({ comment, remove }: { comment: DiffComment; remove: () => void }) {
  return (
    <div className={`dv-note${comment.sent ? ' sent' : ''}`}>
      <div className="dv-note-head">
        <span className="dv-note-where">{lineLabel(comment, oldWords())}</span>
        <Pill tone={comment.sent ? 'good' : 'warn'}>{comment.sent ? t('diff.comment_sent') : t('diff.comment_pending')}</Pill>
        <button className="dv-note-remove" title={t('diff.comment_remove')} aria-label={t('diff.comment_remove')} onClick={remove}>×</button>
      </div>
      <div className="dv-note-text">{comment.text}</div>
    </div>
  );
}

function CommentForm({ label, text, setText, add, cancel }: { label: string; text: string; setText: (text: string) => void; add: () => void; cancel: () => void }) {
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) (event.preventDefault(), add());
    else if (event.key === 'Escape') (event.stopPropagation(), cancel());
  };
  return (
    <div className="dv-form">
      <div className="dv-note-head"><span className="dv-note-where">{t('diff.comment_on', { lines: label })}</span></div>
      <textarea autoFocus rows={3} value={text} placeholder={t('diff.comment_placeholder')} onChange={(event) => setText(event.target.value)} onKeyDown={keys} />
      <div className="dv-form-foot">
        <span className="dv-form-hint">{t('diff.comment_extend')}</span>
        <Button tone="ghost" onClick={cancel}>{t('diff.comment_cancel')}</Button>
        <Button tone="primary" disabled={!text.trim()} onClick={add}>{t('diff.comment_add')}</Button>
      </div>
    </div>
  );
}

const copyPath = (path: string) => {
  void copyText(path).then((done) => done && toast(t('diff.copied', { path })));
};

type Commenting = {
  comments: DiffComment[];
  selection: Selection | null;
  pick: (index: number, event: MouseEvent) => void;
  form: (from: number, to: number) => ReactNode;
  remove: (id: string) => void;
};

function FileCard({ file, open, listed, toggle, commenting }: { file: DiffFile; listed: boolean; open: boolean; toggle: () => void; commenting?: Commenting }) {
  const slash = file.path.lastIndexOf('/');
  const copy = (
    <button className="dv-copy" title={t('diff.copy_path')} aria-label={t('diff.copy_path')} onClick={() => copyPath(file.path)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></svg>
    </button>
  );
  const count = file.binary ? <span className="dv-count">{t('turn.binary')}</span> : <Count added={file.added} removed={file.removed} />;
  const status = file.status === 'modified' ? null : <span className={`dv-status ${file.status}`}>{statusLabel(file.status)}</span>;
  const selection = commenting?.selection?.path === file.path ? commenting.selection : null;
  const picked = selection ? rowsBetween(file, selection.anchor, selection.focus) : [];
  const pickedFrom = selection ? Math.min(selection.anchor, selection.focus) : -1;
  const pickedTo = pickedFrom + picked.length - 1;
  const notes = new Map<number, DiffComment[]>();
  for (const comment of commenting?.comments ?? []) {
    const place = placeOf(comment, file);
    if (place) notes.set(place.to, [...(notes.get(place.to) ?? []), comment]);
  }
  return (
    <section className="dv-file" aria-label={file.path}>
      <header className="dv-file-head">
        {listed ? (
          <button className="ln dv-line" aria-expanded={open} onClick={toggle} title={file.path}>
            <span className="ln-text"><b>{file.path.slice(slash + 1)}</b>{slash > 0 || file.from ? <small>{file.from ? `${file.from} → ` : ''}{file.path.slice(0, Math.max(0, slash))}</small> : null}</span>
            {status}
            {count}
          </button>
        ) : (
          <button className="dv-toggle" aria-expanded={open} onClick={toggle} title={file.path}>
            <span className={`dv-chevron${open ? '' : ' shut'}`} aria-hidden="true"><Glyph name="chevron" /></span>
            {status}
            <span className="dv-path">
              {file.from ? <span className="dv-dir">{file.from} → </span> : null}
              {slash >= 0 ? <span className="dv-dir">{file.path.slice(0, slash + 1)}</span> : null}
              <span className="dv-name">{file.path.slice(slash + 1)}</span>
            </span>
          </button>
        )}
        {!listed || open ? copy : null}
        {listed ? null : count}
      </header>
      {open && !file.binary && file.blocks.length ? (
        <div className="dv-lines">
          <div className="dv-grid">
            {file.blocks.map((block, index) => (
              <div className="dv-slot" key={index}>
                <Line block={block} picked={index >= pickedFrom && index <= pickedTo} onPick={commenting && block.kind !== 'gap' ? (event) => commenting.pick(index, event) : undefined} />
                {notes.get(index)?.map((comment) => <CommentNote key={comment.id} comment={comment} remove={() => commenting?.remove(comment.id)} />)}
                {index === pickedTo && commenting ? commenting.form(pickedFrom, pickedTo) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function DiffView({ text, review, listed = false, tools }: { text: string; review?: Review; listed?: boolean; tools?: ReactNode }) {
  const { preamble, files } = useMemo(() => parseDiff(text), [text]);
  const [folded, setFolded] = useState<Set<string>>(() => new Set(files.filter((file) => file.blocks.length > FOLD_ABOVE).map((file) => file.path)));
  const [opened, setOpened] = useState<Set<string>>(() => new Set(review?.comments.map((comment) => comment.path)));
  const [wrap, setWrap] = useState(true);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [draft, setDraft] = useState('');
  const comments = review?.comments;
  useEffect(() => {
    if (!review || !files.length) return;
    const kept = keptComments(review.comments, files);
    if (kept.length !== review.comments.length) review.set(kept);
  }, [files, review]);
  const sum = totals(files);
  const isOpen = (path: string) => (listed ? opened.has(path) : !folded.has(path));
  const allFolded = files.length > 0 && !files.some((file) => isOpen(file.path));
  const toggle = (path: string) => (listed ? setOpened : setFolded)((now) => {
    const next = new Set(now);
    if (!next.delete(path)) next.add(path);
    return next;
  });
  const toggleAll = () => {
    const all = new Set(files.map((file) => file.path));
    setFolded(allFolded ? new Set() : all);
    setOpened(allFolded ? all : new Set());
  };
  const foldLabel = allFolded ? t('turn.unfold_all') : t('turn.fold_all');
  const closeForm = () => (setSelection(null), setDraft(''));
  const pick = (path: string, index: number, event: MouseEvent) => {
    if (window.getSelection()?.toString()) return;
    const same = selection?.path === path;
    if (same && selection.anchor === index && selection.focus === index && !draft.trim()) return closeForm();
    if (same && (event.shiftKey || !draft.trim())) return setSelection({ ...selection, focus: index });
    setSelection({ path, anchor: index, focus: index });
    setDraft('');
  };
  const commenting = (file: DiffFile): Commenting | undefined =>
    review && comments
      ? {
          comments,
          selection,
          pick: (index, event) => pick(file.path, index, event),
          remove: (id) => review.set(comments.filter((comment) => comment.id !== id)),
          form: (from, to) => {
            const rows = rowsBetween(file, from, to);
            const add = () => {
              if (!draft.trim() || !rows.length) return;
              review.set([...comments, commentOn(file.path, rows, draft)]);
              closeForm();
            };
            return <CommentForm key="form" label={lineLabel(commentOn(file.path, rows, ''), oldWords())} text={draft} setText={setDraft} add={add} cancel={closeForm} />;
          },
        }
      : undefined;
  if (!files.length) return listed ? <><div className="dv-bar"><span className="dv-spacer" />{tools}</div><p className="ctx-empty">{preamble}</p></> : <pre className="console">{preamble}</pre>;
  const pending = comments?.filter((comment) => !comment.sent) ?? [];
  const moved = pending.filter((comment) => !placeOf(comment, files.find((file) => file.path === comment.path)));
  return (
    <div className={`diff-view${wrap ? ' wrap' : ''}${listed ? ' listed' : ''}`}>
      {preamble ? <pre className="dv-preamble">{preamble}</pre> : null}
      {listed ? (
        <div className="dv-bar">
          <span>{tn('notes.files', files.length)}</span>
          <span className="dv-spacer" />
          <Button tone="ghost" className="ctx-tool" aria-pressed={wrap} aria-label={t('diff.wrap')} title={t('diff.wrap')} onClick={() => setWrap(!wrap)}><Glyph name="wrap" /></Button>
          <Button tone="ghost" className="ctx-tool" aria-label={foldLabel} title={foldLabel} onClick={toggleAll}><Glyph name="updown" /></Button>
          {tools}
          <Count {...sum} />
        </div>
      ) : (
        <div className="dv-bar">
          <span className="dv-total">{tn('diff.files', files.length)}</span>
          <Count {...sum} />
          <span className="dv-spacer" />
          <button className={`dv-tool${wrap ? ' on' : ''}`} aria-pressed={wrap} onClick={() => setWrap(!wrap)}>{t('diff.wrap')}</button>
          <button className="dv-tool" onClick={toggleAll}>{foldLabel}</button>
        </div>
      )}
      {files.map((file, index) => <FileCard key={`${index}:${file.path}`} file={file} open={isOpen(file.path)} listed={listed} toggle={() => toggle(file.path)} commenting={commenting(file)} />)}
      {listed ? <p className="ln-note">{t('diff.listed_hint')}</p> : null}
      {review && pending.length ? (
        <div className="dv-tray" data-foot role="region" aria-label={tn('diff.comments_unsent', pending.length)}>
          {moved.length ? (
            <div className="dv-moved">
              <span className="dv-total">{t('diff.comments_moved')}</span>
              {moved.map((comment) => <CommentNote key={comment.id} comment={comment} remove={() => review.set(review.comments.filter((one) => one.id !== comment.id))} />)}
            </div>
          ) : null}
          <div className="dv-tray-bar">
            <span className="dv-tray-count">{tn('diff.comments_unsent', pending.length)}</span>
            <span className="dv-spacer" />
            <Button tone="ghost" disabled={review.sending} onClick={() => void discard(review)}>{t('diff.comments_discard')}</Button>
            <Button tone="primary" disabled={review.sending} onClick={review.send}>{t('diff.comments_send')}</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

async function discard(review: Review) {
  if (await confirmed(t('diff.comments_discard_confirm'), t('diff.comments_discard'))) review.set(review.comments.filter((comment) => comment.sent));
}
