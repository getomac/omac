// omac — a thread opened by a request another project's companion handed (#1877, Exchange.asked of
// packages/code/core/launched.ts): who it comes from, by its project's tile, then the request's first useful line, never
// omac's mark. In the panel, the whole request, folded when long.
import { Markdown } from '@omac/cockpit/web/conversation/index.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import type { Asked } from './Launched.tsx';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';
import './ThreadRequest.css';

// French elides « de » before a vowel: « Demande d'OMA suite ».
const ELIDES = /^[aeiouyhàâéèêëîïôûü]/i;
export const requestFrom = (project: string) => (ELIDES.test(project) ? t('thread.request_from_elided', { project }) : t('thread.request_from', { project }));

// A request shown whole up to this; longer, folded under its line.
const REQUEST_CHARS = 360;
const REQUEST_LINES = 6;

export function RequestFrom({ project }: { project: string }) {
  return <span className="th-req-from"><ProjectIcon name={project} size={16} /><span>{requestFrom(project)}</span></span>;
}

// The root of the thread in the chat, folded: where the request comes from, its line.
export function RequestRoot({ asked }: { asked: Asked }) {
  return (
    <span className="th-q th-req-q">
      <RequestFrom project={asked.project} />
      <span className="th-req-line">{asked.line}</span>
    </span>
  );
}

// At the head of the thread's panel: the request as it came, folded when long.
export function RequestCard({ asked }: { asked: Asked }) {
  const long = asked.text.length > REQUEST_CHARS || asked.text.split('\n').length > REQUEST_LINES;
  const body = <div className="th-req-body"><Markdown text={asked.text} /></div>;
  return (
    <section className="th-req" aria-label={requestFrom(asked.project)}>
      <RequestFrom project={asked.project} />
      {long ? (
        <details className="th-req-fold">
          <summary><span className="th-req-line">{asked.line}</span><span className="th-req-more">{t('brief.more')}</span></summary>
          {body}
        </details>
      ) : body}
    </section>
  );
}
