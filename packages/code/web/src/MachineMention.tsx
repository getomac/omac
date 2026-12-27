// omac — where a task goes and where it runs (#1746). In the companion's chat, @ lists the machines (machineMention.ts): this
// server and the paired workers, their state and the project's default; the one picked is a pill in the text and in the
// message sent. In a task's chat, a chip beside the field says the machine it runs on and opens, read only, its state and
// the omac it runs (a task is never moved from here).
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { Mentions, MentionItem } from '@omac/cockpit/web/conversation/index.ts';
import { domains } from '@omac/cockpit/web/data.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Glyph } from '@omac/cockpit/web/icons.tsx';
import { loadMachines, machines, usePlacement, useRoomNotes, versionGap } from '@omac/cockpit/web/Machines.tsx';
import { useFloating } from '@omac/cockpit/web/PickMenu.tsx';
import { loadSettings, settings } from '@omac/cockpit/web/settings.ts';
import { useSelector } from '@omac/cockpit/web/store.ts';
import type { Task } from '@omac/cockpit/web/types.ts';
import { AUTO_MACHINE, type MachineOption, machineNamed, machineOptions, machinesIn, typedMachine } from './machineMention.ts';
import './MachineMention.css';

const PILL = 'var(--accent)';
const hereName = (label: string) => label || 'vps';

// The machine's face in a list: the computer, its state's dot at its corner.
export function MachineFace({ online }: { online: boolean }) {
  return (
    <span className="machine-face">
      <Glyph name="machine" />
      <span className={online ? 'dot good' : 'dot'} />
    </span>
  );
}

const aboutOf = (one: MachineOption) =>
  [one.here ? t('machine.here') : '', one.online ? t('machine.online') : t('machine.offline'), one.isDefault ? t('machine.default') : ''].filter(Boolean).join(' · ');

// The field's mentions: @ lists the machines, a known name is a pill Backspace takes away whole.
export function machineMentions(options: MachineOption[]): Mentions {
  const itemOf = (one: MachineOption): MentionItem => ({ key: one.name, name: one.name, about: aboutOf(one), color: PILL, face: <MachineFace online={one.online} /> });
  return {
    label: t('machine.list'),
    atomic: true,
    suggest: (text, caret) => {
      const typing = typedMachine(text, caret, options);
      return typing ? { from: typing.from, items: typing.items.map(itemOf) } : null;
    },
    marks: (text) => machinesIn(text, options).map(({ at, length }) => ({ at, length, color: PILL })),
  };
}

// The machines omac knows, when it has workers (none: every task runs here, there is nothing to choose), the project's own
// marked as its default; read once when nothing read them yet.
export function useMachineOptions(root: string): MachineOption[] {
  const on = useSelector(domains, (state) => state.workers);
  const label = useSelector(domains, (state) => state.vpsLabel);
  // The Core's list (launchChoices, #1904), the workers' heartbeats from a server before it.
  const workers = useSelector(machines, (state) => state.data?.choices?.filter((one) => !one.here) ?? state.data?.workers);
  const read = useSelector(machines, (state) => !!state.data);
  const projectWorker = useSelector(settings, (state) => String(state.projects?.find((one) => one.path === root)?.worker ?? ''));
  useEffect(() => {
    if (on && !read) void loadMachines();
    if (on && root) void loadSettings();
  }, [on, read, root]);
  return useMemo(() => (on ? machineOptions(workers ?? [], hereName(label), projectWorker) : []), [on, workers, label, projectWorker]);
}

// The words of a launch's machine field (#1904), the Start's and the free session's alike: Automatic with the machine omac
// would pick now, this server, each worker with its room (3/3, full); one off says its state (offline, not up to date,
// never connected), its why in its title.
export function useMachineChoice(): { names: Record<string, string>; offNames: Record<string, string> } {
  const options = useMachineOptions('');
  const placement = usePlacement();
  const roomNoteOf = useRoomNotes();
  const here = t('proof.start.machine_vps');
  const auto = [t('proof.start.machine_auto'), placement ? (placement.machine === 'local' ? here : placement.machine) : ''].filter(Boolean).join(' · ');
  const names: Record<string, string> = { [AUTO_MACHINE]: auto, vps: [here, roomNoteOf('vps')].filter(Boolean).join(' · ') };
  for (const one of options.slice(1)) names[one.name] = [one.name, one.state === 'ready' ? roomNoteOf(one.name) : ''].filter(Boolean).join(' · ');
  return { names, offNames: { offline: t('machine.offline'), stale: t('machine.stale'), never: t('machine.never') } };
}

