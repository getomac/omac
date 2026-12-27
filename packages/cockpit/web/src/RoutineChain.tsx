import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Button.tsx';
import { language, t, tn } from './i18n.ts';
import {
  CARD_SOURCES, CHAIN_MODELS, CHAIN_OUTPUTS, TEMPLATES, chainCards, modelLabel, spokenMoment,
  type CardTone, type ChainOutput, type ChainSource, type Routine, type RoutineDraft, type Template,
} from './routines.ts';
import { Segmented } from './Segmented.tsx';
import { ServiceLogo, serviceName, type Service } from './ServiceLogo.tsx';
import type { SourceCard, SourceHook, SourceProject } from './Sources.tsx';
import { selectItem } from './ui.ts';
import './RoutineChain.css';

// A routine that is a chain (#1582): three cards linked from left to right, as in n8n — its sources with their marks, its
// agent with its model, its output — each with the state of its last pass (green, red, not reached), the items that went
// through it and the error of the card at fault; a click on a card opens its settings in a side panel. On a phone the cards
// stack from top to bottom.

export type ChainCard = 'sources' | 'agent' | 'output';

const serviceOf = (name: string): Service => (name.startsWith('webhook:') ? 'webhook' : (name as Service));
const sourceLabel = (name: string) => (name.startsWith('webhook:') ? name.slice('webhook:'.length) : serviceName(serviceOf(name)));

const OUTPUT_LABELS: Record<ChainOutput, () => string> = {
  triage: () => t('chain.output.triage'), '': () => t('chain.output.inbox'), proposals: () => t('chain.output.proposals'),
};
const OUTPUT_HINTS: Record<ChainOutput, () => string> = {
  triage: () => t('chain.output.triage_hint'), '': () => t('chain.output.inbox_hint'), proposals: () => t('chain.output.proposals_hint'),
};
const outputOf = (handler: string | undefined): ChainOutput => ((CHAIN_OUTPUTS as string[]).includes(handler ?? '') ? (handler as ChainOutput) : '');
export const outputLabel = (handler: string | undefined) => OUTPUT_LABELS[outputOf(handler)]();

const TONE_LABELS: Record<CardTone, () => string> = {
  never: () => t('chain.state.never'), running: () => t('chain.state.running'), ok: () => t('chain.state.ok'), error: () => t('chain.state.error'), idle: () => t('chain.state.idle'),
};
const TONE_DOTS: Record<CardTone, string> = { never: '', running: 'accent', ok: 'good', error: 'bad', idle: '' };

// The sources a chain reads: those it names, or every source card of its project when it names none.
export function resolvedSources(sources: ChainSource[] | undefined, project: SourceProject | undefined): string[] {
  if (sources?.length) return sources.map((source) => source.name);
  return project?.sources.map((card) => card.name) ?? [];
}

// The marks of a chain's sources, then its model and its output, in a line (a routine's row).
export function ChainLine({ routine, project }: { routine: Pick<Routine, 'sources' | 'model' | 'handler'>; project?: SourceProject }) {
  const names = resolvedSources(routine.sources, project);
  return (
    <span className="chain-line">
      <span className="chain-line-logos">{names.length ? names.map((name) => <ServiceLogo key={name} service={serviceOf(name)} size={14} />) : <i>{t('chain.sources.none_short')}</i>}</span>
      <span aria-hidden="true">→</span>
      <span>{modelLabel(routine.model) || t('chain.agent.default_model')}</span>
      <span aria-hidden="true">→</span>
      <span>{outputLabel(routine.handler)}</span>
    </span>
  );
}

function Card({ kind, tone, title, children, footer, onOpen }: { kind: ChainCard; tone: CardTone; title: string; children: ReactNode; footer: ReactNode; onOpen?: () => void }) {
  const body = (
    <>
      <span className="chain-card-head">
        <span className="chain-card-kind">{title}</span>
        <span className={`chain-card-state ${tone}`}>
          {TONE_DOTS[tone] ? <i className={`dot ${TONE_DOTS[tone]}`} /> : <i className="dot" />}
          {TONE_LABELS[tone]()}
        </span>
      </span>
      <span className="chain-card-body">{children}</span>
      <span className="chain-card-foot">{footer}</span>
    </>
  );
  return onOpen ? (
    <button type="button" className={`chain-card ${kind} tone-${tone}`} onClick={onOpen} aria-label={t('chain.open_card', { card: title })}>{body}</button>
  ) : <div className={`chain-card ${kind} tone-${tone}`}>{body}</div>;
}

