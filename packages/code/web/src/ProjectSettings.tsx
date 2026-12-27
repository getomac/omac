// omac — the head of a project's settings and their Project section (#1484, one page in its home page since #1752; the artifact reglages-projet.html): its planet, its
// name the user edits, its main repo or its folder and what runs there; the suggestions omac has to complete it (its
// Asana project, its client, a readable name: packages/base/core/projectSuggestions.ts); its resources in one card per
// kind, each with its picker. Pure: the page (Projects.tsx) and the demo give them their data and their actions.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BotAvatar, type BotState } from '@omac/cockpit/web/BotAvatar.tsx';
import { Button } from '@omac/cockpit/web/Button.tsx';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { t, tn } from '@omac/cockpit/web/i18n.ts';
import { projectColor, projectIcon } from '@omac/cockpit/web/model.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { ProjectIconName } from '@omac/base/projectIcons.ts';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';
import { ProjectIconPicker, iconName } from '@omac/cockpit/web/ProjectIconPicker.tsx';
import { SaveMark, type Saved } from '@omac/cockpit/web/SaveMark.tsx';
import { ServiceLogo } from '@omac/cockpit/web/ServiceLogo.tsx';
import { repoRole, type ProjectRepo } from './projectGroups.ts';
import './ProjectSettings.css';

export type Resource = { id: number; kind: string; ref: string; label: string; repo?: string; main: boolean; missing: boolean };
export type Suggestion = { key: string; kind: 'asana' | 'client' | 'label'; ref: string; label: string; why: string };
export type AsanaProject = { gid: string; name: string; client: string };
export type Pickers = { asana: AsanaProject[]; clients: string[] };

const parsed = <T,>(text: unknown): T[] => {
  try {
    const listed = JSON.parse(String(text || '[]'));
    return Array.isArray(listed) ? listed : [];
  } catch {
    return [];
  }
};
export const resourcesOf = (project: Record<string, any>): Resource[] => parsed<Resource>(project.resources);
export const suggestionsOf = (project: Record<string, any>): Suggestion[] => parsed<Suggestion>(project.suggestions);

// The head: back, the planet, the name (written when the field is left: the name shown everywhere, the folder's when
// left empty; the folder is neither renamed nor moved), then the main repo or the folder and what runs.
export function ProjectHero({ name, folder, isRepo, state, running, mark, onRename, onBack }: {
  name: string; folder: string; isRepo: boolean; state: BotState; running: string[]; mark?: Saved | null; onRename: (name: string) => void; onBack?: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const [was, setWas] = useState(name);
  if (was !== name) {
    setWas(name);
    setDraft(name);
  }
  const folderName = folder.replace(/\/+$/, '').split('/').pop() || name;
  const commit = () => {
    const next = draft.trim() || folderName;
    if (next !== name) onRename(next);
    else setDraft(name);
  };
  return (
    <div className="project-hero">
      {onBack ? (
        <Button tone="ghost" className="back" aria-label={t('task.back')} onClick={onBack}>
          <Glyph name="back" />
        </Button>
      ) : null}
      <BotAvatar name={name} state={state} color={projectColor(name)} size={56} />
      <div className="project-hero-text">
        <input
          className="project-hero-name" aria-label={t('project.field.name')} autoComplete="off" spellCheck={false} value={draft} placeholder={folderName}
          onChange={(event) => setDraft(event.target.value)} onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
            if (event.key === 'Escape') setDraft(name);
          }}
        />
        <div className="project-hero-meta">
          <span className={`project-badge${isRepo ? ' repo' : ''}`}>{isRepo ? t('project.hero.main_repo') : t('project.hero.folder')}</span>
          <code>{folder}</code>
          {running.length ? <span>· {running.join(' · ')}</span> : null}
          <SaveMark mark={mark} />
        </div>
      </div>
    </div>
  );
}

// A setting as a row (#1757): its label, its value, and its action on the right, the values aligned from row to row.
export function SettingRow({ label, value, action, logo, empty = false, children }: { label: ReactNode; value?: ReactNode; action?: ReactNode; logo?: ReactNode; empty?: boolean; children?: ReactNode }) {
  return (
    <div className={`srow${empty ? ' empty' : ''}${logo ? ' with-logo' : ''}`}>
      {logo ? <span className="s-logo">{logo}</span> : null}
      <span className="s-k">{label}</span>
      <span className="s-v">{value}</span>
      {action ?? null}
      {children}
    </div>
  );
}

