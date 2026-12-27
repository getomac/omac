// The one form of a settings row (#1765): its label and one-line help on the left, its control on the right; a value
// changed from its default has a blue dot before its label and « Restore » on hover, a default value reads « Default · X ».
// The controls are the mockup's: a list, a switch, a segmented control, a number with its unit, a field, a model, a list
// of chips. A change is written at once and read back (#1690); the bar's « Saved automatically » lights up when it holds.
import { type ReactNode, createContext, useContext, useEffect, useState } from 'react';
import { toast } from './api.ts';
import { writeConfirmed } from './confirmedWrite.ts';
import { t } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { Toggle } from './Lines.tsx';
import { ServiceLogo } from './ServiceLogo.tsx';
import { configWrite, settings } from './settings.ts';
import { type CatalogRow, type Control, folded, rowState, toggleOn, toggleWrite } from './settingsCatalog.ts';
import { createStore, useSelector } from './store.ts';
import { projectsChanged, useSettingsData } from './SettingsParts.tsx';

// When a change last held: the bar's check lights up for a moment.
export const savedPulse = createStore({ at: 0 });
export const pulseSaved = () => savedPulse.set({ at: Date.now() });

// The search's words, for the label's highlight.
export const SearchWords = createContext('');

// The address of the catalog row being drawn (rowId), set on its element so that a link to it scrolls there (#1898).
export const RowAnchor = createContext('');

// TEXT with what the search found marked, matched without accents or case.
export function Marked({ text }: { text: string }) {
  const query = useContext(SearchWords);
  if (!query) return <>{text}</>;
  const chars = [...text];
  const flat = chars.map((char) => folded(char));
  if (flat.some((one) => one.length !== 1)) return <>{text}</>;
  const at = flat.join('').indexOf(query);
  if (at < 0) return <>{text}</>;
  const end = at + [...query].length;
  return <>{chars.slice(0, at).join('')}<mark>{chars.slice(at, end).join('')}</mark>{chars.slice(end).join('')}</>;
}

// A row: LABEL and HINT on the left, CHILDREN on the right; MODIFIED puts the dot and RESET (« Restore », titled with
// where it goes back to) before the control. STACK puts a long list under its label.
export function Row({ label, hint, modified = false, reset, resetTo, stack = false, className = '', children }: {
  label: ReactNode; hint?: ReactNode; modified?: boolean; reset?: () => void; resetTo?: string; stack?: boolean; className?: string; children?: ReactNode;
}) {
  const anchor = useContext(RowAnchor);
  return (
    <div data-row={anchor || undefined} className={['rg-row', modified ? 'mod' : '', stack ? 'stack' : '', className].filter(Boolean).join(' ')}>
      <div className="rg-l">
        <b>{typeof label === 'string' ? <Marked text={label} /> : label}</b>
        {hint ? <span>{hint}</span> : null}
      </div>
      <div className="rg-c">
        {modified && reset ? <button type="button" className="rg-reset" title={resetTo ? t('rg.reset_to', { value: resetTo }) : undefined} onClick={reset}>{t('rg.reset')}</button> : null}
        {children}
      </div>
    </div>
  );
}

