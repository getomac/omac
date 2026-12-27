// Settings (#1765): five groups instead of seventeen tabs, one row form everywhere, a search over all of them. The bar says
// the group open and « Saved automatically » (its check lights up at each change: there is no Save button). In the panel
// beside the rail (#2010): the search (/ to reach it, Escape to empty it), the groups with their icon, the open one's sections under it (the
// one in view follows the scroll), then the cockpit's pages. On the right, the group's page: its title, a sentence, its
// sections, each a list of rows on hairlines (#2022). A search keeps the rows of every group at once, the groups as titles.
import { type ReactNode, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { EXTENSION, PRODUCT_DEMOS, settingsPanel, settingsTab, settingsTabNames } from './extend.tsx';
import { t, tn } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { type Item, selectItem } from './ui.ts';
import { ChangelogBody } from './Changelog.tsx';
import { Loader } from './Loader.tsx';
import { RoutinesBody } from './Routines.tsx';
import { PromptsBody } from './SettingsPrompts.tsx';
import { loadSettings } from './settings.ts';
import { type CatalogGroup, type CatalogSection, type GroupId, type PlacedSection, type SearchResult, rowId, searchCatalog, settingsAddress, settingsCatalog, settingsPlace, withPlaced } from './settingsCatalog.ts';
import { Advanced, ConfigRow, RowAnchor, SearchWords, SectionHead, savedPulse } from './SettingsRows.tsx';
import { SectionBody } from './SettingsBodies.tsx';
import { WIDGETS } from './SettingsWidgets.tsx';
import { SettingsWaiting, useSettingsData } from './SettingsParts.tsx';
import { useWide } from './Items.tsx';
import { SearchField } from './Lines.tsx';
import { PanelContent, PanelToggle, usePanelUnfold } from './SidePanel.tsx';
import { useSelector } from './store.ts';
import './Settings.css';

// Its demos are most of the bundle and only this page shows them: loaded when it opens.
const DesignSystemBody = lazy(() =>
  Promise.all([import('./ds/DesignSystem.tsx'), EXTENSION.demos()]).then(([loaded, demos]) => {
    Object.assign(PRODUCT_DEMOS, demos);
    return { default: loaded.DesignSystemBody };
  }));

// The catalog with the sections the product placed in its groups (Projects, Metiers).
export function useCatalog(): CatalogGroup[] {
  return useMemo(() => {
    const placed: PlacedSection[] = settingsTabNames().flatMap((name) => {
      const tab = settingsTab(name)!;
      return tab.place ? [{ group: tab.place.group, id: tab.place.section, tab: name, title: tab.label(), note: tab.note?.(), order: tab.place.order, words: tab.text() }] : [];
    });
    return withPlaced(settingsCatalog(), placed);
  }, []);
}

// How long a row an address names stays lit after the scroll, before it fades (--motion-slow).
const ROW_LIT_MS = 1600;

// A section: its head and its rows (those the search kept), « Advanced · N » folded under them, or its body (a list);
// « Advanced » open when TARGET, the row an address names, is folded in it.
export function Section({ section, hits, adding, target = '' }: { section: CatalogSection; hits?: SearchResult['groups'][number]['sections'][number]; adding: boolean; target?: string }) {
  const values = useSettingsData()?.settings as { key: string; value?: string }[] | undefined;
  const valueOf = (key: string) => values?.find((one) => one.key === key)?.value ?? '';
  const shown = (row: CatalogSection['rows'][number], at: number) => (!hits || hits.rows.includes(at)) && (!row.shownWhen || valueOf(row.shownWhen.key) === row.shownWhen.value);
  const rows = section.rows.map((row, at) => ({ row, at })).filter(({ row, at }) => shown(row, at));
  const plain = rows.filter(({ row }) => !row.advanced);
  const advanced = rows.filter(({ row }) => row.advanced);
  const draw = ({ row, at }: { row: CatalogSection['rows'][number]; at: number }) => {
    const Widget = row.widget ? WIDGETS[row.widget] : null;
    if (row.widget && !Widget) return null;
    return <RowAnchor.Provider key={at} value={rowId(row)}>{Widget ? <Widget row={row} /> : <ConfigRow row={row} />}</RowAnchor.Provider>;
  };
  const withBody = !!section.body && (!hits || hits.body);
  return (
    <section className="rg-sec" id={`rg-${section.id}`} data-s={section.id}>
      {withBody ? <SectionBody body={section.body!} title={section.title} note={section.note} adding={adding} /> : <SectionHead title={section.title} note={section.note} />}
      {plain.length ? <div className="rg-card">{plain.map(draw)}</div> : null}
      {advanced.length ? <Advanced count={advanced.length} open={!!hits?.advanced || advanced.some(({ row }) => rowId(row) === target)}>{advanced.map(draw)}</Advanced> : null}
    </section>
  );
}

function GroupPage({ group, result, adding, target }: { group: CatalogGroup; result: SearchResult | null; adding: boolean; target?: { section: string; row: string } }) {
  const hits = result?.groups.find((one) => one.id === group.id);
  if (result && !hits) return null;
  return (
    <div className="rg-page" data-g={group.id} data-name={group.title}>
      {result ? null : (
        <header className="rg-ph">
          <h1>{group.title}</h1>
          <p>{group.note}</p>
        </header>
      )}
      {group.sections.map((section) => {
        const found = hits?.sections.find((one) => one.id === section.id);
        if (hits && !found) return null;
        return <Section key={section.id} section={section} hits={found} adding={adding} target={target?.section === section.id ? target.row : ''} />;
      })}
    </div>
  );
}

// A page out of the groups: the routines and the watches (kept until they live elsewhere), the prompts.
function OutsidePage({ page }: { page: string }) {
  const tab = settingsTab(page);
  const title = page === 'routines' ? t('settings.tab.routines') : page === 'prompts' ? t('rg.prompts') : tab?.label() ?? page;
  const note = page === 'routines' ? t('rg.page.routines') : page === 'prompts' ? t('rg.page.prompts') : t('rg.page.watches');
  const body = page === 'routines' ? <RoutinesBody /> : page === 'prompts' ? <PromptsBody /> : tab ? <tab.body /> : null;
  return (
    <div className="rg-page">
      <header className="rg-ph"><h1>{title}</h1><p>{note}</p></header>
      <div className="rg-outside">{body}</div>
    </div>
  );
}

function SavedMark() {
  const at = useSelector(savedPulse, (state) => state.at);
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (!at) return;
    setLit(true);
    const timer = setTimeout(() => setLit(false), 1200);
    return () => clearTimeout(timer);
  }, [at]);
  return <span className={`rg-saved dim${lit ? ' flash' : ''}`} role="status"><Glyph name="check" />{t('rg.saved')}</span>;
}

