import { useState } from 'react';
import { Composer, ShellSend, TranscriptRows } from './conversation/index.ts';
import { type Folding, Plan } from './conversation/View.tsx';
import { language } from './i18n.ts';
import { Glyph } from './icons.tsx';
import type { Message } from './types.ts';
import type { Demo } from './ds/demos.ts';

const AT = 1793400000;

const conversation: Message[] = [
  { id: 'd1', role: 'user', text: 'Can you move the reviews into For you?', time: AT },
  { id: 'd2', role: 'tool', text: 'Read', detail: 'web/src/Reviews.tsx', time: AT + 20 },
  { id: 'd3', role: 'tool', text: 'Edit', detail: 'web/src/Reviews.tsx', time: AT + 40 },
  { id: 'd4', role: 'assistant', text: 'Done. Reviews asked of you now sit in `For you`, the others fold at the bottom:\n\n| Where | What |\n| --- | --- |\n| For you | PRs where you are reviewer |\n| Folded | Every other PR |\n\n```sh\nomac report --status done\n```', time: AT + 90 },
  { id: 'd4b', role: 'handback', detail: 'a59feda9a543a414b', text: 'Fixed in commit **2572568** on main (not pushed). Typecheck and tests are green.\n\n**Calls sent as POST** (`scripts/deploy.ts`):\n- `/services/{uuid}/start` is now a POST.\n- `/applications/{uuid}/{start|stop}` too.', time: AT + 100 },
  { id: 'd5', role: 'omac', text: 'Since your last message: CI passed on #752', time: AT + 120 },
];

const shell: Message[] = [
  { id: 'shell-s1', role: 'user', text: '!npm test --prefix core', time: AT, shell: true },
  { id: 'shell-output-s1', role: 'assistant', text: '✖ loop decides a held row stays held (2.1ms)\n  AssertionError: expected \'queued\', got \'working\'\nℹ pass 261 · fail 1\n', time: AT, shell: true, command: 'npm test --prefix core', exitCode: 1, failed: true },
  { id: 'shell-s2', role: 'user', text: '!git status --short', time: AT + 60, shell: true },
  { id: 'shell-output-s2', role: 'assistant', text: ' M serve/web/app.css\n M web/src/Chat.tsx\n?? web/src/ds/\n', time: AT + 60, shell: true, command: 'git status --short', exitCode: 0 },
  { id: 'shell-s3', role: 'user', text: '!tests/run.sh loop', time: AT + 120, shell: true },
  { id: 'shell-output-s3', role: 'assistant', text: 'ok   loop/adopt-finished.txt\nok   loop/adopt-stages.txt\n', time: AT + 120, shell: true, command: 'tests/run.sh loop', running: true, exitCode: null },
];

const sendNowhere = () => Promise.resolve(true);

const commands = [
  { name: 'deck', about: 'Build the investor deck from the growth figures' },
  { name: 'deslop', about: 'Remove AI writing patterns from a text' },
  { name: 'review', about: 'Review the branch before its PR' },
  { name: 'clear', about: 'Start a new conversation' },
  { name: 'compact', about: 'Summarize the conversation to free context' },
  { name: 'model', about: 'Switch the model' },
];

function ComposerDemo({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <Composer
      value={value}
      onChange={setValue}
      onSend={() => setValue('')}
      placeholder="Write to the agent"
      quick={[{ text: 'Open the PR', highlighted: true }, { text: 'Continue' }]}
      onQuick={setValue}
      commands={commands}
      before={<button type="button" className="ghost attach" aria-label="Attach a file"><Glyph name="attach" /></button>}
      labels={{ send: 'Send', sendLabel: 'Send', sendTitle: 'Send (Enter)', sendIcon: <Glyph name="send" />, commands: 'Commands' }}
    />
  );
}

