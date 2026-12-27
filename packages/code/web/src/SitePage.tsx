// The user's own page of a task's site, in the Browser tab (#2081, BrowserTab.tsx): the site in a frame, through the relay omac
// holds in front of it (packages/code/core/frontRelay.ts), which says its address and moves it; and, while it cannot show,
// where its start is, why, and what to do.
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, read } from '@omac/cockpit/web/api.ts';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { useTick } from '@omac/cockpit/web/hooks.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { LinesHead } from '@omac/cockpit/web/Lines.tsx';
import { WorkDots } from '@omac/cockpit/web/Loader.tsx';
import { PHONE_WIDTH } from '@omac/cockpit/web/Preview.tsx';
import { queryClient, queryKeys } from '@omac/cockpit/web/query.ts';
import { openUrl } from '@omac/cockpit/web/shell.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { inFrame, pathOn, type Site } from './browserMode.ts';
import { environmentView } from './delivery.ts';
import { frontState, type FrontJob, type FrontProbe, type FrontState } from './frontState.ts';
import { PickLayer, PickTray, usePick } from './Pick.tsx';
import { ProjectEnvironmentPanel } from './ProjectEnvironment.tsx';

export type Environment = { job: FrontJob | null; onLaunch: () => void; onRetry: () => void };

// When Launch was clicked, by task: kept while the tab is closed and opened again.
const launches = new Map<string, number>();
const PROBE_EVERY_MS = 2000;
const RELAY_TRIES = 6;
const LOGS_EVERY_MS = 2000;
const LOG_LINES = 60;

const known = (value: string | undefined) => (value && value !== '-' ? value : '');

// `there`: this task has a site, running or not.
export type Front = { state: FrontState; site: Site; relayKey: string; launch: () => void; retry: (kind: 'launch' | 'stack') => void; busy: boolean; there: boolean };

// The site's state for a task (frontState.ts), its launch, and while it starts the cockpit's look at its front every 2 s.
// The address shown is the probe's (the tailnet's once served) over the state's.
export function useFront(task: Task, here: boolean, environment?: Environment): Front {
  const { path } = task;
  const boardUrl = known(task.front);
  const view = environmentView(task, { launching: environment?.job?.state === 'running' });
  const [launched, setLaunched] = useState(() => launches.get(path) ?? 0);
  useEffect(() => setLaunched(launches.get(path) ?? 0), [path]);
  const job = environment?.job ?? null;
  const watching = !!launched || job?.state === 'running' || view.kind === 'loading';
  const probe = useQuery({
    queryKey: queryKeys.front(path),
    enabled: (!!boardUrl || !!environment) && (view.kind !== 'none' || watching),
    queryFn: async (): Promise<FrontProbe> => {
      const answer = await api<{ ok: boolean; url?: string; frame?: string; key?: string; port?: string } & FrontProbe>(`/api/front?${new URLSearchParams({ path })}`);
      return { url: answer.url ?? '', frame: answer.frame ?? '', key: answer.key ?? '', port: answer.port ?? '', local: !!answer.local, reachable: !!answer.reachable, frameable: !!answer.frameable, why: answer.why ?? '' };
    },
    // A server that has just started opens its relays a little after: the page's address comes with them.
    refetchInterval: ({ state: { data, dataUpdateCount } }) => (watching || (data?.reachable && !data.key && dataUpdateCount < RELAY_TRIES) ? PROBE_EVERY_MS : false),
    staleTime: 10000,
    retry: false,
  }).data ?? null;
  const url = probe?.url || boardUrl;
  useTick(5000, watching);
  const state = frontState({ url, view, launched, job, probe, here, secure: location.protocol === 'https:', now: Date.now() });
  useEffect(() => {
    if (launched && (state.kind === 'live' || state.kind === 'launch')) {
      launches.delete(path);
      setLaunched(0);
    }
  }, [state.kind]);
  const launch = () => {
    const now = Date.now();
    launches.set(path, now);
    setLaunched(now);
    environment?.onLaunch();
  };
  const retry = (kind: 'launch' | 'stack') => (kind === 'stack' ? environment?.onRetry() : launch());
  const site: Site = { url, frame: probe?.frame || url, port: probe?.port || known(task.port) };
  return { state, site, relayKey: probe?.key ?? '', launch, retry, busy: !!launched || job?.state === 'running', there: !!url || !!known(task.port) || state.kind !== 'none' };
}

