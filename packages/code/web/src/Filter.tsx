import { useEffect, useMemo, useState } from 'react';
import { domains } from '@omac/cockpit/web/data.ts';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { fuzzy } from '@omac/cockpit/web/model.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import { excludeProject, pickProject, setQuery, ui } from '@omac/cockpit/web/ui.ts';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';

const atFragmentOf = (query: string) => {
  if (query.endsWith(' ')) return null;
  const last = query.split(' ').pop() ?? '';
  if (!last.startsWith('@')) return null;
  return last.startsWith('@!') ? last.slice(2) : last.slice(1);
};

const excludesOf = (query: string) => atFragmentOf(query) !== null && (query.split(' ').pop() ?? '').startsWith('@!');

function useProjectCounts() {
  const tasks = useSelector(domains, (state) => state.tasks);
  const backlog = useSelector(domains, (state) => state.backlog);
  const reviews = useSelector(domains, (state) => state.reviews);
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of [...tasks, ...backlog, ...reviews]) if (row.project) counts.set(row.project, (counts.get(row.project) ?? 0) + 1);
    return counts;
  }, [tasks, backlog, reviews]);
}

const TAG_MAX_CHARS = 8;
const clampTag = (label: string) => (label.length > TAG_MAX_CHARS ? `${label.slice(0, TAG_MAX_CHARS)}…` : label);

const Badge = ({ project, out }: { project: string; out: boolean }) => (
  <button
    className={`badge${out ? ' out' : ''}`}
    title={out ? t('filter.stop_exclude', { project }) : t('filter.stop_project', { project })}
    onClick={() => (out ? excludeProject(project) : pickProject(project))}
  >
    <ProjectIcon name={project} size={14} />
    {clampTag(out ? `!${project}` : project)}
    <span className="x">×</span>
  </button>
);

const onMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function Filter() {
  const { projects, excluded, query } = useSelector(ui, (state) => state.filter);
  const chosenIndex = useSelector(ui, (state) => state.suggest);
  const counts = useProjectCounts();
  const [focused, setFocused] = useState(false);
  const fragment = atFragmentOf(query);
  const excludes = excludesOf(query);
  const items = useMemo(() => {
    if (!focused || fragment === null) return [];
    const lower = fragment.toLowerCase();
    const chosen = excludes ? excluded : projects;
    return [...counts]
      .filter(([label]) => !chosen.includes(label) && fuzzy(fragment, label))
      .map(([label, count]) => ({ label, count, prefix: label.toLowerCase().startsWith(lower) }))
      .sort((a, b) => Number(b.prefix) - Number(a.prefix) || b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 8);
  }, [focused, fragment, excludes, excluded, projects, counts]);
  const at = Math.min(chosenIndex, Math.max(0, items.length - 1));
  // ⌘K (Ctrl K elsewhere) goes to the search from anywhere, as in the apps it is borrowed from.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const search = document.getElementById('search') as HTMLInputElement | null;
      if (!search || !search.offsetParent) return;
      event.preventDefault();
      search.focus();
      search.select();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const picking = projects.length || excluded.length;

  const add = (label: string) => {
    const words = query.split(' ');
    if (words.length && words[words.length - 1].startsWith('@')) words.pop();
    setQuery(words.join(' '));
    if (excludes ? !excluded.includes(label) : !projects.includes(label)) (excludes ? excludeProject : pickProject)(label);
  };

  const onKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Backspace' && !event.currentTarget.value && picking) {
      event.preventDefault();
      if (excluded.length) excludeProject(excluded[excluded.length - 1]);
      else pickProject(projects[projects.length - 1]);
      return;
    }
    if (items.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      ui.set({ suggest: (at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length });
      return;
    }
    if (items.length && (event.key === 'Enter' || event.key === 'Tab')) {
      event.preventDefault();
      add(items[at].label);
      return;
    }
    if (event.key === 'Escape') setQuery('');
  };

  return (
    <div id="filter">
      <div id="picked">
        {projects.map((project) => (
          <Badge key={`in-${project}`} project={project} out={false} />
        ))}
        {excluded.map((project) => (
          <Badge key={`out-${project}`} project={project} out />
        ))}
      </div>
      <input
        id="search"
        type="search"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder={picking ? t('filter.placeholder_projects') : t('filter.placeholder')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={onKey}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      {!focused && !query ? <kbd className="filter-key" aria-hidden="true">{onMac ? '⌘K' : 'Ctrl K'}</kbd> : null}
      <div id="suggest" hidden={!items.length}>
        {items.length ? (
          <>
            <div className="suggest-head">
              <span>{excludes ? t('suggest.head_exclude') : t('suggest.head')}</span>
              <span>{t('suggest.add')}</span>
            </div>
            {items.map((item, index) => (
              <button key={item.label} className={index === at ? 'on' : undefined} tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => add(item.label)}>
                <ProjectIcon name={item.label} size={14} />
                <span className="name">{item.label}</span>
                <span className="count">{item.count ? tn('suggest.cards', item.count) : t('suggest.no_card')}</span>
              </button>
            ))}
          </>
        ) : null}
      </div>
    </div>
  );
}
