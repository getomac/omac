import { DEMO_AT } from './ds/sample.ts';
import type { Demo } from './ds/demos.ts';
import { RoutineDetail, RoutineForm, RoutinesView, type RoutineHandlers, type RoutineProject, type RoutineSecrets } from './Routines.tsx';
import { Button } from './Button.tsx';
import { AgentEditor, ChainFlow, ChainSheet, ChainTrace, OutputEditor, PromptTexts, SourcesEditor, TemplatePicker } from './RoutineChain.tsx';
import { draftOf, type ChainPass, type Routine } from './routines.ts';
import type { SourceProject } from './Sources.tsx';

const noSecrets: RoutineSecrets = { secrets: [], handlers: { create: async () => ({ ok: true }), replace: async () => ({ ok: true }), remove: async () => {} } };
const handlers: RoutineHandlers = { onSave: () => {}, onPause: () => {}, onRun: () => {}, onDelete: () => {}, onOpenMessage: () => {} };
const projects: RoutineProject[] = [
  { path: '/omac-demo/shop', label: 'shop' },
  { path: '/omac-demo/blog', label: 'blog' },
  { path: '/omac-demo/agency', label: 'agency', metier: 'project-lead', metierRoutines: ['Morning point'] },
];
const DAY = 86400;
const run = { routineId: 1, trigger: 'schedule', endedAt: null, reason: '', durationMs: 72_000, inputTokens: 1200, outputTokens: 300, costUsd: 0.12, messageId: 7 };
const base = { promptFile: '', agent: 'claude', model: '', active: true, createdAt: DEMO_AT - 30 * DAY, runs: [] };
const at = (days: number, hour: number) => {
  const date = new Date(DEMO_AT * 1000);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, hour).getTime() / 1000;
};
const dateCron = (days: number, hour: number) => {
  const date = new Date(at(days, hour) * 1000);
  return `0 ${hour} ${date.getDate()} ${date.getMonth() + 1} *`;
};

const routines: Routine[] = [
  {
    ...base, id: 1, name: 'Morning digest', root: '/omac-demo/shop', prompt: 'The night on shop: pull requests opened and merged, CI, anomalies, what waits for me. Ten lines at most.', cron: '0 7 * * *', nextAt: at(1, 7),
    runs: [
      { ...run, id: 5, startedAt: at(0, 7), status: 'ok' }, { ...run, id: 4, startedAt: at(-1, 7), status: 'ok', durationMs: 58_000, messageId: 6 },
      { ...run, id: 3, startedAt: at(-2, 7), status: 'error', reason: 'the 5-hour quota was reached', durationMs: 5000, messageId: null },
      { ...run, id: 2, startedAt: at(-3, 7), status: 'ok', messageId: 4 }, { ...run, id: 1, startedAt: at(-4, 7), status: 'ok', messageId: 3 },
    ],
  },
  { ...base, id: 2, name: 'Backlog triage', root: '/omac-demo/shop', promptFile: 'backlog-triage.md', prompt: '', cron: '30 7 * * 1', nextAt: at(5, 7) },
  {
    ...base, id: 12, name: 'Repeated requests', root: '/omac-demo/shop', promptFile: 'rhythm-watch.md', prompt: '', model: 'haiku', handler: 'rhythm', cron: '30 20 * * 0', nextAt: at(4, 20),
    runs: [
      { ...run, id: 13, startedAt: at(-3, 20), status: 'ok', durationMs: 21_000, messageId: null, said: [{ key: 'routine.said.read', params: { n: '84' } }, { key: 'routine.said.found', params: { n: '3' } }, { key: 'routine.said.offered', params: { n: '2' } }, { key: 'routine.said.known_one', params: {} }] },
      { ...run, id: 12, startedAt: at(-10, 20), status: 'ok', durationMs: 18_000, messageId: null, said: [{ key: 'routine.said.read', params: { n: '61' } }, { key: 'routine.said.none', params: {} }] },
    ],
  },
  { ...base, id: 3, name: 'Weekly audit', root: '/omac-demo/shop', prompt: 'Audit the week.', model: 'sonnet', cron: '0 9 * * 2,4', active: false, nextAt: null, runs: [{ ...run, id: 6, startedAt: at(-6, 9), status: 'ok' }] },
  { ...base, id: 4, name: 'Black Friday – final report', root: '/omac-demo/blog', prompt: 'Sales and tracking of Black Friday.', cron: dateCron(1, 9), nextAt: at(1, 9) },
  { ...base, id: 5, name: 'Black Friday – three days', root: '/omac-demo/blog', prompt: 'The three days in figures.', cron: dateCron(-1, 9), nextAt: at(364, 9), runs: [{ ...run, id: 7, startedAt: at(-1, 9), status: 'ok' }] },
  { ...base, id: 6, name: 'Morning point', root: '/omac-demo/agency', prompt: "The day's proposals.", cron: '0 8 * * 1-5', nextAt: at(1, 8), runs: [{ ...run, id: 8, startedAt: at(0, 8), status: 'error', reason: 'the agent ended without a result (code 1)', durationMs: 4000, messageId: 9 }] },
  { ...base, id: 7, name: 'Weekly plan', root: '/omac-demo/agency', prompt: 'Asana, calendar, mails: what falls this week.', cron: '30 8 * * 1', nextAt: at(5, 8), runs: [{ ...run, id: 9, startedAt: DEMO_AT - 60, status: 'running', durationMs: null, messageId: null }] },
  {
    ...base, id: 9, name: 'Budget digest', root: '/omac-demo/agency', prompt: "Read the budget's JSON and tell me what moved since yesterday.", script: 'node dev/budget-tools/summary.mjs', cron: '0 8 * * 1-5', nextAt: at(1, 8),
    runs: [
      { ...run, id: 11, startedAt: at(0, 8), status: 'error', reason: "The routine's script failed (code 3): no passphrase in dev/budget/.env", durationMs: 800, inputTokens: null, outputTokens: null, costUsd: null, messageId: 12 },
      { ...run, id: 10, startedAt: at(-1, 8), status: 'ok', messageId: 10 },
    ],
  },
  { ...base, id: 8, name: 'Old checks', root: '/somewhere/else', prompt: 'Every quarter hour.', cron: '*/15 * * * *', nextAt: DEMO_AT + 600 },
];

