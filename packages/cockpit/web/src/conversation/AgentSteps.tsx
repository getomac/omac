import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { language, t, tn } from './text.ts';
import { DOTS_SHOWN, type Step, type StepGroup, shownSteps } from './steps.ts';
import { ToolMatrix } from './ToolMatrix.tsx';
import { elapsed } from './toolCard.ts';
import { TITLE_HOLD_MS, heldTitle } from './toolMatrix.ts';
import './AgentSteps.css';

// The steps of an agent in its conversation (#2053, docs/mockups/loader-etapes.html), as steps.ts groups them: while it is at
// them, a line each, the one under way with the matrix of its family and a light through its words, those over a dot of
// their colour and how long; then one line, a dot each, their count and their time, which opens them again.

/** How long a step under way runs before its time shows: a short one only says it once over. */
const LONG_STEP_S = 5;
const FOLD_MS = 450;
const EASE = 'cubic-bezier(.22, 1, .36, 1)';
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A step in words, as the agent says it: « I read Home.tsx ». */
export function stepText({ verb, target }: Step): string {
  switch (verb) {
    case 'think': return t('chat.step.think');
    case 'answer': return t('chat.step.answer');
    case 'wait': return t('chat.step.wait');
    case 'ask': return t('chat.step.ask');
    case 'test': return t('chat.step.test');
    case 'todo': return t('chat.step.todo');
    case 'tool': return t('chat.step.tool', { target });
    case 'read': return target ? t('chat.step.read', { target }) : t('chat.step.read_any');
    case 'search': return target ? t('chat.step.search', { target }) : t('chat.step.search_any');
    case 'run': return target ? t('chat.step.run', { target }) : t('chat.step.run_any');
    case 'edit': return target ? t('chat.step.edit', { target }) : t('chat.step.edit_any');
    case 'web': return target ? t('chat.step.web', { target }) : t('chat.step.web_any');
    case 'agent': return target ? t('chat.step.agent', { target }) : t('chat.step.agent_any');
  }
}

const lasted = (seconds: number) => elapsed(Math.max(1, seconds));