export type ChainShape = Pick<RoutineDraft, 'sources' | 'model' | 'promptFile' | 'prompt' | 'handler' | 'tools'>;

// The three cards of a chain: SHAPE says what it is (a draft being edited, or the routine), ROUTINE its last pass.
export function ChainFlow({ shape, routine, project, now, onOpen }: { shape: ChainShape; routine?: Pick<Routine, 'lastPass' | 'runs'>; project?: SourceProject; now: number; onOpen?: (card: ChainCard) => void }) {
  const tones = routine ? chainCards(routine) : { sources: 'never' as CardTone, agent: 'never' as CardTone, output: 'never' as CardTone };
  const pass = routine?.lastPass ?? null;
  const names = resolvedSources(shape.sources, project);
  const failedSource = pass?.sources.find((one) => !one.ok);
  const read = pass ? pass.sources.reduce((sum, one) => sum + one.waiting, 0) : 0;
  return (
    <div className="chain-wrap"><div className="chain-flow" role="group" aria-label={t('chain.label')}>
      <Card kind="sources" tone={tones.sources} title={t('chain.sources')} onOpen={onOpen && (() => onOpen('sources'))}
        footer={failedSource ? <span className="chain-error" role="alert">{failedSource.error}</span> : pass ? t('chain.sources.passed', { n: read, when: spokenMoment(pass.at, now, language()) }) : t('chain.sources.not_yet')}>
        {names.length ? (
          <span className="chain-sources">
            {names.map((name) => {
              const state = pass?.sources.find((one) => one.name === name);
              return (
                <span key={name} className={`chain-source${state && !state.ok ? ' failed' : ''}`}>
                  <ServiceLogo service={serviceOf(name)} size={18} />
                  <span>{sourceLabel(name)}</span>
                  {state ? <small>{state.ok ? state.waiting : '!'}</small> : null}
                </span>
              );
            })}
          </span>
        ) : <span className="chain-empty">{t('chain.sources.none')}</span>}
        {!shape.sources?.length && names.length ? <small className="chain-note">{t('chain.sources.all')}</small> : null}
      </Card>
      <span className="chain-link" aria-hidden="true" />
      <Card kind="agent" tone={tones.agent} title={t('chain.agent')} onOpen={onOpen && (() => onOpen('agent'))}
        footer={pass?.agent.error ? <span className="chain-error" role="alert">{pass.agent.error}</span>
          : pass && !pass.agent.ran ? t('chain.agent.skipped')
          : pass?.agent.inputTokens != null ? t('chain.agent.cost', { n: pass.agent.items.length, input: pass.agent.inputTokens, output: pass.agent.outputTokens ?? 0 })
          : pass ? tn('chain.items', pass.agent.items.length) : t('chain.agent.not_yet')}>
        <span className="chain-agent">
          <b>{modelLabel(shape.model) || t('chain.agent.default_model')}</b>
          <small>{shape.promptFile || (shape.prompt?.split('\n').find((line) => line.trim()) ?? t('chain.agent.no_prompt'))}</small>
        </span>
        <span className="chain-tag">{shape.tools ? t('chain.agent.tools') : t('chain.agent.no_tools')}</span>
      </Card>
      <span className="chain-link" aria-hidden="true" />
      <Card kind="output" tone={tones.output} title={t('chain.output')} onOpen={onOpen && (() => onOpen('output'))}
        footer={pass?.output.error ? <span className="chain-error" role="alert">{pass.output.error}</span>
          : pass?.output.ran ? tn('chain.items', pass.output.count) : pass ? t('chain.output.not_reached') : t('chain.output.not_yet')}>
        <span className="chain-agent">
          <b>{outputLabel(shape.handler)}</b>
          <small>{OUTPUT_HINTS[outputOf(shape.handler)]()}</small>
        </span>
      </Card>
    </div></div>
  );
}