// The front's last lines while it starts or after it failed, read every 2 s, scrolled to their end.
function FrontLogs({ path }: { path: string }) {
  const [lines, setLines] = useState('');
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const text = await read('logs', [path]);
      if (alive && text !== null) setLines(text.split('\n').slice(-LOG_LINES).join('\n'));
    };
    void load();
    const timer = setInterval(() => void load(), LOGS_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [path]);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);
  return (
    <div className="ctx-logs">
      <LinesHead title={t('panel.logs')} />
      <pre ref={box} aria-live="polite">{lines.trim() || t('loader.logs')}</pre>
    </div>
  );
}

// One step of the start: done (✓), under way (the loader) or to come.
function Step({ state, children }: { state: 'done' | 'now' | 'next'; children: ReactNode }) {
  return (
    <li className={`ctx-step ${state}`} aria-current={state === 'now' ? 'step' : undefined}>
      <span className="ctx-step-mark" aria-hidden="true">{state === 'done' ? <Glyph name="check" /> : state === 'now' ? <WorkDots /> : null}</span>
      <span>{children}</span>
    </li>
  );
}

// A project that declares no front (#1808): no address to make up, the detection's .omac.yml to validate instead, the
// project's own Environment panel (ProjectEnvironment.tsx) opened in place.
function UndeclaredEnvironment({ root }: { root: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="ctx-start">
      <p className="ctx-start-title" role="status">{t('ctx.env_undeclared')}</p>
      <p className="ctx-start-note">{t('ctx.env_undeclared_note')}</p>
      {shown && root ? <div className="ctx-detect"><ProjectEnvironmentPanel root={root} /></div> : <Button tone="primary" onClick={() => setShown(true)}>{t('ctx.env_detect')}</Button>}
    </div>
  );
}

// ── The page in its frame ───────────────────────────────────────────────────

// Where each task's page was left, while the cockpit is open: the tab opens there again.
const paths = new Map<string, string>();
const SILENT_MS = 1500;

type FromPage = { omac: 'page'; type: string; href?: string; back?: boolean; forward?: boolean };
type At = { href: string; back: boolean; forward: boolean; away: boolean };

// `at` where the page is, as it says it: `away` once it says nothing, on a site that is not the task's.
export type SitePage = { frame: RefObject<HTMLIFrameElement | null>; src: string; round: number; at: At; go: (href: string) => void; back: () => void; forward: () => void; reload: () => void; loaded: () => void };

