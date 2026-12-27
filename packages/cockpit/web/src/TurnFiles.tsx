import { useEffect, useRef, useState } from 'react';
import { read } from './api.ts';
import { t, tn } from './i18n.ts';
import { Chevron, Glyph } from './icons.tsx';
import { type ChangedFile, groupByDir, parseNumstat, totals } from './turnFiles.ts';
import './TurnFiles.css';

// After each turn of the agent in the conversation: the files that turn changed, one compact card folded at rest under
// a label in the Work list's face with their count and the lines added and removed; opened, a tree by folder. Collapse
// all folds the folders, View diff opens the turn's diff (TurnDiffPanel). A turn that ended no longer changes: it is read once and
// kept; the last one is read again as the conversation grows. Nothing shows for a turn that changed no file.

const Lines = ({ added, removed }: { added: number; removed: number }) => (
  <span className="tf-lines"><span className="add">+{added}</span> / <span className="del">−{removed}</span></span>
);

export function TurnFilesView({ files, onDiff, initiallyOpen = false }: { files: ChangedFile[]; onDiff?: () => void; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [folded, setFolded] = useState<string[]>([]);
  const groups = groupByDir(files);
  const sum = totals(files);
  const dirs = groups.map((group) => group.dir).filter(Boolean);
  const allFolded = dirs.length > 0 && dirs.every((dir) => folded.includes(dir));
  const toggle = (dir: string) => setFolded((now) => (now.includes(dir) ? now.filter((one) => one !== dir) : [...now, dir]));
  return (
    <div className={`turn-files${open ? ' open' : ''}`} role="group" aria-label={tn('turn.files', files.length)}>
      <div className="tf-head">
        <button className="tf-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Chevron open={open} className="tf-chevron" />
          <span className="tf-label">{tn('turn.files', files.length)}</span>
          <Lines {...sum} />
        </button>
        {open && dirs.length ? <button className="tf-btn" onClick={() => setFolded(allFolded ? [] : dirs)}>{allFolded ? t('turn.unfold_all') : t('turn.fold_all')}</button> : null}
        {onDiff ? <button className="tf-btn" onClick={onDiff}>{t('turn.view_diff')}</button> : null}
      </div>
      {open ? <div className="tf-tree">
        {groups.map((group) => {
          const unfolded = !group.dir || !folded.includes(group.dir);
          return (
            <div key={group.dir || '.'} className="tf-group">
              {group.dir ? (
                <button className="tf-dir" aria-expanded={unfolded} onClick={() => toggle(group.dir)}>
                  <Chevron open={unfolded} className="tf-chevron" />
                  <Glyph name="folder" />
                  <span className="tf-path">{group.dir}</span>
                  <Lines added={group.added} removed={group.removed} />
                </button>
              ) : null}
              {unfolded ? group.files.map((file) => (
                <div key={file.path} className={`tf-file${group.dir ? ' nested' : ''}`} title={file.path}>
                  <span className="tf-ext" aria-hidden="true">{(file.name.split('.').pop() ?? '').slice(0, 4)}</span>
                  <span className="tf-path">{file.name}</span>
                  {file.binary ? <span className="tf-lines">{t('turn.binary')}</span> : <Lines added={file.added} removed={file.removed} />}
                </div>
              )) : null}
            </div>
          );
        })}
      </div> : null}
    </div>
  );
}

// The last read of each turn, the one in progress too: a card that remounts starts from it, never empty. The TURNS_KEPT
// read last are kept, as Chat.tsx keeps its chats.
const TURNS_KEPT = 200;
const ended = new Map<string, ChangedFile[]>();
const final = new Set<string>();

const keepEnded = (key: string, files: ChangedFile[], done: boolean) => {
  ended.delete(key);
  ended.set(key, files);
  if (done) final.add(key);
  for (const oldest of ended.keys()) {
    if (ended.size <= TURNS_KEPT) break;
    ended.delete(oldest);
    final.delete(oldest);
  }
};

export function TurnFiles({ path, at, last, version, onDiff }: { path: string; at: number; last: boolean; version: number; onDiff: () => void }) {
  const key = `${path}\t${at}`;
  const [files, setFiles] = useState<ChangedFile[] | null>(() => ended.get(key) ?? null);
  const [seen, setSeen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Read once the card nears the screen: a long conversation does not read every turn at once.
  useEffect(() => {
    const element = box.current;
    if (!element || seen) return;
    if (typeof IntersectionObserver === 'undefined') return setSeen(true);
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setSeen(true), { rootMargin: '400px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  useEffect(() => {
    if (!seen || (!last && final.has(key))) return;
    let alive = true;
    const timer = setTimeout(() => {
      void read('turn-files', [path, String(at)]).then((text) => {
        if (!alive || text === null) return;
        const parsed = parseNumstat(text);
        if (last && !parsed.length && ended.get(key)?.length) return;
        keepEnded(key, parsed, !last);
        setFiles(parsed);
      });
    }, last ? 600 : 0);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [seen, key, last, last ? version : 0]);
  return <div ref={box} className="turn-files-slot">{files?.length ? <TurnFilesView files={files} onDiff={onDiff} /> : null}</div>;
}
