import { DEMO_AT } from './ds/sample.ts';
import type { Demo } from './ds/demos.ts';
import { CredentialsView, type ClaudeAccess, type Credential, type CredentialHandlers, type CredentialProject, type SlackBotState, type TelegramBotState } from './Credentials.tsx';

const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 600));
const handlers: CredentialHandlers = {
  addToken: () => later({ ok: true }),
  replaceToken: () => later({ ok: true }),
  test: () => later({ ok: true }),
  remove: async () => {},
  googleClient: () => later({ ok: true }),
  googleStart: () => later({ ok: false, output: 'demo' }),
  googleFinish: () => later({ ok: true }),
  claudeCheck: () => later({ gmail: 'connected', calendar: 'absent' }),
};
const projects: CredentialProject[] = [{ path: '/omac-demo/agency', label: 'agency' }, { path: '/omac-demo/shop', label: 'shop' }];
const HOUR = 3600;
const base = { root: '', lastError: '', createdAt: DEMO_AT - 40 * 24 * HOUR, lastTestedAt: DEMO_AT - 2 * HOUR, usedBy: [] };
const credentials: Credential[] = [
  { ...base, id: 1, name: 'Agency Google', type: 'google', root: '/omac-demo/agency', account: 'team@agency.example', status: 'ok', lastUsedAt: DEMO_AT - 0.4 * HOUR, usedBy: [{ id: 27, name: 'Incoming triage' }] },
  { ...base, id: 2, name: 'Agency Slack', type: 'slack', root: '/omac-demo/agency', account: 'Agency · omac', status: 'expired', lastError: 'Slack: token_revoked', lastUsedAt: DEMO_AT - 26 * HOUR },
  { ...base, id: 3, name: 'Asana', type: 'asana', account: 'Sam Doe · sam@agency.example', status: 'error', lastError: 'Asana: Rate limit exceeded, retry in 60 s', lastUsedAt: null },
  { ...base, id: 4, name: 'Shop Slack', type: 'slack', root: '/omac-demo/shop', account: '', status: 'untested', lastUsedAt: null, lastTestedAt: null },
];
const bots: Credential[] = [
  { ...base, id: 5, name: 'Agence', type: 'slack-bot', root: '/omac-demo/agency', account: 'Agency · agence', status: 'ok', lastUsedAt: null },
  { ...base, id: 6, name: 'Shop', type: 'slack-bot', root: '/omac-demo/shop', account: 'Agency · shop', status: 'error', lastError: 'Slack (Socket Mode): invalid_auth', lastUsedAt: null },
];
const botStates: SlackBotState[] = [
  { id: 5, root: '/omac-demo/agency', name: 'Agence', account: 'Agency · agence', connected: true, error: '' },
  { id: 6, root: '/omac-demo/shop', name: 'Shop', account: 'Agency · shop', connected: false, error: 'Slack (Socket Mode): invalid_auth' },
];
const telegram: Credential[] = [
  { ...base, id: 7, name: 'Assistant', type: 'telegram-bot', root: '/omac-demo/agency', account: '@assistant_perso_bot', status: 'ok', lastUsedAt: null },
  { ...base, id: 8, name: 'Shop', type: 'telegram-bot', root: '/omac-demo/shop', account: '@shop_omac_bot', status: 'ok', lastUsedAt: null },
  { ...base, id: 9, name: 'Old bot', type: 'telegram-bot', root: '/omac-demo/shop', account: '', status: 'expired', lastError: 'Telegram: Unauthorized', lastUsedAt: null },
  { ...base, id: 10, name: 'Spare', type: 'telegram-bot', root: '/omac-demo/agency', account: '@spare_omac_bot', status: 'ok', lastUsedAt: null },
];
const telegramStates: TelegramBotState[] = [
  { id: 7, root: '/omac-demo/agency', name: 'Assistant', account: '@assistant_perso_bot', connected: true, error: '', username: 'assistant_perso_bot', user: 'Sam Doe (@samdoe)', pairing: '' },
  { id: 8, root: '/omac-demo/shop', name: 'Shop', account: '@shop_omac_bot', connected: true, error: '', username: 'shop_omac_bot', user: '', pairing: 'K7QM4TZP' },
  { id: 9, root: '/omac-demo/shop', name: 'Old bot', account: '', connected: false, error: 'Telegram: Unauthorized', username: '', user: '', pairing: '' },
  { id: 10, root: '/omac-demo/agency', name: 'Spare', account: '@spare_omac_bot', connected: false, error: '', username: 'spare_omac_bot', user: '', pairing: '' },
];
const claude: ClaudeAccess[] = [
  { root: '/omac-demo/agency', gmail: 'connected', calendar: 'connected', account: 'team@agency.example' }, { root: '/omac-demo/shop', gmail: 'connected', calendar: '', account: 'shop@agency.example' },
  { root: '/omac-demo/lost', gmail: 'claude_refused', calendar: 'claude_refused', account: 'sam@initech.example' }, { root: '/omac-demo/new', gmail: '', calendar: '', account: '' },
];
const google = { client: true, redirect: 'http://127.0.0.1:8787/api/credentials/google/callback' };

