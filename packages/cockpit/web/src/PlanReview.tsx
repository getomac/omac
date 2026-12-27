import { useId, useMemo, useRef, useState } from 'react';
import { useDraft } from './cardStore.tsx';
import { Chevron, Glyph } from './icons.tsx';
import type { KeyboardEvent } from 'react';
import { t, tn } from './i18n.ts';
import { Button } from './Button.tsx';
import { useMore } from './DecisionCard.tsx';
import { Markdown } from './conversation/Markdown.tsx';
import type { PlanOutline } from './conversation/types.ts';
import { add, changes, edited, fromOutline, move, planMarkdown, remove, rename, reorder, type StepDraft } from './planReview.ts';
import { choiceMeaning, planSynthesis, stepSummary, wholeStep } from './planBrief.ts';
import './PlanReview.css';

export type PlanChoice = { key: string; label: string; keys: string };

/** An answer of Claude's plan menu by what it does (#1132); one omac does not know keeps Claude's own words. */
export const choiceLabel = (label: string): string => {
  switch (choiceMeaning(label)) {
    case 'auto': return t('plan.choice.auto');
    case 'edits': return t('plan.choice.edits');
    case 'each': return t('plan.choice.each');
    case 'keep': return t('plan.keep');
    default: return label;
  }
};

const FILES_SHOWN = 4;
const AREAS_SHOWN = 3;

function Summary({ body }: { body: string }) {
  const { files, text } = stepSummary(body);
  if (!files.length && !text) return null;
  return (
    <span className="plan-summary">
      {files.length ? (
        <span className="plan-files">
          {files.slice(0, FILES_SHOWN).map((file) => <code key={file}>{file}</code>)}
          {files.length > FILES_SHOWN ? <span>+{files.length - FILES_SHOWN}</span> : null}
        </span>
      ) : null}
      {text ? <span className="plan-summary-text">{text}</span> : null}
    </span>
  );
}

// A step as you read it: its title whole, two or three lines of what it says, the whole of it on a tap.
function Card({ no, title, body, open, onToggle }: { no?: number; title: string; body: string; open: boolean; onToggle: () => void }) {
  return (
    <>
      <button type="button" className="plan-step-head" aria-expanded={body ? open : undefined} onClick={body ? onToggle : undefined}>
        {no !== undefined ? <span className="plan-no">{no}</span> : null}
        <span className="plan-step-text">
          <span className="plan-title-text">{title}</span>
          {open ? null : <Summary body={body} />}
        </span>
        {body ? <Chevron open={open} className="plan-chevron" /> : null}
      </button>
      {open && body ? <div className="plan-step-body"><Markdown text={body} /></div> : null}
    </>
  );
}