function Running({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((count) => count + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Date.now() / 1000 - since;
  return seconds >= LONG_STEP_S ? <time>{lasted(seconds)}</time> : null;
}

const Cross = () => <svg className="agent-steps-cross" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden="true"><path d="M2 2l6 6M8 2 2 8" /></svg>;

// MOTION: how the line comes or goes ('in', 'out'), none when it was there.
function StepLine({ step, motion = '', onGone }: { step: Step; motion?: 'in' | 'out' | ''; onGone?: () => void }) {
  const active = step.state === 'running' || step.state === 'passing';
  const words = stepText(step);
  return (
    <div className={`agent-steps-row ${active ? 'agent-steps-live' : 'agent-steps-over'}${motion ? ` agent-steps-${motion}` : ''}`} data-tool-tone={step.kind} data-step={step.state}
      onAnimationEnd={(event) => { if (event.target === event.currentTarget && motion === 'out') onGone?.(); }}>
      <span className="agent-steps-mark">
        {active ? <ToolMatrix kind={step.kind} /> : step.state === 'failed' ? <Cross /> : <i />}
      </span>
      <span className="agent-steps-text" title={step.target || undefined}><span key={words}>{words}</span></span>
      {step.state === 'failed' ? <span className="agent-steps-failed">{t('chat.tool_failed')}</span> : step.state === 'stopped' ? <span className="agent-steps-cut">{t('chat.tool_stopped')}</span> : null}
      {active ? (step.since === null ? null : <Running since={step.since} />) : step.seconds === null ? null : <time>{lasted(step.seconds)}</time>}
    </div>
  );
}

// The steps while the agent is at them: the latest few, those before counted above. The one that makes room closes as the new
// one opens, so that the height stays. BORN: the lines there from the first, which do not enter.
function OpenSteps({ steps, enters }: { steps: Step[]; enters: boolean }) {
  const { shown, earlier, running } = shownSteps(steps);
  const [born] = useState(() => (enters ? -1 : steps.length - 1));
  const [before, setBefore] = useState(shown);
  const [leaving, setLeaving] = useState<number[]>([]);
  // Told as it is drawn, not after: a line taken out then put back to close leaves the box a line shorter in between, and the
  // conversation at its end falls by it, then climbs back.
  if (before.join(' ') !== shown.join(' ')) {
    const gone = before.filter((rank) => !shown.includes(rank) && rank < steps.length);
    setBefore(shown);
    if (gone.length && !reducedMotion()) setLeaving((known) => [...new Set([...known, ...gone])]);
  }
  const lines = [...new Set([...shown, ...leaving])].filter((rank) => rank < steps.length).sort((a, b) => a - b);
  return (
    <>
      {earlier ? (
        <div className={`agent-steps-row agent-steps-earlier${born < 0 || steps.length - 1 > born ? ' agent-steps-in' : ''}`}>
          <span className="agent-steps-mark"><b /></span>
          <span className="agent-steps-text">{tn('chat.step.earlier', earlier)}{running ? ` · ${tn('chat.step.earlier_running', running)}` : ''}</span>
        </div>
      ) : null}
      {lines.map((rank) => (
        <StepLine key={rank} step={steps[rank]} motion={!shown.includes(rank) ? 'out' : rank > born ? 'in' : ''} onGone={() => setLeaving((known) => known.filter((one) => one !== rank))} />
      ))}
    </>
  );
}

// What the agent does now, said once it has lasted (heldTitle), and only that.
function Said({ words }: { words: string }) {
  const [held, setHeld] = useState(() => heldTitle(null, words, performance.now()));
  useEffect(() => {
    setHeld((known) => heldTitle(known, words, performance.now()));
    const timer = setTimeout(() => setHeld((known) => heldTitle(known, words, performance.now())), TITLE_HOLD_MS + 20);
    return () => clearTimeout(timer);
  }, [words]);
  return <span className="agent-steps-said" role="status">{held.shown}</span>;
}

const sameStep = (a: Step, b: Step) => a.verb === b.verb && a.target === b.target && a.state === b.state && a.kind === b.kind && a.seconds === b.seconds && a.since === b.since;
const sameGroup = (a: StepGroup, b: StepGroup) => a.open === b.open && a.count === b.count && a.seconds === b.seconds && a.steps.length === b.steps.length && a.steps.every((step, rank) => sameStep(step, b.steps[rank]));

/** ENTERS: the group begins under your eyes, rather than with the conversation it was in. */
export const AgentSteps = memo(function AgentSteps({ group, enters = false }: { group: StepGroup; enters?: boolean }) {
  const { steps, open, count, failed, seconds } = group;
  const [unfolded, setUnfolded] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [came] = useState(enters);
  // The height painted last, and the steps shown last while open: the fold leaves from them. It is held while the new one is
  // measured: shorter for a moment, the conversation would be pulled down.
  const height = useRef<number | null>(null);
  const shown = useRef(steps);
  const [ghost, setGhost] = useState<Step[] | null>(null);
  if (open) shown.current = steps;
  const view = open ? 'open' : unfolded ? 'unfolded' : 'folded';
  const last = useRef(view);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || last.current === view) return undefined;
    const folds = last.current === 'open' && view === 'folded';
    last.current = view;
    const from = height.current;
    if (from === null || reducedMotion() || typeof element.animate !== 'function') return undefined;
    element.style.minHeight = `${from}px`;
    const to = [...element.children].reduce((sum, child) => (getComputedStyle(child).position === 'absolute' ? sum : sum + (child as HTMLElement).offsetHeight), 0);
    if (folds) setGhost(shown.current);
    const motion = element.animate([{ height: `${from}px`, overflow: 'hidden' }, { height: `${to}px`, overflow: 'hidden' }], { duration: FOLD_MS, easing: EASE });
    element.style.minHeight = '';
    motion.onfinish = () => setGhost(null);
    return () => {
      motion.cancel();
      setGhost(null);
    };
  }, [view]);
  useEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(() => { height.current = element.offsetHeight; });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  if (!open && !count) return null;
  const active = [...steps].reverse().find((step) => step.state === 'running' || step.state === 'passing');
  const over = steps.filter((step) => step.state !== 'passing');
  return (
    <div className={`agent-steps${ghost ? ' agent-steps-folding' : ''}`} ref={box} lang={language()}>
      {open ? <OpenSteps steps={steps} enters={came} /> : (
        <button type="button" className="agent-steps-fold" aria-expanded={unfolded} onClick={() => setUnfolded((value) => !value)}>
          <span className="agent-steps-dots" aria-hidden="true">
            {over.slice(-DOTS_SHOWN).map((step, at) => <i key={at} data-tool-tone={step.state === 'failed' ? 'fail' : step.kind} />)}
          </span>
          <span>{tn('chat.step.count', count)}{seconds === null ? '' : ` · ${lasted(seconds)}`}{failed ? <> · <span className="agent-steps-failed">{tn('chat.step.failed', failed)}</span></> : null}</span>
          <span className="agent-steps-chevron" aria-hidden="true">›</span>
        </button>
      )}
      {view === 'unfolded' ? <div className="agent-steps-all">{over.map((step, rank) => <StepLine key={rank} step={step} />)}</div> : null}
      {ghost && !open ? <div className="agent-steps-ghost" aria-hidden="true"><OpenSteps steps={ghost.map((step) => (step.state === 'passing' || step.state === 'running' ? { ...step, state: 'done' as const } : step))} enters={false} /></div> : null}
      {open && active ? <Said words={stepText(active)} /> : null}
    </div>
  );
}, (a, b) => a.enters === b.enters && sameGroup(a.group, b.group));
