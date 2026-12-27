import { useState } from 'react';
import { act } from '@omac/cockpit/web/api.ts';
import { t } from '@omac/cockpit/web/i18n.ts';
import { DashRows, HomeComposer, type HomeTarget } from './Dashboard.tsx';
import { threadGroups } from '@omac/cockpit/web/dashboard.ts';
import { isOrchestrator } from '@omac/cockpit/web/orchestrators.ts';
import { DEMO_AT, demoTask } from '@omac/cockpit/web/ds/sample.ts';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { type Chosen, parseOptions, startFields } from './StartForm.tsx';
import { QuotaCard, QuotaFace } from '@omac/cockpit/web/QuotaCard.tsx';
import { Constellation, type Star } from '@omac/cockpit/web/Constellation.tsx';
import { select } from '@omac/cockpit/web/ui.ts';
import { AttachedFiles } from '@omac/cockpit/web/AttachedFiles.tsx';
import type { AttachedFile } from '@omac/cockpit/web/attachedFiles.ts';

const ago = (seconds: number) => String(DEMO_AT - seconds);

const TASKS = [
  demoTask({ path: '/omac-demo/shop/total', stage: 'toi', issue: '31', title: 'Show the order total under the cart', since: ago(600), asks: 'Keep the old total on the receipt?', waits_on_you: '1', wait_kind: 'question', bot: 'waiting', lane: 'waiting' }),
  demoTask({ path: '/omac-demo/shop/coupon', stage: 'working', agent_status: 'working', issue: '32', title: 'Apply the coupon before the shipping fee', since: ago(240), bot: 'working', working: '1', lane: 'running' }),
  demoTask({ path: '/omac-demo/wiki/search', stage: 'working', project: 'wiki', root: '/omac-demo/wiki', issue: '7', title: 'Index the pages for the search box', since: ago(5 * 3600), held: `asleep:${ago(5 * 3600)}`, bot: 'available', available: '1', lane: 'running' }),
  demoTask({ path: '/omac-demo/shop', stage: 'main', orchestrator: '1', main: '1', title: '', since: ago(3600), companion: '1', bot: 'available', available: '1' }),
  demoTask({ path: '/omac-demo/wiki/release', stage: 'cleanup', project: 'wiki', root: '/omac-demo/wiki', issue: '5', title: 'Write the release checklist', since: ago(2 * 86400), bot: 'available', available: '1', lane: 'done' }),
];

const OPTIONS = parseOptions(['env\tlocal\tdocker\t1', 'env\tstaging\t\t', 'agent\tclaude\t\t1', 'base\tmain\t\t1', 'mode:claude\tcode\t\t1', 'mode:claude\tplan-code\t\t', 'base\trelease\t2 days ago\t',
  'effort\tdefault\t\t1', 'effort\tlow\t\t', 'effort\thigh\t\t', 'effort\tmax\t\t', 'model\tdefault\tits mode\'s planner and coder\t1', 'model\tclaude-opus-5-5\tOpus 5.5\t', 'model\tclaude-sonnet-5-5\tSonnet 5.5\t'].join('\n'));
const PROJECTS = [{ root: '/omac-demo/shop', project: 'shop' }, { root: '/omac-demo/wiki', project: 'wiki' }];

function HomeDemo() {
  const [text, setText] = useState('Show the order total under the cart\nThe total hides under the fold on a phone.');
  const [root, setRoot] = useState(PROJECTS[0].root);
  const [target, setTarget] = useState<HomeTarget>('task');
  const [files, setFiles] = useState<AttachedFile[]>([
    { id: 'cart', name: 'cart-on-a-phone-under-the-fold.png', image: true, state: 'ready', line: '![cart](https://example.test/cart.png)' },
    { id: 'spec', name: 'checkout-spec.pdf', image: false, state: 'ready', line: '[checkout-spec.pdf](https://example.test/spec.pdf)' },
  ]);
  const [chosen, setChosen] = useState<Chosen>({ env: 'local', agent: 'claude', base: 'main', mode: 'code', auto: '', stack: '', effort: 'default', model: 'default', machine: '' });
  return (
    <HomeComposer
      text={text}
      onText={setText}
      projects={PROJECTS}
      root={root}
      onRoot={setRoot}
      options={OPTIONS}
      chosen={chosen}
      onChoose={(key, value) => setChosen({ ...chosen, [key]: value, ...(key === 'agent' ? { mode: 'code' } : {}) })}
      target={target}
      targets={['task', 'orchestrator', 'free']}
      onTarget={setTarget}
      onEnvSwitch={(on) => setChosen({ ...chosen, env: on ? 'local' : 'none', stack: on ? 'bg' : '' })}
      busy={false}
      onSend={() => void act('start', startFields(root, '33', OPTIONS, chosen))}
      onAttach={() => undefined}
      files={<AttachedFiles files={files} onRemove={(id) => setFiles((list) => list.filter((file) => file.id !== id))} />}
    />
  );
}

