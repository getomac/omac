import type { Star } from '@omac/cockpit/web/constellation.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { MetierCreatorView } from './MetiersSettings.tsx';
import { type MetierCard, type NewAgentProps, NewAgentView } from './NewAgent.tsx';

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
// Only those at work (accent) and waiting on you (citron) shine in the sky.
const stars: Star[] = (['available', 'working', 'paused', 'waiting', 'working', 'available'] as const).map((state, i) => ({ name: `agent-${i}`, state }));
type Shown = Partial<NewAgentProps>;
const view = (shown: Shown = {}, height = 760) => (
  <div style={{ display: 'flex', flexDirection: 'column', width: shown.phone ? 390 : '100%', height }}>
    <NewAgentView
      projects={projects} root="/demo/shop" onRoot={idle} metiers={metiers} metier="" onMetier={idle} fixed
      text="" onText={idle} model={{ picks: models, value: '', onPick: idle }} agents={[]} agent="claude" onAgent={idle} account={{ name: 'Claude', used: 0.21 }}
      writing={false} onWriting={idle}
      writer={<MetierCreatorView words="rédacteur SEO pour les fiches produit" onWords={idle} drafting={false} onEnrich={idle} onBlank={idle} onCancel={idle} editor={null} />}
      busy={false} error="" onLaunch={idle} stars={stars} {...shown}
    />
  </div>
);
const TEXT = 'Redo the payment screen in the site\'s identity, with before and after screenshots';

export const newAgentDemos: Demo[] = [
  {
    id: 'new-agent', title: 'New task',
    note: "What « New task » opens from a project's panel (#1457, #2116): an agent on the project, a free session whose report comes to the inbox. Its bar as the project's other pages; the title and one sentence; a field with the look of a thread's and, at its foot, a chip each: the metier (Free agent by default), the model, the account and its usage, the machine. Behind, the calm sky of a thread at work, where only the agents at work (accent) or waiting on you (citron) shine, fading out around the title and the field; still under reduced motion.",
    render: () => view(),
  },
  { id: 'new-agent-open', title: 'New task: no project fixed', note: 'From the Agents: the project is one more chip, the first.', render: () => view({ fixed: false, text: TEXT }) },
  { id: 'new-agent-machine', title: 'New task: a metier, on a worker', note: 'A metier that names its own model fixes it. With paired workers (#1904) the machine is a choice, this server by default, Automatic or a worker; one offline or not up to date stays in the list, greyed, with why.', render: () => view({ metier: 'designer', model: { picks: models, value: '', onPick: idle, locked: 'opus' }, machine, text: TEXT }) },
  { id: 'new-agent-write', title: 'New task: writing a metier', note: 'The creator over the field (#1491): a few words, Enrich has an agent draft the metier, opened in the editor of Settings › Metiers.', render: () => view({ writing: true }) },
  { id: 'new-agent-reading', title: 'New task: reading the metiers', note: 'The metiers are being read: said in their chip, nothing can be sent yet.', render: () => view({ metiers: null, reading: true, text: TEXT }) },
  { id: 'new-agent-busy', title: 'New task: starting', note: 'Send holds the working dots until the agent has started.', render: () => view({ busy: true, text: TEXT }) },
  { id: 'new-agent-error', title: 'New task: refused', note: 'The text stays, the reason under the field.', render: () => view({ text: TEXT, error: 'mac-atelier is not online: last heard 900 s ago' }) },
  { id: 'new-agent-phone', title: 'New task: on a phone', note: 'A way back in the bar, the chips on as many lines as they need, Send in the corner.', render: () => view({ phone: true, machine }, 740) },
];