export function useSitePage(path: string, site: Site, relayKey: string): SitePage {
  const frame = useRef<HTMLIFrameElement>(null);
  const [round, setRound] = useState(0);
  const start = () => (paths.has(path) && site.frame ? inFrame(paths.get(path)!, site) : site.frame);
  const [src, setSrc] = useState(start);
  const [at, setAt] = useState<At>({ href: src, back: false, forward: false, away: false });
  // When the page last said anything, and whether it takes orders (`at`, a listener older than the cockpit's says none).
  const heard = useRef(0);
  const obeys = useRef(false);
  const silent = useRef<ReturnType<typeof setTimeout>>(undefined);
  const now = useRef({ site, relayKey });
  now.current = { site, relayKey };
  const open = (href: string) => {
    setSrc(href);
    setAt({ href, back: false, forward: false, away: false });
    setRound((one) => one + 1);
    heard.current = 0;
    obeys.current = false;
  };
  // The address omac shows changes as its relay comes: the same page, by the new one.
  useEffect(() => {
    const href = start();
    if (href !== src) open(href);
  }, [path, site.frame]);
  useEffect(() => () => clearTimeout(silent.current), []);
  useEffect(() => {
    const listen = (event: MessageEvent<FromPage>) => {
      const { data } = event;
      if (!frame.current || event.source !== frame.current.contentWindow || data?.omac !== 'page' || !data.href || (data.type !== 'hello' && data.type !== 'at')) return;
      const { href } = data;
      const where = pathOn(href, now.current.site);
      if (where === null) return;
      heard.current = Date.now();
      obeys.current ||= data.type === 'at';
      paths.set(path, where);
      setAt((before) => ({ href, back: data.back ?? before.back, forward: data.forward ?? before.forward, away: false }));
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [path]);
  // To the task's site alone: the key is not for another the frame went to.
  const say = (type: string, more: object = {}) => {
    const { relayKey: key, site: { frame: mine } } = now.current;
    if (key && mine) frame.current?.contentWindow?.postMessage({ omac: 'cockpit', key, type, ...more }, new URL(mine).origin);
  };
  const loaded = () => {
    if (!now.current.relayKey) return;
    const since = Date.now();
    say('ping');
    clearTimeout(silent.current);
    silent.current = setTimeout(() => {
      // One never heard may be the task's own, its content policy refusing the listener.
      if (!heard.current || heard.current >= since) return;
      setAt((before) => ({ ...before, back: false, forward: false, away: true }));
      // Or the key changed, with the server: asked again, the page answers it.
      void queryClient.invalidateQueries({ queryKey: queryKeys.front(path) });
    }, SILENT_MS);
  };
  useEffect(() => {
    if (relayKey) say('ping');
  }, [relayKey]);
  // Its page answers the cockpit; another site, a page still loading or one without a relay is opened anew.
  const hears = !!relayKey && obeys.current && !at.away;
  return {
    frame, src, round, at, loaded,
    go: useCallback((href: string) => {
      const where = pathOn(href, now.current.site);
      if (where !== null) paths.set(path, where);
      if (hears && frame.current) say('go', { href });
      else open(href);
    }, [path, hears]),
    back: () => say('back'),
    forward: () => say('forward'),
    reload: () => (hears ? say('reload') : open(at.href)),
  };
}

export type Picking = ReturnType<typeof usePick>;

// The page itself, at the panel's width or a phone's; while it cannot show, what is there instead.
export function SiteView({ task, front, page, pick, narrow, followable }: { task: Task; front: Front; page: SitePage; pick: Picking; narrow: boolean; followable: boolean }) {
  const { state, site } = front;
  if (state.kind !== 'live') return <div className="nb-start"><SiteState task={task} front={front} /></div>;
  if (state.block) {
    return (
      <div className="nb-start">
        <div className="ctx-start">
          <p className="ctx-start-title">{t('panel.front_ready')}</p>
          <p className="ctx-start-note">{state.block === 'remote' ? t('panel.block_remote') : state.block === 'insecure' ? t('panel.block_insecure') : t('panel.block_refused')}</p>
          {followable ? <p className="ctx-start-note">{t('browser.follow_anyway')}</p> : null}
          <Button tone="primary" onClick={() => openUrl(site.url)}>{t('panel.open_front')} <Glyph name="external" /></Button>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="nb-frame" style={narrow ? { width: PHONE_WIDTH } : undefined}>
        <iframe ref={page.frame} key={page.round} title={t('browser.yours')} src={page.src} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals" onLoad={page.loaded} />
        <PickLayer pick={pick} />
      </div>
      <PickTray pick={pick} />
    </>
  );
}

// Starting, its steps (the command typed again, then its address awaited) over its logs; failed, why, with Try again; not
// declared, the detection; stopped, the button that starts it.
function SiteState({ task, front }: { task: Task; front: Front }) {
  const { state, site } = front;
  const address = site.url ? <code className="ctx-start-url">{site.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</code> : null;
  if (state.kind === 'starting') {
    return (
      <div className="ctx-start starting">
        <ol className="ctx-steps">
          <Step state={state.step === 'start' ? 'now' : 'done'}>{state.reason ? t('ctx.env_waiting', { reason: state.reason }) : t('ctx.env_starting')}</Step>
          <Step state={state.step === 'url' ? 'now' : 'next'}>{t('panel.front_url')} {address}</Step>
        </ol>
        {state.slow ? (
          <p className="ctx-start-note">{t('panel.front_slow')} <button type="button" className="ctx-link" onClick={front.launch}>{t('panel.front_again')}</button></p>
        ) : null}
        {state.why ? <p className="ctx-start-note" role="status">{t('ctx.env_why', { why: state.why })}</p> : null}
        <FrontLogs path={task.path} />
      </div>
    );
  }
  if (state.kind === 'unpublished') {
    return (
      <div className="ctx-start">
        <p className="ctx-start-title" role="status">{t('ctx.env_unpublished')}</p>
        <p className="ctx-start-note">{state.reason || t('ctx.env_unpublished_unknown')}</p>
        <FrontLogs path={task.path} />
      </div>
    );
  }
  if (state.kind === 'undeclared') return <UndeclaredEnvironment root={task.root} />;
  if (state.kind === 'error') {
    return (
      <div className="ctx-start">
        <p className="ctx-start-title bad" role="alert">{t('ctx.env_failed')}</p>
        {state.reason ? <p className="ctx-start-note">{state.reason}</p> : null}
        <Button tone="primary" onClick={() => front.retry(state.retry)}>{t('ctx.env_retry')}</Button>
        {state.retry === 'launch' ? <FrontLogs path={task.path} /> : null}
      </div>
    );
  }
  return (
    <div className="ctx-start">
      <p className="ctx-start-title">{t('browser.stopped')}</p>
      <p className="ctx-start-note">{t('browser.stopped_note')}</p>
      {state.kind === 'launch' ? <Button tone="primary" onClick={front.launch}>{t('browser.restart')}</Button> : null}
    </div>
  );
}