// A side panel over the page (a sheet from the bottom on a phone), closed by Escape, the scrim or its button.
// INLINE (the design system's demo) draws it in the page.
export function ChainSheet({ title, onClose, children, footer, inline = false }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; inline?: boolean }) {
  useEffect(() => {
    if (inline) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose, inline]);
  const sheet = (
    <aside className={`chain-sheet${inline ? ' inline' : ''}`} role="dialog" aria-modal={!inline} aria-label={title}>
      <header>
        <h3>{title}</h3>
        <button type="button" className="chain-sheet-close" aria-label={t('chain.close')} onClick={onClose}>×</button>
      </header>
      <div className="chain-sheet-body">{children}</div>
      {footer ? <footer data-foot>{footer}</footer> : null}
    </aside>
  );
  if (inline) return sheet;
  return createPortal(
    <div className="chain-sheet-scrim" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      {sheet}
    </div>,
    document.body,
  );
}

const credentialOf = (project: SourceProject | undefined, name: string): SourceCard | undefined => project?.sources.find((card) => card.name === name);
const openCredentials = () => selectItem('omac', 'credentials');
const openSources = () => selectItem('omac', 'sources');

// The sources card's settings: every source of the project (each with its credential's state) and its webhooks, checked
// when the chain reads them; none checked reads every source card of the project.
export function SourcesEditor({ sources, project, onChange }: { sources: ChainSource[]; project?: SourceProject; onChange: (sources: ChainSource[]) => void }) {
  const names = sources.map((source) => source.name);
  const toggle = (name: string) => onChange(names.includes(name) ? sources.filter((source) => source.name !== name) : [...sources, { name }]);
  const slack = sources.find((source) => source.name === 'slack');
  const declared = (name: string) => !!credentialOf(project, name);
  const hooks: SourceHook[] = project?.webhooks ?? [];
  return (
    <div className="chain-editor">
      <p className="hint">{t('chain.sources.hint')}</p>
      <ul className="chain-choices">
        {CARD_SOURCES.map((name) => {
          const card = credentialOf(project, name);
          const status = card?.credential ? card.credential.status : 'none';
          return (
            <li key={name}>
              <label className={names.includes(name) ? 'on' : undefined}>
                <input type="checkbox" checked={names.includes(name)} onChange={() => toggle(name)} />
                <ServiceLogo service={name as Service} size={22} />
                <span className="chain-choice-text">
                  <b>{serviceName(name as Service)}</b>
                  <small>{!declared(name) ? t('chain.sources.chain_declares') : status === 'none' ? t('chain.sources.no_credential') : status === 'ok' ? t('chain.sources.credential_ok', { name: card!.credential!.name }) : t('chain.sources.credential_bad', { name: card!.credential!.name })}</small>
                </span>
                {card?.error ? <i className="dot bad" title={card.error} /> : card?.credential?.status === 'ok' ? <i className="dot good" /> : <i className="dot warn" />}
              </label>
            </li>
          );
        })}
        {hooks.map((hook) => (
          <li key={hook.source}>
            <label className={names.includes(hook.source) ? 'on' : undefined}>
              <input type="checkbox" checked={names.includes(hook.source)} onChange={() => toggle(hook.source)} />
              <ServiceLogo service="webhook" size={22} />
              <span className="chain-choice-text"><b>{hook.name}</b><small>{t('chain.sources.webhook')}</small></span>
              <i className="dot good" />
            </label>
          </li>
        ))}
      </ul>
      {slack && !declared('slack') ? (
        <label className="chain-field">
          <span>{t('chain.sources.slack_channels')}</span>
          <input value={(slack.channels ?? []).join(', ')} placeholder="C0123ABCD, C0456EFGH" onChange={(event) => onChange(sources.map((source) => (source.name === 'slack' ? { ...source, channels: event.target.value.split(',').map((one) => one.trim()).filter(Boolean) } : source)))} />
          <small className="hint">{t('chain.sources.slack_channels_hint')}</small>
        </label>
      ) : null}
      {!names.length ? <p className="chain-note">{t('chain.sources.all_hint')}</p> : null}
      <div className="chain-links">
        <button type="button" className="source-link" onClick={openCredentials}>{t('chain.sources.open_credentials')}</button>
        <button type="button" className="source-link" onClick={openSources}>{t('chain.sources.open_sources')}</button>
      </div>
    </div>
  );
}

