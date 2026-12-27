import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { act, toasts } from '@omac/cockpit/web/api.ts';
import { AutopilotSwitch } from '@omac/cockpit/web/AutopilotMark.tsx';
import { BudgetNote, useBudget } from '@omac/cockpit/web/Budget.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { domains, jobs } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Chip } from '@omac/cockpit/web/List.tsx';
import { Loader } from '@omac/cockpit/web/Loader.tsx';
import { agentsChip, runningJob } from '@omac/cockpit/web/model.ts';
import { MINUTE_MS, queryKeys, readText } from '@omac/cockpit/web/query.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Row } from '@omac/cockpit/web/types.ts';
import { useMachineChoice, useMachineOptions } from './MachineMention.tsx';
import { AUTO_MACHINE, launchMachines } from './machineMention.ts';
import { envChoices, NO_ENV } from './startEnv.ts';
import { type Chosen, type Option, type Options, NOTHING_CHOSEN, chosenFrom, parseOptions, preferred } from './startOptions.ts';
import './StartForm.css';

export { type Chosen, type Option, type Options, chosenFrom, parseOptions, preferred };

// A choice of a start: its options, one that is off (OFF, #1904) shown greyed with its state and why; DISABLED, the whole
// field greyed with why (a group names no machine).
export function Choice({ label, list, value, change, names, offNames, disabled = '' }: { label: string; list: Option[]; value: string; change: (value: string) => void; names?: Record<string, string>; offNames?: Record<string, string>; disabled?: string }) {
  if (!list.length) return null;
  const word = (option: Option) => names?.[option.name] ?? option.name;
  return (
    <label className={disabled ? 'start-choice-off' : undefined} title={disabled || undefined}>
      {label}
      <select value={value} disabled={!!disabled} onChange={(event) => change(event.target.value)}>
        {list.map((option) => (
          <option key={option.name} value={option.name} disabled={!!option.off} title={option.why || undefined}>
            {option.off ? `${word(option)} — ${offNames?.[option.off] ?? option.off}` : option.hint ? `${word(option)} — ${option.hint}` : word(option)}
          </option>
        ))}
      </select>
      {disabled ? <span className="start-choice-why">{disabled}</span> : null}
    </label>
  );
}

export const startOptionsQuery = (root: string, number = '') => ({
  queryKey: queryKeys.startOptions(root, number),
  queryFn: async () => parseOptions(await readText('start-options', number ? [root, number] : [root])),
  staleTime: 5 * MINUTE_MS,
});

// The choices a start offers for a project (an issue's number, else none: an issue still to be created), cached
// between visits; each on its default, then what the user picked.
export function useStartOptions(root: string, number = '') {
  const query = useQuery({ ...startOptionsQuery(root, number), enabled: !!root });
  const machines = useMachineOptions(root);
  const read = root ? (query.data ?? null) : null;
  // The machines are the Core's (#1904), the one preselected the project's as start-options says it.
  const options = useMemo(() => (read ? { ...read, machine: launchMachines(machines, preferred(read.machine)) } : null), [read, machines]);
  const [picked, setPicked] = useState<{ key: string; value: Partial<Chosen> }>({ key: '', value: {} });
  const key = `${root}#${number}`;
  const mine = picked.key === key ? picked.value : NOTHING_CHOSEN;
  const chosen = options ? chosenFrom(options, mine) : NOTHING_CHOSEN;
  const setChosen = (next: Chosen | ((now: Chosen) => Chosen)) => setPicked({ key, value: typeof next === 'function' ? next(chosen) : next });
  const changeAgent = (agent: string) => setChosen((now) => ({ ...now, agent, mode: '' }));
  return { options, chosen, setChosen, changeAgent };
}

// Which of the agent's own choices a start shows: the autopilot for every agent (#1121), Claude's effort and model.
export const shownChoices = (options: Options, chosen: Chosen) => ({
  auto: options.auto.length > 0,
  effort: chosen.agent === 'claude' && options.effort.length > 0,
  model: chosen.agent === 'claude' && options.model.length > 0,
});

