import { PALETTE_KEY, openPalette } from './CommandPalette.tsx';
import { useEffect, useRef, useState } from 'react';
import { Glyph } from './icons.tsx';
import { api, toast } from './api.ts';
import { topNotices } from './extend.tsx';
import { domains, jobs } from './data.ts';
import { language, t, tn } from './i18n.ts';
import {
  followUpdate, health, jobCall, loadHealth, loadUsage, pendingAgents, updateAgent, usage, usagePeak,
  type UsageAgent,
  type UsageAuditRow,
} from './panels.ts';
import { resetsIn } from './model.ts';
import { MOMENT_MS, momentClass, momentStyle, moments } from './moments.ts';
import { useSelector } from './store.ts';
import type { Job } from './types.ts';
import { type Panel, leaveFor, openAgentsSettings, openPanel, ui } from './ui.ts';
import { jobTitle } from './jobText.ts';
import { usePoll, useTick } from './hooks.ts';
import { Loader, WorkDots } from './Loader.tsx';
import { claudeAccountLabel, isClaudeAccount } from './claudeAccounts.ts';
import { Button } from './Button.tsx';
import { useWeeklyPace, useWeeklyPaces } from './PaceBar.tsx';
import { type WeeklyPace, usageLevel } from './quota.ts';


export async function refreshNow() {
  toast(t('shell.refreshing'));
  try {
    await api('/api/refresh', {});
  } catch {}
}

const Icon = Glyph;



const toggle = (panel: Panel) => (event: React.MouseEvent) => {
  event.stopPropagation();
  openPanel(ui.get().panel === panel ? '' : panel);
};

const touched = (event: React.MouseEvent) => {
  event.stopPropagation();
  if (ui.get().panelAuto) ui.set({ panelAuto: false });
};

