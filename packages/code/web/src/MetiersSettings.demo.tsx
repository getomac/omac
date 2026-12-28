import { useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { type Account, type MetierDraft, type MetierRow, MetierCreatorView, MetierEditor, MetiersView } from './MetiersSettings.tsx';
import { WorkspaceConnectorsView } from './WorkspaceConnectors.tsx';
import { RefreshListView } from '@omac/cockpit/web/RefreshList.tsx';

// Refresh beside the account's connectors (#1690), read at 09:12.
const READ_AT = new Date(2026, 11, 8, 9, 12).getTime();
const refresh = <RefreshListView at={READ_AT} busy={false} onRefresh={() => {}} />;

const metiers: MetierRow[] = [
  { name: 'code', description: "Develops, fixes or reviews a project's code, tests included", prompt: 'You are the code specialist.\n\n## The method\n\n1. Read the project\'s instructions.', model: 'opus', connectors: ['Figma'], source: 'common', overrides: true },
  { name: 'seo', description: 'Audits and improves a site\'s search ranking', prompt: 'You are the SEO specialist.', connectors: [], source: 'omac', overrides: false },
  { name: 'tracking', description: "Audits a client's tracking", prompt: 'You are the tracking specialist.', model: 'opus', connectors: ['Gtm', 'Acme_Analytics'], skills: ['acme-audit', 'copywriting'], source: 'common', overrides: true },
];
const account: Account = { known: ['Asana', 'Figma', 'Gmail', 'Gtm', 'Slack'], auth: ['Slack'], skills: ['copywriting'] };

function Live() {
  const [opened, setOpened] = useState('tracking');
  const [draft, setDraft] = useState<MetierDraft | null>({ description: metiers[2].description, prompt: metiers[2].prompt, model: 'opus', connectors: metiers[2].connectors, skills: metiers[2].skills });
  return (
    <MetiersView
      metiers={metiers} errors={[]} account={account}
      opened={opened} onOpen={(name) => {
        setOpened(name);
        const metier = metiers.find((one) => one.name === name);
        setDraft(metier ? { description: metier.description, prompt: metier.prompt, model: metier.model ?? '', connectors: metier.connectors, skills: metier.skills } : null);
      }}
      draft={draft} onDraft={setDraft} busy={false} onSave={() => {}} onRevert={() => {}} refresh={refresh}
    />
  );
}

function Drafted() {
  const [name, setName] = useState('redacteur-seo');
  const [draft, setDraft] = useState<MetierDraft>({
    description: 'Écrit et réécrit les fiches produit pour le référencement naturel', model: '', connectors: ['Asana'], skills: ['copywriting'],
    prompt: "Tu es le rédacteur SEO des fiches produit.\n\n## Ce que tu ne fais jamais seul\n\nTu ne publies rien : une fiche réécrite se propose.",
    routines: [{ name: 'Fiches de la semaine', cron: '0 9 * * 1', prompt: 'Liste les fiches ajoutées la semaine passée et propose leur réécriture.' }],
  });
  return (
    <MetiersView
      metiers={metiers} errors={[]} account={account}
      opened="" onOpen={() => {}} draft={null} onDraft={() => {}} busy={false} onSave={() => {}} onRevert={() => {}} onCreate={() => {}}
      creator={(
        <MetierCreatorView
          words="rédacteur SEO pour les fiches produit" onWords={() => {}} drafting={false} onEnrich={() => {}} onBlank={() => {}} onCancel={() => {}}
          editor={(
            <MetierEditor
              metier={{ name: '', source: 'common', overrides: false }} account={account} draft={draft} onChange={setDraft} busy={false}
              onSave={() => {}} onRevert={() => {}} onClose={() => {}} name={name} onName={setName} onRedraft={() => {}}
              notes={[{ kind: 'connector', value: 'Ahrefs' }, { kind: 'skill', value: 'seo-audit' }]}
            />
          )}
        />
      )}
    />
  );
}

// #1684: the Perso workspace shown, its own metier beside the common ones, the connectors of its own Claude account.
const PERSO = { id: 'perso', name: 'Perso', color: 2 };
const persoMetiers: MetierRow[] = [
  { name: 'assistant-perso', description: 'Tient la vie perso : rendez-vous, médical, papiers', prompt: 'Tu es mon assistant personnel.', connectors: ['Gmail', 'Google_Calendar', 'Google_Drive'], source: 'workspace', workspace: 'perso', overrides: false },
  ...metiers,
];
const persoAccount: Account = { known: ['Gmail', 'Google_Calendar', 'Google_Drive', 'Slack'], auth: [] };

function PersoMetiers() {
  const [opened, setOpened] = useState('assistant-perso');
  const [draft, setDraft] = useState<MetierDraft | null>({ description: persoMetiers[0].description, prompt: persoMetiers[0].prompt, model: '', connectors: persoMetiers[0].connectors });
  return (
    <MetiersView
      metiers={persoMetiers} errors={[]} account={persoAccount} accountId="claude-perso" workspace={PERSO}
      opened={opened} onOpen={setOpened} draft={opened ? draft : null} onDraft={setDraft} busy={false} onSave={() => {}} onRevert={() => {}} onCreate={() => {}}
    />
  );
}

function PersoConnectors() {
  const [opened, setOpened] = useState('seo');
  const [changes, setChanges] = useState<Record<string, { add: string[]; remove: string[] }>>({ seo: { add: ['Google_Drive'], remove: ['HubSpot', 'Ahrefs'] } });
  const shown = [{ ...persoMetiers[0] }, { name: 'seo', description: 'Audits and improves a site\'s search ranking', connectors: ['HubSpot', 'Ahrefs', 'Gmail'] }];
  return (
    <WorkspaceConnectorsView
      answer={{ metiers: shown as MetierRow[], account: persoAccount, accountId: 'claude-perso' }} changes={changes} opened={opened} onOpen={setOpened} busy={false} refresh={refresh}
      onSwitch={(metier, connector, on) => setChanges((all) => {
        const change = all[metier] ?? { add: [], remove: [] };
        return { ...all, [metier]: on ? { add: [...change.add, connector], remove: change.remove.filter((one) => one !== connector) } : { add: change.add.filter((one) => one !== connector), remove: [...change.remove, connector] } };
      })}
    />
  );
}

export const metiersDemos: Demo[] = [
  {
    id: 'metiers-workspace', title: 'Settings › Metiers in a workspace', note: "Perso shown (#1684): its own metier marked with its colour, the others « Common »; the connectors listed are those of Perso's Claude account, named above the list; + Metier writes in Perso.",
    render: () => <PersoMetiers />,
  },
  {
    id: 'workspace-connectors', title: 'Settings › Workspaces: the metiers\' connectors', note: "What a workspace adds to or removes from each metier for all its projects (#1684): Perso takes HubSpot and Ahrefs off seo and adds Drive; a project still has the last word from its page.",
    render: () => <PersoConnectors />,
  },
  {
    id: 'metiers-new', title: 'Settings › Metiers: + Metier', note: "A few words, Enrich (#1491): an agent's draft opened in the editor with its name, what it asked and the project lacks said above it; Redraft gives it a new one from an instruction. Nothing is written before Save.",
    render: () => <Drafted />,
  },
  {
    id: 'metiers-settings', title: 'Settings › Metiers', note: "A project's metiers, omac's and its own (overridden when the project replaces omac's); one opened on its prompt, its model and a switch per claude.ai connector of the account, marked when the account lacks it or it waits for a sign-in; a skill the account lacks is marked too (#2126).",
    render: () => <Live />,
  },
];
