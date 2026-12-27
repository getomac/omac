import { useCallback, useState } from 'react';
import { TranscriptRows } from './conversation/index.ts';
import { usePoll } from './hooks.ts';
import { t, tn } from './i18n.ts';
import { Loader } from './Loader.tsx';
import { Markdown } from './conversation/index.ts';
import { type Subagent, type SubagentRef, type SubagentTranscript, openSubagent, ranFor, readSubagent, useSubagents } from './subagents.ts';
import type { Task } from './types.ts';
import { Button } from './Button.tsx';
import { Pill } from './Pill.tsx';

const READ_MS = 3000;
const PROMPT_FOLD = 400;

const Dots = () => (
  <span className="work-dots" aria-hidden="true">
    <i />
    <i />
    <i />
  </span>
);

// One sub-agent's transcript, read-only: what it was asked, its steps, what it sent back.
export function SubagentView({ open, agentName, lang, back }: { open: SubagentRef; agentName: string; lang: string; back: () => void }) {
  const [agent, setAgent] = useState<SubagentTranscript | null | undefined>(undefined);
  const [whole, setWhole] = useState(false);
  const load = useCallback(async () => setAgent(await readSubagent(open)), [open]);
  usePoll(load, READ_MS, agent?.finished !== true);
  return (
    <div className="subagent">
      <div className="subbar">
        <Button tone="ghost" onClick={back}>
          {t('proof.back_to_chat')}
        </Button>
        <div className="sub-title">
          <span>{[t('subagent.label'), agent?.type, agent ? ranFor(agent) : ''].filter(Boolean).join(' · ')}</span>
          <b>{agent?.description ?? ''}</b>
        </div>
        {agent ? <Pill tone={agent.finished ? 'good' : 'accent'}>{agent.finished ? t('subagent.done') : t('subagent.working')}</Pill> : null}
      </div>
      {agent === undefined ? (
        <div className="placeholder">
          <Loader label={t('loader.subagent')} />
        </div>
      ) : agent === null ? (
        <div className="placeholder">{t('subagent.missing')}</div>
      ) : (
        <div className="sub-body">
          {agent.prompt ? (
            <div className={`sub-prompt${agent.prompt.length > PROMPT_FOLD && !whole ? ' folded' : ''}`}>
              <span>{t('subagent.asked', { agent: agentName })}</span>
              <Markdown text={agent.prompt} />
              {agent.prompt.length > PROMPT_FOLD ? (
                <button className="j-more" onClick={() => setWhole(!whole)}>
                  {whole ? t('chat.show_less') : t('chat.show_all')}
                </button>
              ) : null}
            </div>
          ) : null}
          <TranscriptRows messages={agent.messages} lang={lang} />
          {agent.result ? (
            <div className="sub-result">
              <span>{t('subagent.result', { agent: agentName })}</span>
              <Markdown text={agent.result} />
            </div>
          ) : !agent.finished ? (
            <div className="j-working">
              <Dots />
              <span>{agent.step || t('chat.thinking')}</span>
            </div>
          ) : null}
          <div className="sub-readonly">{t('subagent.readonly', { agent: agentName })}</div>
        </div>
      )}
    </div>
  );
}
