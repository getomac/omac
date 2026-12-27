import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from './Button.tsx';
import { ShellSend } from './conversation/index.ts';
import { demoFrame, demoOf, firstChoice, keptChoice, schemeOf, type Demo, type DemoChoice, type DemoLook } from './demoView.ts';
import { t } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { Loader } from './Loader.tsx';
import { SHARED } from './pageView.ts';
import { cockpitLook } from './Preview.tsx';
import { Segmented } from './Segmented.tsx';
import { stillFrame } from './stillFrame.ts';
import { Tabs } from './Tabs.tsx';
import './DemoBlock.css';

// The task's running front a demo's url variants open on (`/demo#Button`, the real component), and what to do when it
// is not running; a product gives it (Detail.tsx for a task), nothing for the companion.
export type DemoFrontValue = { url: string; start?: () => void };
export const DemoFront = createContext<DemoFrontValue | null>(null);

// The cockpit's colours for a dark or a light page: the current theme's when it is the one asked, else read from the
// stylesheet (:root, then the theme that has that scheme), its var() resolved.
function lookFor(dark: boolean): DemoLook {
  const current = cockpitLook();
  if (current.dark === dark) return current;
  const declared: Record<string, string> = {};
  const read = (selector: string) => {
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(rules)) {
        if (!(rule instanceof CSSStyleRule) || rule.selectorText !== selector) continue;
        for (const name of Array.from(rule.style)) if (name.startsWith('--')) declared[name] = rule.style.getPropertyValue(name).trim();
      }
    }
  };
  read(':root');
  if (!dark) read(':root[data-theme="indigo-light"]');
  const resolve = (value: string, depth = 0): string => (depth > 8 ? value : value.replace(/var\((--[\w-]+)(?:,\s*([^)]*))?\)/g, (_, name: string, fallback?: string) => resolve(declared[name] ?? fallback ?? '', depth + 1)));
  const variables = Object.fromEntries(SHARED.map((name) => [name, resolve(declared[name] ?? current.variables[name] ?? '')]).filter(([, value]) => value));
  return { variables, dark };
}

type Shown = { id: number; version: number };

function DemoStage({ demo, index, chosen, front, title }: { demo: Demo; index: number; chosen: DemoChoice; front: DemoFrontValue | null; title: string }) {
  const variant = demo.variants[index];
  const dark = schemeOf(chosen, cockpitLook().dark);
  const frame = useMemo(() => demoFrame(variant, { look: lookFor(dark), chosen, front: front?.url ?? '', cockpitOrigin: location.origin }), [variant, chosen, front?.url, dark]);
  if (frame.kind === 'no-front') {
    return (
      <div className="demo-stage demo-empty">
        <span>{t('demo.no_front')}</span>
        {front?.start ? <Button onClick={front.start}>{t('demo.start_front')}</Button> : null}
      </div>
    );
  }
  if (frame.kind === 'refused') return <div className="demo-stage demo-empty bad">{t('demo.refused')}</div>;
  return (
    <div className="demo-stage">
      {frame.kind === 'page'
        ? stillFrame({ title, sandbox: frame.sandbox, referrerPolicy: 'no-referrer', srcDoc: frame.srcDoc })
        : stillFrame({ title, sandbox: frame.sandbox, referrerPolicy: 'no-referrer', src: frame.src })}
    </div>
  );
}

