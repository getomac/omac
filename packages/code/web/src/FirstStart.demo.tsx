import { useState } from 'react';
import type { Demo } from '@omac/cockpit/web/ds/demos.ts';
import { language, t } from '@omac/cockpit/web/i18n.ts';
import type { ClientsCard } from './FirstStartClients.tsx';
import type { GithubCard, GithubRepo } from './FirstStartGithub.tsx';
import { PHONE_STATES, phoneState } from './PhoneLink.demo.tsx';
import type { ClaudeGoogle } from './FirstStartGoogle.tsx';
import { screenOf, type Known } from './firstStartGoogle.ts';
import { pathOf, type PathStep, type Use } from './firstStartPath.ts';
import type { HandedTask, IssuePick, TaskCard } from './FirstStartTask.tsx';
import type { ToolCards } from './FirstStartTools.tsx';
import type { TriageProgress } from './FirstStartTriage.tsx';
import { FirstStartView, type AccountCard, type ClaudeCard, type FirstStartHandlers, type FirstStartProps, type Said } from './FirstStartView.tsx';

const none = () => undefined;
const on: FirstStartHandlers = {
  name: none, lang: none, claude: none, relaunch: none, claudeCode: none, meet: none, google: none, cancel: none, without: none, token: none, use: none, handed: none, back: none,
  saveToken: async () => '', send: async () => true, next: none, leave: none,
  named: none, rows: none, label: none, add: none, confirm: none, none, check: none, skipDrafts: none, retryTriage: none, accounts: none, onward: none, home: none, look: none,
  github: none, githubCancel: none, githubCopy: none, githubInstalled: none, choose: none, readRepos: none, addRepos: none, sign: async () => true, signLater: none,
  handIssue: none, handWritten: none, prepare: none, byHand: none, write: none, writeIn: none, taskAgain: none, readIssues: none, clonesAgain: none, toCode: none, openTool: none, checkTools: none, claudePage: none, claudeCheck: none, ownGoogle: none,
  phone: { start: none, stop: none, address: none, copy: none, stuck: none, test: none, end: none },
};
const google: AccountCard = { state: 'ok', account: 'camille@exemple.fr', error: '' };
const todo: AccountCard = { state: 'todo', account: '', error: '' };
const claudeOk: ClaudeCard = { state: 'ok', url: '', prompt: false, sent: false, cause: '', account: '', missing: false };
const noGithub: GithubCard = { state: 'todo', account: '', missing: false, install: 'sudo apt install gh', identity: null, login: null, choosing: false, list: null, repos: [] };
const githubOk: GithubCard = { ...noGithub, state: 'ok', account: 'camille-dev' };
const ago = (hours: number) => Math.floor(Date.now() / 1000) - hours * 3600;
const repos: GithubRepo[] = [
  { repo: 'camille-dev/acme-shop', about: 'Online store', pushed: ago(2) }, { repo: 'camille-dev/acme-mobile', about: 'iOS and Android app', pushed: ago(26) },
  { repo: 'initech/acme-docs', about: 'Public documentation', pushed: ago(150) }, { repo: 'camille-dev/internal-tools', about: 'Scripts and automations', pushed: ago(500) },
];
const manyRepos = [...repos, ...Array.from({ length: 14 }, (_, at): GithubRepo => ({ repo: `initech/service-${at + 1}`, about: at % 3 ? 'A service of the back office' : '', pushed: ago(600 + at * 40) }))];
const NAMED = 'Maison Solène, Atelier Brume, Vertige Escalade, Cabinet Kermadec';
const ask: ClientsCard = { state: 'ask', said: '', google: 'ok', labels: [], counts: {}, rows: [] };
const proposed: ClientsCard = {
  state: 'edit', said: NAMED, google: 'ok', labels: ['Clients/Atelier Brume', 'Clients/Maison Solène', 'Interne', 'Newsletters', 'Vertige'],
  counts: { 'Clients/Maison Solène': { count: 14, more: false }, 'Clients/Atelier Brume': { count: 9, more: false }, Vertige: { count: 6, more: false } },
  rows: [
    { id: 1, name: 'Maison Solène', label: 'Clients/Maison Solène' }, { id: 2, name: 'Atelier Brume', label: 'Clients/Atelier Brume' },
    { id: 3, name: 'Vertige Escalade', label: 'Vertige' }, { id: 4, name: 'Cabinet Kermadec', label: '' },
  ],
};
const sorting: TriageProgress = {
  phase: 'sorting', cause: '', mails: true, total: 72, sorted: 50, tally: { decide: 3, inform: 14, ignore: 33 }, toPrepare: 3, prepared: 1, unprepared: 2, decisions: 1,
  latest: [
    { id: 1, client: 0, title: 'Maison Solène: go-live date', verdict: 'decide' }, { id: 2, client: null, title: 'Retail Hebdo: newsletter', verdict: 'ignore' },
    { id: 3, client: 1, title: 'Atelier Brume: mockups received', verdict: 'inform' }, { id: 4, client: 2, title: 'Vertige Escalade: quote to confirm', verdict: 'decide' },
    { id: 5, client: null, title: 'Your phone bill', verdict: 'ignore' }, { id: 6, client: null, title: 'Cabinet Kermadec: move Friday’s meeting', verdict: 'decide' },
  ],
};
const daily: ClientsCard = {
  ...proposed, said: '', labels: ['Home/Works', 'School', 'Newsletters'], counts: { School: { count: 11, more: false }, 'Home/Works': { count: 8, more: false } },
  rows: [{ id: 1, name: 'Zoé’s school', label: 'School' }, { id: 2, name: 'Kitchen works', label: 'Home/Works' }, { id: 3, name: 'Trip to Lisbon', label: '' }],
};
const byClaude = (gmail: 'connected' | 'absent' | 'unknown' | null, calendar: 'connected' | 'absent' | 'unknown' = 'absent', opened = false, missed = false): State => {
  const known: Known = { states: gmail && { gmail, calendar }, opened, missed };
  const claudeGoogle: ClaudeGoogle = { screen: screenOf(known), known };
  return { google: todo, claudeGoogle };
};
const tools: ToolCards = { states: { linear: 'absent', jira: 'absent', notion: 'absent' }, open: null, missed: false };
const shop = { root: '/dev/acme-shop', repo: 'acme-shop' };
const mobile = { root: '/dev/acme-mobile', repo: 'acme-mobile' };
const issues: IssuePick[] = [
  { ...shop, number: '128', title: 'The cart loses its items when you go back', why: { text: 'A bug with its steps, in a single file.' } },
  { ...shop, number: '131', title: 'Show the delivery time on the product page', why: { text: 'The data already exists.' } },
  { ...mobile, number: '47', title: 'The keyboard covers the Confirm button', why: { text: 'Reported three times this month.' } },
];
const picks = { roots: [shop.root, mobile.root], off: [], left: 0, by: 'claude' as const, issues };
const first: TaskCard = {
  phase: 'pick', picks, repos: [shop, mobile], task: null, handing: false,
  draft: { root: shop.root, state: 'ask', title: '', body: '', failed: false }, agent: { state: 'preparing', steps: [] },
};
const nothing = { ...picks, by: 'rules' as const, issues: [] };
const write: TaskCard = { ...first, phase: 'write', picks: nothing };
const WISH = 'The cart empties when you go back to the shop from the payment page.';
const handed: HandedTask = { ...shop, number: '128', title: issues[0].title, free: false, state: 'started', error: '', path: '', at: 0 };
const atWork: TaskCard = {
  ...first, phase: 'task', task: handed,
  agent: { state: 'working', steps: [{ text: 'Read the code of the cart', status: 'completed' }, { text: 'Write a test that fails', status: 'in_progress' }, { text: 'Fix it', status: 'pending' }, { text: 'Check it on a phone', status: 'pending' }] },
};
const base: Omit<FirstStartProps, 'path'> = {
  step: 'welcome', uses: ['projects'], dry: false, get lang() { return language(); }, name: 'Camille', making: false, claude: claudeOk,
  google, claudeGoogle: null, slack: todo, asana: todo, github: noGithub, drafts: 'connected', clients: ask, triage: null, tools, task: first, phone: phoneState({ started: false, computer: null }), messages: [], working: false, stalled: false, canSend: true, on,
};
const claudeTodo: ClaudeCard = { ...claudeOk, state: 'todo' };
const claudeRun: ClaudeCard = { ...claudeOk, state: 'run', url: 'https://claude.ai/oauth/authorize?sample', prompt: true };
const done: TriageProgress = { ...sorting, phase: 'done', sorted: 72, tally: { decide: 3, inform: 21, ignore: 48 }, prepared: 3, unprepared: 0, decisions: 3 };
const question: Said[] = [{ id: '2', role: 'user', text: 'Do I need Slack?' }];
const answer: Said[] = [...question, { id: '3', role: 'agent', text: 'No: without Slack I still sort your mail and your calendar. You can add it later, in the Settings.' }];

