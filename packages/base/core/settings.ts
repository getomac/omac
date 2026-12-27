// omac — the registry of config.sh's settings the cockpit shows and writes (Settings › OMAC): each key, the kind of
// value it takes (a list of choices, or a kind of SETTING_VALUES) and its default, shown when it is unset. Every key
// config.sh.example documents is either here or in NOT_IN_SETTINGS with the reason (core/settings.test.ts checks it),
// and every key here has its row in packages/cockpit/web/src/settingsCatalog.ts.

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// The paths a diff may not touch for a task to merge on its own when OMAC_AUTOPILOT_HOLD is not set (the loop's gate,
// packages/code/core/loopPass.ts; #1844: the cockpit shows it as the setting's default).
export const AUTOPILOT_HOLD_DEFAULT = '*migrations/* *.sql .env* */.env* *secret* *.pem *.key *credentials* .github/workflows/* *deploy* .omac-hold';

type Kind = string[] | string;

const ON_OFF = ['on', 'off'];
const ZERO_ONE = ['0', '1'];

// [kind, default]; the default is what omac does when the key is unset, '' when it is nothing to show.
const REGISTRY: Record<string, [Kind, string]> = {
  OMAC_LANG: ['language', ''],
  OMAC_USER_NAME: ['line', ''],
  OMAC_PROJECTS_DIR: ['folder', ''],
  OMAC_DEV_DIR: ['folder', ''],
  OMAC_BASE_BRANCH: ['branch', ''],
  OMAC_TMUX_ATTACH: [ZERO_ONE, ''],
  OMAC_TERMINAL: ['line', ''],
  OMAC_BROWSER: ['line', ''],
  OMAC_BROWSER_PROFILE: ['line', ''],
  OMAC_RESTORE: [ZERO_ONE, '1'],
  OMAC_AGENTS: ['words', ''],
  OMAC_AGENTS_HIDDEN: ['words', ''],
  OMAC_CLAUDE_PERMISSION_MODE: [['auto', 'acceptEdits', 'default'], ''],
  OMAC_MERGE_METHOD: [['merge', 'squash', 'rebase'], ''],
  OMAC_AUTO_FIX_CONFLICTS: [ZERO_ONE, ''],
  OMAC_AUTO_FIX_CI: [ZERO_ONE, ''],
  OMAC_CI: [ON_OFF, 'on'],
  OMAC_OS_NOTIFICATIONS: [ZERO_ONE, ''],
  OMAC_NOTIFY_NTFY: ['url', ''],
  OMAC_NOTIFY_WEBHOOK: ['url', ''],
  OMAC_NOTIFY_EVENTS: ['events', ''],
  OMAC_NOTIFY_CARDS_ONLY: [ZERO_ONE, '1'],
  OMAC_NOTIFY_HUMAN: [ZERO_ONE, ''],
  OMAC_NOTIFY_LIVE: [ZERO_ONE, ''],
  OMAC_MAX_AGENTS: ['count', ''],
  OMAC_AUTOPILOT_HOLD: ['globs', AUTOPILOT_HOLD_DEFAULT],
  OMAC_AUTOPILOT_REVIEW_TRIES: ['count', ''],
  OMAC_PLAN_WAIT_MINUTES: ['count', '60'],
  OMAC_COMPANION_SLEEP_HOURS: ['count', '24'],
  OMAC_NIGHT_TESTS: ['time', ''],
  OMAC_MORNING_RECAP: ['time', '07:00'],
  OMAC_TRIAGE_CONFIDENCE: ['ratio', '0.8'],
  OMAC_TRIAGE_HANDOFF_HOURS: ['count', '4'],
  OMAC_PROPOSAL_MODEL: ['claude-model', 'haiku'],
  OMAC_FOLDER_GIT_MAX_MB: ['count', '20'],
  OMAC_TASK_BRIEF: [['long', 'short'], 'long'],
  OMAC_CONCISE_CHAT: [ON_OFF, 'off'],
  OMAC_CHECKPOINTS: [ON_OFF, 'on'],
  OMAC_REPORT_GATE: [ON_OFF, 'on'],
  OMAC_QA_MODEL: ['claude-model', 'sonnet'],
  OMAC_WORKERS: [['on'], ''],
  OMAC_VPS_LABEL: ['line', 'vps'],
  OMAC_SUPERVISOR: [ON_OFF, 'off'],
  OMAC_MAX_STACKS: ['count', ''],
  OMAC_STACK_MEMORY: ['size', '768m'],
  OMAC_PORT_RANGE: ['ports', '18000-18999'],
  OMAC_USAGE_WARN: ['percent', '80'],
  OMAC_USAGE_STOP: ['percent', '95'],
  OMAC_ORCHESTRATOR: [ZERO_ONE, ''],
  OMAC_ORCHESTRATOR_AGENT: ['words', ''],
  OMAC_ORCHESTRATOR_MODEL: ['claude-model', 'claude-opus-5-6'],
  OMAC_ORCHESTRATOR_SUBAGENT_MODEL: ['claude-model', ''],
  OMAC_COMPANION_READER_MODEL: ['claude-model', 'haiku'],
  OMAC_COMPANION_TRIAGE_MODEL: ['claude-model', 'sonnet'],
  OMAC_ORCHESTRATOR_EFFORT: [EFFORTS, ''],
  OMAC_DRAFT_CMD: ['line', ''],
  OMAC_QUICK_REPLIES: ['lines', ''],
  OMAC_AGENT_POOL: ['lines', ''],
  OMAC_CLAUDE_PLANNER_MODEL: ['claude-model', ''],
  OMAC_CLAUDE_CODER_MODEL: ['claude-model', ''],
  OMAC_CLAUDE_CODE_MODEL: ['claude-model', ''],
  OMAC_CLAUDE_SUBAGENT_MODEL: ['claude-model', ''],
  OMAC_CLAUDE_EFFORT: [EFFORTS, ''],
  OMAC_SERVE_HOST: ['host', ''],
  OMAC_SERVE_PORT: ['port', ''],
  OMAC_SERVE_PUBLIC_URL: ['url', ''],
  OMAC_FRONT_HOST: [['tailscale'], ''],
  OMAC_UPDATE_CHECK: ['count', ''],
};

