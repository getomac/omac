import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { MetierCreatorView } from './MetiersSettings.tsx';
import { type MetierCard, NewAgentView } from './NewAgent.tsx';

const projects = [{ root: '/demo/shop', project: 'shop' }, { root: '/demo/omac', project: 'omac' }];
const metiers: MetierCard[] = [
  { name: 'designer', description: "Designs, critiques or redoes a project's screens, in its identity, with screenshots", from: 'omac', model: 'opus' },
  { name: 'code', description: "Develops, fixes or reviews a project's code, tests included", from: 'omac', model: '' },
  { name: 'seo', description: "Audits a site's organic search and proposes prioritised fixes", from: 'omac', model: '' },
  { name: 'ads', description: "Audits the client's Google Ads campaigns and conversions", from: 'project', model: '' },
];
const idle = () => {};
const models = [{ value: '', label: "project's" }, { value: 'opus', label: 'Opus' }, { value: 'sonnet', label: 'Sonnet' }];
// The machines of a launch (#1904): Automatic, this server, the workers with their room; one offline or not up to date off.
const machine = {
  value: 'mac-atelier', onPick: idle,
  picks: [
    { value: 'auto', label: 'Automatic · This server' },
    { value: 'vps', label: 'This server · 2/6' },
    { value: 'mac-atelier', label: 'mac-atelier · 0/2' },
    { value: 'mini', label: 'mini', disabled: true, hint: 'Offline · mini is not online: last heard 900 s ago' },
    { value: 'omac-worker', label: 'omac-worker', disabled: true, hint: 'Not up to date · omac-worker runs omac fff0000, this server abc1234: Update it from the Machines view' },
  ],
};
const view = (writing: boolean, withMachine = false) => (
  <div style={{ display: 'flex', width: 760, height: writing ? 980 : 760 }}>
    <NewAgentView
      projects={projects} root="/demo/shop" onRoot={idle} metiers={metiers} metier="designer" onMetier={idle}
      text="" onText={idle} model={{ picks: models, value: '', onPick: idle, locked: 'opus' }} agents={[]} agent="claude" onAgent={idle} account={{ name: 'Claude', used: 0.58 }}
      writing={writing} onWriting={idle}
      writer={<MetierCreatorView words="rédacteur SEO pour les fiches produit" onWords={idle} drafting={false} onEnrich={idle} onBlank={idle} onCancel={idle} editor={null} />}
      busy={false} error="" onLaunch={idle} machine={withMachine ? machine : null}
    />
  </div>
);

export const newAgentDemos: Demo[] = [
  {
    id: 'new-agent', title: 'Start an agent',
    note: "What the Agents view shows wide while nothing is open, and the + menu's Start an agent (#1457): an agent on one of the project's metiers (a free session, its report in the inbox), on the project, the machine (this server without a worker, else a choice), the model (shown fixed when the metier names its own) and the account. + Write a metier writes .omami/metiers/<name>.md in the project.",
    render: () => view(false),
  },
  { id: 'new-agent-machine', title: 'Start an agent: on a worker', note: 'With paired workers (#1904): the machine is a choice, this server by default, Automatic or a worker; one offline or not up to date stays in the list, greyed, with why.', render: () => view(false, true) },
  { id: 'new-agent-write', title: 'Start an agent: writing a metier', note: 'The creator under the cards (#1491): a few words, Enrich has an agent draft the metier, opened in the editor of Settings › Metiers.', render: () => view(true) },
];
