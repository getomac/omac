import { useQuery } from '@tanstack/react-query';
import { api } from '@omac/cockpit/web/api.ts';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { select } from '@omac/cockpit/web/ui.ts';
import './TaskNotes.css';
import { useRefetchOn } from '@omac/cockpit/web/query.ts';

// What a task's context shows of the other tasks of its project (#1140): those that change the same files as it, before
// their PRs conflict, at the end of its « Delivery », one folded line each (never in the chat). The facts agents leave for the orchestrator (note_orchestrator) reach it in its digest, not here.
export type SameFiles = { with: string; files: string[] };
type Notes = { same_files: SameFiles[] };

const EMPTY: Notes = { same_files: [] };

const taskName = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1) || path;
  const issue = /^([0-9]+)-/.exec(name)?.[1];
  return issue ? `#${issue}` : name;
};

export function useTaskNotes(path: string, key: string): Notes {
  const query = useQuery({
    queryKey: ['task-notes', path],
    queryFn: async () => {
      const answer = await api<{ ok: boolean } & Notes>(`/api/task-notes?${new URLSearchParams({ path })}`);
      return answer.ok ? { same_files: answer.same_files } : EMPTY;
    },
  });
  useRefetchOn(query.refetch, key);
  return query.data ?? EMPTY;
}

export function TaskNotes({ notes }: { notes: Notes }) {
  if (!notes.same_files.length) return null;
  return (
    <div className="task-notes">
      {notes.same_files.map((pair) => (
        <details key={pair.with} className="task-note overlap">
          <summary>
            <Glyph name="alert" />
            <span className="label">{t('notes.same_files_as')} <b>{taskName(pair.with)}</b></span>
            <span className="count">{tn('notes.files', pair.files.length)}</span>
            <Glyph name="chevron" />
          </summary>
          <div className="note-body">
            {pair.files.map((file) => <code key={file} title={file}>{file}</code>)}
            <p>{t('notes.same_files_why')}</p>
            <button type="button" onClick={() => select(pair.with)}>{t('notes.open', { task: taskName(pair.with) })}</button>
          </div>
        </details>
      ))}
    </div>
  );
}
