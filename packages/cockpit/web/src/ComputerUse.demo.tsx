import { DEMO_AT } from './ds/sample.ts';
import type { Demo } from './ds/demos.ts';
import { ComputerUseBar, ComputerUseJournal, ComputerUseView, type CuApp, type CuMachine, type Gesture, type MachineState, type TaskComputerUse } from './ComputerUse.tsx';

const nothing = () => undefined;
const apps: CuApp[] = [
  { bundleId: 'com.apple.TextEdit', name: 'TextEdit' },
  { bundleId: 'com.apple.Notes', name: 'Notes' },
  { bundleId: 'com.apple.iCal', name: 'Calendar' },
];
const offer: CuApp[] = [
  { bundleId: 'com.apple.Safari', name: 'Safari' },
  { bundleId: 'com.apple.mail', name: 'Mail' },
  { bundleId: 'com.apple.Terminal', name: 'Terminal', discouraged: 'terminal' },
  { bundleId: 'com.1password.1password', name: '1Password', discouraged: 'passwords' },
];
const driver = { macos: '15.2', installed: true, version: '0.76.7', signed: true, accessibility: true, screen: true, daemon: 'running' };
const machine = (state: MachineState, more: Partial<CuMachine> = {}): CuMachine => ({
  worker: 'mac-atelier', online: true, state, driver, apps, setting: { enabled: state !== 'off' && state !== 'absent', stoppedAt: null, stoppedBy: '' }, working: null, ...more,
});
// The Mac omac runs on, as the Core gives it (`local`), shown « Ce Mac ».
const here = (state: MachineState, more: Partial<CuMachine> = {}) => machine(state, { worker: 'local', here: true, step: null, apps: [], ...more });
const alone = (one: CuMachine) => <ComputerUseView machines={[one]} offers={{}} onAction={nothing} onBrowse={nothing} />;
const bare = { macos: '15.2', installed: false };
const at = (seconds: number) => new Date((DEMO_AT - seconds) * 1000).toISOString();
const gestures: Gesture[] = [
  { at: at(52), tool: 'list_apps', app: '', bundleId: '', ok: true, refusal: '' },
  { at: at(48), tool: 'launch_app', app: 'TextEdit', bundleId: 'com.apple.TextEdit', ok: true, refusal: '' },
  { at: at(40), tool: 'get_window_state', app: 'TextEdit', bundleId: 'com.apple.TextEdit', ok: true, refusal: '' },
  { at: at(31), tool: 'launch_app', app: 'Terminal', bundleId: 'com.apple.Terminal', ok: false, refusal: 'bounded_resource_outside_manifest' },
  { at: at(22), tool: 'click', app: 'TextEdit', bundleId: 'com.apple.TextEdit', ok: true, refusal: '' },
  { at: at(14), tool: 'type_text', app: 'TextEdit', bundleId: 'com.apple.TextEdit', chars: 42, ok: true, refusal: '' },
  { at: at(6), tool: 'hotkey', app: 'TextEdit', bundleId: 'com.apple.TextEdit', keys: 'cmd+s', ok: false, refusal: 'background_unavailable' },
  { at: at(2), tool: 'get_window_state', app: 'TextEdit', bundleId: 'com.apple.TextEdit', ok: null, refusal: '' },
];
const task: TaskComputerUse = { machine: 'mac-atelier', state: 'running', gestures, apps, live: true, image: '', agent: 'Claude' };

// The same task stopped by the user a moment ago, its next gesture refused, then given back.
const stoppedTask: TaskComputerUse = {
  ...task,
  gestures: [...gestures.slice(0, -1), { at: at(3), tool: 'click', app: 'TextEdit', bundleId: 'com.apple.TextEdit', ok: false, refusal: 'session_stopped' }],
  events: [{ at: DEMO_AT - 4, action: 'stop', by: 'cockpit' }, { at: DEMO_AT - 1, action: 'resume', by: 'cockpit' }],
};

