import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { domains, launchProjects } from './data.ts';
import { t } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { useFloating } from './PickMenu.tsx';
import { usePinnedNames } from './pins.ts';
import { ProjectIcon } from './ProjectIcon.tsx';
import { pickerProjects } from './projectSearch.ts';
import { useSelector } from './store.ts';
import { openProject, openProjects } from './ui.ts';
import './ProjectPicker.css';

// The project's name at the head of its panel, as the way to another one (#2011): pressed, a search field over the
// workspace's projects (projectSearch.ts), the open one ticked. The field keeps the focus: the arrows move along the
// list, Enter opens, Escape closes and gives the focus back to the name. On a touch screen the field waits for a tap, so
// that the keyboard does not cover the list. At its foot, the page of all the projects, reached by the arrows too. The rail's
// grid opens the same menu (`rail`, #2021), beside the rail, lit while it is open; no project may be open then (current '').
const touch = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;
// The foot's line among those the arrows move along: no project has this name.
const ALL = '\0all';

type PickerProps = { current: string; onPick: (name: string) => void; onAll: () => void; rail?: boolean; on?: boolean };

// on: the rail's grid is lit without the menu too, on the page of all the projects. The project ticked may be open by one of its
// tasks: picked from the rail, its page opens, as its tile does.
export function ProjectPicker({ projects, pinned, current, onPick, onAll, rail = false, on = false }: PickerProps & { projects: string[]; pinned: string[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const found = pickerProjects(projects, pinned, query);
  const lines = [...found, ALL];
  const picked = lines.indexOf(active);
  const at = picked < 0 && found.length ? 0 : picked;
  const close = () => setOpen(false);
  const { place, toggle, menu, hide } = useFloating(open, close, '', rail ? '.rail1' : '');
  const shown = open && place.visibility !== 'hidden';
  useLayoutEffect(() => {
    if (shown && !touch()) field.current?.focus();
  }, [shown]);
  useLayoutEffect(() => {
    if (shown) document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: 'nearest' });
  }, [shown, at, id]);
  const pick = (name: string) => {
    close();
    toggle.current?.focus();
    if (name === ALL) onAll();
    else if (rail || name !== current) onPick(name);
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(lines[event.key === 'ArrowDown' ? (at + 1) % lines.length : (Math.max(at, 0) + lines.length - 1) % lines.length]);
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (lines[at]) pick(lines[at]);
    } else if (event.key === 'Escape') toggle.current?.focus();
    else if (event.key === 'Tab') close();
  };
  return (
    <>
      <button
        ref={toggle} type="button" aria-haspopup="dialog" aria-expanded={open}
        {...(rail
          ? { className: `rail-i${open || on ? ' on' : ''}`, 'data-tip': t('rail.all_projects'), 'aria-label': t('rail.all_projects'), 'aria-current': on ? ('page' as const) : undefined }
          : { className: 'project-switch', 'aria-label': t('picker.label', { name: current }), title: current })}
        onClick={(event) => {
          event.stopPropagation();
          flushSync(() => {
            hide();
            setQuery('');
            setActive(current);
            setOpen(!open);
          });
        }}
      >
        {rail ? <Glyph name="grid" /> : <><span>{current}</span><Glyph name="updown" /></>}
      </button>
      {open
        ? createPortal(
            <div ref={menu} className="project-menu" role="dialog" aria-label={t('picker.search')} style={place} onKeyDown={onKeyDown}>
              <label>
                <Glyph name="search" />
                <input
                  ref={field} type="text" role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={at < 0 ? undefined : `${id}-${at}`} aria-label={t('picker.search')}
                  placeholder={t('picker.search')} autoComplete="off" autoCapitalize="off" spellCheck={false} value={query}
                  onChange={(event) => { setQuery(event.target.value); setActive(''); }}
                />
              </label>
              <p role="status">{found.length ? '' : t('picker.none')}</p>
              <div id={id} className="project-menu-lines" role="listbox" aria-label={t('rail.projects')}>
                <div className="project-menu-list" role="presentation">
                  {found.map((name, index) => (
                    <button
                      key={name} id={`${id}-${index}`} type="button" role="option" tabIndex={-1} aria-selected={name === current} className={index === at ? 'at' : undefined} title={name}
                      onMouseDown={(event) => event.preventDefault()} onMouseMove={() => name !== active && setActive(name)} onClick={() => pick(name)}
                    >
                      <ProjectIcon name={name} size={20} />
                      <span>{name}</span>
                      {name === current ? <Glyph name="check" className="project-menu-check" /> : null}
                    </button>
                  ))}
                </div>
                <div className="project-menu-foot" role="presentation">
                  <button
                    id={`${id}-${found.length}`} type="button" role="option" tabIndex={-1} aria-selected={false} className={at === found.length ? 'at' : undefined}
                    onMouseDown={(event) => event.preventDefault()} onMouseMove={() => active !== ALL && setActive(ALL)} onClick={() => pick(ALL)}
                  >
                    <Glyph name="grid" />
                    <span>{t('rail.all_projects')}</span>
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

// The picker over the workspace's projects: from the name of the one open, or from the rail (App.tsx).
export function ProjectSwitch({ current, onPick = openProject, onAll = () => openProjects(), ...look }: Partial<PickerProps> & { current: string }) {
  useSelector(domains, (state) => state.projects);
  const names = [...new Set(launchProjects().map((one) => one.project))];
  return <ProjectPicker projects={!current || names.includes(current) ? names : [current, ...names]} pinned={usePinnedNames()} current={current} onPick={onPick} onAll={onAll} {...look} />;
}
