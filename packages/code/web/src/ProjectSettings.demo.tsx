import { useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import type { Saved } from '@omac/cockpit/web/SaveMark.tsx';
import type { ProjectRepo } from './projectGroups.ts';
import { NextSteps, ProjectHero, RepoAddForm, RepoSection, ResourceCards, SuggestionsBanner, type Lookups, type Pickers, type RepoAdding, type Resource, type Suggestion } from './ProjectSettings.tsx';

const suggestions: Suggestion[] = [
  { key: 'asana:11', kind: 'asana', ref: '11', label: '— Acme – Site & acquisition', why: 'omap-client' },
  { key: 'client:acme', kind: 'client', ref: 'acme', label: 'acme', why: 'omap' },
  { key: 'label:acme', kind: 'label', ref: 'Acme', label: 'Acme', why: 'client' },
];
const pickers: Pickers = {
  asana: [{ gid: '11', name: '— Acme – Site & acquisition', client: 'acme' }, { gid: '12', name: 'Acme – Black Friday', client: 'acme' }, { gid: '21', name: 'Globex : refonte', client: 'globex' }],
  clients: ['acme', 'globex', 'initech'],
};
const resources: Resource[] = [
  { id: 1, kind: 'repo', ref: '/omac-demo/acme-v2', label: '', main: true, missing: false },
  { id: 2, kind: 'url', ref: 'https://acme.example', label: 'Site in production', main: false, missing: false },
  { id: 3, kind: 'gmail', ref: 'Clients/Acme', label: '', main: false, missing: false },
  { id: 4, kind: 'slack', ref: 'C0123ABCD', label: '#acme-projet', main: false, missing: false },
];
const add = async () => true;
// A fresh omac without OMAP (#1915): Asana searched live, the Gmail account's labels, the client's first; or nothing
// connected, or a read refused.
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ASANA_LIVE = [{ gid: '1203', name: 'Acme – Site & acquisition', client: '' }, { gid: '1204', name: 'Acme – Black Friday', client: '' }, { gid: '1301', name: 'Globex : refonte', client: '' }];
const LABELS = [{ name: 'Clients/Acme', suggested: true }, { name: 'Clients/Globex', suggested: false }, { name: 'Clients/Initech', suggested: false }, { name: 'Interne', suggested: false }];
const connected: Lookups = {
  asana: async (query) => {
    await wait(700);
    return { ok: true, projects: ASANA_LIVE.filter((asana) => asana.name.toLowerCase().includes(query.toLowerCase())) };
  },
  gmail: async () => {
    await wait(700);
    return { ok: true, labels: LABELS };
  },
  onAccounts: () => {},
};
const reading: Lookups = { ...connected, asana: () => new Promise(() => {}), gmail: () => new Promise(() => {}) };
const absent: Lookups = {
  asana: async () => ({ ok: false, state: 'absent', output: 'no asana credential for all projects' }),
  gmail: async () => ({ ok: false, state: 'absent', output: 'no google credential for all projects' }),
  onAccounts: () => {},
};
const refused: Lookups = {
  ...absent,
  gmail: async () => ({ ok: false, state: 'failed', output: 'Gmail: the credential was refused (Insufficient Permission)' }),
};
const fresh: Resource[] = [{ id: 1, kind: 'repo', ref: '/omac-demo/acme-v2', label: '', main: true, missing: false }];
const freshPickers: Pickers = { asana: [], clients: ['acme', 'globex'] };
const short = (path: string) => path.replace('/omac-demo', '~/Projets');
const repos: ProjectRepo[] = [
  { id: 1, path: '/omac-demo/initech/dev/hub', role: 'hub', main: true, remote: 'git@github.com:acme/initech-hub.git', github: 'acme/initech-hub', label: 'initech-hub', missing: false },
  { id: 2, path: '/omac-demo/initech/dev/site-web', role: 'site-web', main: false, remote: '', github: '', label: '', missing: false },
];
// The add form's data, and what a clone does in the demo: it takes a moment, then fails on a repo named secret.
function useAdding(): [RepoAdding, Saved | undefined] {
  const [mark, setMark] = useState<Saved | undefined>();
  const run = async (source: string) => {
    setMark({ state: 'busy' });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const failed = source.includes('secret');
    setMark(failed ? { state: 'failed', reason: 'Access refused: the GitHub account acme cannot read acme/secret, or it does not exist.' } : { state: 'saved' });
    return !failed;
  };
  return [{ owners: ['acme', 'acme-agency'], names: ['initech-hub', 'initech-site', 'secret', 'wp-motor'], onOwner: () => {}, onClone: run, onCreate: run, onFolder: run }, mark];
}

function Repos({ empty = false }: { empty?: boolean }) {
  const [adding, mark] = useAdding();
  const [open, setOpen] = useState(empty);
  return <RepoSection repos={empty ? [] : repos} short={short} adding={adding} open={open} onOpen={setOpen} mark={mark} added={empty ? '' : repos[1].path} onOpenRepo={() => {}} onRemove={() => {}} />;
}

export const projectSettingsDemos: Demo[] = [
  {
    id: 'project-hero', title: 'Project head', note: "Settings › Projects › a project (#1484): its planet, its name edited in place (left or Enter writes it), « main repo » and its folder, what runs there.",
    render: () => (
      <>
        <ProjectHero name="acme-v2" folder="~/Dev/acme-v2" isRepo state="available" running={['3 routines', 'companion available']} onRename={() => {}} />
        <ProjectHero name="Agency" folder="~/Drive/agency" isRepo={false} state="waiting" running={[]} mark={{ state: 'saved' }} onRename={() => {}} />
      </>
    ),
  },
  {
    id: 'project-suggestions', title: 'Project suggestions', note: "What omac knows to complete the project with (OMAP's links, the agency's connectors): Add one, Add all, or Ignore, kept per project. Nothing moves on disk.",
    render: () => <SuggestionsBanner suggestions={suggestions} label="acme-v2" busy={false} onAdd={() => {}} onAll={() => {}} onIgnore={() => {}} />,
  },
  {
    id: 'project-resources', title: 'Project resources', note: 'One card per kind, each with its picker: Asana projects searched by name, the agency\'s clients, a folder\'s path or an address.',
    render: () => <ResourceCards resources={resources} pickers={pickers} short={short} marks={{ client: { state: 'busy' }, files: { state: 'failed', reason: '/srv/nowhere does not exist.' } }} onAdd={add} onRemove={() => {}} />,
  },
  {
    id: 'project-lookups', title: 'Asana and Gmail read live', note: "A fresh omac without OMAP (#1915): Add on Asana searches the connected account as one types (try acme, or zzz for nothing), the client can always be typed, Add on the client's messages lists the Gmail labels, the client's first.",
    render: () => <ResourceCards resources={fresh} pickers={freshPickers} lookups={connected} short={short} onAdd={add} onRemove={() => {}} />,
  },
  {
    id: 'project-lookups-reading', title: 'Asana and Gmail being read', note: 'What the picker shows while the service answers.',
    render: () => <ResourceCards resources={fresh} pickers={freshPickers} lookups={reading} short={short} onAdd={add} onRemove={() => {}} />,
  },
  {
    id: 'project-lookups-absent', title: 'No account connected, or a read refused', note: 'Asana and Google not connected (the link opens Settings › Accounts), or Gmail refusing: the label is typed by hand.',
    render: () => (
      <>
        <ResourceCards resources={fresh} pickers={freshPickers} lookups={absent} short={short} onAdd={add} onRemove={() => {}} />
        <ResourceCards resources={fresh} pickers={freshPickers} lookups={refused} short={short} onAdd={add} onRemove={() => {}} />
      </>
    ),
  },
  {
    id: 'project-repos', title: 'Project repos', note: "A project's code repos (#1663): the GitHub mark and owner/repo, the role and its folder dev/<role>, the main one marked, the one just added ticked; Add a repo clones one, creates one on GitHub or names a folder.",
    render: () => <Repos />,
  },
  {
    id: 'project-repo-add', title: 'Add a repo to a project', note: 'Clone from GitHub (a URL or owner/repo typed, or the account\'s repos), the role proposed from its name; it runs as a job, its failure said under it (try acme/secret).',
    render: () => <Repos empty />,
  },
  {
    id: 'project-repo-add-failed', title: 'A clone refused', note: 'The reason stays under the form until the next try.',
    render: () => <RepoAddForm adding={{ owners: ['acme'], names: ['secret'], onOwner: () => {}, onClone: add, onCreate: add, onFolder: add }} mark={{ state: 'failed', reason: 'Access refused: the GitHub account acme cannot read acme/secret, or it does not exist (ERROR: Repository not found.).' }} onClose={() => {}} />,
  },
  {
    id: 'project-next-steps', title: 'What comes after a new project', note: 'Shown until the project has a repo (#1663): add one, its connectors, its companion there or a button that starts it.',
    render: () => (
      <>
        <NextSteps name="Initech" companion="here" onAddRepo={() => {}} onConnectors={() => {}} onCompanion={() => {}} onStartCompanion={() => {}} />
        <NextSteps name="Initech" companion="off" companionMark={{ state: 'busy' }} onAddRepo={() => {}} onConnectors={() => {}} onCompanion={() => {}} onStartCompanion={() => {}} />
      </>
    ),
  },
];
