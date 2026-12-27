// omac — the card of a task an agent proposes to start (#1597, the kind task, packages/code/core/taskProposal.ts): the
// project with its planet, the issue (its number and GitHub link when it exists, else the title and body to create, the body
// read as Markdown and folded), the source it comes from, then the mode the user picks (the agent's suggestion marked, its
// reason under it), for a project of several repos, the repo (fixed for an existing issue) and, when omac has workers, the
// machine (#1746: the one the user named with @, else the project's; one offline said so). Launch sends them; Edit
// opens the title and body. Launched, it links to the task; failed, it shows the reason as is.
import type { ReactNode } from 'react';
import { BotAvatar } from '@omac/cockpit/web/BotAvatar.tsx';
import { Markdown } from '@omac/cockpit/web/conversation/Markdown.tsx';
import { domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { projectColor, repoUrl } from '@omac/cockpit/web/model.ts';
import { linkName, registerProposalBody, type AgentProposal, type CardFact, type ProposalBodyProps } from '@omac/cockpit/web/ProposalCard.tsx';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { shown } from '@omac/cockpit/web/address.ts';
import { hrefOf, placeOf } from '@omac/cockpit/web/route.ts';
import { MachineFace, useMachineOptions } from './MachineMention.tsx';
import './TaskProposal.css';

export const TASK_MODES = ['code', 'plan-code', 'plan'] as const;
type Repo = { role: string; main: boolean; checkout: string };

const MODE_LABEL: Record<string, () => string> = {
  code: () => t('proposal.task.mode.code'), 'plan-code': () => t('proposal.task.mode.plan_code'), plan: () => t('proposal.task.mode.plan'),
};

export const reposOf = (text: string | undefined): Repo[] => {
  try {
    const value = JSON.parse(text || '[]') as Repo[];
    return Array.isArray(value) ? value.filter((one) => one && typeof one.role === 'string') : [];
  } catch {
    return [];
  }
};

// The checkout the task goes to: the chosen repo's, else the project's main one, else the project.
export const checkoutOf = (fields: Record<string, string>, role: string): string => {
  const repos = reposOf(fields.repos);
  return repos.find((one) => one.role === role)?.checkout ?? repos.find((one) => one.main)?.checkout ?? repos[0]?.checkout ?? fields.project ?? '';
};

// The issue's number the run said (« #42 started in … »): a new issue's, once created.
export const startedNumber = (proposal: AgentProposal): string => proposal.fields.issue || /^#([0-9]+) /.exec(proposal.result)?.[1] || '';

// No suggestion to mark: the agent named no machine, the project's applies.
const NONE = '(none)';

const webLink = (text: string | undefined) => (text && /^https:\/\/\S+$/.test(text) ? text : '');

function Choice({ name, options, value, suggested, onPick, disabled, wrap = false }: { wrap?: boolean; name: string; options: { value: string; label: string; face?: ReactNode }[]; value: string; suggested: string; onPick: (value: string) => void; disabled: boolean }) {
  return (
    <div className={`task-prop-choice${wrap ? ' wrap' : ''}`} role="radiogroup" aria-label={name}>
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" aria-checked={option.value === value} disabled={disabled && option.value !== value}
          className={`task-prop-option${option.value === value ? ' on' : ''}`} onClick={() => onPick(option.value)}>
          {option.face}
          {option.label}
          {option.value === suggested ? <span className="task-prop-suggested">{t('proposal.task.suggested')}</span> : null}
        </button>
      ))}
    </div>
  );
}