// The text of omac's prompt files by name (#2062), for the views that name one; given by RoutinesView.
export const PromptTexts = createContext<Record<string, string>>({});

// A prompt that comes from a file: its name and its text, to read only.
export function PromptFileText({ file }: { file: string }) {
  const text = useContext(PromptTexts)[file];
  return (
    <div className="routine-file">
      <div className="routine-file-head"><code>prompts/routines/{file}</code><span>{t('routines.prompt_read_only')}</span></div>
      {text ? <div className="routine-prompt" tabIndex={0} role="region" aria-label={t('routines.prompt')}>{text.trim()}</div> : <p className="none">{t('routines.prompt_missing')}</p>}
    </div>
  );
}

// The agent card's settings: its model, its prompt (a file of omac or a text), and whether it may use the reading tools.
export function AgentEditor({ shape, files, onChange }: { shape: ChainShape; files: string[]; onChange: (patch: Partial<RoutineDraft>) => void }) {
  return (
    <div className="chain-editor">
      <div className="chain-field">
        <span>{t('chain.agent.model')}</span>
        <Segmented label={t('chain.agent.model')} value={shape.model || 'haiku'} options={CHAIN_MODELS.map((model) => ({ value: model, label: modelLabel(model) }))} onChange={(model) => onChange({ model })} />
        <small className="hint">{t('chain.agent.model_hint')}</small>
      </div>
      <label className="chain-field">
        <span>{t('chain.agent.prompt')}</span>
        <select value={shape.promptFile ?? ''} onChange={(event) => onChange({ promptFile: event.target.value })}>
          <option value="">{t('routines.prompt_text')}</option>
          {files.map((file) => <option key={file} value={file}>{file}</option>)}
        </select>
      </label>
      {shape.promptFile ? <PromptFileText file={shape.promptFile} /> : <textarea aria-label={t('chain.agent.prompt')} rows={8} value={shape.prompt ?? ''} placeholder={t('chain.agent.prompt_placeholder')} onChange={(event) => onChange({ prompt: event.target.value })} />}
      <label className="autopilot-switch chain-switch">
        <input type="checkbox" role="switch" checked={shape.tools === true} onChange={(event) => onChange({ tools: event.target.checked })} />
        <span><b>{t('chain.agent.tools_switch')}</b><small>{t('chain.agent.tools_hint')}</small></span>
      </label>
    </div>
  );
}