// The project's name as a row: Rename turns its value into a field, written when left (the folder's name when left
// empty; the folder is neither renamed nor moved).
export function NameRow({ name, folder, mark, onRename }: { name: string; folder: string; mark?: Saved | null; onRename: (name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const folderName = folder.replace(/\/+$/, '').split('/').pop() || name;
  const commit = () => {
    if (draft === null) return;
    const next = draft.trim() || folderName;
    setDraft(null);
    if (next !== name) onRename(next);
  };
  return (
    <SettingRow
      label={t('project.field.name')}
      value={draft === null ? <>{name}<SaveMark mark={mark} /></> : (
        <input
          className="s-input" autoFocus aria-label={t('project.field.name')} autoComplete="off" spellCheck={false} value={draft} placeholder={folderName}
          onChange={(event) => setDraft(event.target.value)} onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
            if (event.key === 'Escape') setDraft(null);
          }}
        />
      )}
      action={draft === null ? <Button tone="ghost" className="pt-sm" onClick={() => setDraft(name)}>{t('project.rename')}</Button> : undefined}
    />
  );
}

// The project's icon as a row (#2011): Change unfolds the set under it.
export function IconRow({ name, onPick }: { name: string; onPick: (icon: ProjectIconName) => void }) {
  useSelector(domains, (state) => state.projectIcons);
  const value = projectIcon(name);
  const [open, setOpen] = useState(false);
  return (
    <SettingRow
      label={t('project.field.icon')} value={<span className="s-icon"><ProjectIcon name={name} size={20} />{iconName(value)}</span>}
      action={<Button tone="ghost" className="pt-sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('project.icon.close') : t('project.icon.change')}</Button>}
    >
      {open ? <ProjectIconPicker name={name} value={value} onPick={onPick} /> : null}
    </SettingRow>
  );
}

const suggestionText = (suggestion: Suggestion, label: string): ReactNode => {
  if (suggestion.kind === 'asana') return <>{t('suggestions.asana')} <b>{suggestion.label.replace(/^[\s\p{P}]+/u, '')}</b></>;
  if (suggestion.kind === 'client') return <>{t('suggestions.client')} <b>{suggestion.ref}</b> · <code>google_{suggestion.ref}_read</code>, <code>hubspot_{suggestion.ref}_read</code></>;
  return <>{t('suggestions.label')} <b>{suggestion.ref}</b> {t('suggestions.label.instead', { label })}</>;
};
const WHY: Record<string, () => string> = {
  'omap-root': () => t('suggestions.why.omap_root'), 'omap-client': () => t('suggestions.why.omap_client'), name: () => t('suggestions.why.name'),
  omap: () => t('suggestions.why.omap'), connectors: () => t('suggestions.why.connectors'), client: () => t('suggestions.why.client'), asana: () => t('suggestions.why.asana'),
};

// The banner of the suggestions, at the top of the Project tab: each with Add (Apply for the name), all at once, or none.
export function SuggestionsBanner({ suggestions, label, busy, mark, onAdd, onAll, onIgnore }: {
  suggestions: Suggestion[]; label: string; busy: boolean; mark?: Saved | null; onAdd: (suggestion: Suggestion) => void; onAll: () => void; onIgnore: () => void;
}) {
  if (!suggestions.length) return mark?.state === 'saved' ? <SaveMark mark={mark} className="project-suggestions-done" /> : null;
  return (
    <section className="project-suggestions" aria-label={t('suggestions.title')}>
      <span className="project-suggestions-mark" aria-hidden="true">✦</span>
      <div className="project-suggestions-body">
        <b>{t('suggestions.title')}</b>
        <ul>
          {suggestions.map((suggestion) => (
            <li key={suggestion.key}>
              <span className="project-suggestion-what">{suggestionText(suggestion, label)}</span>
              <em>{WHY[suggestion.why]?.() ?? ''}</em>
              <Button disabled={busy} onClick={() => onAdd(suggestion)}>{suggestion.kind === 'label' ? t('suggestions.apply') : t('suggestions.add')}</Button>
            </li>
          ))}
        </ul>
      </div>
      <div className="project-suggestions-actions">
        <Button tone="primary" disabled={busy} onClick={onAll}>{t('suggestions.all')}</Button>
        <Button tone="ghost" disabled={busy} onClick={onIgnore}>{t('suggestions.ignore')}</Button>
        <SaveMark mark={mark} />
      </div>
    </section>
  );
}

type Add = (kind: string, ref: string, label: string) => Promise<boolean>;

function ResourceItem({ resource, shown, onRemove }: { resource: Resource; shown: string; onRemove?: () => void }) {
  return (
    <span className={`s-item${resource.missing ? ' missing' : ''}`} title={resource.label && resource.kind !== 'asana' ? shown : undefined}>
      {resource.label || shown}
      {resource.main ? <span className="project-badge repo">{t('resources.card.main')}</span> : null}
      {resource.repo ? <span className="project-badge repo" title={resource.repo}>{t('resources.card.of_repo', { repo: resource.repo.split('/').pop() ?? resource.repo })}</span> : null}
      {resource.missing ? <span className="project-badge warn">{t('resources.card.missing')}</span> : null}
      {onRemove ? (
        <button type="button" className="project-card-remove" aria-label={t('resources.remove')} title={t('resources.remove')} onClick={onRemove}>×</button>
      ) : null}
    </span>
  );
}

// A kind of resource as a row: its logo, its name, what the project has of it, and its picker's opener on the right;
// the picker opens under the row.
function Card({ title, logo, items, mark, picker }: { title: string; logo: ReactNode; items: ReactNode[]; mark?: Saved | null; picker: (open: boolean, setOpen: (open: boolean) => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="s-resource" aria-busy={mark?.state === 'busy' || undefined}>
      <SettingRow logo={logo} label={title} empty={!items.length} value={items.length ? <span className="s-items">{items}</span> : t('resources.none_short')}
        action={open ? undefined : <Button tone={items.length ? 'ghost' : undefined} className="pt-sm" onClick={() => setOpen(true)}>{items.length ? t('resources.change') : <><Glyph name="plus" />{t('resources.add_short')}</>}</Button>}>
        <SaveMark mark={mark} />
      </SettingRow>
      {open ? <div className="s-picker">{picker(open, setOpen)}</div> : null}
    </div>
  );
}

// A picker: a field that filters CHOICES as one types, a click on one adds it; FREE, when given, adds what is typed.
// LOAD, when given, brings choices of its own each time the picker opens (or, LIVE, as one types, a moment after the
// last key), what it says under them (NOTE: nothing found, an account to connect, a read that failed) and BUSY while
// it reads; its choices come first, unfiltered when LIVE (the service searched them).
type Choice = { value: string; label: string; note?: string; logo?: ReactNode };
export type Loaded = { choices: Choice[]; note?: ReactNode };

function Picker({ placeholder, opener, choices, free, onPick, open: opened, onOpen, load, live = false, reading }: {
  placeholder: string; opener: string; choices: Choice[]; free?: (typed: string) => { value: string; label: string } | null; onPick: (value: string, label: string) => Promise<boolean>;
  open?: boolean; onOpen?: (open: boolean) => void; load?: (query: string) => Promise<Loaded>; live?: boolean; reading?: string;
}) {
  const [alone, setAlone] = useState(false);
  const open = opened ?? alone;
  const setOpen = onOpen ?? setAlone;
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false);
  const loader = useRef(load);
  loader.current = load;
  const asked = live ? typed.trim() : '';
  const loads = !!load;
  useEffect(() => {
    if (!open || !loads) return;
    let gone = false;
    setLoading(true);
    const timer = setTimeout(() => {
      void loader.current?.(asked).then((found) => {
        if (gone) return;
        setLoaded(found);
        setLoading(false);
      });
    }, live ? 300 : 0);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [open, loads, asked, live]);
  if (!open) return <button type="button" className="project-card-add" onClick={() => setOpen(true)}>+ {opener}</button>;
  const query = typed.trim().toLowerCase();
  const matches = (choice: Choice) => !query || `${choice.label} ${choice.note ?? ''}`.toLowerCase().includes(query);
  const own = free?.(typed.trim()) ?? null;
  const fromLoad = (loaded?.choices ?? []).filter((choice) => live || matches(choice));
  const listed = new Set(fromLoad.map((choice) => choice.value));
  const shown = [...fromLoad, ...choices.filter((choice) => !listed.has(choice.value) && matches(choice))].slice(0, 40);
  const ownShown = own && !shown.some((choice) => choice.value === own.value) ? own : null;
  const pick = async (value: string, label: string) => {
    setBusy(true);
    const done = await onPick(value, label);
    setBusy(false);
    if (done) {
      setTyped('');
      setOpen(false);
    }
  };
  return (
    <div className="project-picker">
      <input
        autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder={placeholder} value={typed} disabled={busy}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
          if (event.key === 'Enter') {
            const first = shown[0] ?? ownShown;
            if (first) void pick(first.value, first.label);
          }
        }}
      />
      <div className="project-picker-list" role="listbox" aria-busy={loading || undefined}>
        {loading ? <p className="project-picker-reading" role="status"><span className="project-picker-spinner" aria-hidden="true" />{reading ?? t('resources.lookup.reading')}</p> : null}
        {shown.map((choice) => (
          <button key={choice.value} type="button" role="option" aria-selected="false" disabled={busy} onClick={() => void pick(choice.value, choice.label)}>
            <span className="project-picker-label">{choice.logo ? <span className="project-picker-logo">{choice.logo}</span> : null}{choice.label}</span>
            {choice.note ? <small>{choice.note}</small> : null}
          </button>
        ))}
        {ownShown ? (
          <button type="button" role="option" aria-selected="false" disabled={busy} onClick={() => void pick(ownShown.value, ownShown.label)}>
            <span className="project-picker-label">{ownShown.label}</span>
          </button>
        ) : null}
        {!loading && !shown.length && !ownShown && !loaded?.note ? <p className="none">{t('resources.picker.none')}</p> : null}
      </div>
      {!loading && loaded?.note ? <p className="project-picker-note">{loaded.note}</p> : null}
      <button type="button" className="project-card-add" onClick={() => setOpen(false)}>{t('resources.picker.close')}</button>
    </div>
  );
}

