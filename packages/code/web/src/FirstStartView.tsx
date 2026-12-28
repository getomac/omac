// omac — the guided first start's screen as it draws (#1887, #2100, docs/mockups/premier-demarrage-usage.html,
// docs/COCKPIT.md § Premiers pas): the welcome (FirstStartWelcome.tsx), then a double page: on the left what is said
// (firstStartSpeech.ts) over the steps, drawn as the logo's bands (FirstStartBands.tsx); on the right what is done: what she
// hands to omac, her accounts, what she follows, her first triage or her first task, her phone, and her assistant at the foot. Everything
// comes in its props: FirstStart.tsx gives the server's, the demo its own. No technical word out of the code's steps.
import { useEffect, useRef, useState } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import './FirstStart.css';
import { CodeStep, GoogleStep, ToolsStep } from './FirstStartAccounts.tsx';
import { Bands, Brand, SmallBands, stepName } from './FirstStartBands.tsx';
import { Clients, type ClientsCard, type ClientsHandlers } from './FirstStartClients.tsx';
import type { Drafts } from './FirstStartDrafts.tsx';
import type { GithubCard, GithubHandlers } from './FirstStartGithub.tsx';
import type { ClaudeGoogle, ClaudeGoogleHandlers } from './FirstStartGoogle.tsx';
import type { ServiceState } from './FirstStartParts.tsx';
import type { ToolCards, ToolHandlers } from './FirstStartTools.tsx';
import type { PathStep, Use } from './firstStartPath.ts';
import { speechOf } from './firstStartSpeech.ts';
import { Talk } from './FirstStartTalk.tsx';
import { Task, type TaskCard, type TaskHandlers } from './FirstStartTask.tsx';
import { Triage, type TriageHandlers, type TriageProgress } from './FirstStartTriage.tsx';
import { Usage, type UsageHandlers } from './FirstStartUsage.tsx';
import { Welcome } from './FirstStartWelcome.tsx';
import { PhoneLinkBox, type PhoneLinkHandlers, type PhoneLinkState } from './PhoneLink.tsx';
import type { SignInCause } from './firstStartSignIn.ts';

export type TokenService = 'slack' | 'asana';
export type ClaudeCard = { state: ServiceState; url: string; prompt: boolean; sent: boolean; cause: SignInCause; account: string; missing: boolean };
// partial: the access Google was kept without.
export type AccountCard = { state: ServiceState; account: string; error: string; partial?: 'mail' | 'calendar' | 'both' };
export type Said = { id: string; role: 'agent' | 'user'; text: string };
export type FirstStartHandlers = ClientsHandlers & TriageHandlers & GithubHandlers & UsageHandlers & TaskHandlers & ToolHandlers & ClaudeGoogleHandlers & {
  name: (name: string) => void;
  lang: (lang: string) => void;
  claude: () => void;
  relaunch: () => void;
  claudeCode: (code: string) => void;
  meet: () => void;
  google: () => void;
  cancel: (service: 'google' | TokenService) => void;
  without: (service: 'google') => void;
  token: (service: TokenService) => void;
  saveToken: (service: TokenService, token: string) => Promise<string>;
  // Whether it left.
  send: (text: string) => Promise<boolean>;
  next: () => void;
  back: (step: PathStep) => void;
  leave: () => void;
  phone: PhoneLinkHandlers;
};
// path: the steps shown (firstStartPath.ts); dry: nothing connected that the triage reads; lang: the language chosen, on
// the welcome; again: the page drawn again in it, and what then takes the focus.
export type FirstStartProps = {
  step: PathStep;
  path: PathStep[];
  uses: Use[];
  dry: boolean;
  lang: string;
  again?: string;
  name: string;
  making: boolean;
  claude: ClaudeCard;
  google: AccountCard;
  // Gmail and the calendar by Claude (#2130), null for whoever has a Google application or account of their own,
  // undefined until it is known: neither shows, rather than the wrong way in for a moment.
  claudeGoogle: ClaudeGoogle | null | undefined;
  slack: AccountCard;
  asana: AccountCard;
  github: GithubCard;
  drafts: Drafts;
  clients: ClientsCard;
  triage: TriageProgress | null;
  tools: ToolCards;
  task: TaskCard;
  phone: PhoneLinkState;
  messages: Said[];
  working: boolean;
  stalled: boolean;
  canSend: boolean;
  on: FirstStartHandlers;
};

function StepBody({ props, onOther }: { props: FirstStartProps; onOther: () => void }) {
  const { step, on } = props;
  switch (step) {
    case 'usage': return <Usage uses={props.uses} saving={props.making} on={on} />;
    case 'code': return <CodeStep {...props} />;
    case 'google': return <GoogleStep {...props} />;
    case 'tools': return <ToolsStep {...props} onOther={onOther} />;
    case 'clients': return <Clients card={props.clients} daily={!props.uses.includes('projects')} on={on} />;
    case 'triage': return <Triage triage={props.triage} drafts={props.drafts} on={on} />;
    case 'task': return <Task card={props.task} clones={props.github.repos.filter((one) => one.state === 'failed')} on={on} />;
    default: return <PhoneLinkBox {...props.phone} ends={{ phone: t('first.phone.end_without'), bell: t('phone_link.end.without_bell'), done: t('first.triage.home') }} on={on.phone} />;
  }
}

// FROM: the step the screen opened on; from the welcome, the first title takes the reader's place too.
function Spread({ props, from }: { props: FirstStartProps; from: PathStep }) {
  const { step, path, on } = props;
  const at = path.indexOf(step);
  const { title, lines } = speechOf(props);
  const [draft, setDraft] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const work = useRef<HTMLDivElement>(null);
  const shown = useRef(from);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    page.current?.scrollTo({ top: 0 });
    work.current?.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [step]);
  const other = () => {
    setDraft(t('first.tools.other_text'));
    field.current?.focus();
  };
  const leave = <button type="button" className="ghost" onClick={on.leave}>{t('first.leave')}</button>;
  return (
    <div className="fs-spread" ref={page}>
      <div className="fs-mini">
        <button type="button" className="ghost" aria-label={t('first.step.back', { name: stepName(path[at - 1] ?? 'welcome') })} onClick={() => on.back(path[at - 1] ?? 'welcome')}><Glyph name="back" /></button>
        <SmallBands list={path} at={at} />
        <b>{stepName(step)}</b><span>{t('first.of', { n: at + 1, total: path.length })}</span>
        {leave}
      </div>
      <aside className="fs-says">
        <header><Brand />{leave}</header>
        <div className="fs-speech">
          <h1 ref={heading} tabIndex={-1}>{title}</h1>
          {lines.map((line) => <p key={line}>{line}</p>)}
        </div>
        <Bands list={path} at={at} onBack={on.back} />
      </aside>
      <main className="fs-does">
        <div className="fs-work" ref={work}><div key={step}><StepBody props={props} onOther={other} /></div></div>
        <Talk {...props} draft={draft} onDraft={setDraft} field={field} />
      </main>
    </div>
  );
}

export function FirstStartView(props: FirstStartProps) {
  const [from] = useState(props.step);
  return <div className="fs-app">{props.step === 'welcome' ? <Welcome {...props} /> : <Spread props={props} from={from} />}</div>;
}