// The output card's settings: where the agent's answer goes.
export function OutputEditor({ handler, onChange }: { handler: string | undefined; onChange: (handler: ChainOutput) => void }) {
  const current = outputOf(handler);
  return (
    <div className="chain-editor">
      <ul className="chain-choices" role="radiogroup" aria-label={t('chain.output')}>
        {CHAIN_OUTPUTS.map((output) => (
          <li key={output || 'inbox'}>
            <label className={current === output ? 'on' : undefined}>
              <input type="radio" name="chain-output" checked={current === output} onChange={() => onChange(output)} />
              <span className="chain-choice-text"><b>{OUTPUT_LABELS[output]()}</b><small>{OUTPUT_HINTS[output]()}</small></span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

const money = (usd: number | null) => (usd == null ? '' : `$${usd.toFixed(3)}`);

// What each card received and gave on the chain's last pass (« Test the chain »).
export function ChainTrace({ routine, now }: { routine: Pick<Routine, 'lastPass' | 'runs'>; now: number }) {
  const pass = routine.lastPass;
  const running = routine.runs[0]?.status === 'running';
  if (!pass) return <div className="chain-trace-empty">{running ? <span className="chain-skeleton" aria-busy="true" /> : null}<p className="hint">{running ? t('chain.trace.running') : t('chain.trace.none')}</p></div>;
  const tones = chainCards(routine);
  return (
    <ol className="chain-trace">
      <li className={`tone-${tones.sources}`}>
        <h4>{t('chain.sources')}<small>{spokenMoment(pass.at, now, language())}</small></h4>
        <ul>
          {pass.sources.map((one) => (
            <li key={one.name || 'none'}>
              {one.name ? <ServiceLogo service={serviceOf(one.name)} size={16} /> : null}
              <span>{one.name ? sourceLabel(one.name) : ''}</span>
              {one.ok ? <small>{t('chain.trace.read', { read: one.count, waiting: one.waiting })}</small> : <span className="chain-error">{one.error}</span>}
            </li>
          ))}
        </ul>
      </li>
      <li className={`tone-${tones.agent}`}>
        <h4>{t('chain.agent')}<small>{pass.agent.model ? modelLabel(pass.agent.model) : ''}</small></h4>
        {!pass.agent.ran ? <p className="hint">{t('chain.agent.skipped')}</p> : (
          <>
            <p className="chain-trace-label">{tn('chain.trace.received', pass.agent.items.length)}</p>
            <ul>
              {pass.agent.items.slice(0, 12).map((item) => (
                <li key={item.id}><ServiceLogo service={serviceOf(item.source)} size={16} /><span>{item.subject || '—'}</span><small>{item.from}</small></li>
              ))}
              {pass.agent.items.length > 12 ? <li className="hint">{t('chain.trace.more', { n: pass.agent.items.length - 12 })}</li> : null}
            </ul>
            {pass.agent.error ? <p className="chain-error" role="alert">{pass.agent.error}</p> : pass.agent.inputTokens != null ? (
              <p className="chain-trace-label">{t('chain.trace.gave', { input: pass.agent.inputTokens, output: pass.agent.outputTokens ?? 0, cost: money(pass.agent.costUsd) })}</p>
            ) : tones.agent === 'running' ? <span className="chain-skeleton" aria-busy="true" /> : null}
            {pass.agent.answer ? <pre className="chain-answer">{pass.agent.answer}</pre> : null}
          </>
        )}
      </li>
      <li className={`tone-${tones.output}`}>
        <h4>{t('chain.output')}<small>{outputLabel(pass.output.handler)}</small></h4>
        {pass.output.error ? <p className="chain-error" role="alert">{pass.output.error}</p>
          : pass.output.ran ? <p>{tn('chain.trace.output_done', pass.output.count)}</p>
          : <p className="hint">{t('chain.output.not_reached')}</p>}
      </li>
    </ol>
  );
}

const TEMPLATE_SOURCES: Record<Template, string[]> = { triage: CARD_SOURCES, slack: ['slack'], chain: [], agent: [] };
const TEMPLATE_LABELS: Record<Template, [() => string, () => string]> = {
  triage: [() => t('routines.template.triage'), () => t('routines.template.triage_hint')],
  slack: [() => t('routines.template.slack'), () => t('routines.template.slack_hint')],
  chain: [() => t('routines.template.chain'), () => t('routines.template.chain_hint')],
  agent: [() => t('routines.template.agent'), () => t('routines.template.agent_hint')],
};

// What a new routine starts from: a chain ready to run, an empty chain, or an agent alone.
export function TemplatePicker({ onPick, onCancel }: { onPick: (template: Template) => void; onCancel: () => void }) {
  return (
    <div className="chain-templates">
      <p className="hint">{t('chain.templates.hint')}</p>
      <ul>
        {TEMPLATES.map((template) => (
          <li key={template}>
            <button type="button" onClick={() => onPick(template)}>
              <span className="chain-template-logos">
                {TEMPLATE_SOURCES[template].length ? TEMPLATE_SOURCES[template].map((name) => <ServiceLogo key={name} service={name as Service} size={18} />) : <span className={`chain-template-glyph ${template}`} aria-hidden="true" />}
              </span>
              <b>{TEMPLATE_LABELS[template][0]()}</b>
              <small>{TEMPLATE_LABELS[template][1]()}</small>
            </button>
          </li>
        ))}
      </ul>
      <Button tone="ghost" onClick={onCancel}>{t('routines.cancel')}</Button>
    </div>
  );
}