// What the pickers look up live (#1915, the Settings verbs project-asana-search and project-gmail-labels): Asana's
// projects named like what is typed and the Gmail account's labels, each answer ok or why not (absent: no account
// connected; failed: the read's reason); ACCOUNTS opens Settings › Accounts.
export type Lookup<T> = ({ ok: true } & T) | { ok: false; state: 'absent' | 'failed'; output: string };
export type Lookups = {
  asana: (query: string) => Promise<Lookup<{ projects: AsanaProject[] }>>;
  gmail: () => Promise<Lookup<{ labels: { name: string; suggested: boolean }[] }>>;
  onAccounts: () => void;
};

function Unread({ service, state, reason, onAccounts }: { service: 'asana' | 'gmail'; state: 'absent' | 'failed'; reason: string; onAccounts: () => void }) {
  return (
    <span className={`project-picker-unread ${state}`}>
      <ServiceLogo service={service} size={14} />
      <span>
        {state === 'absent' ? (service === 'asana' ? t('resources.lookup.asana_absent') : t('resources.lookup.gmail_absent')) : t('resources.lookup.failed', { reason })}
        {' '}
        <button type="button" className="project-picker-connect" onClick={onAccounts}>{t('resources.lookup.connect')}</button>
      </span>
    </span>
  );
}