export const computerUseDemos: Demo[] = [
  {
    id: 'computer-use-settings', title: 'Computer use, a Mac ready', note: 'Settings › Agents › Computer use: one card per Mac (its state, the switch, Cua Driver pinned and signed, the two macOS permissions, what leaves for the model), its allowed applications with their icons, the picker marking the discouraged ones, and how to stop from the Mac itself.',
    render: () => <ComputerUseView machines={[machine('ready')]} offers={{ 'mac-atelier': offer }} onAction={nothing} onBrowse={nothing} />,
  },
  {
    id: 'computer-use-here-install', title: 'Computer use, this Mac: install', note: 'The Mac omac is installed on shows by itself, with the steps left before Ready: the next one alone is lit and has the button. Never « worker » nor « Core » here.',
    render: () => alone(here('absent', { step: 'install', driver: bare })),
  },
  {
    id: 'computer-use-here-installing', title: 'Computer use, this Mac: installing', note: 'The installation under way: about a minute, the page may be left.',
    render: () => alone(here('absent', { step: 'install', driver: bare, doing: 'install' })),
  },
  {
    id: 'computer-use-here-failed', title: 'Computer use, this Mac: the installation failed', note: 'What to do, the reason the Mac gave, and the step\'s button says Try again.',
    render: () => alone(here('absent', { step: 'install', driver: bare, failed: { action: 'install', error: 'could not download the Cua Driver installer' } })),
  },
  {
    id: 'computer-use-here-grant', title: 'Computer use, this Mac: the macOS permissions', note: 'Which of the two permissions is missing; the button opens the guide on the Mac, the page follows by itself.',
    render: () => alone(here('missing', { step: 'grant', driver: { ...driver, screen: false }, setting: { enabled: false, stoppedAt: null, stoppedBy: '' } })),
  },
  {
    id: 'computer-use-here-apps', title: 'Computer use, this Mac: the applications', note: 'The step opens the same picker as Add.',
    render: () => alone(here('off', { step: 'apps' })),
  },
  {
    id: 'computer-use-here-enable', title: 'Computer use, this Mac: turn on', note: 'The last step; once done the steps leave and the card is the one of any Mac.',
    render: () => alone(here('off', { step: 'enable', apps })),
  },
  {
    id: 'computer-use-here-ready', title: 'Computer use, this Mac: ready', note: 'No step left.',
    render: () => alone(here('ready', { apps })),
  },
  {
    id: 'computer-use-here-stopped', title: 'Computer use, this Mac: stopped', note: 'Stopped by you until Resume.',
    render: () => alone(here('stopped', { apps, setting: { enabled: true, stoppedAt: DEMO_AT - 300, stoppedBy: 'cockpit' } })),
  },
  {
    id: 'computer-use-here-elsewhere', title: 'Computer use, this Mac: used elsewhere', note: 'A Mac that already works for another omac, or whose Cua Driver another program has: said, with where to set it, never a button.',
    render: () => (
      <div className="cu-stack">
        {alone(here('elsewhere', { driver: { ...driver, held: 'omac' } }))}
        {alone(here('elsewhere', { driver: { ...driver, held: 'program' } }))}
      </div>
    ),
  },
  {
    id: 'computer-use-states', title: 'Computer use, its states', note: 'The other states of a Mac: not installed (Install), a permission missing (Open on the Mac), running (Stop), stopped (Resume), the driver silent (Restart), and off.',
    render: () => (
      <ComputerUseView
        machines={[
          machine('absent', { worker: 'mac-maison', driver: { macos: '14.6', installed: false }, apps: [] }),
          machine('missing', { worker: 'mac-studio', driver: { ...driver, screen: false }, apps: [] }),
          machine('running', { working: { task: 'Note de réunion', app: 'TextEdit' } }),
          machine('stopped', { worker: 'mac-mini', setting: { enabled: true, stoppedAt: DEMO_AT - 300, stoppedBy: 'cockpit' } }),
          machine('error', { worker: 'mac-bureau', driver: { ...driver, daemon: 'down' } }),
          machine('off', { worker: 'mac-perso', apps: [] }),
        ]}
        offers={{}} onAction={nothing} onBrowse={nothing}
      />
    ),
  },
  {
    id: 'computer-use-bar', title: 'Computer use, the live bar', note: "Above a task's field while its agent acts on its Mac: the application, the gesture in words (never the text typed), Stop, which holds this session alone. On a phone Stop takes the whole width.",
    render: () => (
      <div style={{ display: 'grid', gap: 16 }}>
        <ComputerUseBar data={task} onStop={nothing} onResume={nothing} onSettings={nothing} />
        <ComputerUseBar data={{ ...task, machine: 'local', here: true }} onStop={nothing} onResume={nothing} onSettings={nothing} />
        <ComputerUseBar data={{ ...task, gestures: [...gestures, { at: at(1), tool: 'click', app: 'TextEdit', bundleId: 'com.apple.TextEdit', ok: false, refusal: 'computer_screen_locked' }] }} onStop={nothing} onResume={nothing} onSettings={nothing} />
      </div>
    ),
  },
  {
    id: 'computer-use-bar-stopped', title: 'Computer use, the bar stopped', note: 'Stopped by you: this session only, the other agents of the Mac go on, Resume gives it back. Stopped on the whole Mac (Settings or the Mac itself): said as such, with the setting, never a Resume that would open the Mac to every agent.',
    render: () => (
      <div style={{ display: 'grid', gap: 16 }}>
        <ComputerUseBar data={{ ...task, live: false, session: { stoppedAt: DEMO_AT - 60, by: 'cockpit' } }} onStop={nothing} onResume={nothing} onSettings={nothing} />
        <ComputerUseBar data={{ ...task, state: 'stopped', stoppedAt: DEMO_AT - 60, live: false }} onStop={nothing} onResume={nothing} onSettings={nothing} />
      </div>
    ),
  },
  {
    id: 'computer-use-journal', title: 'Computer use, the journal', note: "The Mac tab of a task's context: every gesture, newest first, its application, its result or the refusal in words, and the Stops and Resumes of this session; typed text is kept as its length only.",
    render: () => <div style={{ maxWidth: 420 }}><ComputerUseJournal data={stoppedTask} /></div>,
  },
];