const STARS: Star[] = [
  { name: 'cockpit', state: 'waiting' }, { name: 'harbor', state: 'working' },
  { name: 'lighthouse', state: 'available' }, { name: 'wiki', state: 'paused' },
];

const reset = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString();
const QUOTA_RECORDS = [
  { id: 'claude', limits: [{ label: 'Current session', percent: 0.35, resetsAt: reset(3) }, { label: 'Weekly (all models)', percent: 0.62, resetsAt: reset(60) }], limitsFetchedAt: Date.now() },
  { id: 'claude-perso', limits: [{ label: 'Current session', percent: 0.93, resetsAt: reset(1) }, { label: 'Weekly (all models)', percent: 0.2, resetsAt: reset(100) }], limitsFetchedAt: Date.now() },
];

function QuotaDemo() {
  const [pick, setPick] = useState('claude');
  return (
    <div className="ds-row" style={{ alignItems: 'flex-end' }}>
      <span style={{ position: 'relative', display: 'inline-block', width: 44, height: 44 }}><QuotaFace record={QUOTA_RECORDS.find((one) => one.id === pick)} now={Date.now()} /></span>
      <div style={{ width: 260 }}><QuotaCard records={QUOTA_RECORDS} pick={pick} onSwitch={setPick} now={Date.now()} /></div>
    </div>
  );
}

export const dashboardDemos: Demo[] = [
  {
    id: 'dashboard-tables', title: 'Dashboard rows',
    note: "The Dashboard's tasks, one hairline row each, in the section of what they ask of you: what waits on you (longest wait first, its tag says what it waits for), what runs, what was done today. A row reads the agent's face and the project, the title over what it is at, then how long; the open one is picked by its background.",
    render: () => (
      <div className="dash-page">
        {threadGroups(TASKS.filter((task) => !isOrchestrator(task))).map((group) => <DashRows key={group.id} tasks={group.tasks} group={group.id} picked="/omac-demo/shop/coupon" onPick={(task) => select(task.path)} />)}
      </div>
    ),
  },
  {
    id: 'dashboard-home', title: 'Dashboard home',
    note: 'At the top of the Dashboard, what to work on: the task in words (its first line becomes the issue\'s title), then in its box what runs it (the agent, its mode as a tinted pill, Claude\'s model and effort, the autopilot\'s switch and, for a project with an environment, its switch: lit, it comes up in the background as the agent starts; off, nothing is brought up) and under it where it runs (the project, its environment when it has several and the switch is on, the branch it starts from). Each choice is a quiet button that floats its menu, shown only when there is a choice; a project with a companion can have the text sent to it instead. Enter or Start opens the issue and starts it, or sends the text.',
    render: () => <HomeDemo />,
  },
  {
    id: 'dashboard-constellation', title: 'Dashboard constellation',
    note: 'Wide, behind « Sur quoi on travaille ? »: a field of faint dots in masses, a few twinkling, and each project\'s agent shining in the colour of its state (green available, blue at work, orange when it asks you and pulsing faster, grey paused), its name beside it in mono. Round the field and its lines the dots fade out; elsewhere they reach the panel\'s four edges. A canvas painted from the theme\'s tokens, still under reduced motion; the navigation keeps the agents to click.',
    render: () => (
      <div className="dash-top" style={{ position: 'relative', display: 'grid', placeItems: 'center', minHeight: 420, padding: 32, overflow: 'hidden' }}>
        <Constellation stars={STARS} around=".dash-home" />
        <div className="dash-home" style={{ position: 'relative', zIndex: 1, width: '100%', maxWidth: 520 }}>
          <h1 className="dash-title">{t('dashboard.title')}</h1>
          <div className="dash-ask"><textarea aria-label={t('dashboard.placeholder')} rows={2} defaultValue="Show the order total under the cart" /></div>
        </div>
      </div>
    ),
  },
  {
    id: 'dashboard-quota', title: 'Dashboard quota card',
    note: 'Wide, a round fixed at the window\'s bottom right, a ring of what is left of the session; hovered or focused it opens, from that corner, into its card: the session and weekly windows of one account of the pool, a bar each in the colour of what is left (green, orange under 30 %, red under 10 %), and a switch to the next account.',
    render: () => <QuotaDemo />,
  },
];