// The words of `start` (and `group-start`), in the order it reads them; a choice not shown is '-', as the slot of the old Chrome choice.
export function startFields(root: string, numbers: string, options: Options, chosen: Chosen, budget = '-'): string[] {
  const shown = shownChoices(options, chosen);
  const dash = (value: string) => value || '-';
  return [
    root, numbers, dash(chosen.env), dash(chosen.agent), dash(chosen.base), dash(chosen.mode),
    '-', shown.auto ? dash(chosen.auto) : '-', budget, '-', dash(chosen.stack), shown.effort ? dash(chosen.effort) : '-',
    shown.model ? dash(chosen.model) : '-',
  ];
}

export type StartTarget = Row;
export type StartSubmit = { current: ((number: string) => Promise<void>) | null };

// The words of `batch-start` (#1253): its issues in order, no dependency declared, the choices a batch takes (always in code mode).
export function batchFields(root: string, numbers: string[], options: Options, chosen: Chosen): string[] {
  const shown = shownChoices(options, chosen);
  const dash = (value: string) => value || '-';
  return [root, numbers.join(' '), '-', dash(chosen.env), dash(chosen.agent), dash(chosen.base), '-', dash(chosen.stack), shown.effort ? dash(chosen.effort) : '-', shown.model ? dash(chosen.model) : '-',
    ...(chosen.machine && chosen.machine !== AUTO_MACHINE ? [chosen.machine] : [])];
}