type Page = { group: GroupId; section: string; row?: string } | { page: string } | { cockpit: 'design' | 'changelog' };

function SettingsView({ page, adding = false }: { page: Page; adding?: boolean }) {
  const wide = useWide();
  const unfold = usePanelUnfold();
  const groups = useCatalog();
  const data = useSettingsData();
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState('');
  const main = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const result = query.trim() ? searchCatalog(groups, query) : null;
  const open = 'group' in page ? groups.find((group) => group.id === page.group)! : null;
  useEffect(() => void loadSettings(), []);
  // The section asked by the address, scrolled to once the page is drawn (gliding within the group); else the top. The
  // row it names (#1898), scrolled to the middle and lit a moment; a widget drawn without the row form shows its section.
  const shownGroup = useRef('');
  useEffect(() => {
    const at = main.current;
    if (!at || !data) return;
    const same = shownGroup.current === open?.id;
    shownGroup.current = open?.id ?? '';
    const wanted = 'section' in page && page.section ? document.getElementById(`rg-${page.section}`) : null;
    const row = wanted && 'row' in page && page.row ? wanted.querySelector<HTMLElement>(`[data-row="${CSS.escape(page.row)}"]`) : null;
    let unlit: ReturnType<typeof setTimeout> | undefined;
    if (row) {
      row.scrollIntoView({ behavior: same ? 'smooth' : 'auto', block: 'center' });
      row.classList.add('lit');
      unlit = setTimeout(() => row.classList.remove('lit'), ROW_LIT_MS);
    } else if (wanted) wanted.scrollIntoView({ behavior: same ? 'smooth' : 'auto', block: 'start' });
    else if (!same) at.scrollTop = 0;
    setCurrent('section' in page && page.section ? page.section : open?.sections[0]?.id ?? '');
    return () => clearTimeout(unlit);
  }, ['group' in page ? page.group : '', 'section' in page ? page.section : '', 'row' in page ? page.row : '', !!data]);
  // The section in view: the last whose top passed the bar, the last one at the bottom of the page.
  const spy = () => {
    const at = main.current;
    if (!at || result || !open) return;
    const top = at.getBoundingClientRect().top + 80;
    let seen = open.sections[0]?.id ?? '';
    for (const section of open.sections) {
      const node = document.getElementById(`rg-${section.id}`);
      if (node && node.getBoundingClientRect().top <= top) seen = section.id;
    }
    if (at.scrollTop + at.clientHeight >= at.scrollHeight - 4) seen = open.sections[open.sections.length - 1]?.id ?? seen;
    setCurrent(seen);
  };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement as HTMLElement | null)?.tagName ?? '');
      if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        unfold(() => search.current?.focus());
      }
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  }, [unfold]);
  useEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [query]);
  const pickGroup = (id: GroupId) => {
    setQuery('');
    selectItem('omac', id);
  };
  const pickSection = (group: GroupId, id: string) => {
    setQuery('');
    selectItem('omac', settingsAddress(group, id));
  };
  const crumb = 'cockpit' in page ? (page.cockpit === 'design' ? t('settings.design.title') : t('settings.changelog.title')) : '';
  let body: ReactNode;
  if (!data && !('cockpit' in page)) body = <SettingsWaiting />;
  else if (result) body = result.total ? groups.map((group) => <GroupPage key={group.id} group={group} result={result} adding={false} />) : (
    <div className="rg-none"><Glyph name="search" /><b>{t('rg.none.title')}</b><span>{t('rg.none.hint')}</span></div>
  );
  else if ('cockpit' in page) body = page.cockpit === 'design' ? <Suspense fallback={<Loader label={t('loader.design')} />}><DesignSystemBody /></Suspense> : <ChangelogBody />;
  else if ('page' in page) body = <OutsidePage page={page.page} />;
  else body = <GroupPage group={open!} result={null} adding={adding} target={'section' in page ? { section: page.section, row: page.row ?? '' } : undefined} />;
  const nav = (
    <nav className={`rg-nav${result ? ' searching' : ''}`} aria-label={t('rg.title')}>
        <SearchField field={search} value={query} placeholder={t('rg.search')} hint="/" onChange={setQuery} onEscape={() => search.current?.blur()} />
        {result ? <div className="rg-res">{result.total ? tn('rg.found', result.total) : ''}</div> : null}
        {groups.map((group) => {
          const hits = result?.groups.find((one) => one.id === group.id);
          const on = !result && open?.id === group.id;
          return (
            <div key={group.id} className="rg-gwrap">
              <button type="button" className={`rg-g${open?.id === group.id ? ' on' : ''}${result && !hits ? ' none' : ''}`} aria-current={on ? 'page' : undefined} onClick={() => pickGroup(group.id)}>
                <Glyph name={group.icon} />
                <span>{group.title}</span>
                {result ? <small className="rg-gn">{hits ? hits.count : ''}</small> : null}
              </button>
              {on ? (
                <div className="rg-subs">
                  {group.sections.map((section) => (
                    <a key={section.id} href={`#rg-${section.id}`} className={current === section.id ? 'on' : undefined} onClick={(event) => { event.preventDefault(); pickSection(group.id, section.id); }}>{section.title}</a>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
        <div className="rg-navfoot">
          <span className="lbl">{t('rg.cockpit')}</span>
          <a href="#design" className={'cockpit' in page && page.cockpit === 'design' ? 'on' : undefined} onClick={(event) => { event.preventDefault(); setQuery(''); selectItem('design', 'design'); }}><Glyph name="page" />{t('settings.design.title')}</a>
          <a href="#changelog" className={'cockpit' in page && page.cockpit === 'changelog' ? 'on' : undefined} onClick={(event) => { event.preventDefault(); setQuery(''); selectItem('changelog', 'changelog'); }}><Glyph name="journal" />{t('settings.changelog.title')}</a>
        </div>
      </nav>
  );
  return (
    <div className="rg-view">
      <header className="view-bar ld-bar rg-bar">
        <PanelToggle />
        <h1>{t('rg.title')}</h1>
        {crumb ? <span className="rg-crumb dim">{crumb}</span> : null}
        <span className="spacer" />
        <SavedMark />
      </header>
      <div className={`rg${result ? ' searching' : ''}`}>
        {wide ? <PanelContent title={t('rg.title')}>{nav}</PanelContent> : nav}
        <div className="rg-main" ref={main} onScroll={spy}>
          <SearchWords.Provider value={result?.query ?? ''}>
            <div className={`rg-col${'cockpit' in page && page.cockpit === 'design' ? ' wide' : ''}`}>{body}</div>
          </SearchWords.Provider>
        </div>
      </div>
    </div>
  );
}

// The page an item opens: a group (or one of its sections, the old tabs' addresses), a page out of the groups, the
// design system, the changelog; a new project's or a clone's panel.
export function SettingsDetail({ item }: { item: Item }) {
  const { kind, id } = item;
  const groups = useCatalog();
  const panel = settingsPanel(kind);
  if (panel) return panel(item);
  if (kind === 'design' || kind === 'changelog') return <SettingsView page={{ cockpit: kind }} />;
  const place = settingsPlace(kind === 'omac' ? id : kind, groups);
  return <SettingsView page={place} adding={kind === 'omac' && id === 'workspaces-new'} />;
}
