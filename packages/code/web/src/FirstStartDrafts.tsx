// omac — Claude's own access to Gmail in the guided first start (#1896): omac's Google access only reads, so an accepted
// answer goes to her drafts through Claude's. Said and checked right after Google, before the first triage, whose
// preparation reads the message through it too; said again at the end when it is still missing. Never in the way.
import type { ReactNode } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { ServiceLogo } from '@omac/cockpit/web/ServiceLogo.tsx';

export type Drafts = 'checking' | 'connected' | 'absent' | 'unknown' | 'skip';
export type DraftsHandlers = { check: () => void; skipDrafts: () => void };
export const CONNECTORS = 'https://claude.ai/settings/connectors';

export const OpenConnectors = ({ main }: { main: boolean }) => <a className={main ? 'fs-open' : 'fs-open plain'} href={CONNECTORS} target="_blank" rel="noopener noreferrer">{t('first.drafts.open')}<Glyph name="external" /></a>;

// SKIP: on her way in, with the way on without it; else a reminder, beside the screen's own main action.
export function Missing({ on, children, skip = false }: { on: DraftsHandlers; children?: ReactNode; skip?: boolean }) {
  return (
    <div className="fs-more fs-in">
      {children}
      <p>{t('first.drafts.how')}</p>
      <div className="fs-acts">
        <OpenConnectors main={skip} />
        <button type="button" className="secondary" onClick={on.check}>{t('first.drafts.check')}</button>
        {skip ? <button type="button" className="ghost" onClick={on.skipDrafts}>{t('first.svc.without')}</button> : null}
      </div>
    </div>
  );
}

function StateOf({ drafts }: { drafts: Drafts }) {
  if (drafts === 'connected') return <span className="fs-state good"><Glyph name="check" />{t('first.svc.ok')}</span>;
  if (drafts === 'checking') return <span className="fs-state run"><i className="fs-spin" />{t('first.drafts.checking')}</span>;
  return null;
}

export function DraftsRow({ drafts, on }: { drafts: Drafts; on: DraftsHandlers }) {
  return (
    <div className="fs-svc fs-in">
      <div className="fs-svc-top">
        <span className="fs-logos"><ServiceLogo service="claude" /><ServiceLogo service="gmail" /></span>
        <div><b>{t('first.drafts.title')}</b><small>{drafts === 'skip' ? t('first.drafts.later') : t('first.drafts.why')}</small></div>
        <StateOf drafts={drafts} />
      </div>
      {drafts === 'absent' ? <Missing on={on} skip /> : null}
      {drafts === 'unknown' ? (
        <div className="fs-more fs-in" role="alert">{t('first.drafts.unknown')}
          <div className="fs-acts"><button type="button" className="secondary" onClick={on.check}>{t('first.svc.retry')}</button><button type="button" className="primary" onClick={on.skipDrafts}>{t('first.svc.without')}</button></div>
        </div>
      ) : null}
    </div>
  );
}
