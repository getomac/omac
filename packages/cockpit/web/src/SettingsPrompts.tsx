import { useEffect, useState } from 'react';
import { toast } from './api.ts';
import { t } from './i18n.ts';
import { ItemHead } from './Items.tsx';
import { Chip } from './List.tsx';
import { settingCall } from './settings.ts';

type Prompt = { id: string; current: string; default: string; overridden: boolean; placeholders: string[]; warn: boolean };

const promptTexts = (): Record<string, [string, string]> => ({
  'anomaly-relay': [t('prompts.anomaly-relay.title'), t('prompts.anomaly-relay.where')],
  'decisions-waiting': [t('prompts.decisions-waiting.title'), t('prompts.decisions-waiting.where')],
  'plan-sent-back': [t('prompts.plan-sent-back.title'), t('prompts.plan-sent-back.where')],
  'change': [t('prompts.change.title'), t('prompts.change.where')],
  'concise-chat': [t('prompts.concise-chat.title'), t('prompts.concise-chat.where')],
  'environment': [t('prompts.environment.title'), t('prompts.environment.where')],
  'issue-group': [t('prompts.issue-group.title'), t('prompts.issue-group.where')],
  'issue': [t('prompts.issue.title'), t('prompts.issue.where')],
  'issue-short': [t('prompts.issue-short.title'), t('prompts.issue-short.where')],
  'issue-contract-short': [t('prompts.issue-contract-short.title'), t('prompts.issue-contract-short.where')],
  'mode-code-short': [t('prompts.mode-code-short.title'), t('prompts.mode-code-short.where')],
  'report-short': [t('prompts.report-short.title'), t('prompts.report-short.where')],
  'tests': [t('prompts.tests.title'), t('prompts.tests.where')],
  'tests-short': [t('prompts.tests-short.title'), t('prompts.tests-short.where')],
  'language': [t('prompts.language.title'), t('prompts.language.where')],
  'loop-conflict': [t('prompts.loop-conflict.title'), t('prompts.loop-conflict.where')],
  'loop-handoff': [t('prompts.loop-handoff.title'), t('prompts.loop-handoff.where')],
  'loop-push': [t('prompts.loop-push.title'), t('prompts.loop-push.where')],
  'loop-review': [t('prompts.loop-review.title'), t('prompts.loop-review.where')],
  qa: [t('prompts.qa.title'), t('prompts.qa.where')],
  'qa-contract': [t('prompts.qa-contract.title'), t('prompts.qa-contract.where')],
  'issue-contract': [t('prompts.issue-contract.title'), t('prompts.issue-contract.where')],
  'mode-code': [t('prompts.mode-code.title'), t('prompts.mode-code.where')],
  'mode-plan': [t('prompts.mode-plan.title'), t('prompts.mode-plan.where')],
  'mode-plan-code': [t('prompts.mode-plan-code.title'), t('prompts.mode-plan-code.where')],
  'new-issue': [t('prompts.new-issue.title'), t('prompts.new-issue.where')],
  'first-task': [t('prompts.first-task.title'), t('prompts.first-task.where')],
  'metier-draft': [t('prompts.metier-draft.title'), t('prompts.metier-draft.where')],
  'orchestrator': [t('prompts.orchestrator.title'), t('prompts.orchestrator.where')],
  'lessons-tidy': [t('prompts.lessons-tidy.title'), t('prompts.lessons-tidy.where')],
  'orchestrator-reinject': [t('prompts.orchestrator-reinject.title'), t('prompts.orchestrator-reinject.where')],
  'orchestrator-handoff': [t('prompts.orchestrator-handoff.title'), t('prompts.orchestrator-handoff.where')],
  'pr-qa': [t('prompts.pr-qa.title'), t('prompts.pr-qa.where')],
  'pr-changes': [t('prompts.pr-changes.title'), t('prompts.pr-changes.where')],
  'pr-ci-failed': [t('prompts.pr-ci-failed.title'), t('prompts.pr-ci-failed.where')],
  'pr-ci-nolog': [t('prompts.pr-ci-nolog.title'), t('prompts.pr-ci-nolog.where')],
  'pr-conflicts': [t('prompts.pr-conflicts.title'), t('prompts.pr-conflicts.where')],
  'pr-push': [t('prompts.pr-push.title'), t('prompts.pr-push.where')],
  'pr-push-free': [t('prompts.pr-push-free.title'), t('prompts.pr-push-free.where')],
  'report': [t('prompts.report.title'), t('prompts.report.where')],
  'resume': [t('prompts.resume.title'), t('prompts.resume.where')],
  'review': [t('prompts.review.title'), t('prompts.review.where')],
  'review-conflicts': [t('prompts.review-conflicts.title'), t('prompts.review-conflicts.where')],
  'stack-down': [t('prompts.stack-down.title'), t('prompts.stack-down.where')],
  'stack-off': [t('prompts.stack-off.title'), t('prompts.stack-off.where')],
  'memory-killed': [t('prompts.memory-killed.title'), t('prompts.memory-killed.where')],
  'temp-files': [t('prompts.temp-files.title'), t('prompts.temp-files.where')],
  'test-account': [t('prompts.test-account.title'), t('prompts.test-account.where')],
  'takeover': [t('prompts.takeover.title'), t('prompts.takeover.where')],
});

