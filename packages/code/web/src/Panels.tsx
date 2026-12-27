import { useQuery } from '@tanstack/react-query';
import { Chevron, Glyph } from '@omac/cockpit/web/icons.tsx';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { act, api, noAnswer, read, toast } from '@omac/cockpit/web/api.ts';
import { queryKeys, readText, useRefetchOn } from '@omac/cockpit/web/query.ts';
import { confirmed } from '@omac/cockpit/web/Ask.tsx';
import { clock } from '@omac/cockpit/web/Chat.tsx';
import { addJob, domains, jobs } from '@omac/cockpit/web/data.ts';
import { language, t, tn } from '@omac/cockpit/web/i18n.ts';
import { inline } from '@omac/cockpit/web/conversation/index.ts';
import { runningJob, taskKeys } from '@omac/cockpit/web/model.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Job, QaVerdict, Task } from '@omac/cockpit/web/types.ts';
import { qaAccountKeys, qaBackText, qaQuestionText, qaRouteName, qaShot, qaTone, qaValidatable } from './qa.ts';
import { openProject } from '@omac/cockpit/web/ui.ts';
import { jobShort } from '@omac/cockpit/web/jobText.ts';
import { shotUrl } from '@omac/cockpit/web/Preview.tsx';
import { usePoll } from '@omac/cockpit/web/hooks.ts';
import { Loader, WorkDots } from '@omac/cockpit/web/Loader.tsx';
import { ContractChecks, contractOf } from './Contract.tsx';
import { PaneBar } from '@omac/cockpit/web/PaneBar.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { Pill } from '@omac/cockpit/web/Pill.tsx';
import { designSystemShown } from '@omac/cockpit/web/demo.ts';
import { DiffView } from './DiffView.tsx';

const LOGS_EVERY_MS = 2000;

export type Panel = 'chat' | 'turn' | 'commit' | 'logs' | 'qa';

type Run = { kind: string; ok: boolean; stale?: boolean; command: string; time?: number };
type Report = { status?: string; at?: number; question?: string; reason?: string; undelivered?: string; options?: string[]; browser?: boolean; steps?: string[]; secrets?: { key: string; file?: string }[]; next?: string; summary?: string; views?: string[]; files?: { file: string; name: string; size: number; type?: string }[]; pr?: { title?: string } };
export type ProofSummary = {
  runs: Run[];
  declared?: { ok: boolean; command: string; clash?: boolean };
  report?: Report;
  reports?: Report[];
  missing: string[];
};

const scrollToEnd = () => {
  const box = document.getElementById('conversation');
  if (box) box.scrollTop = box.scrollHeight;
};

const taskLine = (task: Task) => (task.issue ? `#${task.issue} ${task.title || task.branch}` : task.title || task.branch);

function Console({ text, diff }: { text: string; diff?: boolean }) {
  return diff ? <DiffView text={text} /> : <pre className="console">{text}</pre>;
}

