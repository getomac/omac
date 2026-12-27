import { domains } from './data.ts';
import { Glyph, type IconName } from './icons.tsx';
import { t } from './i18n.ts';
import { useSelector } from './store.ts';
import type { Row, Task } from './types.ts';
import { loopRowOf } from './waiting.ts';

// A task in autopilot (#1121, #1128): started with the switch on or in a loop in autopilot, its loop row merges it (merge auto), until you take it over.
export const isTaskAutopilot = (task: Task, loop: Row[]) => {
  const row = loopRowOf(task, loop);
  return row?.merge === 'auto' && !(row.notified ?? '').split(',').includes('took-over');
};

export function useTaskAutopilot(task: Task | undefined): boolean {
  return useSelector(domains, (state) => !!task && isTaskAutopilot(task, state.loop));
}

// The autopilot switch of a Start or of a loop (off by default), then its bolt, lit when on: on, the task's plan is approved as it arrives and the loop
// merges it; off, a normal task.
// `compact`: the switch and the bolt only, the words in the tooltip (the home's task box, beside Start).
export function AutopilotSwitch({ on, change, compact = false }: { on: boolean; change: (on: boolean) => void; compact?: boolean }) {
  const hint = on ? t('proof.start.autopilot_on') : t('proof.start.autopilot_off');
  if (compact) return <CompactSwitch icon="autopilot" label={t('proof.start.autopilot')} hint={hint} on={on} change={change} />;
  return (
    <label className={`autopilot-switch${on ? ' on' : ''}`} title={hint}>
      <input type="checkbox" role="switch" checked={on} onChange={(event) => change(event.target.checked)} />
      <Glyph name="autopilot" />
      <span>
        <b>{t('proof.start.autopilot')}</b>
        <span className="check-hint">{hint}</span>
      </span>
    </label>
  );
}

// A switch and its icon, lit when on, the label and its state in the tooltip (the home's task box, beside Start).
function CompactSwitch({ icon, label, hint, on, change, named = label }: { icon: IconName; label: string; hint: string; on: boolean; change: (on: boolean) => void; named?: string }) {
  return (
    <label className={`autopilot-switch compact${on ? ' on' : ''}`} title={`${label} — ${hint}`}>
      <input type="checkbox" role="switch" aria-label={named} checked={on} onChange={(event) => change(event.target.checked)} />
      <Glyph name={icon} />
    </label>
  );
}

// The environment switch of the home's task box (#1145): on, the project's environment comes up in the background while the agent
// starts at once; off, nothing is brought up.
export function EnvSwitch({ on, change }: { on: boolean; change: (on: boolean) => void }) {
  const label = t('dashboard.env_switch');
  const hint = on ? t('dashboard.env_switch_on') : t('dashboard.env_switch_off');
  return <CompactSwitch icon="env" label={label} hint={hint} named={`${label} — ${hint}`} on={on} change={change} />;
}

// `compact`: a small green bolt beside the name where the word does not fit (the side navigation's agents); the word stays in its tooltip.
export function AutopilotMark({ branch, compact = false }: { branch?: string; compact?: boolean }) {
  const title = branch ? t('autopilot.mark.target', { branch }) : t('autopilot.mark');
  if (compact)
    return (
      <span className="autopilot-mark compact" title={title} aria-label={title} role="img">
        <Glyph name="autopilot" />
      </span>
    );
  return (
    <span className="autopilot-mark" title={branch ? t('autopilot.mark.target', { branch }) : t('autopilot.mark')}>
      {t('autopilot.mark.short')}
    </span>
  );
}