const cleanName = (name: string) => name.replace(/^[\s\p{P}]+/u, '');
// What tells a client's message (#1885): the Gmail label its threads are filed under (Clients/Acme), or a Slack channel's
// id (C0123ABCD); whatever is not a channel's id is a label's name.
const SLACK_CHANNEL = /^[CG][A-Z0-9]{6,20}$/;

// The resources, one card per kind: Asana, the client, the folders and links (the repos have their own section,
// RepoSection, #1663); each lists what the project has, adds one with its picker and says what its last change did
// (MARKS, by kind: 'files' for the folders and links).
export function ResourceCards({ resources, pickers, lookups, short, marks = {}, onAdd, onRemove }: {
  resources: Resource[]; pickers: Pickers | null; lookups?: Lookups; short: (path: string) => string; marks?: Record<string, Saved | undefined>; onAdd: Add; onRemove: (resource: Resource) => void;
}) {
  const of = (...kinds: string[]) => resources.filter((resource) => kinds.includes(resource.kind));
  const asanaNames = new Map((pickers?.asana ?? []).map((asana) => [asana.gid, cleanName(asana.name)]));
  const had = new Set(resources.map((resource) => `${resource.kind}:${resource.ref}`));
  const asanaChoices = (pickers?.asana ?? []).filter((asana) => !had.has(`asana:${asana.gid}`)).map((asana) => ({ value: asana.gid, label: cleanName(asana.name), note: asana.client }));
  const clientChoices = (pickers?.clients ?? []).filter((client) => !had.has(`client:${client}`)).map((client) => ({ value: client, label: client }));
  const asanaFound = useRef(new Map<string, string>()).current;
  const searchAsana = lookups ? async (query: string): Promise<Loaded> => {
    const found = await lookups.asana(query).catch((error: Error) => ({ ok: false as const, state: 'failed' as const, output: error.message }));
    if (!found.ok) return { choices: [], note: <Unread service="asana" state={found.state} reason={found.output} onAccounts={lookups.onAccounts} /> };
    const fresh = found.projects.filter((asana) => !had.has(`asana:${asana.gid}`));
    for (const asana of fresh) asanaFound.set(asana.gid, cleanName(asana.name));
    return {
      choices: fresh.map((asana) => ({ value: asana.gid, label: cleanName(asana.name), note: asana.client, logo: <ServiceLogo service="asana" size={14} /> })),
      note: fresh.length ? undefined : query ? t('resources.lookup.asana_none', { query }) : t('resources.lookup.asana_type'),
    };
  } : undefined;
  const readLabels = lookups ? async (): Promise<Loaded> => {
    const found = await lookups.gmail().catch((error: Error) => ({ ok: false as const, state: 'failed' as const, output: error.message }));
    if (!found.ok) return { choices: [], note: <Unread service="gmail" state={found.state} reason={found.output} onAccounts={lookups.onAccounts} /> };
    const fresh = found.labels.filter((label) => !had.has(`gmail:${label.name}`));
    return {
      choices: fresh.map((label) => ({ value: label.name, label: label.name, note: label.suggested ? t('resources.lookup.suggested') : undefined, logo: <ServiceLogo service="gmail" size={14} /> })),
      note: fresh.length ? undefined : t('resources.lookup.gmail_none'),
    };
  } : undefined;
  return (
    <div className="project-cards s-resources">
      <Card title={t('resources.kind.asana')} logo={<ServiceLogo service="asana" size={14} />} mark={marks.asana}
        items={of('asana').map((resource) => <ResourceItem key={resource.id} resource={{ ...resource, label: resource.label || asanaNames.get(resource.ref) || '' }} shown={resource.ref} onRemove={() => onRemove(resource)} />)}
        picker={(open, setOpen) => (
          <Picker
            open={open} onOpen={setOpen} opener={t('resources.card.asana.add')} placeholder={t('resources.card.asana.search')} choices={searchAsana ? [] : asanaChoices}
            load={searchAsana} live reading={t('resources.lookup.asana_reading')}
            free={(typed) => (/^[0-9]{6,30}$/.test(typed) ? { value: typed, label: t('resources.picker.add_gid', { gid: typed }) } : null)}
            onPick={(value) => onAdd('asana', value, asanaFound.get(value) ?? asanaChoices.find((choice) => choice.value === value)?.label ?? '')}
          />
        )} />
      <Card title={t('resources.kind.client')} logo={<Glyph name="account" />} mark={marks.client}
        items={of('client').map((resource) => <ResourceItem key={resource.id} resource={resource} shown={resource.ref} onRemove={() => onRemove(resource)} />)}
        picker={(open, setOpen) => (
          <Picker
            open={open} onOpen={setOpen} opener={pickers?.clients.length ? tn('resources.card.client.add', pickers.clients.length) : t('resources.card.client.add_one')} placeholder={t('resources.card.client.search')} choices={clientChoices}
            free={(typed) => (/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/.test(typed) ? { value: typed, label: t('resources.picker.add_client', { client: typed }) } : null)}
            onPick={(value) => onAdd('client', value, '')}
          />
        )} />
      <Card title={t('resources.card.inbound')} logo={<Glyph name="messages" />} mark={marks.inbound}
        items={of('gmail', 'slack').map((resource) => <ResourceItem key={resource.id} resource={resource} shown={resource.kind === 'slack' ? `Slack ${resource.label || resource.ref}` : `Gmail ${resource.ref}`} onRemove={() => onRemove(resource)} />)}
        picker={(open, setOpen) => (
          <Picker
            open={open} onOpen={setOpen} opener={t('resources.card.inbound.add')} placeholder={t('resources.card.inbound.placeholder')} choices={[]}
            load={readLabels} reading={t('resources.lookup.gmail_reading')}
            free={(typed) => (SLACK_CHANNEL.test(typed) ? { value: typed, label: t('resources.picker.add_slack', { channel: typed }) } : typed.trim() ? { value: typed.trim(), label: t('resources.picker.add_label', { label: typed.trim() }) } : null)}
            onPick={(value) => onAdd(SLACK_CHANNEL.test(value) ? 'slack' : 'gmail', value, '')}
          />
        )} />
      <Card title={t('resources.card.files')} logo={<Glyph name="folder" />} mark={marks.files}
        items={of('files', 'url').map((resource) => <ResourceItem key={resource.id} resource={resource} shown={resource.kind === 'files' ? short(resource.ref) : resource.ref} onRemove={() => onRemove(resource)} />)}
        picker={(open, setOpen) => (
          <Picker
            open={open} onOpen={setOpen} opener={t('resources.card.files.add')} placeholder={t('resources.card.files.placeholder')} choices={[]}
            free={(typed) => (typed.startsWith('/') ? { value: typed, label: t('resources.picker.add_path', { path: typed }) } : /^https?:\/\/\S+$/.test(typed) ? { value: typed, label: t('resources.picker.add_url', { url: typed }) } : null)}
            onPick={(value) => onAdd(value.startsWith('/') ? 'files' : 'url', value, '')}
          />
        )} />
    </div>
  );
}