const credential = (name: string, type: 'google' | 'slack' | 'asana', status: 'ok' | 'error' = 'ok') => ({ id: 1, name, type, root: '', account: `${name}@agency.example`, status, lastError: '', createdAt: DEMO_AT, lastUsedAt: DEMO_AT, lastTestedAt: DEMO_AT, usedBy: [] });
const card = (name: string, type: 'google' | 'slack' | 'asana', error = '') => ({ name, credentialType: type, credential: credential(type === 'google' ? 'Agency Google' : type === 'slack' ? 'Agency Slack' : 'Agency Asana', type, error ? 'error' : 'ok') as never, filters: {}, cursor: '1', readAt: DEMO_AT - 300, readUntil: DEMO_AT - 300, count: 2, error, waiting: 0 });
export const demoSources: SourceProject[] = [{
  root: '/omac-demo/agency',
  sources: [card('gmail', 'google'), card('calendar', 'google'), card('asana', 'asana'), card('slack', 'slack')],
  webhooks: [{ id: 1, root: '/omac-demo/agency', name: 'n8n-leads', source: 'webhook:n8n-leads', createdAt: DEMO_AT, lastAt: DEMO_AT - 900, count: 1, waiting: 1 }],
}];
const items = [
  { id: 41, source: 'gmail', subject: 'Devis refonte : validation ?', from: 'claire@client.example' },
  { id: 42, source: 'slack', subject: '#clients: livraison vendredi', from: 'Ana' },
  { id: 43, source: 'calendar', subject: 'Point mensuel Acme', from: 'paul@acme.example' },
];
const greenPass: ChainPass = {
  at: DEMO_AT - 240, runId: 31,
  sources: [{ name: 'gmail', ok: true, error: '', count: 2, waiting: 2 }, { name: 'calendar', ok: true, error: '', count: 1, waiting: 1 }, { name: 'asana', ok: true, error: '', count: 0, waiting: 0 }, { name: 'slack', ok: true, error: '', count: 1, waiting: 1 }],
  agent: { ok: true, error: '', items: [...items, { id: 44, source: 'gmail', subject: 'Newsletter', from: 'news@tool.example' }], ran: true, model: 'haiku', answer: '{"items":[{"source":"gmail","id":"18c2…","verdict":"decide","confidence":0.9,"summary":"Claire attend la validation du devis."}]}', inputTokens: 2140, outputTokens: 310, costUsd: 0.004 },
  output: { ok: true, error: '', handler: 'triage', ran: true, count: 4, messageId: null },
};
const redPass: ChainPass = {
  at: DEMO_AT - 600, runId: null,
  sources: [{ name: 'slack', ok: false, error: 'Slack: the credential was refused (invalid_auth): test or reconnect it in Settings › Credentials', count: 0, waiting: 0 }],
  agent: { ok: true, error: '', items: [], ran: false, model: 'haiku', answer: '', inputTokens: null, outputTokens: null, costUsd: null },
  output: { ok: true, error: '', handler: '', ran: false, count: 0, messageId: null },
};
const scopePass: ChainPass = {
  ...greenPass, at: DEMO_AT - 120,
  sources: [{ name: 'gmail', ok: true, error: '', count: 1, waiting: 1 }, { name: 'slack', ok: false, error: 'Slack: mentions in channels are not read: add the search:read scope to the Slack token, then reconnect it in Settings › Credentials', count: 2, waiting: 2 }],
};
const quietPass: ChainPass = { ...greenPass, at: DEMO_AT - 60, runId: null, sources: greenPass.sources.map((one) => ({ ...one, count: 0, waiting: 0 })), agent: { ...greenPass.agent, items: [], ran: false, answer: '', inputTokens: null, outputTokens: null, costUsd: null }, output: { ...greenPass.output, ran: false, count: 0 } };
const chainBase = { ...base, root: '/omac-demo/agency', prompt: '', chain: true, tools: false, model: 'haiku' };
const chains: Routine[] = [
  { ...chainBase, id: 20, name: 'Tri entrant', promptFile: 'triage-chain.md', handler: 'triage', sources: [], cron: '*/10 7-19 * * 1-5', nextAt: DEMO_AT + 600, lastPass: greenPass, runs: [{ ...run, id: 31, startedAt: DEMO_AT - 240, status: 'ok', durationMs: 9000, inputTokens: 2140, outputTokens: 310, costUsd: 0.004, messageId: null }] },
  { ...chainBase, id: 21, name: 'Veille Slack', promptFile: 'slack-watch.md', handler: '', sources: [{ name: 'slack' }], cron: '0 9 * * 1-5', nextAt: at(1, 9), lastPass: redPass, runs: [] },
  { ...chainBase, id: 22, name: 'Tri entrant (calme)', promptFile: 'triage-chain.md', handler: 'triage', sources: [], cron: '0 */2 * * 0,6', nextAt: at(1, 8), lastPass: quietPass, runs: [] },
  { ...chainBase, id: 24, name: 'Tri entrant (sans search:read)', promptFile: 'triage-chain.md', handler: 'triage', sources: [{ name: 'gmail' }, { name: 'slack' }], cron: '*/10 7-19 * * 1-5', nextAt: DEMO_AT + 600, lastPass: scopePass, runs: [] },
  { ...chainBase, id: 23, name: 'Leads n8n', promptFile: '', prompt: 'Qualify each lead and propose an Asana task for the good ones.', handler: 'proposals', sources: [{ name: 'webhook:n8n-leads' }], model: 'sonnet', cron: '*/30 * * * *', nextAt: DEMO_AT + 1200, lastPass: null, runs: [] },
];