// The keys config.sh.example documents that the cockpit neither shows nor writes, and why.
export const NOT_IN_SETTINGS: Record<string, string> = {
  OMAC_REPO: 'where a new worker takes the code of omac from and where the defects of omac are filed: a cockpit token must not be able to point it elsewhere',
  OMAC_SERVE_TAILSCALE_USERS: "omac serve's own access control: edited in config.sh only",
  OMAC_NOTIFY_NTFY_TOKEN: 'a secret: the Settings snapshot shows values in clear',
  OMAC_REVIEW_CMD: 'a command the loop runs unattended: edited in config.sh only',
  OMAC_QA_CMD: 'a command the loop runs unattended: edited in config.sh only',
  OMAC_ISSUE_PROMPT: 'a prompt: Settings › Prompts edits it',
  OMAC_NEW_ISSUE_PROMPT: 'a prompt: Settings › Prompts edits it',
  OMAC_CHANGE_PROMPT: 'a prompt: Settings › Prompts edits it',
  OMAC_REVIEW_PROMPT: 'a prompt: Settings › Prompts edits it',
  OMAC_BRANCH: "install.sh's environment only, never read from config.sh",
  OMAC_DIR: "install.sh's environment only, never read from config.sh",
  OMAC_APNS_TOPIC: 'the bundle id of an iOS app built under another one: edited in config.sh only',
  OMAC_LISTEN_MODEL: 'the Phonon voice pinned to a commit, downloaded under its licence: edited in config.sh only',
  OMAC_CUA_DRIVER_VERSION: 'the Cua Driver version a Mac worker installs, pinned with its origin checked: edited in config.sh only',
  OMAC_CUA_DRIVER_APP: "where the Cua Driver app lives on a Mac worker, that machine's own layout: edited in config.sh only",
  OMAC_AGENT_MEMORY_MAX: "a limit of the agents' systemd slice, a machine's sizing: edited in config.sh only",
  OMAC_AGENTS_MEMORY_MAX: "a limit of the agents' systemd slice, a machine's sizing: edited in config.sh only",
  OMAC_AGENTS_SWAP_MAX: "a limit of the agents' systemd slice, a machine's sizing: edited in config.sh only",
  OMAC_AGENTS_CPU_WEIGHT: "a limit of the agents' systemd slice, a machine's sizing: edited in config.sh only",
  OMAC_ARTIFACT_CAPTURES_DAYS: 'a housekeeping delay with a safe default: edited in config.sh only',
  OMAC_COMPANION_THREADS: "the companion's threads mode, a project's PROJECT_COMPANION_THREADS wins: edited in config.sh only",
  OMAC_COMPANION_FORKS_MAX: "a bound of the companion's thread forks with a safe default: edited in config.sh only",
  OMAC_COMPANION_FORK_IDLE_MINUTES: "a bound of the companion's thread forks with a safe default: edited in config.sh only",
  OMAC_ROUTINE_SCRIPT_SECONDS: "a bound of a routine's script with a safe default: edited in config.sh only",
  OMAC_ROUTINE_SCRIPT_MAX_BYTES: "a bound of a routine's script with a safe default: edited in config.sh only",
};