export type RepoAdding = {
  owners: string[] | null; names: string[] | null; onOwner: (owner: string) => void;
  onClone: (source: string, role: string) => Promise<boolean>; onCreate: (repo: string, role: string, visibility: string) => Promise<boolean>;
  onFolder: (path: string) => Promise<boolean>;
};
type AddMode = 'clone' | 'create' | 'folder';

// The form that gives a project a repo (#1663): clone one (a URL or owner/repo typed, or one of the account's searched),
// create one on GitHub, or name a folder already on the machine. The role is the repo's name until changed. What it does
// is said under it (MARK): running, then the reason when it failed; done, the form closes.
export function RepoAddForm({ adding, mark, onClose }: { adding: RepoAdding; mark?: Saved | null; onClose: () => void }) {
  const [mode, setMode] = useState<AddMode>('clone');
  const [source, setSource] = useState('');
  const [owner, setOwner] = useState('');
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState('private');
  const [role, setRole] = useState('');
  const [path, setPath] = useState('');
  const busy = mark?.state === 'busy';
  const account = owner || adding.owners?.[0] || '';
  const typed = source.trim();
  const query = typed.toLowerCase();
  const shown = (adding.names ?? []).filter((one) => !query || one.toLowerCase().includes(query.split('/').pop() ?? query)).slice(0, 6);
  const named = mode === 'create' ? name.trim() : typed;
  const proposed = repoRole(named);
  const finalRole = role.trim() || proposed;
  const sourceOk = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(typed) || /^(https:\/\/|ssh:\/\/|git@)\S+$/.test(typed);
  const ready = !busy && (mode === 'folder' ? path.trim().startsWith('/') : mode === 'create' ? !!account && /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(name.trim()) && !!finalRole : sourceOk && !!finalRole);
  const submit = async () => {
    if (!ready) return;
    const done = mode === 'folder' ? await adding.onFolder(path.trim())
      : mode === 'create' ? await adding.onCreate(`${account}/${name.trim()}`, finalRole, visibility)
        : await adding.onClone(typed, finalRole);
    if (done) onClose();
  };
  const pickOwner = (next: string) => {
    setOwner(next);
    adding.onOwner(next);
  };
  return (
    <form className="repo-add" aria-busy={busy || undefined} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="seg repo-add-modes" role="group" aria-label={t('repos.add')}>
        {(['clone', 'create', 'folder'] as AddMode[]).map((one) => (
          <button key={one} type="button" className={mode === one ? 'on' : undefined} aria-pressed={mode === one} disabled={busy} onClick={() => setMode(one)}>
            {one === 'clone' ? t('repos.mode.clone') : one === 'create' ? t('repos.mode.create') : t('repos.mode.folder')}
          </button>
        ))}
      </div>
      {mode === 'clone' ? (
        <>
          <label className="repo-add-field">
            <span className="field-label">{t('repos.source')}</span>
            <div className="repo-add-source">
              <ServiceLogo service="github" size={16} />
              <input autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={busy} placeholder={t('repos.source.placeholder')} value={source} onChange={(event) => setSource(event.target.value)} />
            </div>
          </label>
          {adding.owners?.length ? (
            <div className="repo-add-search">
              <select aria-label={t('clone.account')} value={account} disabled={busy} onChange={(event) => pickOwner(event.target.value)}>
                {adding.owners.map((one) => <option key={one} value={one}>{one}</option>)}
              </select>
              <div className="repo-add-names" role="listbox" aria-label={t('repos.search')}>
                {adding.names === null ? <span className="none">{t('loader.options')}</span> : shown.length ? shown.map((one) => (
                  <button key={one} type="button" role="option" aria-selected={typed === `${account}/${one}`} disabled={busy} onClick={() => setSource(`${account}/${one}`)}>
                    {one}
                  </button>
                )) : <span className="none">{t('clone.none')}</span>}
              </div>
            </div>
          ) : adding.owners ? <p className="hint">{t('clone.sign_in')}</p> : null}
        </>
      ) : mode === 'create' ? (
        <div className="repo-add-row">
          <label className="repo-add-field">
            <span className="field-label">{t('clone.account')}</span>
            <select value={account} disabled={busy || !adding.owners?.length} onChange={(event) => pickOwner(event.target.value)}>
              {adding.owners?.length ? adding.owners.map((one) => <option key={one} value={one}>{one}</option>) : <option value="">{adding.owners ? t('clone.sign_in') : t('loader.options')}</option>}
            </select>
          </label>
          <label className="repo-add-field grow">
            <span className="field-label">{t('create.name')}</span>
            <input autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={busy} placeholder={t('create.name_placeholder')} value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="repo-add-field">
            <span className="field-label">{t('create.visibility')}</span>
            <select value={visibility} disabled={busy} onChange={(event) => setVisibility(event.target.value)}>
              <option value="private">{t('create.private')}</option>
              <option value="public">{t('create.public')}</option>
            </select>
          </label>
        </div>
      ) : (
        <label className="repo-add-field">
          <span className="field-label">{t('repos.folder')}</span>
          <input autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={busy} placeholder={t('resources.placeholder.repo')} value={path} onChange={(event) => setPath(event.target.value)} />
        </label>
      )}
      {mode === 'folder' ? null : (
        <label className="repo-add-field">
          <span className="field-label">{t('repos.role')}</span>
          <input autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={busy} placeholder={proposed || 'site-web'} value={role} onChange={(event) => setRole(event.target.value)} />
          <span className="hint">{finalRole ? t('repos.role.into', { folder: `dev/${finalRole}` }) : t('repos.role.hint')}</span>
        </label>
      )}
      <div className="repo-add-actions">
        <Button tone="primary" type="submit" disabled={!ready}>
          {busy ? t('repos.adding') : mode === 'clone' ? t('repos.clone') : mode === 'create' ? t('repos.create') : t('repos.add_folder')}
        </Button>
        <Button tone="ghost" type="button" disabled={busy} onClick={onClose}>{t('env.cancel')}</Button>
        <SaveMark mark={mark?.state === 'saved' ? null : mark} />
      </div>
    </form>
  );
}