type State = Partial<FirstStartProps>;
// The screen takes the whole window: in the design system, inside a frame of its own.
const framed = (state: State, height: number) => {
  const props = { ...base, ...state };
  return (
    <div style={{ position: 'relative', height, overflow: 'hidden', transform: 'translateZ(0)', borderRadius: 'var(--radius-card)', boxShadow: 'var(--outline-card)' }}>
      <FirstStartView path={pathOf(props.uses, props.dry)} {...props} />
    </div>
  );
};

const code: Use[] = ['code'];
const all: Use[] = ['code', 'projects', 'daily'];
const at = (step: PathStep, state: State = {}): State => ({ step, ...state });
const cloned = { repo: 'camille-dev/acme-shop', state: 'done' as const, root: '/dev/acme-shop', error: '' };

// The question's answers are ticked for real: the steps beside follow.
function Asking({ uses }: { uses: Use[] }) {
  const [ticked, setTicked] = useState(uses);
  return framed({ step: 'usage', uses: ticked, on: { ...on, use: (use) => setTicked(ticked.includes(use) ? ticked.filter((one) => one !== use) : [...ticked, use]) } }, 852);
}

const STATES: [string, string, string, State, number?][] = [
  ['welcome', 'Welcome', 'before anyone speaks: the logo at the size of the page, the language omac speaks, a first name and Claude to connect.', { claude: claudeTodo }],
  ['claude', 'Claude’s code', 'Claude’s page opened in a tab: the code it gives pasted here.', { claude: claudeRun }],
  ['claude-refused', 'Claude refuses the code', 'why, the same page to copy it from again, or a new code.', { claude: { ...claudeRun, cause: 'code' } }],
  ['claude-ko', 'Claude ran out of time', 'its real cause, and a fresh try.', { claude: { ...claudeOk, state: 'ko', cause: 'timeout' } }],
  ['claude-ko-open', 'Claude’s page did not open', 'what to check, a fresh try, and where to ask for help.', { claude: { ...claudeOk, state: 'ko', cause: 'open' } }],
  ['claude-ok', 'Claude connected', 'on to the question.', {}],
  ['code', 'the code', 'GitHub to connect, a step of its own.', at('code', { uses: code })],
  ['github-code', 'GitHub’s code', 'the one-time code to copy and GitHub’s page; the screen follows the sign-in.', at('code', { uses: code, github: { ...noGithub, state: 'run', login: { state: 'running', code: '7F3K-92QD', url: 'https://github.com/login/device', output: '' } } })],
  ['github-ko', 'GitHub refused', 'the sign-in did not complete: a fresh try, or without it.', at('code', { uses: code, github: { ...noGithub, state: 'ko' } })],
  ['github-missing', 'GitHub’s tool missing', 'gh is not on this computer: the command to install it.', at('code', { uses: code, github: { ...noGithub, missing: true } })],
  ['github-identity', 'who signs the commits', 'git knows no one on this machine: the account’s name and its private address, to accept or change.', at('code', { uses: code, github: { ...githubOk, choosing: true, identity: { known: false, name: 'Camille Durand', email: '1204518+camille-dev@users.noreply.github.com', nameSet: false, emailSet: false } } })],
  ['github-repos', 'the repositories', 'the latest ones, two already picked; each becomes a project.', at('code', { uses: code, github: { ...githubOk, choosing: true, list: repos } })],
  ['github-many', 'many repositories', 'more than ten: a search.', at('code', { uses: code, github: { ...githubOk, choosing: true, list: manyRepos } }), 1240],
  ['github-cloning', 'repositories being added', 'one added, one under way, one refused with git’s own reason.', at('code', { uses: code, github: { ...githubOk, repos: [cloned, { repo: 'initech/acme-docs', state: 'failed', root: '', error: 'Could not clone initech/acme-docs: ERROR: Repository not found.' }, { repo: 'camille-dev/acme-mobile', state: 'cloning', root: '', error: '' }] } })],
  ['github-ok', 'GitHub connected', 'the account and its repositories, on one line.', at('code', { uses: all, github: { ...githubOk, repos: [cloned, { ...cloned, repo: 'camille-dev/acme-mobile' }] } })],
  ['claude-google', 'Google by Claude', 'no Google application here: Gmail and the calendar by Claude’s own connectors, what they are for and what they cost.', at('google', byClaude('absent'))],
  ['claude-google-checking', 'Google by Claude, checked', 'Claude is asked what it has: about ten seconds.', at('google', byClaude(null))],
  ['claude-google-waiting', 'Google by Claude, on its page', 'what to do there; the screen looks by itself.', at('google', byClaude('absent', 'absent', true))],
  ['claude-google-mails', 'Google by Claude, the calendar missing', 'the mails connected: the calendar to go, or the mails alone.', at('google', byClaude('connected', 'absent', true))],
  ['claude-google-agenda', 'Google by Claude, the mails missing', 'the calendar connected: the mails to go, or the calendar alone.', at('google', byClaude('absent', 'connected', true))],
  ['claude-google-none', 'Google by Claude, nothing found', 'done, she says, and Claude sees neither: the account to check.', at('google', byClaude('absent', 'absent', true, true))],
  ['claude-google-unknown', 'Google by Claude, not checked', 'Claude did not answer: never shown connected.', at('google', byClaude('unknown', 'unknown'))],
  ['claude-google-ok', 'Google by Claude, connected', 'both on Claude’s word, and on.', at('google', { uses: all, ...byClaude('connected', 'connected') })],
  ['tools-claude-google', 'the tools, code alone, Google by Claude', 'the same two rows among her tools.', at('tools', { uses: code, ...byClaude('absent') })],
  ['tools-claude-google-waiting', 'the tools, Google by Claude, on its page', 'its own main action while it is open.', at('tools', { uses: code, ...byClaude('absent', 'absent', true) }), 1100],
  ['google', 'Google', 'her own application: mail and calendar, read only.', at('google', { google: todo })],
  ['google-run', 'Google under way', 'its sign-in in a tab of its own.', at('google', { uses: all, google: { ...todo, state: 'run' } })],
  ['google-ko', 'Google refused', 'try again, or go on without it.', at('google', { google: { ...todo, state: 'ko' } })],
  ['google-partial', 'Google without one access', 'which one is missing, try again, or the mail alone.', at('google', { google: { state: 'ko', account: '', partial: 'calendar', get error() { return t('first.google.partial_calendar'); } } })],
  ['drafts', 'Claude’s access to the drafts', 'Google connected, Claude’s own access to Gmail missing: why, how, and the way on without it.', at('google', { drafts: 'absent' })],
  ['tools', 'the tools', 'Slack’s key asked in its own field, Asana connected.', at('tools', { slack: { ...todo, state: 'run' }, asana: { ...google, account: 'Camille' } })],
  ['tools-code', 'the tools, code alone', 'Google has no step of its own: it is one of the tools.', at('tools', { uses: code, google: todo })],
  ['tools-checking', 'the tools being checked', 'Claude is asked which connectors it has: about ten seconds, and nothing waits for it.', at('tools', { uses: code, google: todo, tools: { ...tools, states: { linear: 'checking', jira: 'checking', notion: 'checking' } } })],
  ['tools-connector', 'a tool Claude reaches', 'Linear connected, Jira to allow on Claude’s page, checked and not there yet.', at('tools', { uses: code, google: todo, tools: { states: { ...tools.states, linear: 'connected' }, open: 'jira', missed: true } })],
  ['tools-unknown', 'a tool that cannot be checked', 'Claude did not say: never shown connected.', at('tools', { tools: { ...tools, states: { linear: 'unknown', jira: 'unknown', notion: 'unknown' } } })],
  ['tools-all', 'the tools, code and projects', 'Slack, Linear, Jira and Asana.', at('tools', { uses: all, tools: { ...tools, states: { ...tools.states, jira: 'connected' } } })],
  ['tools-without', 'the tools, Google left for later', 'said once; nothing to sort, two steps fewer.', at('tools', { google: { ...todo, state: 'skip' }, dry: true })],
  ['clients', 'what to follow, clients', 'named in a field of its own.', at('clients')],
  ['clients-daily', 'what to follow, everyday life', 'the same, in other words.', at('clients', { uses: ['daily'] })],
  ['clients-labels', 'the labels', 'the one proposed for each, to correct; nothing is kept before it is confirmed.', at('clients', { clients: proposed })],
  ['clients-labels-daily', 'the labels, everyday life', 'topics rather than clients.', at('clients', { uses: ['daily'], clients: daily })],
  ['clients-without', 'the names without Google', 'no label to choose: the names alone.', at('clients', { clients: { ...proposed, google: 'absent', labels: [], rows: proposed.rows.map((row) => ({ ...row, label: '' })) }, google: { ...todo, state: 'skip' } })],
  ['clients-unread', 'the labels not read', 'Gmail did not answer: again, or the names alone.', at('clients', { clients: { ...proposed, google: 'failed', labels: [], rows: proposed.rows.map((row) => ({ ...row, label: '' })) } })],
  ['triage', 'the first sort under way', 'the figures the Core counts: a batch of 50 sorted, the answers prepared one by one.', at('triage', { triage: sorting })],
  ['triage-held', 'the first sort paused', 'Claude’s usage limit: it goes on by itself.', at('triage', { triage: { ...sorting, phase: 'held' } })],
  ['triage-done', 'the first sort done', 'every message sorted.', at('triage', { triage: done })],
  ['triage-drafts', 'the first sort done, drafts missing', 'Claude’s access to the drafts said again.', at('triage', { drafts: 'absent', triage: done })],
  ['triage-calm', 'nothing to decide', 'sorted, and nothing waits.', at('triage', { triage: { ...done, total: 40, sorted: 40, tally: { decide: 0, inform: 9, ignore: 31 }, decisions: 0, toPrepare: 0, prepared: 0, latest: [] } })],
  ['triage-look', 'to look at, no answer prepared', 'messages to decide on, none with a card.', at('triage', { triage: { ...done, decisions: 0 } })],
  ['triage-empty', 'an empty mailbox', 'nothing new in three days.', at('triage', { triage: { ...sorting, phase: 'empty', total: 0, sorted: 0, latest: [], toPrepare: 0, unprepared: 0, decisions: 0 } })],
  ['triage-stopped', 'the first sort stopped', 'Claude stopped answering: what is sorted is kept, and it resumes.', at('triage', { triage: { ...sorting, phase: 'failed', cause: 'stopped', sorted: 33 } })],
  ['triage-ko', 'the first sort refused', 'Google refused the access: why, and what to do.', at('triage', { triage: { ...sorting, phase: 'failed', cause: 'refused' } })],
  ['triage-claude-ko', 'the first sort, Claude’s access gone', 'Claude reads no mail any more: why, and the way to give it back.', at('triage', { claudeGoogle: byClaude('absent').claudeGoogle, triage: { ...sorting, phase: 'failed', cause: 'claude_refused', total: 0, sorted: 0 } })],
  ['task', 'the first task', 'three open issues, the reason of each, and nothing leaves before the click.', at('task', { uses: code })],
  ['task-all', 'the first task, code and projects', 'right after the code; her mail and the rest come next.', at('task', { uses: all })],
  ['task-rules', 'the first task without Claude', 'it did not answer in time: the first three by omac’s rules, each with a fact.', at('task', { uses: code, task: { ...first, picks: { ...picks, by: 'rules', issues: [{ ...issues[0], why: { label: 'bug' } }, { ...issues[1], why: { opened: ago(150) } }, { ...issues[2], why: { opened: ago(500) } }] } } })],
  ['task-reading', 'the issues being read', 'the wait said, and Later always there.', at('task', { uses: code, task: { ...first, phase: 'reading', picks: null } })],
  ['task-write', 'no open issue', 'she says what she wants to change.', at('task', { uses: code, task: write })],
  ['task-none-fit', 'no issue ready', 'open ones, all taken, blocked or empty: said, never « no issue ».', at('task', { uses: code, task: { ...write, picks: { ...nothing, left: 4 } } })],
  ['task-preparing', 'the issue being written', 'her words kept while Claude writes.', at('task', { uses: code, task: { ...write, draft: { ...write.draft, state: 'look', body: WISH } } })],
  ['task-draft-ko', 'the issue not written', 'her words kept: again, or by hand.', at('task', { uses: code, task: { ...write, draft: { ...write.draft, body: WISH, failed: true } } })],
  ['task-reread', 'the issue to read again', 'its title and its text to correct; it is created with the click alone.', at('task', { uses: code, task: { ...write, draft: { root: shop.root, state: 'read', title: 'Keep the cart when going back to the shop', body: `## Context\n\n${WISH}\n\n## Expected behavior\n\nThe cart keeps its items.`, failed: false } } })],
  ['task-off', 'repositories without issues', 'a session starts straight from her words.', at('task', { uses: code, task: { ...write, picks: { ...nothing, off: [shop.root, mobile.root] } } })],
  ['task-none', 'no repository', 'back to her code, or later.', at('task', { uses: code, task: { ...first, phase: 'none', picks: null, repos: [] } })],
  ['task-cloning', 'the repositories on their way', 'it goes on by itself once they are there.', at('task', { uses: code, task: { ...first, phase: 'cloning', picks: null } })],
  ['task-clones', 'the repositories not cloned', 'git’s own reason, and a way out.', at('task', { uses: code, github: { ...githubOk, repos: [{ repo: 'initech/acme-docs', state: 'failed', root: '', error: 'Could not clone initech/acme-docs: ERROR: Repository not found.' }] }, task: { ...first, phase: 'clones', picks: null, repos: [] } })],
  ['task-unread', 'GitHub silent', 'again, or later.', at('task', { uses: code, task: { ...first, phase: 'unread', picks: null } })],
  ['task-starting', 'the task leaves', 'the agent gets its own copy; she may go on.', at('task', { uses: code, task: { ...atWork, task: { ...handed, state: 'starting' }, agent: first.agent } })],
  ['task-work', 'the agent at work', 'its own steps, as it writes them.', at('task', { uses: code, task: atWork })],
  ['task-waits', 'the agent waits', 'it needs her: where to answer it.', at('task', { uses: code, task: { ...atWork, agent: { ...atWork.agent, state: 'waits' } } })],
  ['task-ready', 'the proposal ready', 'where to review it.', at('task', { uses: code, task: { ...atWork, agent: { state: 'ready', steps: atWork.agent.steps.map((step) => ({ ...step, status: 'completed' as const })) } } })],
  ['task-gone', 'the task over', 'merged or removed since she left the first steps.', at('task', { uses: code, task: { ...atWork, agent: { state: 'gone', steps: [] } } })],
  ['task-failed', 'the task did not start', 'why, the same one again without a second issue, or another.', at('task', { uses: code, task: { ...atWork, task: { ...handed, state: 'failed', error: '#128 not started: no space left on this computer' } } })],
  ['task-unknown', 'a launch cut short', 'omac stopped meanwhile: said, and never launched again by itself.', at('task', { uses: code, task: { ...atWork, task: { ...handed, state: 'unknown' } } })],
  ['answer', 'the assistant answers', 'at the foot of any step: the question and its answer.', at('tools', { messages: answer })],
  ['typing', 'the assistant at work', 'the question is asked, the answer on its way.', at('tools', { messages: question, working: true })],
  ['stalled', 'the assistant silent', 'said, with a way to start it again; the steps go on without it.', at('phone', { stalled: true })],
  ...PHONE_STATES.map(([id, title, text, state]): [string, string, string, State] => [`phone-${id}`, `the phone, ${title}`, text, at('phone', { uses: id === 'offer' ? code : ['projects'], phone: phoneState(state) })]),
];

const note = 'The guided first start of a fresh install (#1887, #2100, docs/mockups/premier-demarrage-usage.html): ';
const demo = (id: string, title: string, text: string, render: Demo['render']): Demo => ({ id: `first-start-${id}`, title: `First start · ${title}`, note: `${note}${text}`, render });

export const firstStartDemos: Demo[] = [
  demo('usage', 'the question', 'several answers at once, and the steps beside follow.', () => <Asking uses={[]} />),
  demo('usage-code', 'the question, code ticked', 'the steps of the code.', () => <Asking uses={code} />),
  ...STATES.map(([id, title, text, state, height = 852]) => demo(id, title, text, () => framed(state, height))),
];