const PHONE_EVENTS = 'done|blocked|job-done|job-failed|ci|ready|setup';

// Each kind of value: the shape a value must have, and what to say when it has not.
export const SETTING_VALUES: Record<string, [RegExp, string]> = {
  folder: [/^(\/|~\/)[^\t\n\r]{0,300}$/, 'a folder: /path or ~/path'],
  branch: [/^[A-Za-z0-9._/-]{1,100}$/, 'a branch name'],
  name: [/^[A-Za-z0-9._-]{1,60}$/, 'a name: letters, digits, . _ -'],
  line: [/^[^\t\n\r]{1,300}$/, 'one line'],
  lines: [/^[^\t\r]{1,2000}$/, 'one reply per line'],
  words: [/^[a-z0-9_-]+( [a-z0-9_-]+)*$/, 'names separated by spaces'],
  model: [/^[A-Za-z0-9._/:@-]{1,120}$/, 'provider/model[:thinking]'],
  'claude-model': [/^[A-Za-z0-9._:@[\]-]{0,120}$/, "a model name, empty for Claude's default"],
  duration: [/^([0-9]{1,5}m?|indefinite)$/, 'minutes (60m) or indefinite'],
  host: [/^[A-Za-z0-9.:-]{1,100}$/, 'an address: 127.0.0.1, or the Tailscale one'],
  port: [/^[0-9]{2,5}$/, 'a port number'],
  ports: [/^[0-9]{4,5}-[0-9]{4,5}$/, 'a range of ports: 18000-18999'],
  time: [/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'a time, HH:MM'],
  globs: [/^[^\t\r\n]{1,1000}$/, 'paths to hold, separated by spaces (*.sql migrations/*)'],
  count: [/^[0-9]{1,3}$/, 'a number, 0 for none'],
  number: [/^[0-9]{1,9}$/, 'a whole number'],
  bytes: [/^[0-9]{1,10}$/, 'a number of bytes'],
  percent: [/^([0-9]|[1-9][0-9]|100)$/, 'a percentage, 0 to 100'],
  ratio: [/^(0(\.[0-9]{1,3})?|1(\.0{1,3})?)$/, 'a number from 0 to 1 (0.7)'],
  megabytes: [/^[0-9]{1,6}$/, 'a number of MB'],
  size: [/^[0-9]{1,6}[kmg]?$/, 'a Docker size: 768m, 2g'],
  seconds: [/^[0-9]{1,5}$/, 'a number of seconds'],
  url: [/^https?:\/\/[^\s'"`$\\]{1,300}$/, 'an http(s):// address'],
  events: [new RegExp(`^(${PHONE_EVENTS})( (${PHONE_EVENTS}))*$`), 'events separated by spaces: ' + PHONE_EVENTS.replaceAll('|', ', ')],
};

// What each key takes, OMAC_LANG's choices being the catalogs i18n/ has.
export function settingKinds(languages: string[]): Record<string, Kind> {
  return Object.fromEntries(Object.entries(REGISTRY).map(([key, [kind]]) => [key, kind === 'language' ? ['auto', ...languages] : kind]));
}

export const settingDefault = (key: string): string => REGISTRY[key]?.[1] ?? '';

export const settingKeys = (): string[] => Object.keys(REGISTRY);
