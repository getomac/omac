// omac — a project's connectors by metier (#1517), on its page: the metiers are common to every project, their
// connectors too, and a project adds or removes some for its own agents (a connector is often a client's: it must not go
// to the agents of the other projects). One line per metier, opened on a switch per connector of the project's Claude
// account and of the metier; what differs from the common metier is marked. Written by POST
// /api/project/metier-connectors (packages/code/core/metiers.ts, setProjectConnectors).
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@omac/cockpit/web/api.ts';
import { SaveMark, type Saved, useSaving } from '@omac/cockpit/web/SaveMark.tsx';
import { CheckRow } from '@omac/cockpit/web/CheckRow.tsx';
import { t } from '@omac/cockpit/web/i18n.ts';
import { invalidateStartOptions } from '@omac/cockpit/web/query.ts';
import { loadSettings } from '@omac/cockpit/web/settings.ts';
import { type Account, ConnectorName, type MetierRow, metiersQuery } from './MetiersSettings.tsx';
import './ProjectConnectors.css';

export type ConnectorChange = { add: string[]; remove: string[] };
export type ConnectorChanges = Record<string, ConnectorChange>;
export type ProjectConnectorLine = { name: string; on: boolean; common: boolean; changed: boolean; absent: boolean };

const keyOf = (name: string) => name.replace(/^claude\.ai /, '').replace(/[^A-Za-z0-9_-]/g, '_').toLowerCase();
const NONE: ConnectorChange = { add: [], remove: [] };

export function changesOf(text: unknown): ConnectorChanges {
  try {
    const read = JSON.parse(String(text || '{}'));
    return read && typeof read === 'object' && !Array.isArray(read) ? read : {};
  } catch {
    return {};
  }
}

// The connectors of a metier for the project: the common metier's, less those it removes, then those it adds.
export function projectConnectors(common: string[], change: ConnectorChange = NONE): string[] {
  const removed = new Set(change.remove.map(keyOf));
  const kept = common.filter((one) => !removed.has(keyOf(one)));
  for (const one of change.add) if (!kept.some((other) => keyOf(other) === keyOf(one)) && !removed.has(keyOf(one))) kept.push(one);
  return kept;
}

// Every connector of the account, then those of the metier or of the project the account lacks, each with its switch.
export function projectConnectorLines(account: Account, common: string[], change: ConnectorChange = NONE): ProjectConnectorLine[] {
  const on = new Set(projectConnectors(common, change).map(keyOf));
  const inCommon = new Set(common.map(keyOf));
  const known = new Set(account.known.map(keyOf));
  const names: string[] = [];
  for (const name of [...account.known, ...common, ...change.add]) if (!names.some((other) => keyOf(other) === keyOf(name))) names.push(name);
  return names.map((name) => ({ name, on: on.has(keyOf(name)), common: inCommon.has(keyOf(name)), changed: on.has(keyOf(name)) !== inCommon.has(keyOf(name)), absent: !known.has(keyOf(name)) }));
}

// The project's change once the connector NAME is switched ON or off.
export function switched(common: string[], change: ConnectorChange = NONE, name: string, on: boolean): ConnectorChange {
  const key = keyOf(name);
  const add = change.add.filter((one) => keyOf(one) !== key);
  const remove = change.remove.filter((one) => keyOf(one) !== key);
  const inCommon = common.some((one) => keyOf(one) === key);
  if (on && !inCommon) add.push(name);
  if (!on && inCommon) remove.push(name);
  return { add, remove };
}

const changeWords = (change: ConnectorChange = NONE) => [
  ...change.add.map((one) => `+${one.replace(/_/g, ' ')}`), ...change.remove.map((one) => `−${one.replace(/_/g, ' ')}`),
].join(' ');

// MARKS: what the last switch of each metier did (SaveMark, #1663), said on its line. OWN and BASE: the marks of a
// connector this level changes and of one it gets from below (a project: « ce projet », « commun » ; a workspace,
// #1684: « ce workspace », « du métier »).
export function ProjectConnectorsView({ metiers, account, changes, opened, onOpen, busy, onSwitch, highlight = [], marks = {}, own = t('project.connectors.this_project'), base = t('project.connectors.common') }: {
  metiers: Pick<MetierRow, 'name' | 'description' | 'connectors'>[]; account: Account; changes: ConnectorChanges;
  opened: string; onOpen: (name: string) => void; busy: boolean; onSwitch: (metier: string, connector: string, on: boolean) => void; highlight?: string[];
  marks?: Record<string, Saved | undefined>; own?: string; base?: string;
}) {
  const shown = [...metiers].sort((a, b) => Number(highlight.includes(b.name)) - Number(highlight.includes(a.name)));
  return (
    <ul className="project-connectors">
      {shown.map((metier) => {
        const change = changes[metier.name];
        const count = projectConnectors(metier.connectors, change).length;
        const differs = changeWords(change);
        return (
          <li key={metier.name} className={opened === metier.name ? 'open' : undefined}>
            <button type="button" className="project-connectors-row" aria-expanded={opened === metier.name} onClick={() => onOpen(opened === metier.name ? '' : metier.name)}>
              <span className="project-connectors-name"><b>{metier.name}</b><small>{metier.description}</small></span>
              <SaveMark mark={marks[metier.name]} />
              {differs ? <span className="project-connectors-diff" title={differs}>{differs}</span> : null}
              <span className="project-connectors-count">{t('metiers.count', { count: String(count) })}</span>
            </button>
            {opened === metier.name ? (
              <div className="project-connectors-lines">
                {projectConnectorLines(account, metier.connectors, change).map((line) => (
                  <CheckRow
                    key={line.name} checked={line.on} onChange={(on) => !busy && onSwitch(metier.name, line.name, on)}
                    label={<><ConnectorName name={line.name} />{line.changed ? <span className="metier-mark accent">{own}</span> : line.common ? <span className="metier-mark">{base}</span> : null}{line.absent ? <span className="metier-mark warn">{t('metiers.absent')}</span> : null}</>}
                  />
                ))}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function ProjectConnectors({ root, changes, highlight }: { root: string; changes: ConnectorChanges; highlight: string[] }) {
  const { data } = useQuery(metiersQuery(root));
  const [opened, setOpened] = useState('');
  const { saving, marks } = useSaving();
  const busy = Object.values(marks).some((one) => one.state === 'busy');
  if (!data) return <div className="none">{t('metiers.loading')}</div>;
  // A refused root (a project the server no longer knows) answers without metiers: nothing to list, not a crash.
  if (!Array.isArray(data.metiers)) return null;
  const onSwitch = async (name: string, connector: string, on: boolean) => {
    const metier = data.metiers.find((one) => one.name === name);
    if (!metier || busy) return;
    await saving(name, async (quiet) => {
      try {
        const answer = await api<{ ok: boolean; output?: string }>('/api/project/metier-connectors', { root, name, ...switched(metier.connectors, changes[name], connector, on) });
        if (!answer?.ok) {
          quiet.failed(answer?.output || t('metiers.failed'));
          return false;
        }
        await loadSettings();
        await invalidateStartOptions();
        return true;
      } catch (error) {
        quiet.failed((error as Error).message || t('metiers.failed'));
        return false;
      }
    });
  };
  return <ProjectConnectorsView metiers={data.metiers} account={data.account} changes={changes} opened={opened} onOpen={setOpened} busy={busy} onSwitch={(name, connector, on) => void onSwitch(name, connector, on)} highlight={highlight} marks={marks} />;
}