export function useMachineMentions(root: string): Mentions | undefined {
  const options = useMachineOptions(root);
  return useMemo(() => (options.length ? machineMentions(options) : undefined), [options]);
}

// A machine named in a message sent, as a pill: its computer and its name.
export function MachinePill({ name }: { name: string }) {
  return <span className="machine-pill"><Glyph name="machine" />{name}</span>;
}

// How a chat draws an @machine it knows (IssueLinks' mention): the pill, null for another word.
export function useMachinePills(): ((name: string) => ReactNode | null) | undefined {
  const options = useMachineOptions('');
  return useMemo(() => (options.length ? (name: string) => {
    const machine = machineNamed(name, options);
    return machine ? <MachinePill name={`@${machine.name}`} /> : null;
  } : undefined), [options]);
}

export type MachineFacts = { name: string; here: boolean; online: boolean | null; version: string; gap: string };

// What the panel says of a task's machine: its name, its state, the omac it runs and how it differs from this server's.
export function MachinePanelView({ facts }: { facts: MachineFacts }) {
  const state = facts.online === null ? t('machine.unknown') : facts.online ? t('machine.online') : t('machine.offline');
  return (
    <div className="machine-panel">
      <div className="machine-panel-head">
        <MachineFace online={facts.online !== false} />
        <span className="machine-panel-name">{facts.name}</span>
        {facts.here ? <span className="machine-panel-tag">{t('machine.here')}</span> : null}
      </div>
      <dl>
        <dt>{t('machine.state')}</dt>
        <dd><span className={facts.online === null ? 'dot' : facts.online ? 'dot good' : 'dot bad'} />{state}</dd>
        <dt>{t('machine.version')}</dt>
        <dd className="mono">{facts.version || '—'}</dd>
      </dl>
      {facts.gap ? <p className="machine-panel-gap">{facts.gap}</p> : null}
      <p className="machine-panel-note">{t('machine.read_only')}</p>
    </div>
  );
}

// The chip and its panel (MachinePanelView), laid on the page above or under it.
export function MachineChipView({ facts, open, onOpen }: { facts: MachineFacts; open: boolean; onOpen: (open: boolean) => void }) {
  const { place, toggle, menu, hide } = useFloating(open, () => onOpen(false), facts.name);
  return (
    <span className={`machine-chip${open ? ' open' : ''}`}>
      <button
        ref={toggle}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('machine.where_title')}
        aria-label={t('machine.where_label', { name: facts.name })}
        onClick={(event) => {
          event.stopPropagation();
          flushSync(() => {
            hide();
            onOpen(!open);
          });
        }}
      >
        <MachineFace online={facts.online !== false} />
        <span className="machine-chip-name">{facts.name}</span>
      </button>
      {open ? createPortal(<div ref={menu} className="more-menu machine-popover" role="dialog" aria-label={t('machine.where_title')} style={place}><MachinePanelView facts={facts} /></div>, document.body) : null}
    </span>
  );
}

const short = (commit: string | undefined) => (commit ?? '').slice(0, 7);

// Where a task runs, beside its field: only when omac has workers (without, every task runs here).
export function TaskMachine({ task }: { task: Task }) {
  const on = useSelector(domains, (state) => state.workers);
  const label = useSelector(domains, (state) => state.vpsLabel);
  const data = useSelector(machines, (state) => state.data);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (on && (open || !data)) void loadMachines();
  }, [on, open]);
  if (!on) return null;
  const worker = task.worker && task.worker !== '-' ? task.worker : '';
  const entry = worker ? data?.workers.find((one) => one.name === worker) : undefined;
  const facts: MachineFacts = worker
    ? { name: worker, here: false, online: entry ? entry.online : null, version: short(entry?.inventory.omac?.commit), gap: (entry && data && versionGap(entry.inventory, data.here)?.text) || '' }
    : { name: hereName(label), here: true, online: true, version: short(data?.here.omac.commit), gap: '' };
  return <MachineChipView facts={facts} open={open} onOpen={setOpen} />;
}
