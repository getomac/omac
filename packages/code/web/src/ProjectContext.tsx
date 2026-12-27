// omac — the project of a companion, in its context (TaskContext.tsx): the way to the project's settings and to its .env
// files (#1402), its routines (their hour, red when the last run failed, dimmed when paused) and its other agents (tasks,
// free sessions), each line as the Agents view words it and opening what it opens there. The routines at rest
// are read here rather than in the Agents view (withoutRestingRoutines).
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from '@omac/cockpit/web/api.ts';
import type { SlackBotState, TelegramBotState } from '@omac/cockpit/web/Credentials.tsx';
import { ServiceLogo } from '@omac/cockpit/web/ServiceLogo.tsx';
import { useTick } from '@omac/cockpit/web/hooks.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { LinesHead } from '@omac/cockpit/web/Lines.tsx';
import { routineState } from '@omac/cockpit/web/routines.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { openProject } from '@omac/cockpit/web/ui.ts';
import { agentLine, agentName, metaOf, openAgent, SHAPES, toneOf, useAgentList, useRoutines } from './Agents.tsx';
import { type AgentRow, projectRows } from './agentList.ts';

function AgentLine({ row, value, tone = '' }: { row: AgentRow; value: string; tone?: string }) {
  return (
    <button className="ctx-row" title={agentLine(row)} onClick={() => openAgent(row)}>
      <span className="ctx-shape"><i className={`agent-shape ${SHAPES[row.kind]} ${toneOf(row)}`} aria-hidden="true" /></span>
      <span className={`ctx-text${row.state === 'paused' ? ' dim' : ''}`}>{agentName(row)}</span>
      {value ? <span className={`ctx-value ${tone}`}>{value}</span> : null}
    </button>
  );
}

// The companion's Slack (#1588) and Telegram (#1925) bots, when its project has one: reachable there under the bot's name,
// red when it is not connected, a Telegram bot still waiting for its user said so.
function BotReach({ root }: { root: string }) {
  const { data } = useQuery({ queryKey: ['credentials'], queryFn: () => api<{ slackBots?: SlackBotState[]; telegramBots?: TelegramBotState[] }>('/api/credentials'), refetchInterval: 30000 });
  const slack = data?.slackBots?.find((one) => one.root === root);
  const telegram = data?.telegramBots?.find((one) => one.root === root);
  return (
    <>
      {slack ? <BotLine service="slack" bot={slack} text={t('companion.on_slack_as', { bot: slack.account.split(' · ').pop() || slack.name })} waiting={false} /> : null}
      {telegram ? <BotLine service="telegram" bot={telegram} text={t('companion.on_telegram_as', { bot: telegram.username ? `@${telegram.username}` : telegram.name })} waiting={!telegram.user} /> : null}
    </>
  );
}

function BotLine({ service, bot, text, waiting }: { service: 'slack' | 'telegram'; bot: SlackBotState; text: string; waiting: boolean }) {
  const down = !bot.connected || !!bot.error;
  return (
    <div className="ctx-row" title={down ? bot.error || t('credentials.bot.disconnected') : undefined}>
      <ServiceLogo service={service} size={14} />
      <span className="ctx-text">{text}</span>
      {down ? <span className="ctx-value bad">{bot.error ? t('credentials.state.error') : t('credentials.bot.disconnected')}</span> : waiting ? <span className="ctx-value">{t('credentials.telegram.pairing')}</span> : null}
    </div>
  );
}

export function ProjectContext({ task }: { task: Task }) {
  const list = useAgentList(useRoutines(), false);
  const { routines, sessions } = useMemo(() => projectRows(list, task.path), [list, task.path]);
  useTick(30000);
  const now = Date.now() / 1000;
  return (
    <>
      <section>
        <LinesHead title={t('ctx.project')} />
        <button className="ctx-row" onClick={() => openProject(task.project)}>
          <Glyph name="dashboard" />
          <span className="ctx-text">{t('ctx.project_home')}</span>
        </button>
        <button className="ctx-row" onClick={() => openProject(task.project, 'project')}>
          <Glyph name="settings" />
          <span className="ctx-text">{t('ctx.project_settings')}</span>
        </button>
        <button className="ctx-row" onClick={() => openProject(task.project, 'environment', 'files')}>
          <Glyph name="env" />
          <span className="ctx-text">{t('ctx.env_files_edit')}</span>
        </button>
        <BotReach root={task.root} />
      </section>
      {sessions.length ? (
        <section>
          <LinesHead title={t('ctx.sessions')} />
          {sessions.map((row) => <AgentLine key={row.key} row={row} value={metaOf(row, now)} tone={row.waits ? 'warn' : ''} />)}
        </section>
      ) : null}
      {routines.length ? (
        <section>
          <LinesHead title={t('ctx.routines')} />
          {routines.map((row) => <AgentLine key={row.key} row={row} value={row.role} tone={row.routine && routineState(row.routine) === 'error' ? 'bad' : ''} />)}
        </section>
      ) : null}
    </>
  );
}
