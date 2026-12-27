import { useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { type ConnectorChanges, ProjectConnectorsView } from './ProjectConnectors.tsx';
import { ProjectsSettingsView, projectLines } from './ProjectsSettings.tsx';

// As a machine lists them (#1663): folders under ~/Projets with their repo declared as a project of its own, a repo
// alone under ~/Dev; each repo goes under its project.
const rows = [
  { label: 'omac', path: '/omac-demo/Dev/omac', repo: '1', remote: 'https://github.com/oma-suite/omac.git' },
  { label: 'site-web', path: '/omac-demo/Projets/lbe/dev/site-web', repo: '1', remote: 'git@github.com:acme/lbe-site.git' },
  { label: 'lbe-erp', path: '/omac-demo/Projets/lbe/dev/erp-bridge', repo: '1', remote: 'git@github.com:acme/erp-bridge.git' },
  { label: 'mobile-site-web', path: '/omac-demo/Projets/mobile/dev/site-web', repo: '1', remote: 'https://github.com/acme/mobile-site.git' },
  { label: 'La Boutique Éphémère', path: '/omac-demo/Projets/lbe', repo: '', bot_metier: 'chef-de-projet' },
  { label: 'Acme Mobile', path: '/omac-demo/Projets/mobile', repo: '' },
  { label: 'Initech', path: '/omac-demo/Projets/initech', repo: '' },
  { label: 'acme-v2', path: '/omac-demo/Projets/clients/acme-v2-avec-un-nom-de-dossier-tres-long', repo: '' },
];
const projects = projectLines(rows, (path) => path.replace('/omac-demo', '~'));
const metiers = [
  { name: 'code', description: "Develops, fixes or reviews a project's code, tests included", connectors: [] },
  { name: 'tracking', description: "Audits a client's tracking", connectors: ['Gtm', 'MCP_Google_agence'] },
];
const account = { known: ['Figma', 'Gmail', 'Gtm', 'MCP_Google_agence'], auth: [] };

function Connectors() {
  const [opened, setOpened] = useState('code');
  const [changes, setChanges] = useState<ConnectorChanges>({ code: { add: ['Figma'], remove: [] } });
  return (
    <ProjectConnectorsView
      metiers={metiers} account={account} changes={changes} opened={opened} onOpen={setOpened} busy={false} highlight={['code']}
      onSwitch={(name, connector, on) => {
        const change = changes[name] ?? { add: [], remove: [] };
        const inCommon = metiers.find((one) => one.name === name)?.connectors.includes(connector);
        const add = change.add.filter((one) => one !== connector).concat(on && !inCommon ? [connector] : []);
        const remove = change.remove.filter((one) => one !== connector).concat(!on && inCommon ? [connector] : []);
        setChanges({ ...changes, [name]: { add, remove } });
      }}
    />
  );
}

export const projectsSettingsDemos: Demo[] = [
  {
    id: 'projects-settings', title: 'Settings › Projects', note: 'Every project (#1517), one per line: its name, its folder, its repos folded under it with their number (#1663); a repo no project holds stays a line, marked repo.',
    render: () => <ProjectsSettingsView projects={projects} onOpen={() => {}} onNew={() => {}} />,
  },
  {
    id: 'project-connectors', title: "A project's connectors by metier", note: "The common metier's connectors, and those this project adds or removes for its own agents (#1517), marked this project.",
    render: () => <Connectors />,
  },
];