// A demo an agent sent, drawn in its message (#1642): the axes it declared as switches, each variant titled and live,
// Keep this one under it that answers the agent; v3 · v2 · v1 goes back through its versions; ⤢ shows it full screen.
// `alone`, in the Artifacts tab that picks the version itself: no version of its own,
// and the tab's height rather than the chat's 320 px (#2024).
export function DemoBlock({ name, kind, written, load, onOpen, alone = false }: { name: string; kind: string; written: Shown; load: (version: number) => Promise<string>; onOpen?: () => void; alone?: boolean }) {
  const send = useContext(ShellSend);
  const front = useContext(DemoFront);
  const [version, setVersion] = useState(written.version);
  useEffect(() => setVersion(written.version), [written.version]);
  const query = useQuery({ queryKey: ['artifacts', 'demo', written.id, version], queryFn: () => load(version), staleTime: Infinity, retry: false });
  const demo = useMemo(() => {
    if (query.data === undefined) return null;
    try {
      return demoOf(kind, query.data);
    } catch {
      return 'broken' as const;
    }
  }, [query.data, kind]);
  const [chosen, setChosen] = useState<DemoChoice>({});
  const [tab, setTab] = useState(0);
  const [kept, setKept] = useState('');
  const [full, setFull] = useState(false);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (demo && demo !== 'broken') setChosen((before) => ({ ...firstChoice(demo), ...Object.fromEntries(Object.entries(before).filter(([axis, option]) => demo.axes.some((each) => each.name === axis && each.options.includes(option)))) }));
  }, [demo]);
  useEffect(() => {
    if (!full) return;
    const leave = (event: KeyboardEvent) => event.key === 'Escape' && setFull(false);
    const left = () => !document.fullscreenElement && setFull(false);
    window.addEventListener('keydown', leave);
    document.addEventListener('fullscreenchange', left);
    return () => {
      window.removeEventListener('keydown', leave);
      document.removeEventListener('fullscreenchange', left);
    };
  }, [full]);
  const toggleFull = () => {
    if (full) {
      if (document.fullscreenElement) void document.exitFullscreen();
      setFull(false);
      return;
    }
    setFull(true);
    box.current?.requestFullscreen?.().catch(() => undefined);
  };
  const keep = async (index: number) => {
    if (!send || demo === null || demo === 'broken') return;
    const choice = keptChoice(demo, index, chosen);
    if (await send(t('demo.keep_message', { choice }))) setKept(choice);
  };
  const variants = demo && demo !== 'broken' ? demo.variants : [];
  const many = variants.length > 1;
  const pickable = !!send && kind === 'demo';
  return (
    <section ref={box} className={`demo-block${full ? ' full' : ''}${many ? ' many' : ''}${alone ? ' alone' : ''}`} aria-label={name}>
      <header className="demo-head">
        <span className="demo-icon" aria-hidden="true"><Glyph name="page" /></span>
        <b className="demo-name">{name}</b>
        {written.version > 1 && !alone ? (
          <span className="demo-versions" role="group" aria-label={t('artifact.versions')}>
            {Array.from({ length: written.version }, (_, at) => written.version - at).map((each) => (
              <button key={each} type="button" className={each === version ? 'on' : undefined} aria-pressed={each === version} onClick={() => setVersion(each)}>v{each}</button>
            ))}
          </span>
        ) : null}
        <span className="demo-tools">
          {onOpen ? <button type="button" className="ghost" onClick={onOpen} title={t('demo.open')} aria-label={t('demo.open')}><Glyph name="external" /></button> : null}
          <button type="button" className="ghost" onClick={toggleFull} title={full ? t('demo.leave_full') : t('demo.full')} aria-label={full ? t('demo.leave_full') : t('demo.full')}><Glyph name={full ? 'collapse' : 'expand'} /></button>
        </span>
      </header>
      {demo && demo !== 'broken' && demo.axes.length ? (
        <div className="demo-axes">
          {demo.axes.map((axis) => (
            <div key={axis.name} className="demo-axis">
              <span>{axis.name}</span>
              <Segmented label={axis.name} value={chosen[axis.name] ?? axis.options[0]} options={axis.options.map((option) => ({ value: option, label: option }))} onChange={(option) => setChosen((before) => ({ ...before, [axis.name]: option }))} />
            </div>
          ))}
        </div>
      ) : null}
      {many ? <div className="demo-tabs"><Tabs label={name} value={String(tab)} options={variants.map((variant, at) => ({ value: String(at), label: variant.name || `#${at + 1}` }))} onChange={(value) => setTab(Number(value))} /></div> : null}
      {query.isError || demo === 'broken' ? <p className="demo-empty bad">{t('artifact.gone')}</p> : null}
      {demo === null && !query.isError ? <div className="demo-empty"><Loader label={t('demo.loading')} /></div> : null}
      {variants.map((variant, index) => (
        <article key={`${version}-${index}`} className={`demo-variant${index === tab ? ' on' : ''}`}>
          {variant.name || variant.description ? (
            <div className="demo-variant-head">
              {variant.name ? <b>{variant.name}</b> : null}
              {variant.description ? <p>{variant.description}</p> : null}
            </div>
          ) : null}
          <DemoStage demo={demo as Demo} index={index} chosen={chosen} front={front} title={variant.name || name} />
          {pickable ? (
            <div className="demo-keep">
              {kept === keptChoice(demo as Demo, index, chosen)
                ? <span className="demo-kept"><Glyph name="check" />{t('demo.kept')}</span>
                : <Button onClick={() => void keep(index)}>{t('demo.keep')}</Button>}
            </div>
          ) : null}
        </article>
      ))}
    </section>
  );
}