// The question of an agent's plan (#1057, #1132, #1704): read first, its synthesis (what the agent will do, what to decide, its
// scope and risks), its steps folded under « Show the N steps », as cards that open on their whole text; Edit gives the list you rename in place, reorder (drag, Alt+↑/↓ or the arrows, which a finger can
// press), remove and add to. Launch sends the plan as you left it, with the permission you pick, Keep planning sends your comment
// back. « Show the whole plan » opens the Plan tab beside the conversation when given `onShowPlan`, else unfolds it here. CARD: what is changed or written stays with it (cardStore.tsx), read here or in large (LARGE, its steps unfolded). Only a stream session can take a changed plan back (`editable`); a terminal shows the steps and keeps its choices.
export function PlanReview({ outline, plan, editable, estimate, launch, keep, onLaunch, onKeep, onShowPlan, preset, startEditing = false, card = '', large = false }: {
  outline: PlanOutline; plan: string; editable: boolean; estimate?: string; launch: PlanChoice[]; keep: PlanChoice | null;
  onLaunch: (keys: string, plan: string | null) => void; onKeep: (keys: string, comment: string) => void;
  onShowPlan?: () => void; preset?: (steps: StepDraft[]) => StepDraft[]; startEditing?: boolean; card?: string; large?: boolean;
}) {
  const first = useMemo(() => (preset ?? ((steps: StepDraft[]) => steps))(fromOutline(outline)), [preset, outline]);
  const own = useId();
  const [draft, setDraft] = useDraft<StepDraft[]>(card || own, 'steps', first);
  const [comment, setComment] = useDraft(card || own, 'comment', '');
  const [whole, setWhole] = useState(false);
  const [editing, setEditing] = useDraft(card || own, 'editing', startEditing);
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const [unfolded, setUnfolded] = useState(startEditing || large);
  const scroller = useRef<HTMLDivElement>(null);
  const more = useMore(scroller);
  const synthesis = useMemo(() => planSynthesis(plan, outline.steps), [plan, outline]);
  const stepsShown = unfolded || editing;
  const toggle = (key: string) => setOpened((keys) => {
    const next = new Set(keys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const dragged = useRef<string | null>(null);
  const focus = useRef<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const changed = changes(outline, draft);
  const modified = edited(outline, draft);

  const place = (key: string, apply: (steps: StepDraft[]) => StepDraft[]) => {
    focus.current = key;
    setDraft(apply);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-step="${focus.current}"] input`)?.focus());
  };
  const keys = (event: KeyboardEvent, key: string) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    place(key, (steps) => move(steps, key, event.key === 'ArrowUp' ? -1 : 1));
  };
  const append = () => {
    const next = add(draft);
    setDraft(next);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-step="${next[next.length - 1].key}"] input`)?.focus());
  };

  return (
    <section className="plan-review" aria-label={t('plan.review')}>
      <header className="plan-review-head">
        <b>{t('plan.review')}</b>
        <span className="plan-head-actions">
          {editing && modified ? (
            <Button type="button" tone="ghost" onClick={() => setDraft(fromOutline(outline))}>
              {t('plan.reset')}
            </Button>
          ) : null}
          {editable ? (
            <Button type="button" aria-pressed={editing} onClick={() => { setEditing(!editing); setUnfolded(true); }}>
              {editing ? t('plan.done') : t('plan.edit')}
            </Button>
          ) : null}
        </span>
      </header>
      <div ref={scroller} className={`plan-scroll${more ? ' more' : ''}`}>
      {synthesis.summary.length ? (
        <div className="plan-synthesis">
          <b className="plan-section-head">{t('plan.summary')}</b>
          <ul>
            {synthesis.summary.map((line, at) => <li key={at} className={at === 0 ? 'plan-goal' : undefined}>{line}</li>)}
          </ul>
        </div>
      ) : null}
      {synthesis.decide.length ? (
        <div className="plan-decide">
          <b className="plan-decide-head">{t('plan.decide')}</b>
          <ul>
            {synthesis.decide.map((item, at) => (
              <li key={at} className="plan-decision">
                <span className="plan-title-text">{item.title}</span>
                {item.proposal ? <span className="plan-proposal">{item.proposal}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <dl className="plan-facts">
        <div>
          <dt>{t('plan.scope')}</dt>
          <dd>
            <span>{tn('plan.steps_count', draft.length)}</span>
            {synthesis.areas.length ? (
              <span className="plan-areas">
                {synthesis.areas.slice(0, AREAS_SHOWN).map((area) => <code key={area}>{area}</code>)}
                {synthesis.areas.length > AREAS_SHOWN ? <span>+{synthesis.areas.length - AREAS_SHOWN}</span> : null}
              </span>
            ) : null}
            {estimate ? <span className="plan-estimate">{estimate}</span> : null}
          </dd>
        </div>
        {synthesis.risks.length ? (
          <div>
            <dt>{t('plan.risks')}</dt>
            <dd><ul>{synthesis.risks.map((risk, at) => <li key={at}>{risk}</li>)}</ul></dd>
          </div>
        ) : null}
      </dl>
      {editing ? null : (
        <button type="button" className="plan-fold" aria-expanded={stepsShown} onClick={() => setUnfolded(!unfolded)}>
          <Chevron open={stepsShown} className="plan-chevron" />
          {stepsShown ? t('plan.hide_steps') : tn('plan.show_steps', draft.length)}
        </button>
      )}
      {!stepsShown ? null : editing ? (
        <ol className="plan-steps editing" ref={list}>
          {draft.map((step, at) => (
            <li
              key={step.key}
              data-step={step.key}
              className={`plan-step${step.from === null ? ' added' : ''}`}
              onKeyDown={(event) => keys(event, step.key)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => dragged.current && setDraft((steps) => reorder(steps, dragged.current as string, step.key))}
            >
              <span className="plan-grip" draggable title={t('plan.drag')} aria-hidden onDragStart={() => { dragged.current = step.key; }} onDragEnd={() => { dragged.current = null; }}>
                <Glyph name="grip" />
              </span>
              <span className="plan-no">{at + 1}</span>
              <input
                value={step.title}
                placeholder={t('plan.new_step')}
                aria-label={t('plan.step_title', { position: String(at + 1) })}
                autoComplete="off"
                onChange={(event) => setDraft((steps) => rename(steps, step.key, event.target.value))}
              />
              <span className="plan-step-actions">
                <Button type="button" tone="ghost" disabled={at === 0} aria-label={t('plan.move_up')} title={`${t('plan.move_up')} (Alt+↑)`} onClick={() => place(step.key, (steps) => move(steps, step.key, -1))}>↑</Button>
                <Button type="button" tone="ghost" disabled={at === draft.length - 1} aria-label={t('plan.move_down')} title={`${t('plan.move_down')} (Alt+↓)`} onClick={() => place(step.key, (steps) => move(steps, step.key, 1))}>↓</Button>
                <Button type="button" tone="ghost" aria-label={t('plan.remove')} title={t('plan.remove')} onClick={() => setDraft((steps) => remove(steps, step.key))}>×</Button>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <ol className="plan-steps">
          {draft.map((step, at) => {
            const shown = step.from !== null && step.title === outline.steps[step.from].title ? wholeStep(step) : step;
            return (
              <li key={step.key} className={`plan-step reading${step.from === null ? ' added' : ''}`}>
                <Card no={at + 1} title={shown.title || t('plan.new_step')} body={shown.body} open={opened.has(step.key)} onToggle={() => toggle(step.key)} />
              </li>
            );
          })}
        </ol>
      )}
      {editing ? (
        <Button type="button" className="plan-add" onClick={append}>
          + {t('plan.add')}
        </Button>
      ) : null}
      {editable ? null : <p className="plan-note">{t('plan.read_only')}</p>}
      {editable && modified ? <p className="plan-note">{tn('plan.changed', changed.length)}</p> : null}
      {onShowPlan ? (
        <button type="button" className="plan-whole" onClick={onShowPlan}>{t('plan.show_text')}</button>
      ) : (
        <button type="button" className="plan-whole" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? t('plan.hide_text') : t('plan.show_text')}
        </button>
      )}
      {whole ? <div className="plan-text"><Markdown text={plan} /></div> : null}
      </div>
      <div className="choices plan-launch">
        {launch.map((choice) => (
          <button key={choice.key} className="choice" onClick={() => onLaunch(choice.keys, editable && modified ? planMarkdown(outline, draft) : null)}>
            <span className="key">{choice.key}</span>
            {choiceLabel(choice.label)}
          </button>
        ))}
      </div>
      {keep ? (
        <div className="plan-keep">
          <textarea
            rows={1}
            value={comment}
            aria-label={t('plan.keep_comment')}
            placeholder={t('plan.keep_placeholder')}
            onChange={(event) => setComment(event.target.value)}
          />
          <button className="choice" onClick={() => onKeep(keep.keys, comment.trim())}>
            <span className="key">{keep.key}</span>
            {t('plan.keep')}
          </button>
        </div>
      ) : null}
    </section>
  );
}