// What a start asks, for an issue (its number), a group (its numbers) or an issue still to be created (no number: `submit` starts it once created).
// A batch (`batch`, with groupNumbers) starts them one by one in one worktree: no mode, Chrome nor autopilot to choose.
// `pending` keeps the button waiting after the start's job ended, until its card shows (a group's reserved issues).
export function StartForm({ issue, focus, groupNumbers, batch = false, submit, pending = false }: { issue: StartTarget; focus: boolean; groupNumbers?: string[]; batch?: boolean; submit?: StartSubmit; pending?: boolean }) {
  const { options, chosen, setChosen, changeAgent } = useStartOptions(issue.root, issue.number);
  const [starting, setStarting] = useState(false);
  const [waitBudget, setWaitBudget] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const knownJobs = useRef<Set<string> | null>(null);
  const queue = useSelector(domains, (state) => state.queue);
  const budget = useBudget(issue.root, issue.number, chosen.agent, chosen.mode);
  const jobList = useSelector(jobs, (state) => state.list);
  const machineWords = useMachineChoice();
  const job = issue.number ? runningJob(jobList, [`${issue.root}#${issue.number}`]) : null;
  const oneByOne = batch && !!groupNumbers;
  const startVerb = oneByOne ? 'batch-start' : groupNumbers ? 'group-start' : 'start';
  const startKey = `${issue.root}#${groupNumbers ? groupNumbers[0] : issue.number}`;
  useEffect(() => {
    const known = knownJobs.current;
    if (!known) return;
    const failed = jobList.find((one) => !known.has(one.id) && one.key === startKey && one.verb === startVerb && one.state === 'failed');
    if (!failed) return;
    knownJobs.current = null;
    setError(t('jobs.failed_toast', { title: failed.title ?? '', reason: failed.reason ?? '' }));
  }, [jobList, startKey, startVerb]);
  if (!options) return <div className="none"><Loader label={t('proof.start.loading')} /></div>;
  const modes = options.mode[chosen.agent] ?? [];
  const { auto: autoShown, effort: effortShown, model: modelShown } = shownChoices(options, chosen);
  const go = async (override = false, number = issue.number) => {
    setStarting(true);
    setError('');
    knownJobs.current = new Set(jobList.map((one) => one.id));
    const budgetWord = !groupNumbers && issue.number ? (override ? 'allow' : waitBudget === null ? '-' : waitBudget ? 'wait' : 'off') : '-';
    const fields = oneByOne ? batchFields(issue.root, groupNumbers, options, chosen) : startFields(issue.root, groupNumbers ? groupNumbers.join(' ') : number, options, chosen, budgetWord);
    if (!groupNumbers && chosen.machine && chosen.machine !== AUTO_MACHINE) fields.push(chosen.machine);
    const sentAt = Date.now();
    const answer = await act(startVerb, fields);
    if (answer === null) {
      knownJobs.current = null;
      const refused = toasts.get().list.find((one) => one.bad && one.shown >= sentAt);
      if (refused) setError(refused.text);
    }
    setStarting(false);
  };
  if (submit) submit.current = (number) => go(false, number);
  const chip = agentsChip(queue);
  const launching = starting || job?.verb === startVerb || (pending && !error);
  return (
    <>
      {options.branch ? <div className="none">{t('proof.start.branch', { branch: options.branch })}</div> : null}
      <Choice label={t('proof.start.environment')} list={envChoices(options.env)} value={chosen.env} change={(env) => setChosen({ ...chosen, env })} names={{ [NO_ENV]: t('proof.start.environment_none') }} />
      <Choice label={t('proof.start.agent')} list={options.agent} value={chosen.agent} change={changeAgent} />
      {oneByOne ? <div className="none">{t('batch.code_only')}</div> : <Choice label={t('proof.start.mode')} list={modes} value={chosen.mode} change={(mode) => setChosen({ ...chosen, mode })} />}
      {autoShown && !oneByOne ? <AutopilotSwitch on={chosen.auto === 'on'} change={(on) => setChosen({ ...chosen, auto: on ? 'on' : 'off' })} /> : null}
      <Choice label={t('proof.start.stack')} list={chosen.env === NO_ENV ? [] : options.stack} value={chosen.stack} change={(stack) => setChosen({ ...chosen, stack })} names={{ bg: t('proof.start.stack_bg'), off: t('proof.start.stack_off') }} />
      {effortShown ? <Choice label={t('proof.start.effort')} list={options.effort} value={chosen.effort} change={(effort) => setChosen({ ...chosen, effort })} names={{ default: t('proof.start.effort_default') }} /> : null}
      {modelShown ? <Choice label={t('proof.start.model')} list={options.model} value={chosen.model} change={(model) => setChosen({ ...chosen, model })} names={{ default: t('proof.start.model_default') }} /> : null}
      <Choice label={t('proof.start.machine')} list={options.machine} value={chosen.machine} change={(machine) => setChosen({ ...chosen, machine })} {...machineWords} disabled={groupNumbers && !oneByOne ? t('proof.start.machine_group') : ''} />
      <Choice label={t('proof.start.base')} list={options.base} value={chosen.base} change={(base) => setChosen({ ...chosen, base })} />
      {groupNumbers || !issue.number ? null : (
        <>
          <label className="budget-choice" title={t('budget.wait.hint')}>
            <input type="checkbox" checked={waitBudget ?? budget?.wait ?? false} onChange={(event) => setWaitBudget(event.target.checked)} /> {t('budget.wait')}
          </label>
          {(waitBudget ?? budget?.wait) ? budget ? <BudgetNote budget={budget} held={budget.held} /> : <p className="none" role="status">{t('budget.unreadable')}</p> : null}
          {(waitBudget ?? budget?.wait) && budget && !['ok', 'allowed', 'usage_limit'].includes(budget.state) ? (
            <button disabled={starting || !!job} onClick={() => void go(true)}>{t('budget.allow')}</button>
          ) : null}
        </>
      )}
      {submit ? null : (
        <Button tone="primary" autoFocus={focus} disabled={launching || !!job} aria-busy={launching || undefined} onClick={() => void go()}>
          {launching ? t('proof.start.pending') : oneByOne ? t('batch.go', { count: groupNumbers!.length }) : groupNumbers ? t('group.go', { count: groupNumbers.length }) : t('proof.start.go', { number: issue.number })}
          {chip && !launching ? <Chip chip={chip} /> : null}
        </Button>
      )}
      {error ? <div className="compose-state bad" role="alert">{error}</div> : null}
    </>
  );
}