function TextPanel({ task, title, loading, load, diff, every, actions, back }: { task: Task; title: string; loading: string; load: () => Promise<string | null>; diff?: boolean; every?: number; actions?: ReactNode; back: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const first = useRef(true);
  const poll = useCallback(async () => {
    const box = document.getElementById('conversation');
    const atEnd = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    const loaded = await load();
    if (loaded === null) return;
    setText(loaded);
    if (first.current || atEnd) setTimeout(scrollToEnd, 0);
    first.current = false;
  }, [load]);
  usePoll(poll, every ?? 0);
  return (
    <>
      <PaneBar back={back} title={title} line={taskLine(task)}>
        {actions}
      </PaneBar>
      {text === null ? <div className="placeholder"><Loader label={loading} /></div> : <Console text={text || t('proof.nothing', { title })} diff={diff} />}
    </>
  );
}

// What one turn of the agent changed: from the snapshot of the files before your message to the
// next message's, or to now (packages/code/lib/checkpoint.sh).
export const TurnDiffPanel = ({ task, at, back }: { task: Task; at: number; back: () => void }) => {
  const load = useCallback(() => read('turn-diff', [task.path, String(at)], { loud: true }), [task.path, at]);
  return <TextPanel task={task} title={t('turn.diff_panel')} loading={t('loader.diff')} load={load} diff back={back} />;
};

// What the commit of an item of a batch changed (#1253): its message, then its diff (board verb commit-diff).
export const CommitDiffPanel = ({ task, sha, back }: { task: Task; sha: string; back: () => void }) => {
  const load = useCallback(() => read('commit-diff', [task.path, sha], { loud: true }), [task.path, sha]);
  return <TextPanel task={task} title={t('batch.commit_panel', { sha: sha.slice(0, 7) })} loading={t('loader.diff')} load={load} diff back={back} />;
};

export function LogsPanel({ task, back }: { task: Task; back: () => void }) {
  const jobList = useSelector(jobs, (state) => state.list);
  const busy = !!runningJob(jobList, taskKeys(task));
  const envs = task.envs ? ['local', ...task.envs.split(',')] : [];
  const current = task.env || 'local';
  const load = useCallback(() => read('logs', [task.path]), [task.path]);
  const actions = (
    <div className="logbar" role="group" aria-label={t('proof.front')}>
      <Button tone="primary" disabled={busy} onClick={() => void act('restart-front', [task.path])}>
        {task.dev !== 'up' ? t('proof.start_front') : t('proof.restart_front')}
      </Button>
      {envs.length ? <span className="note">{t('proof.env')}</span> : null}
      {envs.length ? (
        <div className="seg">
          {envs.map((env) => (
            <button
              key={env}
              className={env === current ? 'on' : undefined}
              disabled={busy}
              title={t('proof.restart_on', { env })}
              onClick={async () => {
                if (env !== current && (await confirmed(t('proof.restart_on_confirm', { env }), t('proof.change_env')))) void act('restart-front', [task.path, env]);
              }}
            >
              {env}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
  return <TextPanel task={task} title={t('proof.logs')} loading={t('loader.logs')} load={load} every={LOGS_EVERY_MS} actions={actions} back={back} />;
}

function ShotViewer({ url, label, close }: { url: string; label: string; close: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    button.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [close]);
  return (
    <div id="shot-viewer" role="dialog" aria-label={label}>
      <div className="subbar">
        <Button ref={button} tone="ghost" onClick={close}>
          {t('proof.back_to_proof')}
        </Button>
        <span className="line">{label}</span>
      </div>
      <div className="shot-full">
        <img src={url} alt={label} />
      </div>
    </div>
  );
}

export const cancelJob = async (job: Job) => {
  try {
    const result = await api<{ ok: boolean; output?: string; job?: Job }>(`/api/jobs/${job.id}/cancel`, {});
    if (!result.ok) toast(result.output || t('api.refused'), true);
    else if (result.job) addJob(result.job);
  } catch (error) {
    if ((error as Error).message !== 'token') toast(noAnswer(error), true);
  }
};


function QaProof({ task, proof, open }: { task: Task; proof: string; open: (url: string, label: string) => void }) {
  const shot = qaShot(proof);
  if (shot) return <a href={shotUrl(task.path, shot)} onClick={(event) => { event.preventDefault(); open(shotUrl(task.path, shot), shot); }}>{shot}</a>;
  if (/^https?:\/\//.test(proof.trim())) return <a href={proof.trim()} target="_blank" rel="noreferrer">{proof.trim()}</a>;
  return <>{inline(proof)}</>;
}

const QA_STEPS_EVERY_MS = 2000;

type QaStep = { kind: string; text: string };

const qaMinutes = (since: number) => t('qa.minutes', { minutes: Math.max(0, Math.floor((Date.now() / 1000 - since) / 60)) });

function QaToolLine({ text }: { text: string }) {
  const [name, ...rest] = text.split(' ');
  return (
    <span className="t">
      <b>{name}</b>
      <span className="detail">{rest.join(' ')}</span>
    </span>
  );
}

// What the QA agent says and the tools it runs, its words in ink and its tools as ToolRun lines.
function QaFeed({ steps, running }: { steps: QaStep[]; running: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [steps]);
  const groups: QaStep[][] = [];
  for (const step of steps) {
    const last = groups[groups.length - 1];
    if (last && last[0].kind === step.kind && step.kind === 'tool') last.push(step);
    else groups.push([step]);
  }
  const lastStep = steps[steps.length - 1];
  return (
    <div className="qa-run" ref={box}>
      {groups.map((group, index) =>
        group[0].kind === 'tool' ? (
          <div key={index} className="tools-list">
            {group.map((step, line) => (
              <QaToolLine key={line} text={step.text} />
            ))}
          </div>
        ) : (
          <p key={index} className="qa-said">
            {group[0].text}
          </p>
        ),
      )}
      {running && lastStep?.kind === 'tool' ? (
        <div className="j-working">
          <span className="work-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span>
            {t('qa.running_tool')} <b className="mono">{lastStep.text.split(' ')[0]}</b>
          </span>
        </div>
      ) : null}
    </div>
  );
}

// What the QA agent does, from its stream (GET /api/qa/steps): live while it runs, folded into one line once it ended.
function QaSteps({ task, running }: { task: Task; running: number | null }) {
  const [steps, setSteps] = useState<QaStep[] | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    try {
      const answer = await api<{ steps: QaStep[] }>(`/api/qa/steps?path=${encodeURIComponent(task.path)}`);
      setSteps(answer.steps ?? []);
    } catch {}
  }, [task.path]);
  usePoll(load, running !== null ? QA_STEPS_EVERY_MS : 0);
  if (running !== null)
    return (
      <>
        <div className="qa-run-head">
          <Loader label={steps?.length ? t('qa.running') : t('qa.steps_waiting')} />
          <span className="qa-age">{qaMinutes(running)}</span>
        </div>
        {steps?.length ? <QaFeed steps={steps} running /> : null}
      </>
    );
  if (!steps?.length) return null;
  return (
    <div className="tools qa-steps">
      <button className="tools-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Chevron open={open} className="chevron" />
        {tn('qa.steps_done', steps.length)}
      </button>
      {open ? <QaFeed steps={steps} running={false} /> : null}
    </div>
  );
}

function QaConfidence({ level }: { level: string }) {
  const lit = { high: 3, medium: 2, low: 1 }[level] ?? 0;
  const name = ({ high: t('qa.confidence.high'), medium: t('qa.confidence.medium'), low: t('qa.confidence.low') } as Record<string, string>)[level] ?? level;
  return (
    <span className="qa-confidence" title={t('qa.confidence', { level: name })} aria-label={t('qa.confidence', { level: name })}>
      {[1, 2, 3].map((dot) => (
        <i key={dot} className={dot <= lit ? 'on' : undefined} />
      ))}
    </span>
  );
}

function QaMeta({ verdict }: { verdict: QaVerdict }) {
  return (
    <div className="qa-meta">
      <Pill tone={qaTone(verdict.route)}>{qaRouteName(verdict.route)}</Pill>
      {verdict.confidence ? <QaConfidence level={verdict.confidence} /> : null}
      {verdict.dry_run ? <span>{t('qa.dry_run')}</span> : null}
      <span>{clock(verdict.ts, language())}</span>
      {verdict.commit && verdict.commit !== '-' ? <span className="mono">{verdict.commit.slice(0, 7)}</span> : null}
    </div>
  );
}

// The last QA verdict of the task (#798): its route, what it asks, each criterion with its proof, the screenshots it took.
export function QaPanel({ task, verdict, running, back }: { task: Task; verdict: QaVerdict | null; running: number | null; back: () => void }) {
  const [shot, setShot] = useState<{ url: string; label: string } | null>(null);
  const jobList = useSelector(jobs, (state) => state.list);
  const busy = !!runningJob(jobList, taskKeys(task));
  const validatable = useSelector(domains, (state) => qaValidatable(state.loop, task.path));
  const contract = useSelector(domains, (state) => contractOf(state.qaContracts, task.path));
  const open = (url: string, label: string) => setShot({ url, label });
  const shots = [...new Set([...(verdict?.proofs ?? []), ...(verdict?.criteria ?? []).map((criterion) => criterion.proof)].map(qaShot).filter(Boolean))];
  const number = (name: string) => shots.indexOf(name) + 1;
  const asks = verdict && (verdict.route === 'unclear' || verdict.route === 'ignore') ? qaQuestionText(verdict) : '';
  const failing = !!verdict && (verdict.route === 'back' || verdict.criteria.some((criterion) => criterion.status === 'ko'));
  const runnable = !busy && running === null && task.main !== '1';
  const run = () => void act('qa', [task.path], t('qa.started'));
  const sendBack = () => verdict && void act('feedback', [task.path, qaBackText(verdict)], t('qa.sent_back'));
  const mark = { ok: 'check', ko: 'close', unknown: 'dash' } as const;
  const counts = verdict ? (['ok', 'ko', 'unknown'] as const).map((status) => [status, verdict.criteria.filter((criterion) => criterion.status === status).length] as const).filter(([, count]) => count) : [];
  return (
    <>
      <PaneBar back={back} title={t('qa.title')} line={taskLine(task)}>
        {verdict || running !== null ? (
          <button disabled={!runnable} title={t('qa.run_hint')} onClick={run}>
            {t('qa.run_again')}
          </button>
        ) : null}
      </PaneBar>
      <div className="qa-body">
        {contract ? <ContractChecks contract={contract} verdict={verdict} /> : null}
        {running !== null ? <QaSteps key="running" task={task} running={running} /> : null}
        {verdict && running !== null ? (
          <div className="qa-stale">
            <QaMeta verdict={verdict} />
          </div>
        ) : null}
        {verdict && running === null ? (
          <>
            <div className="qa-verdict">
              <QaMeta verdict={verdict} />
              {verdict.summary ? <p className="qa-summary">{verdict.summary}</p> : null}
            </div>
            {failing && !asks ? (
              <div className="qa-ask-choices start">
                <Button tone="primary" disabled={!task.agent} onClick={sendBack}>
                  {t('qa.send_back')}
                </Button>
              </div>
            ) : null}
            {asks ? (
              <div className="question qa-ask">
                <div className="label">{t('qa.asks')}</div>
                <div className="ask-question">{asks}</div>
                <div className="qa-ask-choices">
                  {qaAccountKeys(verdict).length ? (
                    <Button tone="primary" onClick={() => openProject(task.project, 'qa')}>
                      {t('qa.open_account')}
                    </Button>
                  ) : null}
                  <Button tone="ghost" disabled={!runnable} onClick={run}>
                    {t('qa.run_again')}
                  </Button>
                  {validatable ? (
                    <Button tone="primary" onClick={() => void act('loop-approve', [task.path])}>
                      {t('qa.validate')}
                    </Button>
                  ) : null}
                  {failing ? (
                    <Button tone="primary" disabled={!task.agent} onClick={sendBack}>
                      {t('qa.send_back')}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}
            {verdict.criteria.length ? (
              <>
                <div className="qa-head">
                  {t('qa.criteria')}
                  <span className="chip qa-counts">{counts.map(([status, count]) => <span key={status}>{count} <Glyph name={mark[status]} /></span>)}</span>
                </div>
                <ol className="qa-criteria">
                  {verdict.criteria.map((criterion) => {
                    const cited = qaShot(criterion.proof);
                    return (
                      <li key={criterion.criterion}>
                        <span className={`qa-mark ${{ ok: 'good', ko: 'bad', unknown: 'dim' }[criterion.status]}`}><Glyph name={mark[criterion.status]} /></span>
                        <div>
                          <b>{criterion.criterion}</b>
                          {cited ? null : criterion.proof.trim() ? (
                            <p>
                              <QaProof task={task} proof={criterion.proof} open={open} />
                            </p>
                          ) : null}
                          {cited ? (
                            <span className="qa-proofs">
                              <button className="qa-proof" onClick={() => open(shotUrl(task.path, cited), cited)}>
                                {`${number(cited)} · ${cited}`}
                              </button>
                            </span>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </>
            ) : null}
            {shots.length ? (
              <>
                <div className="qa-head">
                  {t('qa.captures')}
                  <span className="chip">{shots.length}</span>
                </div>
                <div className="shots">
                  {shots.map((name, index) => (
                    <button key={name} className="shot" title={t('proof.full_size')} onClick={() => open(shotUrl(task.path, name), name)}>
                      <img src={shotUrl(task.path, name)} alt={name} loading="lazy" />
                      <span>
                        <b>{index + 1}</b>
                        {name}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            <QaSteps key="done" task={task} running={null} />
          </>
        ) : null}
        {!verdict && running === null ? (
          <div className="qa-empty">
            <p>{t('qa.none')}</p>
            <Button tone="primary" disabled={!runnable} onClick={run}>
              {t('qa.run')}
            </Button>
            <span>{t('qa.run_hint')}</span>
          </div>
        ) : null}
      </div>
      {shot ? <ShotViewer url={shot.url} label={shot.label} close={() => setShot(null)} /> : null}
    </>
  );
}