function TaskBody({ proposal, draft, onDraft, editing, large }: ProposalBodyProps) {
  const { fields } = proposal;
  const pending = draft !== null;
  const value = (name: string) => (draft && name in draft ? draft[name] : fields[name] ?? '');
  const repos = reposOf(fields.repos);
  const mode = value('mode');
  const role = value('repo');
  const checkout = checkoutOf(fields, role);
  const number = startedNumber(proposal);
  const repo = useSelector(domains, (state) => repoUrl(state.github, checkout));
  const known = useSelector(domains, (state) => state.backlog.find((row) => row.root === checkout && row.number === number)?.title ?? '');
  const task = useSelector(domains, (state) => (number ? state.tasks.find((row) => row.root === checkout && row.issue === number)?.path ?? '' : ''));
  const title = value('title') || known;
  const issueLink = number && repo ? `${repo}/issues/${number}` : '';
  const source = webLink(fields.source);
  const launched = proposal.state === 'done';
  const machines = useMachineOptions(fields.project ?? '');
  const machine = value('machine');
  const optionOf = (name: string) => machines.find((one) => (name === 'vps' ? one.here : one.name === name));
  const chosen = machine ? optionOf(machine) : machines.find((one) => one.isDefault);
  const projectOwn = machines.find((one) => one.isDefault);
  return (
    <div className="task-prop">
      {large ? null : <div className="task-prop-head">
        <span className="task-prop-project">
          <BotAvatar name={fields.label || fields.project} state="available" color={projectColor(fields.label || fields.project)} size={20} />
          <span>{fields.label || fields.project}</span>
          {repos.length > 1 && role ? <span className="task-prop-repo">/ {role}</span> : null}
        </span>
        {number ? (
          issueLink
            ? <a className="task-prop-number" href={issueLink} target="_blank" rel="noopener noreferrer">#{number}<Glyph name="external" /></a>
            : <span className="task-prop-number">#{number}</span>
        ) : <span className="task-prop-new">{t('proposal.task.new_issue')}</span>}
        {source ? <a className="decision-link task-prop-source" href={source} target="_blank" rel="noopener noreferrer">{linkName(source)}<Glyph name="external" /></a> : null}
      </div>}
      {editing ? (
        <div className="task-prop-edit">
          <label><span>{t('proposal.field.task.title')}</span><input value={value('title')} onChange={(event) => onDraft('title', event.target.value)} /></label>
          <label><span>{t('proposal.field.task.body')}</span><textarea rows={8} value={value('body')} onChange={(event) => onDraft('body', event.target.value)} /></label>
        </div>
      ) : (
        <>
          {title && !large ? <p className="task-prop-title">{title}</p> : null}
          {value('body') ? (
            <details className="task-prop-body" open={large}>
              <summary>{t('proposal.task.description')}</summary>
              <Markdown text={value('body')} />
            </details>
          ) : null}
        </>
      )}
      <div className="task-prop-choices">
        <div className="task-prop-row">
          <span className="task-prop-label">{t('proposal.field.task.mode')}</span>
          <Choice name={t('proposal.field.task.mode')} value={mode} suggested={proposal.proposed?.mode ?? fields.mode} disabled={!pending}
            options={TASK_MODES.map((one) => ({ value: one, label: MODE_LABEL[one]() }))} onPick={(picked) => onDraft('mode', picked)} />
        </div>
        {fields.mode_why ? <p className="task-prop-why">{fields.mode_why}</p> : null}
        {repos.length > 1 ? (
          <div className="task-prop-row">
            <span className="task-prop-label">{t('proposal.field.task.repo')}</span>
            <Choice name={t('proposal.field.task.repo')} value={role} suggested={proposal.proposed?.repo ?? fields.repo} disabled={!pending || !!fields.issue}
              options={repos.map((one) => ({ value: one.role, label: one.role }))} onPick={(picked) => onDraft('repo', picked)} />
          </div>
        ) : null}
        {machines.length ? (
          <div className="task-prop-row">
            <span className="task-prop-label">{t('proposal.field.task.machine')}</span>
            <Choice wrap name={t('proposal.field.task.machine')} value={machine} suggested={proposal.proposed?.machine ?? fields.machine ?? NONE} disabled={!pending}
              options={[
                { value: '', label: projectOwn ? t('proposal.task.machine_project', { name: projectOwn.name }) : t('proposal.task.machine_auto') },
                ...machines.filter((one) => !one.isDefault).map((one) => ({ value: one.here ? 'vps' : one.name, label: one.name, face: <MachineFace online={one.online} /> })),
              ]} onPick={(picked) => onDraft('machine', picked)} />
          </div>
        ) : null}
        {chosen && !chosen.online ? <p className="task-prop-why task-prop-offline" role="status">{t('proposal.task.machine_offline', { name: chosen.name })}</p> : null}
      </div>
      {launched ? (
        <p className="proposal-outcome task-prop-launched">
          {t('proposal.task.launched', { number: number || '?', mode: MODE_LABEL[fields.mode]?.() ?? fields.mode })}
          {task ? <a className="task-prop-open" href={hrefOf(placeOf({ ...shown(), task, item: null }))}>{t('proposal.task.open')}</a> : null}
        </p>
      ) : null}
    </div>
  );
}

registerProposalBody('task', {
  Body: TaskBody,
  accept: () => t('proposal.task.launch'),
  icon: 'play',
  facts: (proposal) => {
    const { fields } = proposal;
    const source = webLink(fields.source);
    return [
      [t('card.fact.issue'), fields.issue ? `#${fields.issue}` : t('card.fact.new_issue')],
      ...(source ? [[t('card.fact.source'), <a href={source} target="_blank" rel="noopener noreferrer">{linkName(source)} ↗</a>] as CardFact] : []),
    ];
  },
  retry: true,
  words: (_proposal, answer) => (answer === 'refuse' ? null : { doing: t('card.doing.task') }),
  outcome: () => t('card.done.task'),
  editable: (proposal) => !proposal.fields.issue,
});
