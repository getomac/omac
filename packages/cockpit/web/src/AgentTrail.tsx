import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from './api.ts';
import { Button } from './Button.tsx';
import { t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { KeyLine } from './Lines.tsx';
import { queryKeys } from './query.ts';
import { deliveryLines, duration, type DeliveryLine as Line, longForm, openStepId, resumable, resumeText, stepSeconds, stepTitle, track, type Activity, type Delivery, type Derived, type Fact, type Step, type Trail } from './trail.ts';
import './AgentTrail.css';

const SETTLE_MS = 5000;

// The value once it has held still for MS, the first one at once: the trail reads again from the Core when the agent's
// work moves, never more than once in MS while it types away.
function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return undefined;
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, settled, ms]);
  return settled;
}

// GET /api/activity: what the agent did, rebuilt by the Core from its transcript, the branch's git and the test runs
// (core/activity.ts), with its trail (core/trail.ts). KEY is what moves the answer: the task's head, its diff, its agent's
// state, the chat's work list and tool calls; read again then, no more than once in SETTLE_MS, so no request per second.
export function useActivity(path: string, enabled: boolean, key = '', pollMs = 0): Activity | null {
  const settled = useSettled(key, SETTLE_MS);
  const query = useQuery({
    queryKey: [...queryKeys.activity(path), settled],
    enabled,
    queryFn: async () => {
      const answer = await api<{ ok: boolean } & Activity>(`/api/activity?${new URLSearchParams({ path })}`);
      if (!answer.ok) throw new Error('activity: no answer');
      return { trail: answer.trail } as Activity;
    },
    staleTime: 15000,
    refetchInterval: pollMs > 0 ? pollMs : false,
    placeholderData: (previous) => previous,
    retry: false,
  });
  return query.data ?? null;
}

export function derivedTitle(derived: Derived): string {
  switch (derived.kind) {
    case 'edit': return derived.file ? t('trail.derived.edit_file', { file: derived.file.split('/').pop() ?? derived.file }) : tn('trail.derived.edit', derived.count);
    case 'tests': return t('trail.derived.tests');
    case 'lint': return t('trail.derived.lint');
    case 'commit': return t('trail.derived.commit');
    case 'explore': return t('trail.derived.explore');
  }
}

// A step's mark, by its state (AgentTrail.css): a check once done, the accent's dot while it runs, a grey one to come.
const Mark = ({ done }: { done: boolean }) => <span className="trail-mark" aria-hidden="true">{done ? <Glyph name="check" /> : <i />}</span>;

const titleOf = (step: Step): string => (step.derived ? derivedTitle(step.derived) : stepTitle(step));

function FactLine({ fact }: { fact: Fact }) {
  if (fact.kind === 'edit') {
    return (
      <li>
        <span className="trail-fact">{t('trail.fact.edit', { file: fact.file.split('/').pop() ?? fact.file })}</span>
        {fact.added !== undefined ? <span className="trail-value"><span className="add">+{fact.added}</span> <span className="del">−{fact.removed}</span></span> : null}
      </li>
    );
  }
  if (fact.kind === 'commit') return <li><span className="trail-fact">{t('trail.fact.commit', { subject: fact.subject })}</span><span className="trail-value">{fact.sha}</span></li>;
  if (fact.kind === 'question') return <li><span className="trail-fact">{fact.text}</span><span className="trail-value warn">{t('trail.fact.question')}</span></li>;
  const tone = !fact.ok ? 'bad' : fact.stale ? 'warn' : 'good';
  const word = !fact.ok ? t('activity.failed') : fact.stale ? t('activity.stale') : t('activity.passed');
  return <li><span className="trail-fact mono" title={fact.command}>{fact.command}</span><span className={`trail-value ${tone}`}>{word}</span></li>;
}

const waitBadge = (wait: Delivery['wait']): string =>
  ({ merge: t('trail.badge.merge'), sensitive: t('trail.badge.sensitive'), permission: t('trail.badge.permission'), question: t('trail.badge.question'), '': t('trail.badge.question') })[wait];

const deliveryLabel = (line: Line): string => {
  if (line.id === 'wait') {
    return ({ merge: t('trail.delivery.wait.merge'), sensitive: t('trail.delivery.wait.sensitive'), permission: t('trail.delivery.wait.permission') } as Record<string, string>)[line.value] ?? t('trail.delivery.wait.question');
  }
  return ({ tests: t('trail.delivery.tests'), push: t('trail.delivery.push'), ci: t('trail.delivery.ci'), failed: t('trail.delivery.failed') })[line.id];
};

const badgeOf = (delivery: Delivery): { text: string; tone: string } | null => {
  if (delivery.state === 'failed') return { text: t('trail.badge.failed'), tone: 'bad' };
  if (delivery.state === 'wait') return { text: waitBadge(delivery.wait), tone: 'warn' };
  if (delivery.state === 'active') return { text: t('trail.badge.active'), tone: 'accent' };
  return null;
};