const opened = new Set<string>();

function PromptEntry({ prompt }: { prompt: Prompt }) {
  const [text, setText] = useState(prompt.current);
  const [edited, setEdited] = useState(prompt.overridden);
  const [open, setOpen] = useState(opened.has(prompt.id));
  const [title, where] = promptTexts()[prompt.id] ?? [prompt.id, ''];
  // Saved once the prompt read back is the text written (#1690): the editor shows the file's text.
  const readBack = async (wanted: string, said: string) => {
    const listed = await settingCall('prompts');
    let found: Prompt | undefined;
    try {
      found = (JSON.parse(listed?.output || '[]') as Prompt[]).find((one) => one.id === prompt.id);
    } catch {}
    if (!found) return;
    setText(found.current);
    setEdited(found.overridden);
    if (found.current.trim() === wanted.trim()) toast(said);
    else toast(t('save.not_saved', { reason: t('save.kept', { value: found.current.trim().slice(0, 60) || t('save.empty') }) }), true);
  };
  const save = async () => {
    const unchanged = text.trim() === prompt.default.trim();
    if (!(await settingCall(unchanged ? 'prompt-reset' : 'prompt-write', [prompt.id], text))) return;
    await readBack(text, t('prompts.saved'));
  };
  const reset = async () => {
    if (!(await settingCall('prompt-reset', [prompt.id]))) return;
    await readBack(prompt.default, t('prompts.reset_done'));
  };
  return (
    <details
      className="prompt"
      open={open}
      onToggle={(event) => {
        const now = (event.target as HTMLDetailsElement).open;
        if (now) opened.add(prompt.id);
        else opened.delete(prompt.id);
        setOpen(now);
      }}
    >
      <summary>
        {title} {edited ? <Chip chip={{ text: t('prompts.edited') }} /> : null}
        {prompt.warn ? <Chip chip={{ text: t('prompts.parsed'), tone: 'warn' }} /> : null}
      </summary>
      <p className="hint">{where}</p>
      {prompt.placeholders.length ? (
        <p className="hint">
          {t('prompts.placeholders')}{' '}
          {prompt.placeholders.map((name) => (
            <span key={name}>
              <code>{name}</code>{' '}
            </span>
          ))}
        </p>
      ) : null}
      {prompt.warn ? <p className="fix">{t('prompts.parsed_warning')}</p> : null}
      <div className="form">
        <textarea className="env-text prompt-text" rows={12} spellCheck={false} autoCapitalize="off" autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} />
        <div className="flow">
          <button onClick={() => void save()}>{t('prompts.save')}</button>
          <button onClick={() => void reset()}>{t('prompts.reset')}</button>
        </div>
      </div>
    </details>
  );
}

export function PromptsBody() {
  const [prompts, setPrompts] = useState<Prompt[] | null>(null);
  useEffect(() => {
    let alive = true;
    void settingCall('prompts').then((listed) => {
      if (!alive) return;
      try {
        setPrompts(JSON.parse(listed?.output || '[]'));
      } catch {
        setPrompts([]);
      }
    });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <>
      {prompts === null ? (
        <div className="placeholder">omac prompts…</div>
      ) : (
        <div className="panel proof">
          <p className="hint">{t('prompts.intro')}</p>
          {prompts.map((prompt) => (
            <PromptEntry key={prompt.id} prompt={prompt} />
          ))}
        </div>
      )}
    </>
  );
}
