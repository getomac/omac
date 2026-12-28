// omac — what the screens of the guided first start share (#1887, #1896): a service's state and its row.
import { useEffect, useRef, type ReactNode } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { ServiceLogo, type Service } from '@omac/cockpit/web/ServiceLogo.tsx';

// Where she asks for help when trying again is not enough: omac's public issues, with nothing of hers in the address.
export const HELP = 'https://github.com/getomac/omac/issues';

// A service's state: todo, run (its page open), ok, ko (refused or failed), skip (she goes on without), unready (not known:
// Claude did not say), wait (another row comes first).
export type ServiceState = 'todo' | 'run' | 'ok' | 'ko' | 'skip' | 'unready' | 'wait';

export function StateOf({ state, onConnect, primary }: { state: ServiceState; onConnect: () => void; primary: boolean }) {
  if (state === 'ok') return <span className="fs-state good"><Glyph name="check" />{t('first.svc.ok')}</span>;
  if (state === 'run') return <span className="fs-state run"><i className="fs-spin" />{t('first.svc.run')}</span>;
  if (state === 'ko') return <span className="fs-state bad"><i className="dot bad" />{t('first.svc.ko')}</span>;
  if (state === 'unready' || state === 'wait') return null;
  return <button type="button" className={primary ? 'primary' : 'secondary'} onClick={onConnect}>{t('first.svc.connect')}</button>;
}

// MAIN: its Connecter is the screen's main action. ICON: drawn in place of the services' logos; ACTION: in place of Connecter while there is something to start.
export function ServiceRow({ logos = [], icon, name, optional, main = !optional, state, sub, onConnect, action, opened = '', children }: {
  logos?: Service[]; icon?: ReactNode; action?: ReactNode; name: string; optional?: boolean; main?: boolean; state: ServiceState; sub: string; onConnect: () => void; opened?: string; children?: ReactNode;
}) {
  const row = useIntoView<HTMLDivElement>(opened);
  return (
    <div className={`fs-svc${state === 'wait' ? ' wait' : ''}`} ref={row}>
      <div className="fs-svc-top">
        <span className="fs-logos">{icon}{logos.map((logo) => <ServiceLogo key={logo} service={logo} />)}</span>
        <div><b>{name}</b>{optional ? <span className="fs-opt">{t('first.svc.optional')}</span> : null}<small>{sub}</small></div>
        {state === 'todo' && action ? action : <StateOf state={state} onConnect={onConnect} primary={main} />}
      </div>
      {children}
    </div>
  );
}

// What opens under a row (OPENED: which part of it, '' when closed) comes into view, unless the screen opened with it.
export function useIntoView<Part extends HTMLElement>(opened: string) {
  const part = useRef<Part>(null);
  const before = useRef(opened);
  useEffect(() => {
    if (opened && opened !== before.current) part.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    before.current = opened;
  }, [opened]);
  return part;
}

// What the screen waits for, said beside its spinner and to a screen reader.
export const Waiting = ({ text }: { text: string }) => <p className="fs-wait" role="status"><i className="fs-spin" />{text}</p>;

// The colours of her clients, by their place in her list: two of them never share one before the palette runs out.
const PALETTE = 15;
export const clientColor = (place: number) => `var(--project-${(place * 4 + 3) % PALETTE})`;
