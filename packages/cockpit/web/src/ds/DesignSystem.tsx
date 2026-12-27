import { Component, type ReactNode, useEffect, useRef, useState } from 'react';
import { demoClick } from '../demo.ts';
import { t } from '../i18n.ts';
import { PickMenu } from '../PickMenu.tsx';
import { type Demo, demoGroups } from './demos.ts';
import './DesignSystem.css';

// On /demo a demo that fails (one that would ask the server, ds/demoPage.tsx) is left out of the page.
class LeftOut extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const Drawn = ({ demo }: { demo: Demo }) => <>{demo.render()}</>;

// The design system, in the cockpit (Settings › OMAC › Design system): each component drawn by its own code and the app's CSS on sample data.
// A sticky bar names the component in view; pressed, it floats every component by group, and one picked scrolls to it.
// Standalone, it is the page /demo (ds/demoPage.tsx); `only`, a demo's id, shows that demo alone.
export function DesignSystemBody({ only = '', standalone = false }: { only?: string; standalone?: boolean } = {}) {
  const every = demoGroups();
  const alone = only && every.some((group) => group.demos.some((demo) => demo.id === only));
  const groups = alone ? every.map((group) => ({ ...group, demos: group.demos.filter((demo) => demo.id === only) })).filter((group) => group.demos.length) : every;
  const picks = every.flatMap((group) => group.demos.map((demo) => ({ value: demo.id, label: demo.title, group: group.title })));
  const [shown, setShown] = useState((alone ? only : picks[0]?.value) ?? '');
  // The component in view: the last whose top has passed under the sticky bar, measured as the page scrolls.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const line = (nav.current?.getBoundingClientRect().bottom ?? 0) + 12;
      const demos = [...document.querySelectorAll<HTMLElement>('.ds-demo[data-demo]')];
      const passed = demos.filter((demo) => demo.getBoundingClientRect().top <= line).pop() ?? demos[0];
      if (passed?.dataset.demo) setShown(passed.dataset.demo);
    };
    const scrolled = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    document.addEventListener('scroll', scrolled, true);
    measure();
    return () => {
      document.removeEventListener('scroll', scrolled, true);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <>
      <div className="ds" onClickCapture={demoClick}>
        <nav className="ds-nav" ref={nav}>
          <PickMenu
            label={t('ds.components')} icon="page" value={shown} picks={picks}
            onPick={(id) => {
              setShown(id);
              if (alone) location.hash = id;
              else document.getElementById(`ds-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          />
          {alone ? <a className="ds-count" href="#">{t('ds.all')}</a> : <span className="ds-count">{t('ds.count', { n: picks.length, groups: every.length })}</span>}
        </nav>
        {groups.map((group) => (
          <section key={group.title} className="ds-group">
            <h2>{group.title}</h2>
            {group.demos.map((demo) => {
              const article = (
                <article key={demo.id} id={`ds-${demo.id}`} className="ds-demo" data-demo={demo.id}>
                  <header>
                    <h3>{demo.title}</h3>
                    <p>{demo.note}</p>
                  </header>
                  <div className="ds-stage"><Drawn demo={demo} /></div>
                </article>
              );
              return standalone ? <LeftOut key={demo.id}>{article}</LeftOut> : article;
            })}
          </section>
        ))}
      </div>
    </>
  );
}
