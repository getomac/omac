// omac — a thread's name in its page's bar (#2034): its title, a veil and the text cursor over it and nothing more; a click,
// or « Rename » in its menu, makes it a field in the same place, its text selected. Leaving the field or Enter saves, Escape
// gives the title back. Emptied, the thread takes its first line back; unchanged, nothing is sent. The name shows at once
// wherever the thread is named (renameThread, Launched.tsx).
import { useEffect, useRef, useState } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';

// As the Core keeps it (THREAD_NAME_CHARS, packages/code/core/companionThreads.ts).
const NAME_CHARS = 80;
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

// TITLE as shown, NAMED whether you gave it; ONRENAME, absent for a thread that cannot be named; EDITING and ONEDITING, its
// bar's, so that its menu opens the same field; STILL: that menu alone does (a phone's).
export function ThreadName({ title, named, still = false, editing, onEditing, onRename }: { title: string; named: boolean; still?: boolean; editing: boolean; onEditing: (on: boolean) => void; onRename?: (name: string) => void }) {
  const words = useRef<HTMLElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    words.current?.focus({ preventScroll: true });
  }, [editing]);
  if (!onRename) return <h1 title={title}>{title}</h1>;
  if (!editing && still) return <h1 ref={(node) => { words.current = node; }} tabIndex={-1} title={title}>{title}</h1>;
  if (!editing) return <h1 className="thread-name"><button ref={(node) => { words.current = node; }} type="button" title={title} aria-description={t('thread.rename')} onClick={() => onEditing(true)}>{title}</button></h1>;
  const end = (name: string | null, byKey: boolean) => {
    refocus.current = byKey;
    if (name !== null && (name || named)) onRename(name);
    onEditing(false);
  };
  return <h1 className="thread-name"><NameField title={title} onEnd={end} /></h1>;
}

// The field, as wide as its text (a hidden copy of it holds the place). ONEND: the name to save, null for none; BYKEY: ended
// from the keyboard, which goes on from the title.
function NameField({ title, onEnd }: { title: string; onEnd: (name: string | null, byKey: boolean) => void }) {
  const [first] = useState(() => [...oneLine(title)].slice(0, NAME_CHARS).join('').trimEnd());
  const [draft, setDraft] = useState(first);
  const field = useRef<HTMLInputElement>(null);
  const ended = useRef(false);
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, []);
  const end = (keep: boolean, byKey: boolean) => {
    if (ended.current) return;
    ended.current = true;
    const name = oneLine(draft);
    onEnd(keep && name !== first ? name : null, byKey);
  };
  return (
    <span className="thread-name-field">
      <span aria-hidden="true">{draft || ' '}</span>
      <input
        ref={field} type="text" value={draft} maxLength={NAME_CHARS} aria-label={t('thread.name')} autoComplete="off" enterKeyHint="done"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => end(true, false)}
        onKeyDown={(event) => {
          if ((event.key !== 'Enter' && event.key !== 'Escape') || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          end(event.key === 'Enter', true);
        }}
      />
    </span>
  );
}