// The worst a thread holds: a turn after a dozen tools, a long answer, your long message under it, a second run.
const TOOLS = ['Read', 'Grep', 'Read', 'Edit', 'Bash', 'Read', 'Edit', 'Edit', 'Bash', 'Grep', 'Read', 'Bash'];
const thread: Message[] = [
  { id: 't1', role: 'user', text: 'The nightly export has been short since the 12th. Find out why and fix it.', time: AT },
  ...TOOLS.map((tool, index): Message => ({ id: `t-tool-${index}`, role: 'tool', text: tool, detail: `packages/engine/src/scheduler/${['manifest', 'window', 'retention', 'queue'][index % 4]}.ts`, time: AT + 10 + index * 6 })),
  { id: 't2', role: 'assistant', text: 'I traced the failing export through the nightly scheduler. The job reads its window from a cached manifest, and that manifest was never invalidated after the retention change, so every run after the 12th quietly re-used a stale range. I patched the invalidation hook and added a guard that refuses to start a run against a manifest older than the window it claims to cover.', time: AT + 120 },
  { id: 't3', role: 'user', text: 'Nice. Can you also make it log the manifest age on every run, so a stale read is obvious from the first line? And keep the old behaviour behind OMAC_EXPORT_LEGACY_WINDOW for the client who still depends on it.', time: AT + 600 },
  { id: 't-tool-x', role: 'tool', text: 'Bash', detail: 'node --test packages/engine/src/scheduler/manifest.test.ts', time: AT + 640 },
  { id: 't4', role: 'assistant', text: 'Done: every run now emits the manifest age in seconds next to the window it resolved, so a stale read shows up in the first log line instead of three hours later.', time: AT + 700 },
];

const fromSlack: Message[] = [
  { id: 'k1', role: 'user', text: 'Where is the shop release at?', time: AT },
  { id: 'k2', role: 'assistant', text: 'PR #812 is green and waits on your review; the release goes out once it is merged.', time: AT + 40 },
  { id: 'k3', role: 'user', text: 'Merge it, I reviewed it on my phone.', time: AT + 600, via: 'slack' },
  { id: 'k3t', role: 'user', text: 'And remind me to call the bank tomorrow.', time: AT + 640, via: 'telegram' },
  { id: 'k4', role: 'assistant', text: 'Merged. The release is building.', time: AT + 660 },
];

const planEntry = (id: string, plan: string) => ({ kind: 'plan' as const, tools: [], message: { id, role: 'tool', text: 'ExitPlanMode', plan, time: AT } });
const PLAN_LINES = [planEntry('plan-now', '# Pay with a saved card\n\n1. Read the saved cards\n2. Show them after the address'), planEntry('plan-long', '# Rework the whole checkout so that the total, the shipping, the discount and the taxes are worked out in one place, on a computer as on a phone\n\n1. One total')];
const planFolding: Folding = { expanded: new Set(), toggle: () => {}, showPlan: () => {} };

export const chatDemos: Demo[] = [
  {
    id: 'chat-plan', title: 'A plan in the conversation', note: 'One line on a card, as the brief\'s: what it is, its title cut on one line (whole in its tooltip), « waits on you » while it does, else its time, and the chevron; a click opens it. 44 px high on a phone.',
    render: () => <div className="journal"><Plan entry={PLAN_LINES[0]} open={false} waiting folding={planFolding} /><Plan entry={PLAN_LINES[1]} open={false} waiting={false} folding={planFolding} /></div>,
  },
  {
    id: 'bubble', title: 'Bubble', note: 'Yours on the right in blue, the agent\'s on the left, its tools folded into one line, a sub-agent\'s report in a card of its own, omac\'s notes between rules.',
    render: () => <TranscriptRows messages={conversation} lang={language()} />,
  },
  {
    id: 'chat-thread', title: 'Chat thread', note: "The agent's turn a column of text, its tools folded in their frame « Used N tools », Copy and the time under it on hover (always on touch); your words in the grey bubble (--bubble-you), at the bottom of the conversation when sent, which glides as the answer comes under them, its words fading in. Worst case: a dozen tools, long turns.",
    render: () => <TranscriptRows messages={thread} lang={language()} />,
  },
  {
    id: 'bubble-slack', title: 'Bubble from Slack', note: "A message you wrote to the companion's Slack bot (#1588): yours, in the same conversation, with the Slack mark beside it.",
    render: () => <TranscriptRows messages={fromSlack} lang={language()} />,
  },
  {
    id: 'shell', title: 'ShellBubble', note: 'A ! command and its output: a terminal on the console\'s black, Send to the agent under a finished output.',
    render: () => (
      <ShellSend.Provider value={sendNowhere}>
        <TranscriptRows messages={shell} lang={language()} />
      </ShellSend.Provider>
    ),
  },
  {
    id: 'composer', title: 'Composer', note: 'The field you write to the agent in, from conversation/ alone: a raised surface (--raised), the same when focused, the caret saying where you write; quick replies as pills above, the paperclip, Send round; ! starts a shell command (its field tinted), / a slash command.',
    render: () => <ComposerDemo />,
  },
  {
    id: 'composer-slash', title: 'Composer, / menu', note: 'A / with no blank yet lists the agent\'s skills and commands it names (the host passes them in `commands`): ↑/↓, Enter or Tab puts /NAME, Escape closes.',
    render: () => <ComposerDemo initial="/de" />,
  },
];