// A project's code repos (#1663): each with the GitHub mark and its owner/repo when it has one, its role and folder, the
// main one marked; one declared as a project of its own opens its page. Add a repo opens RepoAddForm.
export function RepoSection({ repos, short, adding, open, onOpen, mark, added, onOpenRepo, onRemove }: {
  repos: ProjectRepo[]; short: (path: string) => string; adding: RepoAdding; open: boolean; onOpen: (open: boolean) => void; mark?: Saved | null;
  added?: string; onOpenRepo: (label: string) => void; onRemove: (repo: ProjectRepo) => void;
}) {
  return (
    <section className="setting-group repo-section" id="project-repos">
      <div className="repo-section-head">
        <h3>{t('repos.title')}</h3>
        <span className="hint">{t('repos.note')}</span>
        {open ? null : <Button onClick={() => onOpen(true)}><Glyph name="plus" />{t('repos.add')}</Button>}
      </div>
      {repos.length ? (
        <ul className="repo-list-rows">
          {repos.map((repo) => (
            <li key={repo.path} className={[repo.missing ? 'missing' : '', repo.path === added ? 'added' : ''].filter(Boolean).join(' ') || undefined}>
              {repo.github ? <ServiceLogo service="github" size={18} className="repo-mark" /> : <Glyph name="branch" />}
              <span className="repo-text">
                <b>{repo.role}</b>
                <span className="repo-where">
                  {repo.github ? <a href={`https://github.com/${repo.github}`} target="_blank" rel="noreferrer">{repo.github}</a> : null}
                  <code>{short(repo.path)}</code>
                </span>
              </span>
              {repo.path === added ? <SaveMark mark={{ state: 'saved' }} saved={t('repos.added')} /> : null}
              {repo.main ? <span className="project-badge repo">{t('resources.card.main')}</span> : null}
              {repo.missing ? <span className="project-badge warn">{t('resources.card.missing')}</span> : null}
              {repo.label ? <Button tone="ghost" onClick={() => onOpenRepo(repo.label)}>{t('repos.settings')}</Button> : null}
              {repo.id && !repo.main ? (
                <button type="button" className="project-card-remove" aria-label={t('resources.remove')} title={t('resources.remove')} onClick={() => onRemove(repo)}>×</button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : open ? null : <p className="none">{t('repos.none')}</p>}
      {open ? <RepoAddForm adding={adding} mark={mark} onClose={() => onOpen(false)} /> : !repos.length ? null : <SaveMark mark={mark?.state === 'failed' ? mark : null} />}
    </section>
  );
}

export type CompanionStep = 'here' | 'off' | 'disabled';

// What comes after a project is created (#1663), until it has a repo: give it one, pick its connectors, and its
// companion, there and presenting itself, or not started with a button that starts it.
export function NextSteps({ name, companion, companionMark, onAddRepo, onConnectors, onCompanion, onStartCompanion }: {
  name: string; companion: CompanionStep; companionMark?: Saved | null; onAddRepo: () => void; onConnectors: () => void; onCompanion: () => void; onStartCompanion: () => void;
}) {
  return (
    <section className="next-steps" aria-label={t('next.title')}>
      <b className="next-steps-title">{t('next.title', { name })}</b>
      <ol>
        <li>
          <span className="next-step-mark">1</span>
          <span className="next-step-text"><b>{t('next.repo')}</b><small>{t('next.repo.note')}</small></span>
          <Button tone="primary" onClick={onAddRepo}><Glyph name="plus" />{t('repos.add')}</Button>
        </li>
        <li>
          <span className="next-step-mark">2</span>
          <span className="next-step-text"><b>{t('next.connectors')}</b><small>{t('next.connectors.note')}</small></span>
          <Button onClick={onConnectors}>{t('next.connectors.open')}</Button>
        </li>
        <li>
          <span className={`next-step-mark${companion === 'here' ? ' done' : ''}`}>{companion === 'here' ? <Glyph name="check" /> : '3'}</span>
          <span className="next-step-text">
            <b>{companion === 'here' ? t('next.companion.here') : companion === 'disabled' ? t('next.companion.disabled') : t('next.companion.off')}</b>
            <small>{companion === 'here' ? t('next.companion.here.note') : companion === 'disabled' ? t('next.companion.disabled.note') : t('next.companion.off.note')}</small>
            <SaveMark mark={companionMark?.state === 'failed' ? companionMark : null} />
          </span>
          {companion === 'here' ? <Button onClick={onCompanion}>{t('next.companion.open')}</Button>
            : companion === 'off' ? <Button disabled={companionMark?.state === 'busy'} onClick={onStartCompanion}>{companionMark?.state === 'busy' ? t('next.companion.starting') : t('next.companion.start')}</Button> : null}
        </li>
      </ol>
    </section>
  );
}