export const credentialsDemos: Demo[] = [
  {
    id: 'credentials', title: 'Credentials', note: "Settings › Credentials: one line per credential: its service's mark, its name and account, its project (or « common »), its state (Active, Error, Expired, Never tested), its last use, and Test, Reconnect, Delete. An error or an expiry shows the service's exact message under the line with the way out; Reconnect turns primary.",
    render: () => <CredentialsView credentials={credentials} projects={projects} google={google} handlers={handlers} now={DEMO_AT} />,
  },
  {
    id: 'credentials-empty', title: 'Credentials, none yet', note: 'No credential: the marks of the services it can hold and one call to add the first.',
    render: () => <CredentialsView credentials={[]} projects={projects} google={google} handlers={handlers} now={DEMO_AT} />,
  },
  {
    id: 'credentials-claude', title: 'Gmail and the calendar by Claude', note: "Without a Google account in the vault, a project's mail and calendar are read by Claude's own connectors (#2130): both connected, one missing, the access gone, none yet; Check asks Claude again, and its page opens to give the access.",
    render: () => <CredentialsView credentials={[credentials[1]]} projects={projects} google={{ client: false, redirect: '' }} handlers={handlers} now={DEMO_AT} claude={claude} />,
  },
  {
    id: 'credentials-loading', title: 'Credentials, loading', note: 'While the list loads: the skeleton of its lines.',
    render: () => <CredentialsView credentials={[]} projects={projects} google={google} handlers={handlers} loading now={DEMO_AT} />,
  },
  {
    id: 'credentials-pick', title: 'Add a credential: the service', note: 'Adding one starts with the service, a card with its marks each.',
    render: () => <CredentialsView credentials={credentials.slice(0, 1)} projects={projects} google={google} handlers={handlers} now={DEMO_AT} initialAdding={{ type: null, replace: null }} />,
  },
  {
    id: 'credentials-token', title: 'Add a credential: a token', note: "Slack's or Asana's form: a name, the project, the token with « Where do I find this token? »; saving tests it at once and says OK or the service's exact error.",
    render: () => <CredentialsView credentials={[]} projects={projects} google={google} handlers={handlers} now={DEMO_AT} initialAdding={{ type: 'slack', replace: null }} />,
  },
  {
    id: 'credentials-google', title: 'Add a credential: Google', note: "Google's form: a name, the project, « Sign in with Google ». Without the OAuth client's id and secret on the server, it asks for them first.",
    render: () => <CredentialsView credentials={[]} projects={projects} google={google} handlers={handlers} now={DEMO_AT} initialAdding={{ type: 'google', replace: null }} />,
  },
  {
    id: 'credentials-slack-bots', title: "Companions' Slack bots", note: "A companion's Slack bot (#1588): the Slack mark, the bot's name, its project, Connected when its Socket Mode connection is up, Error with Slack's exact message, Disconnected otherwise.",
    render: () => <CredentialsView credentials={[...credentials.slice(0, 1), ...bots]} slackBots={botStates} projects={projects} google={google} handlers={handlers} now={DEMO_AT} />,
  },
  {
    id: 'credentials-slack-bot-form', title: "Add a companion's Slack bot", note: 'Its form: a name, its project (no « common »: a bot is one companion\'s), the bot token (xoxb-), the app-level token (xapp-) and, optional, the Slack member it answers.',
    render: () => <CredentialsView credentials={[]} projects={projects} google={google} handlers={handlers} now={DEMO_AT} initialAdding={{ type: 'slack-bot', replace: null }} />,
  },
  {
    id: 'credentials-telegram-bots', title: "Companions' Telegram bots", note: "A companion's Telegram bot (#1925): the Telegram mark, the bot's @name, its project; Connected with the user it answers, Waiting for pairing with the code to send it and the link that opens its conversation, Error with Telegram's exact message, Disconnected otherwise.",
    render: () => <CredentialsView credentials={telegram} telegramBots={telegramStates} projects={projects} google={google} handlers={handlers} now={DEMO_AT} />,
  },
  {
    id: 'credentials-telegram-bot-form', title: "Add a companion's Telegram bot", note: "Its form: a name, its project (a bot is one companion's) and the token BotFather gives, with the way to BotFather.",
    render: () => <CredentialsView credentials={[]} projects={projects} google={google} handlers={handlers} now={DEMO_AT} initialAdding={{ type: 'telegram-bot', replace: null }} />,
  },
];
