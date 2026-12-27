// omac — Linear, Jira and Notion in the guided first start (#2102): Claude reaches them by its own connectors, allowed on its
// page. Connected only when Claude just said so; they are read when she speaks of them, never sorted, and the row says it.
import { t } from '@omac/cockpit/web/i18n.ts';
import { OpenConnectors } from './FirstStartDrafts.tsx';
import { ServiceRow } from './FirstStartParts.tsx';
import type { Connector as Tool } from './firstStartPath.ts';

export type ToolState = 'checking' | 'connected' | 'absent' | 'unknown';
// open: the one she is connecting; missed: checked after her « I am done », and still not there.
export type ToolCards = { states: Record<Tool, ToolState>; open: Tool | null; missed: boolean };
export type ToolHandlers = { openTool: (tool: Tool | null) => void; checkTools: () => void };

const NAMES: Record<Tool, string> = { linear: 'Linear', jira: 'Jira', notion: 'Notion' };

export function ConnectorRow({ tool, tools, on }: { tool: Tool; tools: ToolCards; on: ToolHandlers }) {
  const state = tools.states[tool];
  const open = tools.open === tool && state !== 'connected';
  const name = NAMES[tool];
  const notion = tool === 'notion';
  const sub = state === 'connected' ? (notion ? t('first.tool.notion_ok') : t('first.tool.ticket_ok')) : notion ? t('first.tool.notion') : t('first.tool.ticket');
  const checking = <span className="fs-state run"><i className="fs-spin" />{t('first.drafts.checking')}</span>;
  return (
    <ServiceRow logos={[tool]} name={name} main={false} sub={sub} onConnect={() => on.openTool(tool)} opened={open ? 'open' : ''}
      state={state === 'connected' ? 'ok' : state === 'unknown' ? 'unready' : open && state !== 'checking' ? 'run' : 'todo'} action={state === 'checking' ? checking : undefined}>
      {open && state !== 'unknown' ? (
        <div className="fs-more fs-in">
          <p>{t('first.tool.how', { name: tool === 'jira' ? 'Atlassian (Jira)' : name })}</p>
          {tools.missed && state === 'absent' ? <p className="fs-error" role="alert">{t('first.tool.missed', { name })}</p> : null}
          <div className="fs-acts">
            <OpenConnectors main />
            <button type="button" className="secondary" disabled={state === 'checking'} onClick={on.checkTools}>{t('first.drafts.check')}</button>
            <button type="button" className="ghost" onClick={() => on.openTool(null)}>{t('first.svc.cancel')}</button>
          </div>
        </div>
      ) : null}
      {state === 'unknown' ? (
        <div className="fs-more fs-in" role="alert">{t('first.tool.unknown')}
          <div className="fs-acts"><button type="button" className="secondary" onClick={on.checkTools}>{t('first.svc.retry')}</button></div>
        </div>
      ) : null}
    </ServiceRow>
  );
}
