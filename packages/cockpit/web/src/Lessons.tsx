import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, toast } from './api.ts';
import { Button } from './Button.tsx';
import { clock } from './Chat.tsx';
import { language, t, tn } from './i18n.ts';
import type { Lesson, LessonAction, ProposedLesson } from './lessons.ts';
import { Pill } from './Pill.tsx';
import { queryClient } from './query.ts';
import './Lessons.css';

export const PROPOSED = ['lessons-proposed'];

const stateName = (state: string) =>
  state === 'active' ? t('lessons.state.active') : state === 'archived' ? t('lessons.state.archived') : state === 'refused' ? t('lessons.state.refused') : t('lessons.state.proposed');

export const decideLesson = (id: number, action: LessonAction, text?: string) =>
  api('/api/lessons/decide', { id, action, ...(text === undefined ? {} : { text }) })
    .then(() => Promise.all([queryClient.invalidateQueries({ queryKey: ['lessons'] }), queryClient.invalidateQueries({ queryKey: ['inbox'] }), queryClient.invalidateQueries({ queryKey: PROPOSED })]))
    .catch((error: unknown) => toast(error instanceof Error ? error.message : String(error), true));

// A proposal in the inbox: its sentence, editable, and the three answers. Nothing is active until the user accepts.
export function LessonDecision({ lesson, onDecide = decideLesson }: { lesson: { id: number; state: string; text: string }; onDecide?: (id: number, action: LessonAction, text?: string) => unknown }) {
  const [text, setText] = useState(lesson.text);
  if (lesson.state !== 'proposed') return <p className="none lesson-settled">{stateName(lesson.state)}</p>;
  return (
    <div className="lesson-decision">
      <textarea value={text} rows={2} maxLength={300} aria-label={t('lessons.text')} onChange={(event) => setText(event.target.value)} />
      <div className="lesson-actions">
        <Button tone="primary" disabled={!text.trim()} onClick={() => void onDecide(lesson.id, 'accept', text.trim() === lesson.text ? undefined : text.trim())}>
          {text.trim() === lesson.text ? t('lessons.accept') : t('lessons.accept_edited')}
        </Button>
        <Button tone="ghost" onClick={() => void onDecide(lesson.id, 'refuse')}>{t('lessons.refuse')}</Button>
      </div>
    </div>
  );
}

// Where a lesson was learned: its repo (a project's other repos' lessons are listed with it, #1906) and its issue.
function LessonOrigin({ lesson }: { lesson: Lesson }) {
  return (
    <>
      {lesson.repo ? <Pill tone="accent" className="lesson-repo">{lesson.repo}</Pill> : null}
      {lesson.number ? <span>#{lesson.number}</span> : null}
    </>
  );
}

// A project's lessons and its repos': the proposed ones first, each to accept (as written or edited) or refuse, then the
// active and archived ones with the budget the active ones use (USED of MAXBYTES, the Core's count) and those LEFT out of it.
export function LessonsList({ lessons, used, maxBytes, left, onDecide = decideLesson }: { lessons: Lesson[]; used: number; maxBytes: number; left: number[]; onDecide?: (id: number, action: LessonAction, text?: string) => unknown }) {
  if (lessons.length === 0) return <p className="none">{t('lessons.none')}</p>;
  const proposed = lessons.filter((lesson) => lesson.state === 'proposed');
  const kept = lessons.filter((lesson) => lesson.state !== 'proposed');
  return (
    <>
      {proposed.length ? (
        <section className="lessons-proposed" aria-label={t('lessons.proposed')}>
          <h3>{t('lessons.proposed')} <span className="lessons-count">{proposed.length}</span></h3>
          <ul className="lessons">
            {proposed.map((lesson) => (
              <li key={lesson.id} className="lesson proposed">
                <span className="lesson-meta"><Pill tone="warn">{stateName(lesson.state)}</Pill><LessonOrigin lesson={lesson} /></span>
                <LessonDecision key={`${lesson.id}:${lesson.text}`} lesson={lesson} onDecide={onDecide} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {kept.length ? (
        <>
          <p className="lessons-budget">{t('lessons.budget', { used: String(used), max: String(maxBytes) })}{left.length ? ` · ${tn('lessons.left', left.length)}` : ''}</p>
          <ul className="lessons">
            {kept.map((lesson) => (
              <li key={lesson.id} className={`lesson ${lesson.state}`}>
                <span className="lesson-text">{lesson.text}</span>
                <span className="lesson-meta">
                  <Pill tone={lesson.state === 'active' ? 'good' : 'dim'}>{stateName(lesson.state)}</Pill>
                  {left.includes(lesson.id) ? <Pill tone="warn" title={t('lessons.left_title')}>{t('lessons.left_out')}</Pill> : null}
                  <LessonOrigin lesson={lesson} />
                  <span>{t('lessons.injections', { n: String(lesson.injections) })}{lesson.lastInjectedAt ? ` · ${clock(lesson.lastInjectedAt, language())}` : ''}</span>
                </span>
                <Button tone="ghost" onClick={() => void onDecide(lesson.id, lesson.state === 'active' ? 'archive' : 'restore')}>
                  {lesson.state === 'active' ? t('lessons.archive') : t('lessons.restore')}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}

// The proposed lessons of every project, for To do (#1906): one card each until it is accepted or refused.
export const useProposedLessons = () =>
  useQuery({ queryKey: PROPOSED, queryFn: () => api<{ ok: boolean; lessons: ProposedLesson[] }>('/api/lessons/proposed'), refetchInterval: 30_000 }).data?.lessons ?? [];

export function LessonsPanel({ root }: { root: string }) {
  const { data } = useQuery({
    queryKey: ['lessons', root],
    queryFn: () => api<{ ok: boolean; lessons: Lesson[]; maxBytes: number; used: number; left: number[] }>(`/api/lessons?root=${encodeURIComponent(root)}`),
  });
  return (
    <div className="lessons-panel">
      <p className="hint">{t('lessons.intro')}</p>
      <LessonsList lessons={data?.lessons ?? []} used={data?.used ?? 0} maxBytes={data?.maxBytes ?? 0} left={data?.left ?? []} />
    </div>
  );
}