export function useTopLife() {
  const list = useSelector(jobs, (state) => state.list);
  const update = useSelector(domains, (state) => state.update);
  const panel = useSelector(ui, (state) => state.panel);
  const auto = useSelector(ui, (state) => state.panelAuto);
  const previous = useRef<Job[] | null>(null);
  useEffect(() => {
    if (!jobs.get().loaded) return;
    for (const notice of topNotices()) {
      if (previous.current) notice.changed?.(previous.current, list);
      else notice.first?.(list);
    }
    previous.current = list;
  }, [list]);
  useEffect(followUpdate, [list, update]);
  useEffect(() => {
    if (panel !== 'jobs' || !auto || list.some((job) => job.state === 'running')) return;
    const timer = setTimeout(() => {
      if (ui.get().panel === 'jobs' && ui.get().panelAuto) openPanel('');
    }, 5000);
    return () => clearTimeout(timer);
  }, [panel, auto, list]);
  useEffect(() => {
    const close = () => ui.get().panel && openPanel('');
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  usePoll(loadUsageQuietly, 300000);
  usePoll(loadHealth, 60000);
}

const loadUsageQuietly = () => loadUsage(false);

// The jobs' bell: ringing while one runs, with how many run (or failed); it opens their panel.
export function JobsButton({ rail = false }: { rail?: boolean }) {
  const panel = useSelector(ui, (state) => state.panel);
  const list = useSelector(jobs, (state) => state.list);
  const ding = useSelector(moments, (s) => s.played['bell|jobs']);
  const running = list.filter((job) => job.state === 'running').length;
  const failed = list.filter((job) => job.state === 'failed').length;
  return (
    <button
      id="jobs"
      className={`ghost${panel === 'jobs' ? ' on' : ''}${running ? ' running' : ''}`}
      aria-label={t('top.jobs')}
      data-tip={t('top.jobs')}
      data-sub={t('rail.jobs_sub')}
      onClick={toggle('jobs')}
    >
      <Icon name={running ? 'ringing' : 'bell'} className={momentClass(ding).trim()} style={momentStyle(ding)} />
      {running || failed ? <span className={`count${failed ? ' bad' : ''}`}>{running || failed}</span> : null}
    </button>
  );
}

export function TopButtons() {
  const panel = useSelector(ui, (state) => state.panel);
  const list = useSelector(jobs, (state) => state.list);
  const update = useSelector(domains, (state) => state.update);
  const agents = useSelector(usage, (state) => state.agents);
  const state = useSelector(usage, (s) => s);
  const peak = usagePeak(agents);
  const weekly = useWeeklyPace();
  const usageTone = usageLevel(peak, weekly?.pace.level);
  const healthData = useSelector(health, (s) => s.data);
  const healthLevel = healthData?.worst?.level ?? 'ok';
  const pendingCli = pendingAgents(update);
  const usageHidden = state.loaded && !state.collector && !agents.length && !state.error && !pendingCli.length;
  return (
    <>
      <button id="palette" className="ghost" aria-label={`${t('palette.title')} · ${PALETTE_KEY}`} onClick={openPalette}>
        <Icon name="search" />
      </button>
      <JobsButton />
      <button
        id="usage"
        className={`ghost${panel === 'usage' ? ' on' : ''}${usageTone ? ` ${usageTone}` : ''}`}
        hidden={usageHidden}
        aria-label={[t('top.usage'), weekly?.message ?? ''].filter(Boolean).join(' · ')}
        onClick={toggle('usage')}
      >
        <Icon name="agents" />
        {pendingCli.length ? <span className="count">{pendingCli.length}</span> : null}
      </button>
      <button
        id="health"
        className={`ghost${panel === 'health' ? ' on' : ''}${healthData ? ` ${healthLevel}` : ''}`}
        hidden={!healthData}
        aria-label={t('top.health')}
        onClick={toggle('health')}
      >
        <Icon name="health" />
      </button>
      <Button id="refresh" tone="ghost" aria-label={t('top.refresh')} onClick={() => void refreshNow()}>
        <Icon name="refresh" />
      </Button>
    </>
  );
}

const took = (job: Job, skew: number) => {
  const end = job.finished || Date.now() / 1000 + skew;
  const seconds = Math.max(0, Math.floor(end - job.started));
  return seconds < 60 ? t('time.seconds', { n: seconds }) : t('time.minutes_seconds', { m: Math.floor(seconds / 60), s: String(seconds % 60).padStart(2, '0') });
};

export const Console = ({ output }: { output: string }) => <pre className="console">{output}</pre>;

function JobRow({ job, skew }: { job: Job; skew: number }) {
  const [shown, setShown] = useState(false);
  const ago = Date.now() - ((job.finished ?? 0) - skew) * 1000;
  const mark =
    job.state === 'running' ? (
      <WorkDots />
    ) : (
      <span className={`mark ${job.state}${ago < MOMENT_MS ? ' moment' : ''}`} style={ago < MOMENT_MS ? ({ '--moment-ago': `-${Math.max(0, Math.round(ago))}ms` } as React.CSSProperties) : undefined}>
        {job.state === 'done' ? '✓' : '✕'}
      </span>
    );
  const line =
    job.state === 'running' ? t('jobs.line_running', { took: took(job, skew) })
    : job.state === 'done' ? t('jobs.line_done', { took: took(job, skew) })
    : t('jobs.line_failed', { took: took(job, skew), reason: job.reason ?? '' });
  return (
    <div className={`job ${job.state}`}>
      {mark}
      <div className="what">
        <div className="title">{jobTitle(job)}</div>
        <div className="line">{line}</div>
        {job.state === 'running' && !job.url ? null : (
          <div className="buttons">
            {job.state === 'failed' && job.kind !== 'ci' ? <button onClick={() => void jobCall(`/api/jobs/${job.id}/retry`)}>{t('jobs.retry')}</button> : null}
            {job.url ? (
              <a href={job.url} target="_blank" rel="noopener noreferrer">
                {t('jobs.pr')}
              </a>
            ) : null}
            <OfferButton job={job} />
            {job.state === 'running' ? null : <button onClick={() => void jobCall(`/api/jobs/${job.id}/dismiss`)}>{t('jobs.dismiss')}</button>}
            {job.output ? <button onClick={() => setShown(!shown)}>{t('jobs.output')}</button> : null}
          </div>
        )}
        {job.output && shown ? <Console output={job.output} /> : null}
      </div>
    </div>
  );
}

// What a job done offers next, as the product says (extend.tsx, registerTopNotice: omac's next issue to start).
function OfferButton({ job }: { job: Job }) {
  const offered = topNotices().map((notice) => notice.offer?.(job) ?? null).find(Boolean);
  if (!offered) return null;
  return (
    <Button tone="primary" onClick={() => offered.run()}>
      {offered.label}
    </Button>
  );
}

export function JobsPanel() {
  const panel = useSelector(ui, (state) => state.panel);
  const { list, skew } = useSelector(jobs, (state) => state);
  useTick(1000, panel === 'jobs' && list.some((job) => job.state === 'running'));
  return (
    <div id="jobs-panel" hidden={panel !== 'jobs'} onClick={touched}>
      {panel === 'jobs' ? (
        <>
          <div className="jobs-head">
            <b>{t('top.jobs')}</b>
            {list.some((job) => job.state !== 'running') ? <button onClick={() => void jobCall('/api/jobs/clear')}>{t('jobs.clear')}</button> : null}
          </div>
          {list.length ? (
            <div className="jobs-list">
              {list.map((job) => (
                <JobRow key={job.id} job={job} skew={skew} />
              ))}
            </div>
          ) : (
            <div className="none">{t('jobs.empty')}</div>
          )}
        </>
      ) : null}
    </div>
  );
}

const formatTokens = (value: number | undefined) => {
  const n = Number(value) || 0;
  if (n >= 1e9) return t('usage.billions', { n: (n / 1e9).toFixed(1) });
  if (n >= 1e6) return t('usage.millions', { n: (n / 1e6).toFixed(1) });
  if (n >= 1e3) return t('usage.thousands', { n: (n / 1e3).toFixed(1) });
  return String(n);
};

const clamp = (value: number) => Math.max(0, Math.min(1, value)) * 100;
// A gauge: a limit's colours by how full it is, or the tone given; a mark where the plan stands, when there is one.
const Meter = ({ value, limit = false, tone, mark }: { value: number; limit?: boolean; tone?: string; mark?: number }) => (
  <span className="meter">
    <span
      className={`meter-fill${tone ? ` ${tone}` : !limit ? '' : value >= 0.9 ? ' bad' : value >= 0.7 ? ' warn' : ''}`}
      style={{ width: `${clamp(value)}%` }}
    />
    {mark === undefined ? null : <span className="meter-mark" style={{ left: `${clamp(mark)}%` }} />}
  </span>
);

// The week against the plan: a gauge of what is used in the pace's colour, a mark where the plan stands, and under it
// how many points ahead of it or short of it.
function PaceGauge({ pace }: { pace: WeeklyPace }) {
  const points = Math.round(Math.abs(pace.gap));
  const said = Math.round(pace.gap) > 0 ? tn('pace.over', points) : Math.round(pace.gap) < 0 ? tn('pace.under', points) : t('pace.on_plan');
  return (
    <div className="usage-limit usage-pace" data-level={pace.level} title={t('pace.planned', { planned: Math.round(pace.planned), share: pace.dailyShare })}>
      <div className="usage-row">
        <span>{t('pace.week')}</span>
        <b>{t('usage.percent', { n: Math.round(pace.used) })}</b>
      </div>
      <Meter value={pace.used / 100} tone={pace.level} mark={pace.planned / 100} />
      <div className={`usage-reset ${pace.level}`}>{said}</div>
    </div>
  );
}

const localDay = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

// An account's limits and tokens; above its session, a gauge of its week against the plan.
// An account's plan and limits, its weekly pace above them: what the foot's panel shows, up to the last limit.
export function UsageLimits({ agent, pace }: { agent: UsageAgent; pace?: WeeklyPace }) {
  const limits = agent.limits ?? [];
  return (
    <>
      <div className="usage-hero">
        <b>{agent.name}</b>
        <span className={agent.usageStatusText ? 'bad' : ''}>{agent.usageStatusText || agent.tierLabel || ''}</span>
      </div>
      {agent.usageStatusText && agent.authHelpText ? <div className="none">{agent.authHelpText}</div> : null}
      {limits.length ? (
        <div className="usage-section">
          <div className="usage-label">{t('usage.limits')}</div>
          {pace ? <PaceGauge pace={pace} /> : null}
          {limits.map((limit, index) => (
            <div className="usage-limit" key={index}>
              <div className="usage-row">
                <span>{limit.title || limit.label}</span>
                <b>{t('usage.percent', { n: Math.round(Number(limit.percent) * 100) })}</b>
              </div>
              <Meter value={Number(limit.percent)} limit />
              <div className="usage-reset">{resetsIn(limit.resetsAt)}</div>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

// The rest of an account's usage, in the Quota view: its last days, its models, its cost.
export function UsageDetails({ agent }: { agent: UsageAgent }) {
  const days = (agent.recentDays ?? []).slice(-7);
  const busiest = Math.max(1, ...days.map((day) => Number(day.messageCount) || 0));
  const models = Object.entries(agent.modelUsage ?? {})
    .map(([name, use]) => ({ name, use, total: (use.inputTokens ?? 0) + (use.outputTokens ?? 0) + (use.cacheReadInputTokens ?? 0) + (use.cacheCreationInputTokens ?? 0) }))
    .sort((a, b) => b.total - a.total);
  const heaviest = Math.max(1, ...models.map((model) => model.total));
  const today = localDay();
  return (
    <>
      {days.length ? (
        <div className="usage-section">
          <div className="usage-label">{t('usage.by_day')}</div>
          {days.map((day) => (
            <div
              key={day.date}
              className={`usage-bar${day.date === today ? ' today' : ''}`}
              title={day.date === today && agent.todayPrompts ? `${tn('usage.prompts', agent.todayPrompts)} · ${tn('usage.sessions', agent.todaySessions ?? 0)}` : day.date}
            >
              <span>{day.date === today ? t('usage.today') : new Date(`${day.date}T00:00:00`).toLocaleDateString(language() || [], { weekday: 'short' })}</span>
              <Meter value={(Number(day.messageCount) || 0) / busiest} />
              <span>{formatTokens(day.messageCount)}</span>
            </div>
          ))}
        </div>
      ) : null}
      {models.length ? (
        <div className="usage-section">
          <div className="usage-label">{t('usage.by_model')}</div>
          {models.map((model) => (
            <div
              key={model.name}
              className="usage-bar"
              title={t('usage.model_tokens', {
                input: formatTokens(model.use.inputTokens),
                output: formatTokens(model.use.outputTokens),
                cache: formatTokens((model.use.cacheReadInputTokens ?? 0) + (model.use.cacheCreationInputTokens ?? 0)),
              })}
            >
              <span>{model.name}</span>
              <Meter value={model.total / heaviest} />
              <span>{formatTokens(model.total)}</span>
            </div>
          ))}
        </div>
      ) : null}
      {agent.costUsd ? (
        <div className="usage-section">
          <div className="usage-label">{t('usage.cost')}</div>
          {(['today', 'week'] as const).map((span) => (
            <div className="usage-row" key={span}>
              <span>{span === 'today' ? t('usage.today') : t('usage.week')}</span>
              <b>{t('usage.cost_value', { n: agent.costUsd![span].toFixed(3) })}</b>
            </div>
          ))}
        </div>
      ) : null}
      {agent.updatedAt ? (
        <div className="none">{t('usage.updated', { time: new Date(agent.updatedAt).toLocaleTimeString(language() || [], { hour: '2-digit', minute: '2-digit' }) })}</div>
      ) : null}
    </>
  );
}

export function AuditBody({ audit }: { audit: UsageAuditRow[] }) {
  const rows = audit
    .map((row) => ({
      name: `${row.role === 'worktree' ? t('usage.role.worktree') : t('usage.role.checkout')} · ${row.project}`,
      title: `${tn('usage.sessions', row.sessions)} · ${tn('usage.calls', row.calls)}`,
      tokens: row.tokens,
    }))
    .sort((a, b) => b.tokens - a.tokens);
  if (!rows.length) return null;
  const heaviest = Math.max(1, ...rows.map((row) => row.tokens));
  return (
    <div className="usage-section">
      <div className="usage-label">{t('usage.audit')}</div>
      {rows.map((row) => (
        <div className="usage-bar" key={row.name} title={row.title}>
          <span>{row.name}</span>
          <Meter value={row.tokens / heaviest} />
          <span>{formatTokens(row.tokens)}</span>
        </div>
      ))}
    </div>
  );
}

// The pool's usage: a tab per account of the pool, its limits under a gauge of its week
// against the plan (green under it, orange a little over, red well over), then its tokens. An agent's CLI to update is Settings › Agents' business: a line here says so and goes there.
export function AccountSwitch({ accounts, picked }: { accounts: UsageAgent[]; picked: UsageAgent }) {
  if (accounts.length < 2) return null;
  return (
    <div className="usage-switch">
      {accounts.map((known) => (
        <button
          key={known.id}
          className={known === picked ? 'on' : ''}
          onClick={(event) => {
            event.stopPropagation();
            usage.set({ pick: known.id });
          }}
        >
          {isClaudeAccount(known.id) ? claudeAccountLabel(known.id) : known.name}
        </button>
      ))}
    </div>
  );
}

// The agents' CLIs to update, a line that goes to Settings › Agents.
export function CliUpdates() {
  const clis = pendingAgents(useSelector(domains, (state) => state.update));
  if (!clis.length) return null;
  return <button className="usage-updates" onClick={() => { openPanel(''); openAgentsSettings(); }}>{tn('usage.updates', clis.length)}</button>;
}

export function UsagePanel() {
  const panel = useSelector(ui, (state) => state.panel);
  const { agents, pick, loading, loaded, error } = useSelector(usage, (state) => state);
  const tabs = agents;
  const agent = tabs.find((known) => known.id === pick) ?? tabs[0] ?? null;
  const paces = useWeeklyPaces();
  const tabPace = agent ? paces.find((one) => one.id === agent.id) : undefined;
  const refresh = (
    <button disabled={loading} onClick={() => void loadUsage(true)}>
      {loading ? <WorkDots /> : null}
      {loading ? t('usage.refreshing') : t('usage.refresh')}
    </button>
  );
  return (
    <div id="usage-panel" hidden={panel !== 'usage'} onClick={(event) => event.stopPropagation()}>
      {panel === 'usage' ? (
        <>
          <div className="jobs-head">
            <b>{t('usage.agents')}</b>
            {refresh}
          </div>
          <CliUpdates />
          {agent ? (
            <>
              <AccountSwitch accounts={tabs} picked={agent} />
              <UsageLimits agent={agent} pace={tabPace?.pace} />
              <div className="usage-more">
                <Button tone="ghost" onClick={() => { openPanel(''); leaveFor('quota'); }}>{t('usage.details')}</Button>
              </div>
            </>
          ) : (
            <div className="none">{error || (!loaded ? <Loader label={t('usage.reading')} /> : t('usage.empty'))}</div>
          )}
        </>
      ) : null}
    </div>
  );
}

export function AgentRow({ agent }: { agent: ReturnType<typeof pendingAgents>[number] }) {
  const list = useSelector(jobs, (state) => state.list);
  const running = list.some((job) => job.key === `agent:${agent.name}` && job.state === 'running');
  const text = agent.below_min
    ? t('update.agent_too_old', { name: agent.label, current: agent.current, min: agent.min ?? '' })
    : t('update.agent_behind', { name: agent.label, current: agent.current, latest: agent.latest ?? '' });
  return (
    <div className="usage-section">
      <div className="jobs-head">
        <span className={agent.below_min ? 'bad' : ''}>{text}</span>
        {agent.command ? (
          <Button tone="primary" disabled={running} title={agent.command} onClick={() => void updateAgent(agent.name)}>
            {running ? <WorkDots /> : null}
            {running ? t('update.updating') : t('update.agent_update')}
          </Button>
        ) : null}
      </div>
      <div className="none">{agent.command ? agent.command : t('update.agent_manual', { name: agent.label })}</div>
    </div>
  );
}