// The agent's steps, a line each in short titles with its duration, the one it is on unfolded with what just happened under
// it (files, tests, commits, a question); a click on a step unfolds it and calls `onStep` with the message where it began.
function Steps({ trail, onStep, onResume, children }: { trail: Trail; onStep?: (message: string) => void; onResume?: (text: string) => void; children?: ReactNode }) {
  const [picked, setPicked] = useState<string | null>(null);
  const open = openStepId(trail.steps, picked);
  const now = Math.floor(Date.now() / 1000);
  return (
    <ol className="trail-steps">
      {trail.steps.map((step) => {
        const seconds = stepSeconds(step, now);
        const long = longForm(step);
        const unfolded = open === step.id && !!(long || step.facts.length || (onResume && resumable(step)));
        return (
          <li key={step.id} className={`trail-step ${step.status}`} aria-current={step.status === 'now' ? 'step' : undefined}>
            <button type="button" className="trail-row" title={long || titleOf(step)} aria-expanded={open === step.id} onClick={() => { setPicked(open === step.id ? '' : step.id); if (step.message) onStep?.(step.message); }}>
              <Mark done={step.status === 'done'} />
              <span className="trail-title">{titleOf(step)}</span>
              <span className="trail-meta">
                {step.count ? <span>{step.count}</span> : null}
                {step.status === 'wait' ? <span className="warn">{t('trail.waiting')}</span> : null}
                {seconds !== null ? <time>{duration(seconds)}</time> : null}
              </span>
            </button>
            {unfolded ? (
              <ul className="trail-facts">
                {long ? <li className="trail-long">{long}</li> : null}
                {step.facts.map((fact, at) => <FactLine key={`${at}:${fact.kind}`} fact={fact} />)}
                {onResume && resumable(step) ? <li><Button className="sm" onClick={() => onResume(resumeText(trail.steps, step.id))}>{t('trail.resume')}</Button></li> : null}
              </ul>
            ) : null}
          </li>
        );
      })}
      {children}
    </ol>
  );
}

// The delivery omac makes once the steps are done, the last line of the trail on its own.
function DeliveryStep({ delivery }: { delivery: Delivery }) {
  const badge = badgeOf(delivery);
  const lines = delivery.state === 'todo' ? [] : deliveryLines(delivery);
  return (
    <li className={`trail-step ${delivery.state === 'active' ? 'now' : delivery.state}`}>
      <div className="trail-row">
        <Mark done={delivery.state === 'done'} />
        <span className="trail-title">{t('trail.delivery')}</span>
        <span className="trail-meta">{badge ? <span className={badge.tone}>{badge.text}</span> : <span>omac</span>}</span>
      </div>
      {lines.length ? (
        <ul className="trail-facts">
          {lines.map((line) => (
            <li key={line.id}>
              <span className="trail-fact">{deliveryLabel(line)}</span>
              {line.id === 'wait' || line.id === 'failed' ? null : <span className={`trail-value ${line.tone}`}>{line.value}</span>}
              {line.id === 'failed' ? <span className="trail-reason">{line.value}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

// What omac's delivery is at, a line of a task's « Delivery » (TaskContext): only while it goes on, waits on something else
// than the merge, or failed, with why.
export function DeliveryLine({ delivery }: { delivery: Delivery | undefined }) {
  const badge = delivery ? badgeOf(delivery) : null;
  if (!delivery || !badge || (delivery.state === 'wait' && delivery.wait === 'merge')) return null;
  const waits = deliveryLines(delivery).find((line) => line.id === 'wait');
  return (
    <>
      <KeyLine label="omac"><b className={badge.tone} title={waits ? deliveryLabel(waits) : undefined}>{waits ? deliveryLabel(waits) : badge.text}</b></KeyLine>
      {delivery.state === 'failed' && delivery.reason ? <p className="trail-reason">{delivery.reason}</p> : null}
    </>
  );
}

// Whether TRAIL has anything to show: a step, or a delivery under way.
const trailShown = (trail: Trail | undefined): trail is Trail => !!trail && (trail.steps.length > 0 || trail.delivery.state !== 'todo');

// Where the agent is: which step out of how many, its title large, a bar of one segment a step, then the steps. An agent
// that keeps no list has steps deduced from its actions: how many will come is unknown, so neither the total nor the bar.
// Beside its task (TaskContext) it says the steps alone; in the conversation, where that panel does not fit, the DELIVERY
// omac holds ends them.
export function AgentTrail({ activity, onStep, onResume, delivery = true }: { activity: Activity | null | undefined; onStep?: (message: string) => void; onResume?: (text: string) => void; delivery?: boolean }) {
  const trail = activity?.trail;
  if (!trailShown(trail) || !(trail.steps.length || delivery)) return null;
  const at = track(trail, Math.floor(Date.now() / 1000));
  const waits = at?.step.status === 'wait';
  return (
    <section className="trail" aria-label={t('ctx.trail')}>
      {at ? (
        <header className="trail-head">
          <p>
            <span className={at.done ? 'good' : waits ? 'warn' : 'accent'}>{at.done ? tn('trail.steps', at.n) : at.total === null ? t('trail.step_n', { n: at.n }) : t('trail.step_of', { n: at.n, total: at.total })}</span>
            {at.seconds === null ? null : <time>{t('trail.in_all', { time: duration(at.seconds) })}</time>}
          </p>
          <h3>{at.done ? t('trail.all_done') : titleOf(at.step)}</h3>
          {at.total === null ? null : <div className="trail-bar" aria-hidden="true">{at.steps.map((step) => <i key={step.id} className={step.status} />)}</div>}
        </header>
      ) : null}
      {trail.rewritten ? <p className="trail-note">{t('trail.rewritten')}</p> : null}
      <Steps trail={trail} onStep={onStep} onResume={onResume}>{delivery ? <DeliveryStep delivery={trail.delivery} /> : null}</Steps>
    </section>
  );
}