// « Advanced · N settings », folded; OPEN when the search found one of its rows.
export function Advanced({ count, open, children }: { count: number; open?: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(!!open);
  useEffect(() => {
    if (open) setShown(true);
  }, [open]);
  return (
    <details className="rg-adv" open={shown} onToggle={(event) => setShown((event.currentTarget as HTMLDetailsElement).open)}>
      <summary><Glyph name="chevron" />{t('rg.advanced')} · <span>{count === 1 ? t('rg.advanced_n.one', { n: count }) : t('rg.advanced_n.other', { n: count })}</span></summary>
      <div className="rg-card">{children}</div>
    </details>
  );
}

export function Seg({ value, choices, label, onPick }: { value: string; choices: [string, string][]; label: string; onPick: (value: string) => void }) {
  return (
    <div className="seg rg-seg" role="radiogroup" aria-label={label}>
      {choices.map(([choice, text]) => (
        <button key={choice || '-'} type="button" role="radio" aria-checked={choice === value} className={choice === value ? 'on' : undefined} onClick={() => choice !== value && onPick(choice)}>{text}</button>
      ))}
    </div>
  );
}

// A list drawn as the mockup's button (its value, or « Default · X » dimmed, a chevron), the native list over it.
export function Select({ value, options, label, shown, onPick, logo }: {
  value: string; options: [string, string][]; label: string; shown: ReactNode; onPick: (value: string) => void; logo?: boolean;
}) {
  return (
    <span className="rg-sel">
      {logo ? <span className="prov" aria-hidden="true"><ServiceLogo service="claude" size={13} /></span> : null}
      {shown}
      <Glyph name="chevron" />
      <select value={value} aria-label={label} onChange={(event) => onPick(event.target.value)}>
        {options.map(([choice, text]) => <option key={choice || '-'} value={choice}>{text}</option>)}
      </select>
    </span>
  );
}

// A field written when it loses the focus (or on Enter), back to what the server holds when the write failed.
export function Field({ value, placeholder, width, mono, number, unit, label, onCommit }: {
  value: string; placeholder: string; width?: number; mono?: boolean; number?: boolean; unit?: string; label: string; onCommit: (value: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = async () => {
    const next = text.trim();
    if (next === value) return;
    if (!(await onCommit(next))) setText(value);
  };
  const input = (
    <input
      className={number ? undefined : `rg-txt${mono ? ' mono' : ''}`}
      style={width ? { width } : undefined}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(event) => event.key === 'Enter' && (event.target as HTMLInputElement).blur()}
    />
  );
  if (!number) return input;
  return <label className={`rg-num${value ? '' : ' is-def'}`}>{input}{unit ? <span className="rg-unit">{unit}</span> : null}</label>;
}

// KEY written then read back: true when it holds, the bar's check lit; else why not, in a toast.
export async function writeKey(key: string, value: string): Promise<boolean> {
  const end = await writeConfirmed(`config\n${key}`, value, configWrite(key));
  if (!end) return false;
  if (!end.ok) {
    toast(t('save.not_saved', { reason: end.reason || t('save.kept', { value: end.value || t('save.empty') }) }), true);
    return false;
  }
  pulseSaved();
  if (key === 'OMAC_PROJECTS_DIR') void projectsChanged();
  return true;
}

// The words a value is shown in: on / off, the languages, the briefs, a model's name.
export function valueLabel(key: string, value: string): string {
  if (!value) return '';
  if (key === 'OMAC_LANG') return ({ auto: t('lang.auto'), en: t('lang.en'), fr: t('lang.fr') } as Record<string, string>)[value] ?? value;
  if (key === 'OMAC_TASK_BRIEF') return value === 'short' ? t('rg.task_brief.short') : value === 'long' ? t('rg.task_brief.long') : value;
  if (/MODEL$/.test(key)) return modelName(value);
  if (['0', 'off'].includes(value)) return t('rg.off');
  if (['1', 'on'].includes(value)) return t('rg.on');
  return value;
}

// A model as people say it: claude-opus-5-5 → Opus 5.5, sonnet → Sonnet; a dated id loses its date.
export function modelName(model: string): string {
  const parts = model.replace(/^claude-/, '').split('-').filter((part) => !/^\d{8}$/.test(part));
  if (!parts.length || !/^[a-z]/.test(parts[0])) return model;
  const [name, ...version] = parts;
  return [name.charAt(0).toUpperCase() + name.slice(1), version.join('.')].filter(Boolean).join(' ');
}

// A row of config.sh's settings: the value, its default (the Core's, else what omac prefs says, else the catalog's), and
// the control the catalog names.
export function ConfigRow({ row }: { row: CatalogRow }) {
  const data = useSettingsData();
  const key = row.key!;
  const known = data?.settings?.find((one: { key: string }) => one.key === key);
  if (!data || !known) return null;
  const value: string = known.value ?? '';
  const fallback: string = known.default || (row.pref ? data.prefs?.[row.pref] ?? '' : '') || row.fallback || '';
  const control = row.control ?? { kind: 'text' };
  const state = rowState(control, value, fallback);
  const fallbackLabel = valueLabel(key, fallback) || fallback;
  const reset = () => void writeKey(key, '');
  return (
    <Row label={row.label} hint={row.hint} modified={state.modified} reset={reset} resetTo={fallbackLabel || t('rg.default_plain').toLowerCase()} stack={control.kind === 'replies'}>
      <RowControl keyName={key} label={row.label} control={control} value={value} fallback={fallback} choices={known.choices} models={data.claude_models ?? []} />
    </Row>
  );
}

function RowControl({ keyName, label, control, value, fallback, choices, models }: {
  keyName: string; label: string; control: Control; value: string; fallback: string; choices: string[] | null; models: string[];
}) {
  const [other, setOther] = useState(false);
  const fallbackLabel = valueLabel(keyName, fallback) || fallback;
  const defaultText = fallbackLabel ? `${t('rg.default')}${fallbackLabel}` : t('rg.default_plain');
  const dimDefault = <><span className="rg-def">{t('rg.default')}</span>{fallbackLabel}</>;
  if (control.kind === 'toggle') {
    const on = toggleOn(value || fallback);
    return <Toggle on={on} label={label} onChange={(next) => void writeKey(keyName, toggleWrite(control, next, fallback))} />;
  }
  if (control.kind === 'seg') {
    const current = value || fallback || control.choices[0];
    const options = control.choices.map((choice): [string, string] => [choice, choice ? valueLabel(keyName, choice) : t('rg.no')]);
    return <Seg value={current} choices={options} label={label} onPick={(choice) => void writeKey(keyName, choice === fallback ? '' : choice)} />;
  }
  if (control.kind === 'select' || control.kind === 'model') {
    const list = control.kind === 'model' ? models : (control.kind === 'select' && control.choices) || choices || [];
    const all = value && !list.includes(value) ? [...list, value] : list;
    const options: [string, string][] = [['', defaultText], ...all.map((choice): [string, string] => [choice, valueLabel(keyName, choice) || choice])];
    if (control.kind === 'model') options.push(['=other', t('rg.model_other')]);
    const pick = (choice: string) => (choice === '=other' ? setOther(true) : void writeKey(keyName, choice === fallback ? '' : choice));
    if (other) return <Field value={value} placeholder={t('rg.model_other')} width={180} mono label={label} onCommit={async (next) => { setOther(false); return writeKey(keyName, next); }} />;
    return <Select value={value} options={options} label={label} shown={value ? valueLabel(keyName, value) : fallbackLabel ? dimDefault : <span className="rg-def">{t('rg.default_plain')}</span>} onPick={pick} logo={control.kind === 'model'} />;
  }
  if (control.kind === 'number') return <Field number value={value} placeholder={fallback} width={control.width} unit={control.unit} label={label} onCommit={(next) => writeKey(keyName, next)} />;
  if (control.kind === 'replies') return <Replies keyName={keyName} value={value} label={label} />;
  return <Field value={value} placeholder={fallbackLabel || t('rg.default_plain')} width={control.width} mono={control.mono} label={label} onCommit={(next) => writeKey(keyName, next)} />;
}

// One line per item, drawn as chips with their ×, and + to add one.
export function Chips({ items, mono, label, onRemove, onAdd, addLabel = '+', placeholder, empty }: {
  items: string[]; mono?: boolean; label: string; onRemove: (item: string) => void; onAdd: (item: string) => Promise<boolean> | void; addLabel?: string; placeholder?: string; empty?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const add = async () => {
    const item = draft.trim();
    if (!item) return setAdding(false);
    if ((await onAdd(item)) !== false) {
      setDraft('');
      setAdding(false);
    }
  };
  return (
    <div className="rg-rules" aria-label={label}>
      {!items.length && empty ? <span className="dim">{empty}</span> : null}
      {items.map((item) => (
        <span key={item} className={`rg-rule${mono ? ' mono' : ''}`}>{item}<button type="button" aria-label={`${t('rg.remove_rule')} ${item}`} onClick={() => onRemove(item)}>×</button></span>
      ))}
      {adding ? (
        <input
          className={`rg-txt${mono ? ' mono' : ''} rg-chip-input`}
          autoFocus
          value={draft}
          placeholder={placeholder}
          aria-label={label}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void add()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void add();
            if (event.key === 'Escape') {
              setDraft('');
              setAdding(false);
            }
          }}
        />
      ) : <button type="button" className="chip rg-add" onClick={() => setAdding(true)}>{addLabel}</button>}
    </div>
  );
}

function Replies({ keyName, value, label }: { keyName: string; value: string; label: string }) {
  const items = value.split('\n').map((line) => line.trim()).filter(Boolean);
  const write = (next: string[]) => writeKey(keyName, next.join('\n'));
  return <Chips items={items} label={label} onRemove={(item) => void write(items.filter((one) => one !== item))} onAdd={(item) => write([...items, item])} />;
}

// The settings read, for a widget that needs one value.
export const useSetting = (key: string): string => useSelector(settings, (state) => state.data?.settings?.find((one: { key: string }) => one.key === key)?.value ?? '');

// A section's head: its title, its sentence, and its button on the right (Connect an account, New workspace…).
export function SectionHead({ title, note, action }: { title: string; note?: string; action?: ReactNode }) {
  return (
    <div className="rg-sh">
      <div>
        <h2>{title}</h2>
        {note ? <p>{note}</p> : null}
      </div>
      {action}
    </div>
  );
}

export type RowMenuItem = { label: string; run: () => void; danger?: boolean };

// A row's ⋯: its rarer actions in a menu that closes on the next click or Escape.
export function RowMenu({ label, items }: { label: string; items: RowMenuItem[] }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('click', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <span className={`rg-menu${open ? ' open' : ''}`}>
      <button type="button" className="rg-more" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen(!open); }}>
        <Glyph name="more" />
      </button>
      {open ? (
        <span className="rg-menu-list" role="menu">
          {items.map((item) => (
            <button key={item.label} type="button" role="menuitem" className={item.danger ? 'danger-text' : undefined} onClick={() => { setOpen(false); item.run(); }}>{item.label}</button>
          ))}
        </span>
      ) : null}
    </span>
  );
}