const PROMPTS = {
  'rhythm-watch.md': "Find the requests this project's user makes again and again, so that omac can offer to make each one a routine or a skill.\n\nBelow are the user's own messages to the project's companion over the last weeks, each with its id, its day and its time.\n\nGroup the messages that ask for the same thing, whatever their wording and their hour: the same request, not merely the same topic.",
  'triage-chain.md': 'Sort what came in since the last pass: what waits for a decision, what can be prepared, what is only to read.',
};

export const routinesDemos: Demo[] = [
  {
    id: 'routine-file-prompt', title: 'Routine with a prompt file', note: 'A routine whose prompt is one of omac’s files (#2062): its text shows under the file’s name, to read only, in its detail as in its form. A run that leaves no message says in one line what it read and found.',
    render: () => (
      <PromptTexts.Provider value={PROMPTS}>
        <div style={{ display: 'grid', gap: 'var(--space-24)' }}>
          <RoutineDetail routine={routines.find((one) => one.id === 12)!} files={[]} now={DEMO_AT} handlers={handlers} onEdit={() => {}} />
          <div style={{ maxWidth: 640 }}><RoutineForm draft={draftOf(routines.find((one) => one.id === 12)!)} projects={projects} files={['rhythm-watch.md']} secrets={noSecrets} onChange={() => {}} onSave={() => {}} onCancel={() => {}} /></div>
        </div>
      </PromptTexts.Provider>
    ),
  },
  {
    id: 'routines', title: 'Routines', note: "Settings › Routines: one line per routine under its project (in the Projects view's order, those of no known project last): a switch to pause it, its name and the first line of its prompt (a metier's routine tagged), when it runs in words, its next run, its last result as a dot and a word. A click opens the detail under it (the last 5 runs, each opening its message; the prompt; Run now, Edit, Delete); Edit opens the form in its place, the cadence picked in words, the cron under Advanced. A routine to run once whose date has passed folds under « Past ».",
    render: () => <RoutinesView routines={[...routines, ...chains]} projects={projects} files={['morning-digest.md', 'backlog-triage.md', 'triage-chain.md', 'slack-watch.md']} sources={demoSources} secrets={noSecrets} handlers={handlers} now={DEMO_AT} />,
  },
  {
    id: 'routine-form', title: 'Routine form', note: 'Editing a routine that is not a chain: name, project, cadence, instructions, model, and the script omac runs before the agent (#1721), its output given to the agent, which never runs it. A failed script reads as one sentence in the history. A chain has no script field.',
    render: () => <div style={{ maxWidth: 640 }}><RoutineForm draft={draftOf(routines.find((one) => one.id === 9)!)} projects={projects} files={['morning-digest.md']} secrets={noSecrets} onChange={() => {}} onSave={() => {}} onCancel={() => {}} /></div>,
  },
  {
    id: 'routine-chains', title: 'Routine chains', note: 'A chain (#1582): its sources with their marks → its agent with its model → its output, each card with the state of its last pass (green, red with its error, not reached when nothing was new), a click opening its settings in a side panel. Stacked on a phone.',
    render: () => (
      <div style={{ display: 'grid', gap: 'var(--space-16)' }}>
        {chains.map((chain) => <ChainFlow key={chain.id} shape={chain} routine={chain} project={demoSources[0]} now={DEMO_AT} onOpen={() => {}} />)}
      </div>
    ),
  },
  {
    id: 'routine-chain-trace', title: 'Routine chain trace', note: 'Test the chain: what each card received and gave on the last pass, in the side panel.',
    render: () => <div style={{ maxWidth: 460 }}><ChainTrace routine={chains[0]} now={DEMO_AT} /></div>,
  },
  {
    id: 'routine-chain-panels', title: 'Routine chain settings', note: "A card's settings in the side panel: the sources (each with its credential's state, the project's webhooks), the agent (model, prompt, the reading tools off by default), the output.",
    render: () => {
      const footer = <><Button tone="ghost">Cancel</Button><Button tone="primary">Save</Button></>;
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 'var(--space-16)', alignItems: 'start' }}>
          <ChainSheet inline title="Sources" onClose={() => {}} footer={footer}><SourcesEditor sources={[{ name: 'gmail' }, { name: 'slack' }]} project={demoSources[0]} onChange={() => {}} /></ChainSheet>
          <ChainSheet inline title="Agent" onClose={() => {}} footer={footer}><AgentEditor shape={chains[0]} files={['triage-chain.md', 'slack-watch.md']} onChange={() => {}} /></ChainSheet>
          <ChainSheet inline title="Output" onClose={() => {}} footer={footer}><OutputEditor handler="triage" onChange={() => {}} /></ChainSheet>
        </div>
      );
    },
  },
  {
    id: 'routine-templates', title: 'New routine', note: 'A new routine starts from a model: the triage, a Slack watch, an empty chain, or an agent alone.',
    render: () => <TemplatePicker onPick={() => {}} onCancel={() => {}} />,
  },
];
