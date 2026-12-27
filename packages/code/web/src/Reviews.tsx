import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { act } from '@omac/cockpit/web/api.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { reviewChips, reviewsToDo } from '@omac/cockpit/web/waiting.ts';
import { Choice, preferred, startOptionsQuery } from './StartForm.tsx';
import { Chip } from '@omac/cockpit/web/List.tsx';
import type { TodoEntry } from '@omac/cockpit/web/Todo.tsx';
import { ItemHead } from '@omac/cockpit/web/Items.tsx';
import { BusyNote, DetailsPanel, askMerge, itemId, useItemJob } from './ItemDetails.tsx';
import { openUrl } from '@omac/cockpit/web/shell.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Row } from '@omac/cockpit/web/types.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import './Reviews.css';

// The pull requests your review is asked on, a card each of To do (#2045), gone once the review is in: what is known of the
// PR, then the gestures and the details of its own page (ReviewBody). GitHub does not say since when it is asked: no age.
export function useReviewEntries(): TodoEntry[] {
  return reviewsToDo(useSelector(domains, (state) => state.reviews)).map(reviewEntry);
}

export const reviewEntry = (review: Row): TodoEntry => ({
  key: `review:${itemId(review)}`, filter: 'proposals', source: 'omac', title: `#${review.number} ${review.title}`, from: [review.project, review.author].filter(Boolean).join(' · '),
  app: 'merge', project: review.project, kind: t('todo.kind.review'), detail: review.author, importance: 1, dueAt: null, createdAt: 0,
  render: (tools) => (
    <div className="review-card">
      <h2 className="ld-heading">{`#${review.number} ${review.title}`}</h2>
      <p className="review-facts"><span>{[review.author, review.branch].filter(Boolean).join(' · ')}</span>{reviewChips(review).map((chip) => <Chip key={chip.text} chip={chip} />)}</p>
      <ReviewBody review={review} tools={tools} />
    </div>
  ),
});

// A review's own page, for a link to it.
export function ReviewDetail({ review }: { review: Row }) {
  return (
    <>
      <ItemHead project={review.project} title={`#${review.number} ${review.title}`} line={[review.project, review.author, review.branch].join(' · ')} />
      <ReviewBody review={review} />
    </>
  );
}

// What a review offers: the AI's review, taking the PR over, its merge, GitHub, then TOOLS (To do's); its details under them.
function ReviewBody({ review, tools }: { review: Row; tools?: ReactNode }) {
  const job = useItemJob(review);
  const [taking, setTaking] = useState(false);
  const [text, setText] = useState('');
  const options = useQuery({ ...startOptionsQuery(review.root, review.number), enabled: taking }).data ?? null;
  const [picked, setPicked] = useState({ env: '', agent: '' });
  const chosen = options ? { env: options.env.some((one) => one.name === picked.env) ? picked.env : preferred(options.env), agent: options.agent.some((one) => one.name === picked.agent) ? picked.agent : preferred(options.agent) } : picked;
  const setChosen = setPicked;
  const takeOver = async () => {
    const done = await act('takeover', [review.root, review.number, text, chosen.env || '-', chosen.agent || '-']);
    if (done === null) return;
    setTaking(false);
    setText('');
  };
  return (
    <>
      <div className="actions">
        {job ? <BusyNote job={job} /> : null}
        <Button tone="primary" disabled={!!job} onClick={() => void act('review', [review.root, review.number])}>
          {t('proof.ai_review')}
        </Button>
        <button disabled={!!job} onClick={() => setTaking(!taking)}>
          {t('review.takeover')}
        </button>
        <button disabled={!!job} onClick={() => void askMerge(review.root, review.number)}>
          {t('ask.merge')}
        </button>
        {review.url ? <button onClick={() => openUrl(review.url)}>GitHub</button> : null}
        {tools}
      </div>
      {taking ? (
        <div className="takeover">
          {options ? (
            <>
              <Choice label={t('proof.start.environment')} list={options.env} value={chosen.env} change={(env) => setChosen({ ...chosen, env })} />
              <Choice label={t('proof.start.agent')} list={options.agent} value={chosen.agent} change={(agent) => setChosen({ ...chosen, agent })} />
            </>
          ) : null}
          <textarea rows={4} autoFocus placeholder={t('review.takeover_placeholder')} value={text} onChange={(event) => setText(event.target.value)} />
          <Button tone="primary" disabled={!!job || !options} onClick={() => void takeOver()}>
            {t('review.takeover_go')}
          </Button>
        </div>
      ) : null}
      <div className="scroll">
        <DetailsPanel root={review.root} kind="pr" number={review.number} />
      </div>
    </>
  );
}
